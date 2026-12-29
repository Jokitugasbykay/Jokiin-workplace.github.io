use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use serde::Serialize;

use crate::config::WatermarkConfig;
use crate::error::{EngineResult, WatermarkError};
use crate::logo_processor::ProcessedLogo;
use crate::pdf_reader::{resolve_inherited_attribute, PageGeometry};
use crate::watermark_renderer::{
    build_overlay_form_stream, build_page_overlay_invocation, compute_page_tiles_with_unit,
    WATERMARK_GS_RESOURCE, WATERMARK_LOGO_RESOURCE, WATERMARK_OVERLAY_PREFIX,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageWatermarkSummary {
    pub page_number: u32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub page_rotation_degrees: i32,
    pub tile_count: usize,
}

pub struct SharedWatermarkAssets {
    pub logo_xobject_id: ObjectId,
    pub ext_gstate_id: ObjectId,
    pub push_state_stream_id: ObjectId,
    pub logo_width_pt: f32,
    pub logo_height_pt: f32,
}

/// Embeds the preprocessed official JOKI.IN logo Image XObject (with SMask transparency),
/// ExtGState opacity dictionary, and reusable `q` wrapper stream ONCE per document.
pub fn embed_shared_watermark_assets(
    doc: &mut Document,
    logo: &ProcessedLogo,
    config: &WatermarkConfig,
) -> SharedWatermarkAssets {
    let smask_dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Image",
        "Width" => i64::from(logo.width_px),
        "Height" => i64::from(logo.height_px),
        "ColorSpace" => "DeviceGray",
        "BitsPerComponent" => 8,
        "Filter" => "FlateDecode",
    };
    let smask_id = doc.add_object(Stream::new(
        smask_dict,
        logo.compressed_smask_stream.clone(),
    ));

    let image_dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Image",
        "Width" => i64::from(logo.width_px),
        "Height" => i64::from(logo.height_px),
        "ColorSpace" => "DeviceGray",
        "BitsPerComponent" => 8,
        "Filter" => "FlateDecode",
        "SMask" => Object::Reference(smask_id),
    };
    let logo_xobject_id =
        doc.add_object(Stream::new(image_dict, logo.compressed_gray_stream.clone()));

    let gs_dict = dictionary! {
        "Type" => "ExtGState",
        "ca" => config.opacity,
        "CA" => config.opacity,
        "AIS" => false,
        "BM" => "Normal",
    };
    let ext_gstate_id = doc.add_object(Object::Dictionary(gs_dict));

    let push_state_stream_id = doc.add_object(Stream::new(Dictionary::new(), b"q\n".to_vec()));

    let logo_width_pt = config.logo_width_pt;
    let logo_height_pt = logo_width_pt * logo.aspect_ratio;

    SharedWatermarkAssets {
        logo_xobject_id,
        ext_gstate_id,
        push_state_stream_id,
        logo_width_pt,
        logo_height_pt,
    }
}

/// Applies the distributed repeating logo watermark as a non-destructive Form XObject overlay.
/// - Never decodes, reconstructs, or modifies original page content streams.
/// - Never modifies MediaBox, CropBox, TrimBox, BleedBox, ArtBox, Rotate, UserUnit, or Annots.
/// - Keeps watermark ExtGState and Logo XObject isolated inside the overlay Form XObject's own
///   `/Resources` dictionary, adding only a single collision-free `/XObject` name to the page.
pub fn apply_watermark_to_page(
    doc: &mut Document,
    page: &PageGeometry,
    assets: &SharedWatermarkAssets,
    config: &WatermarkConfig,
) -> EngineResult<PageWatermarkSummary> {
    let page_id = page.object_id;

    let tiles = compute_page_tiles_with_unit(
        page.page_box,
        page.rotation_degrees,
        page.user_unit,
        assets.logo_width_pt,
        assets.logo_height_pt,
        config,
    );

    // Build isolated Form XObject overlay bounded to the page's exact visible geometry
    let overlay_stream_bytes = build_overlay_form_stream(page.page_box, &tiles)?;
    let form_resources = dictionary! {
        "XObject" => dictionary! {
            WATERMARK_LOGO_RESOURCE => Object::Reference(assets.logo_xobject_id),
        },
        "ExtGState" => dictionary! {
            WATERMARK_GS_RESOURCE => Object::Reference(assets.ext_gstate_id),
        },
    };
    let x1 = page.page_box.x;
    let y1 = page.page_box.y;
    let x2 = page.page_box.x + page.page_box.width;
    let y2 = page.page_box.y + page.page_box.height;

    let overlay_form_dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Form",
        "FormType" => 1,
        "BBox" => vec![x1.into(), y1.into(), x2.into(), y2.into()],
        "Matrix" => vec![1.into(), 0.into(), 0.into(), 1.into(), 0.into(), 0.into()],
        "Resources" => Object::Dictionary(form_resources),
        "Filter" => "FlateDecode",
    };
    let overlay_form_id = doc.add_object(Stream::new(overlay_form_dict, overlay_stream_bytes));

    // Attach overlay Form XObject under a collision-free name without touching existing resources
    let overlay_resource_name = attach_overlay_xobject_resource(doc, page_id, overlay_form_id)?;

    // Preserve existing original /Contents stream references completely untouched
    let existing_contents = extract_existing_contents(doc, page_id)?;
    let has_existing = !existing_contents.is_empty();

    let invocation_ops = build_page_overlay_invocation(&overlay_resource_name, has_existing);
    let invocation_stream_id = doc.add_object(Stream::new(Dictionary::new(), invocation_ops));

    let mut new_contents = Vec::with_capacity(existing_contents.len() + 2);
    if has_existing {
        new_contents.push(Object::Reference(assets.push_state_stream_id));
        new_contents.extend(existing_contents);
    }
    new_contents.push(Object::Reference(invocation_stream_id));

    let page_dict = doc
        .get_dictionary_mut(page_id)
        .map_err(|e| WatermarkError::MalformedPdf(format!("Invalid page dictionary: {e}")))?;
    page_dict.set("Contents", Object::Array(new_contents));

    Ok(PageWatermarkSummary {
        page_number: page.page_number,
        width_pt: page.page_box.width,
        height_pt: page.page_box.height,
        page_rotation_degrees: page.rotation_degrees,
        tile_count: tiles.len(),
    })
}

fn extract_existing_contents(doc: &Document, page_id: ObjectId) -> EngineResult<Vec<Object>> {
    let page_dict = doc
        .get_dictionary(page_id)
        .map_err(|e| WatermarkError::MalformedPdf(format!("Invalid page dictionary: {e}")))?;

    match page_dict.get(b"Contents") {
        Ok(Object::Reference(ref_id)) => match doc.get_object(*ref_id) {
            Ok(Object::Array(items)) => validate_content_array(doc, items),
            Ok(Object::Stream(_)) => Ok(vec![Object::Reference(*ref_id)]),
            _ => Err(WatermarkError::MalformedPdf(
                "Page /Contents reference does not point to a valid stream or stream array"
                    .to_string(),
            )),
        },
        Ok(Object::Array(items)) => validate_content_array(doc, items),
        Ok(Object::Null) | Err(_) => Ok(Vec::new()),
        Ok(_) => Err(WatermarkError::MalformedPdf(
            "Unsupported /Contents object type on PDF page".to_string(),
        )),
    }
}

fn validate_content_array(doc: &Document, items: &[Object]) -> EngineResult<Vec<Object>> {
    for item in items {
        match item {
            Object::Reference(id) => match doc.get_object(*id) {
                Ok(Object::Stream(_)) => {}
                _ => {
                    return Err(WatermarkError::MalformedPdf(format!(
                        "Page /Contents array item {id:?} is not a valid stream"
                    )));
                }
            },
            _ => {
                return Err(WatermarkError::MalformedPdf(
                    "Page /Contents array contains a non-reference entry".to_string(),
                ));
            }
        }
    }
    Ok(items.to_vec())
}

/// Materializes a page-local `/Resources` dictionary while keeping every existing resource
/// (`/Font`, `/XObject`, `/ExtGState`, `/ColorSpace`, `/Pattern`, `/Shading`, `/Properties`, etc.)
/// intact, and inserts ONLY a unique collision-free `/XObject` reference for the overlay form.
fn attach_overlay_xobject_resource(
    doc: &mut Document,
    page_id: ObjectId,
    overlay_form_id: ObjectId,
) -> EngineResult<String> {
    let mut resources = match resolve_inherited_attribute(doc, page_id, b"Resources") {
        Some(Object::Dictionary(dict)) => dict.clone(),
        None => Dictionary::new(),
        Some(_) => {
            return Err(WatermarkError::MalformedPdf(
                "Page /Resources is not a valid dictionary".to_string(),
            ));
        }
    };

    let mut xobjects = clone_subdictionary(doc, &resources, b"XObject")?;
    let mut name = WATERMARK_OVERLAY_PREFIX.to_string();
    let mut suffix = 1u32;
    while xobjects.get(name.as_bytes()).is_ok() {
        name = format!("{WATERMARK_OVERLAY_PREFIX}_{suffix}");
        suffix += 1;
    }

    xobjects.set(name.as_bytes(), Object::Reference(overlay_form_id));
    resources.set("XObject", Object::Dictionary(xobjects));

    let page_dict = doc
        .get_dictionary_mut(page_id)
        .map_err(|e| WatermarkError::MalformedPdf(format!("Invalid page dictionary: {e}")))?;
    page_dict.set("Resources", Object::Dictionary(resources));

    Ok(name)
}

fn clone_subdictionary(
    doc: &Document,
    parent: &Dictionary,
    key: &[u8],
) -> EngineResult<Dictionary> {
    match parent.get(key) {
        Ok(Object::Dictionary(d)) => Ok(d.clone()),
        Ok(Object::Reference(id)) => match doc.get_dictionary(*id) {
            Ok(d) => Ok(d.clone()),
            Err(_) => Err(WatermarkError::MalformedPdf(
                "Indirect /XObject resource reference is not a dictionary".to_string(),
            )),
        },
        Err(_) => Ok(Dictionary::new()),
        Ok(_) => Err(WatermarkError::MalformedPdf(
            "Page /XObject resource entry is not a dictionary".to_string(),
        )),
    }
}
