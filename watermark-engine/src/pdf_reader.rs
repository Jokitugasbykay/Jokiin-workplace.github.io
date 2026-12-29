#[cfg(not(target_arch = "wasm32"))]
use std::fs;
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;

use lopdf::{Dictionary, Document, Object, ObjectId};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::config::hex_encode;
use crate::error::{EngineResult, WatermarkError};

const PDF_MAGIC: &[u8] = b"%PDF-";
const MAX_PARENT_TRAVERSAL_DEPTH: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageBox {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageGeometry {
    pub page_number: u32,
    pub object_id: (u32, u16),
    /// Effective visible box used for watermark coordinate placement (CropBox if present, else MediaBox).
    pub page_box: PageBox,
    pub media_box: PageBox,
    pub crop_box: Option<PageBox>,
    pub trim_box: Option<PageBox>,
    pub bleed_box: Option<PageBox>,
    pub art_box: Option<PageBox>,
    pub user_unit: f32,
    pub rotation_degrees: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfInspection {
    pub page_count: usize,
    pub size_bytes: u64,
    pub sha256: String,
    pub pages: Vec<PageGeometry>,
}

pub struct LoadedPdf {
    pub document: Document,
    pub inspection: PdfInspection,
}

/// Validates PDF signature, size, and non-destructive compatibility before parsing with `lopdf`.
#[cfg(not(target_arch = "wasm32"))]
pub fn load_pdf_from_path(input_path: &Path, max_size_bytes: u64) -> EngineResult<LoadedPdf> {
    let meta = fs::metadata(input_path)?;
    let size_bytes = meta.len();
    if size_bytes == 0 {
        return Err(WatermarkError::EmptyInput(
            "PDF file is 0 bytes".to_string(),
        ));
    }
    if size_bytes > max_size_bytes {
        return Err(WatermarkError::FileTooLarge {
            actual_bytes: size_bytes,
            max_bytes: max_size_bytes,
        });
    }

    let bytes = fs::read(input_path)?;
    load_pdf_from_bytes(&bytes, max_size_bytes)
}

/// Validates PDF bytes, parses the document structure, and enforces strict non-destructive
/// compatibility checks so unsupported structures fail safely instead of being silently damaged.
pub fn load_pdf_from_bytes(bytes: &[u8], max_size_bytes: u64) -> EngineResult<LoadedPdf> {
    let size_bytes = bytes.len() as u64;
    if size_bytes == 0 {
        return Err(WatermarkError::EmptyInput(
            "PDF byte slice is empty".to_string(),
        ));
    }
    if size_bytes > max_size_bytes {
        return Err(WatermarkError::FileTooLarge {
            actual_bytes: size_bytes,
            max_bytes: max_size_bytes,
        });
    }
    if bytes.len() < 64 {
        return Err(WatermarkError::MalformedPdf(
            "PDF file is truncated or too small".to_string(),
        ));
    }

    let header_len = bytes.len().min(1024);
    let has_magic = bytes[..header_len]
        .windows(PDF_MAGIC.len())
        .any(|window| window == PDF_MAGIC);
    if !has_magic {
        return Err(WatermarkError::InvalidPdfSignature);
    }

    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let sha256 = hex_encode(&hasher.finalize());

    let document =
        Document::load_mem(bytes).map_err(|e| WatermarkError::MalformedPdf(e.to_string()))?;

    validate_non_destructive_compatibility(&document)?;

    let page_map = document.get_pages();
    if page_map.is_empty() {
        return Err(WatermarkError::EmptyPdf);
    }

    let mut pages = Vec::with_capacity(page_map.len());
    for (page_number, page_id) in page_map {
        let geometry = inspect_page_geometry(&document, page_number, page_id)?;
        pages.push(geometry);
    }

    let inspection = PdfInspection {
        page_count: pages.len(),
        size_bytes,
        sha256,
        pages,
    };

    Ok(LoadedPdf {
        document,
        inspection,
    })
}

/// Checks for PDF features that cannot safely survive a non-destructive overlay operation
/// (encryption, cryptographic digital signatures, XFA dynamic forms, PDF portfolios/collections)
/// and fails safely with a structured error rather than silently damaging document integrity.
pub fn validate_non_destructive_compatibility(doc: &Document) -> EngineResult<()> {
    if doc.is_encrypted() || doc.trailer.get(b"Encrypt").is_ok() {
        return Err(WatermarkError::EncryptedPdf);
    }

    if let Ok(catalog_ref) = doc.trailer.get(b"Root") {
        if let Some(Object::Dictionary(catalog)) = deref_object(doc, catalog_ref) {
            // PDF Portfolio / Collection container cannot be overlaid safely as a flat document
            if catalog.get(b"Collection").is_ok() {
                return Err(WatermarkError::UnsupportedFeature(
                    "PDF Portfolio (/Collection) container is not supported for flat page overlay"
                        .to_string(),
                ));
            }

            // Document permissions dictionary with DocMDP / Usage Rights signature locks
            if let Ok(perms_obj) = catalog.get(b"Perms") {
                if let Some(Object::Dictionary(perms)) = deref_object(doc, perms_obj) {
                    if perms.get(b"DocMDP").is_ok()
                        || perms.get(b"UR").is_ok()
                        || perms.get(b"UR3").is_ok()
                    {
                        return Err(WatermarkError::DigitalSignaturePresent(
                            "Catalog /Perms contains certification or usage-rights signature"
                                .to_string(),
                        ));
                    }
                }
            }

            // AcroForm checks: XFA dynamic forms and digital signature flags/fields
            if let Ok(acro_obj) = catalog.get(b"AcroForm") {
                if let Some(Object::Dictionary(acro)) = deref_object(doc, acro_obj) {
                    if acro.get(b"XFA").is_ok() {
                        return Err(WatermarkError::UnsupportedXfaForm);
                    }
                    if let Ok(sig_flags_obj) = acro.get(b"SigFlags") {
                        if let Some(Object::Integer(flags)) = deref_object(doc, sig_flags_obj) {
                            // Bit 1 (value 1) = SignaturesExist per ISO 32000-1 Table 219
                            if (flags & 1) != 0 {
                                return Err(WatermarkError::DigitalSignaturePresent(
                                    "AcroForm /SigFlags indicates existing digital signatures"
                                        .to_string(),
                                ));
                            }
                        }
                    }
                }
            }
        }
    }

    // Scan document objects for signature dictionaries or signature form fields (/FT /Sig)
    for obj in doc.objects.values() {
        let dict = match obj {
            Object::Dictionary(d) => Some(d),
            Object::Stream(s) => Some(&s.dict),
            _ => None,
        };
        if let Some(d) = dict {
            check_dictionary_for_signatures(d)?;
        }
    }

    Ok(())
}

fn check_dictionary_for_signatures(dict: &Dictionary) -> EngineResult<()> {
    if let Ok(Object::Name(type_name)) = dict.get(b"Type") {
        if type_name == b"Sig" || type_name == b"DocTimeStamp" {
            return Err(WatermarkError::DigitalSignaturePresent(
                "Document contains a /Type /Sig or /DocTimeStamp signature object".to_string(),
            ));
        }
    }

    if let Ok(Object::Name(ft_name)) = dict.get(b"FT") {
        if ft_name == b"Sig" && dict.get(b"V").is_ok() {
            return Err(WatermarkError::DigitalSignaturePresent(
                "Document contains a signed /FT /Sig field".to_string(),
            ));
        }
    }

    if dict.get(b"ByteRange").is_ok() && dict.get(b"Contents").is_ok() {
        return Err(WatermarkError::DigitalSignaturePresent(
            "Document contains a cryptographic /ByteRange signature dictionary".to_string(),
        ));
    }

    Ok(())
}

fn inspect_page_geometry(
    doc: &Document,
    page_number: u32,
    page_id: ObjectId,
) -> EngineResult<PageGeometry> {
    let media_box = resolve_inherited_attribute(doc, page_id, b"MediaBox")
        .and_then(|obj| parse_rect_box(doc, obj))
        .ok_or_else(|| {
            WatermarkError::MalformedPdf(format!(
                "Page {page_number} ({page_id:?}) is missing a valid MediaBox"
            ))
        })?;

    let crop_box = resolve_inherited_attribute(doc, page_id, b"CropBox")
        .and_then(|obj| parse_rect_box(doc, obj));

    // TrimBox, BleedBox, ArtBox are page-level geometry boxes per ISO 32000-1 Table 30
    let page_dict = doc.get_dictionary(page_id).map_err(|e| {
        WatermarkError::MalformedPdf(format!(
            "Invalid page dictionary on page {page_number}: {e}"
        ))
    })?;
    let trim_box = page_dict
        .get(b"TrimBox")
        .ok()
        .and_then(|obj| parse_rect_box(doc, obj));
    let bleed_box = page_dict
        .get(b"BleedBox")
        .ok()
        .and_then(|obj| parse_rect_box(doc, obj));
    let art_box = page_dict
        .get(b"ArtBox")
        .ok()
        .and_then(|obj| parse_rect_box(doc, obj));

    let user_unit = page_dict
        .get(b"UserUnit")
        .ok()
        .and_then(|obj| object_to_f32(doc, obj))
        .filter(|&u| u.is_finite() && u > 0.0)
        .unwrap_or(1.0);

    let rotation_degrees = resolve_effective_page_rotation(doc, page_id);
    let page_box = crop_box.unwrap_or(media_box);

    Ok(PageGeometry {
        page_number,
        object_id: page_id,
        page_box,
        media_box,
        crop_box,
        trim_box,
        bleed_box,
        art_box,
        user_unit,
        rotation_degrees,
    })
}

/// Resolves an inheritable page dictionary attribute (e.g., /CropBox, /MediaBox, /Rotate, /Resources)
/// by walking up the /Parent chain with a strict depth bound.
pub fn resolve_inherited_attribute<'a>(
    doc: &'a Document,
    page_id: ObjectId,
    key: &[u8],
) -> Option<&'a Object> {
    let mut current_id = page_id;
    for _ in 0..MAX_PARENT_TRAVERSAL_DEPTH {
        let dict = doc.get_dictionary(current_id).ok()?;
        if let Ok(obj) = dict.get(key) {
            return deref_object(doc, obj);
        }
        match dict.get(b"Parent") {
            Ok(Object::Reference(parent_id)) => {
                current_id = *parent_id;
            }
            _ => break,
        }
    }
    None
}

fn deref_object<'a>(doc: &'a Document, mut obj: &'a Object) -> Option<&'a Object> {
    for _ in 0..16 {
        match obj {
            Object::Reference(id) => {
                obj = doc.get_object(*id).ok()?;
            }
            _ => return Some(obj),
        }
    }
    None
}

fn object_to_f32(doc: &Document, obj: &Object) -> Option<f32> {
    match deref_object(doc, obj)? {
        Object::Integer(v) => Some(*v as f32),
        Object::Real(v) => {
            if v.is_finite() {
                Some(*v as f32)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn parse_rect_box(doc: &Document, obj: &Object) -> Option<PageBox> {
    let arr = match deref_object(doc, obj)? {
        Object::Array(items) if items.len() == 4 => items,
        _ => return None,
    };

    let x1 = object_to_f32(doc, &arr[0])?;
    let y1 = object_to_f32(doc, &arr[1])?;
    let x2 = object_to_f32(doc, &arr[2])?;
    let y2 = object_to_f32(doc, &arr[3])?;

    let min_x = x1.min(x2);
    let min_y = y1.min(y2);
    let width = (x2 - x1).abs();
    let height = (y2 - y1).abs();

    if width <= 0.0 || height <= 0.0 {
        return None;
    }

    Some(PageBox {
        x: min_x,
        y: min_y,
        width,
        height,
    })
}

fn resolve_effective_page_rotation(doc: &Document, page_id: ObjectId) -> i32 {
    match resolve_inherited_attribute(doc, page_id, b"Rotate") {
        Some(Object::Integer(deg)) => ((*deg % 360) + 360) as i32 % 360,
        _ => 0,
    }
}
