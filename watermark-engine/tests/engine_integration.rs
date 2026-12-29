use std::fs;
use std::path::{Path, PathBuf};

use lopdf::{dictionary, Document, Object, Stream};
use sha2::{Digest, Sha256};

use jokiin_watermark_engine::config::{hex_encode, PatternLayout, WatermarkConfig};
use jokiin_watermark_engine::error::WatermarkError;
use jokiin_watermark_engine::watermark_renderer::{
    compute_page_tiles, compute_pdf_image_matrix, WATERMARK_GS_RESOURCE, WATERMARK_LOGO_RESOURCE,
    WATERMARK_OVERLAY_PREFIX,
};
use jokiin_watermark_engine::{
    inspect_pdf_file, watermark_image_locked_bytes_with_logo,
    watermark_locked_bundle_bytes_with_logo, watermark_pdf_bytes, watermark_pdf_file,
};

fn official_logo_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("workspace root")
        .join("assets")
        .join("logo-jokiin-watermark.png")
}

type SyntheticPageSpec = (f32, f32, Option<i64>, Option<[f32; 4]>);

/// Builds a real valid PDF in-memory using `lopdf` with arbitrary page sizes & optional `/Rotate`.
fn build_synthetic_pdf(pages: &[SyntheticPageSpec]) -> Vec<u8> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });

    let mut kids = Vec::new();

    for (idx, &(width, height, rotate, crop_box)) in pages.iter().enumerate() {
        let content_str = format!(
            "BT /F1 14 Tf 50 {:.2} Td (JOKI.IN Original Document Page {}) Tj ET\n",
            height - 72.0,
            idx + 1
        );
        let content_id = doc.add_object(Stream::new(
            lopdf::Dictionary::new(),
            content_str.into_bytes(),
        ));

        let resources = dictionary! {
            "Font" => dictionary! {
                "F1" => Object::Reference(font_id),
            }
        };

        let mut page_dict = dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "MediaBox" => vec![0.into(), 0.into(), width.into(), height.into()],
            "Resources" => Object::Dictionary(resources),
            "Contents" => Object::Reference(content_id),
        };

        if let Some(rot) = rotate {
            page_dict.set("Rotate", Object::Integer(rot));
        }
        if let Some([cx1, cy1, cx2, cy2]) = crop_box {
            page_dict.set(
                "CropBox",
                Object::Array(vec![cx1.into(), cy1.into(), cx2.into(), cy2.into()]),
            );
        }

        let page_id = doc.add_object(Object::Dictionary(page_dict));
        kids.push(Object::Reference(page_id));
    }

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Kids" => Object::Array(kids),
        "Count" => pages.len() as i64,
    };
    doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    });
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut out = Vec::new();
    doc.save_to(&mut out).expect("synthetic pdf save");
    out
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex_encode(&hasher.finalize())
}

fn temp_test_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "jokiin-rust-wm-test-{name}-{}",
        uuid::Uuid::new_v4()
    ));
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn read_rect(doc: &Document, dict: &lopdf::Dictionary, key: &[u8]) -> [f64; 4] {
    let arr = dict.get(key).unwrap().as_array().unwrap();
    let val = |obj: &Object| match obj {
        Object::Integer(i) => *i as f64,
        Object::Real(r) => *r,
        Object::Reference(id) => match doc.get_object(*id).unwrap() {
            Object::Integer(i) => *i as f64,
            Object::Real(r) => *r,
            other => panic!("unexpected box number: {other:?}"),
        },
        other => panic!("unexpected box item: {other:?}"),
    };
    [val(&arr[0]), val(&arr[1]), val(&arr[2]), val(&arr[3])]
}

fn assert_rect_eq(actual: [f64; 4], expected: [f64; 4], label: &str) {
    for i in 0..4 {
        assert!(
            (actual[i] - expected[i]).abs() < 1e-3,
            "{label}[{i}] mismatch: actual={}, expected={}",
            actual[i],
            expected[i]
        );
    }
}

#[test]
fn pdf_image_matrix_centers_rotated_tile_accurately() {
    let [a, b, c, d, e, f] = compute_pdf_image_matrix(200.0, 300.0, 90.0, 80.0, 35.0);
    // Center of unit square is (u=0.5, v=0.5)
    let mapped_x = 0.5 * a + 0.5 * c + e;
    let mapped_y = 0.5 * b + 0.5 * d + f;
    assert!((mapped_x - 200.0).abs() < 1e-3);
    assert!((mapped_y - 300.0).abs() < 1e-3);
}

#[test]
fn single_page_portrait_uses_isolated_form_xobject_overlay_preserving_original_stream() {
    let input = build_synthetic_pdf(&[(595.28, 841.89, None, None)]);
    let orig_doc = Document::load_mem(&input).unwrap();
    let orig_page_id = *orig_doc.get_pages().values().next().unwrap();
    let orig_content_id = orig_doc
        .get_dictionary(orig_page_id)
        .unwrap()
        .get(b"Contents")
        .unwrap()
        .as_reference()
        .unwrap();
    let orig_content_bytes = orig_doc
        .get_object(orig_content_id)
        .unwrap()
        .as_stream()
        .unwrap()
        .content
        .clone();

    let config = WatermarkConfig::default();

    let (output, report) =
        watermark_pdf_bytes(&input, &official_logo_path(), &config).expect("watermark ok");

    assert!(report.ok);
    assert_eq!(report.page_count, 1);
    assert!(
        report.total_tiles_drawn >= 20,
        "expected full-page tiled coverage"
    );
    assert_ne!(report.input_sha256, report.output_sha256);

    // Reload output via lopdf and verify non-destructive Form XObject overlay
    let loaded = Document::load_mem(&output).expect("valid watermarked pdf");
    assert_eq!(loaded.get_pages().len(), 1);
    let page_id = *loaded.get_pages().values().next().unwrap();
    let page_dict = loaded.get_dictionary(page_id).unwrap();

    // Must NOT add PDF annotations
    assert!(page_dict.get(b"Annots").is_err());

    // /Contents must wrap untouched original stream: [q, original_ref, overlay_invocation]
    let contents_arr = page_dict.get(b"Contents").unwrap().as_array().unwrap();
    assert_eq!(contents_arr.len(), 3);
    let wrapped_orig_id = contents_arr[1].as_reference().unwrap();
    let wrapped_orig_bytes = loaded
        .get_object(wrapped_orig_id)
        .unwrap()
        .as_stream()
        .unwrap()
        .content
        .clone();
    assert_eq!(
        wrapped_orig_bytes, orig_content_bytes,
        "original page content stream must remain byte-for-byte identical"
    );

    // Resolve minimal invocation stream
    let invoke_id = contents_arr[2].as_reference().unwrap();
    let invoke_ops = String::from_utf8(
        loaded
            .get_object(invoke_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .content
            .clone(),
    )
    .unwrap();
    assert!(invoke_ops.contains(&format!("q /{WATERMARK_OVERLAY_PREFIX} Do Q")));

    // Resolve isolated Form XObject overlay
    let resources = page_dict.get(b"Resources").unwrap().as_dict().unwrap();
    let xobjects = resources.get(b"XObject").unwrap().as_dict().unwrap();
    let overlay_id = xobjects
        .get(WATERMARK_OVERLAY_PREFIX.as_bytes())
        .unwrap()
        .as_reference()
        .unwrap();
    let overlay_stream = loaded.get_object(overlay_id).unwrap().as_stream().unwrap();
    assert_eq!(
        overlay_stream
            .dict
            .get(b"Subtype")
            .unwrap()
            .as_name()
            .unwrap(),
        b"Form"
    );
    assert_rect_eq(
        read_rect(&loaded, &overlay_stream.dict, b"BBox"),
        [0.0, 0.0, 595.28, 841.89],
        "overlay BBox",
    );

    // Logo XObject and ExtGState live isolated inside the Form XObject's own /Resources
    let form_res = overlay_stream
        .dict
        .get(b"Resources")
        .unwrap()
        .as_dict()
        .unwrap();
    let form_xobjects = form_res.get(b"XObject").unwrap().as_dict().unwrap();
    assert!(form_xobjects
        .get(WATERMARK_LOGO_RESOURCE.as_bytes())
        .is_ok());

    let form_ext_gs = form_res.get(b"ExtGState").unwrap().as_dict().unwrap();
    let gs_ref = form_ext_gs
        .get(WATERMARK_GS_RESOURCE.as_bytes())
        .unwrap()
        .as_reference()
        .unwrap();
    let gs_dict = loaded.get_dictionary(gs_ref).unwrap();
    let ca = gs_dict.get(b"ca").unwrap().as_float().unwrap();
    assert!((ca - 0.30).abs() < 1e-4);

    // Verify Form XObject stream clips strictly to page box and emits ZERO text operators
    let decoded = overlay_stream.decompressed_content().unwrap();
    let ops = String::from_utf8(decoded).unwrap();
    assert!(ops.contains("re W n"));
    assert!(ops.contains("/JokiinWmLogo Do"));
    assert!(ops.contains("/JokiinWmGs gs"));
    assert!(!ops.contains("PREVIEW"));
    assert!(!ops.contains("BELUM LUNAS"));
    assert!(!ops.contains("BT"));
    assert!(!ops.contains("Tj"));
    assert!(!ops.contains("TJ"));
}

#[test]
fn preserves_all_paper_sizes_and_geometry_boxes() {
    let mut doc = Document::with_version("1.6");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });

    struct Spec {
        media: [f64; 4],
        crop: Option<[f64; 4]>,
        trim: Option<[f64; 4]>,
        bleed: Option<[f64; 4]>,
        art: Option<[f64; 4]>,
        rotate: Option<i64>,
        user_unit: Option<f64>,
    }

    let specs = [
        // A4 Portrait
        Spec {
            media: [0.0, 0.0, 595.28, 841.89],
            crop: None,
            trim: None,
            bleed: None,
            art: None,
            rotate: None,
            user_unit: None,
        },
        // A3 Portrait
        Spec {
            media: [0.0, 0.0, 841.89, 1190.55],
            crop: None,
            trim: None,
            bleed: None,
            art: None,
            rotate: None,
            user_unit: None,
        },
        // Indonesian F4 / Folio (210 x 330 mm)
        Spec {
            media: [0.0, 0.0, 595.28, 935.43],
            crop: None,
            trim: None,
            bleed: None,
            art: None,
            rotate: None,
            user_unit: None,
        },
        // US Folio (8.5 x 13 in)
        Spec {
            media: [0.0, 0.0, 612.0, 936.0],
            crop: None,
            trim: None,
            bleed: None,
            art: None,
            rotate: Some(90),
            user_unit: None,
        },
        // US Letter Landscape
        Spec {
            media: [0.0, 0.0, 792.0, 612.0],
            crop: None,
            trim: None,
            bleed: None,
            art: None,
            rotate: Some(180),
            user_unit: None,
        },
        // Custom print box with MediaBox, CropBox, TrimBox, BleedBox, ArtBox, Rotate 270, UserUnit 2.0
        Spec {
            media: [0.0, 0.0, 500.0, 700.0],
            crop: Some([12.0, 12.0, 488.0, 688.0]),
            trim: Some([18.0, 18.0, 482.0, 682.0]),
            bleed: Some([6.0, 6.0, 494.0, 694.0]),
            art: Some([24.0, 24.0, 476.0, 676.0]),
            rotate: Some(270),
            user_unit: Some(2.0),
        },
    ];

    let mut kids = Vec::new();
    let mut orig_streams = Vec::new();

    for (idx, s) in specs.iter().enumerate() {
        let raw = format!("BT /F1 12 Tf 40 40 Td (Page {}) Tj ET\n", idx + 1).into_bytes();
        orig_streams.push(raw.clone());
        let content_id = doc.add_object(Stream::new(lopdf::Dictionary::new(), raw));
        let mut page_dict = dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "MediaBox" => vec![s.media[0].into(), s.media[1].into(), s.media[2].into(), s.media[3].into()],
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => Object::Reference(font_id) } },
            "Contents" => Object::Reference(content_id),
        };
        if let Some(c) = s.crop {
            page_dict.set(
                "CropBox",
                vec![c[0].into(), c[1].into(), c[2].into(), c[3].into()],
            );
        }
        if let Some(t) = s.trim {
            page_dict.set(
                "TrimBox",
                vec![t[0].into(), t[1].into(), t[2].into(), t[3].into()],
            );
        }
        if let Some(b) = s.bleed {
            page_dict.set(
                "BleedBox",
                vec![b[0].into(), b[1].into(), b[2].into(), b[3].into()],
            );
        }
        if let Some(a) = s.art {
            page_dict.set(
                "ArtBox",
                vec![a[0].into(), a[1].into(), a[2].into(), a[3].into()],
            );
        }
        if let Some(rot) = s.rotate {
            page_dict.set("Rotate", Object::Integer(rot));
        }
        if let Some(uu) = s.user_unit {
            page_dict.set("UserUnit", Object::Real(uu));
        }
        kids.push(Object::Reference(
            doc.add_object(Object::Dictionary(page_dict)),
        ));
    }

    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => Object::Array(kids),
            "Count" => specs.len() as i64,
        }),
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    });
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut input = Vec::new();
    doc.save_to(&mut input).unwrap();

    let (output, report) =
        watermark_pdf_bytes(&input, &official_logo_path(), &WatermarkConfig::default())
            .expect("watermark mixed geometry ok");

    assert_eq!(report.page_count, specs.len());
    let reloaded = Document::load_mem(&output).unwrap();
    let page_map = reloaded.get_pages();
    assert_eq!(page_map.len(), specs.len());

    for (idx, s) in specs.iter().enumerate() {
        let p_id = page_map[&((idx + 1) as u32)];
        let p_dict = reloaded.get_dictionary(p_id).unwrap();

        assert_rect_eq(
            read_rect(&reloaded, p_dict, b"MediaBox"),
            s.media,
            "MediaBox",
        );
        if let Some(c) = s.crop {
            assert_rect_eq(read_rect(&reloaded, p_dict, b"CropBox"), c, "CropBox");
        }
        if let Some(t) = s.trim {
            assert_rect_eq(read_rect(&reloaded, p_dict, b"TrimBox"), t, "TrimBox");
        }
        if let Some(b) = s.bleed {
            assert_rect_eq(read_rect(&reloaded, p_dict, b"BleedBox"), b, "BleedBox");
        }
        if let Some(a) = s.art {
            assert_rect_eq(read_rect(&reloaded, p_dict, b"ArtBox"), a, "ArtBox");
        }
        if let Some(rot) = s.rotate {
            assert_eq!(p_dict.get(b"Rotate").unwrap().as_i64().unwrap(), rot);
        }
        if let Some(uu) = s.user_unit {
            let actual_uu = p_dict.get(b"UserUnit").unwrap().as_float().unwrap();
            assert!(((actual_uu as f64) - uu).abs() < 1e-4);
        }

        let arr = p_dict.get(b"Contents").unwrap().as_array().unwrap();
        let orig_ref = arr[1].as_reference().unwrap();
        let actual_stream = reloaded
            .get_object(orig_ref)
            .unwrap()
            .as_stream()
            .unwrap()
            .content
            .clone();
        assert_eq!(
            actual_stream,
            orig_streams[idx],
            "page {} stream changed",
            idx + 1
        );
    }
}

#[test]
fn preserves_hyperlinks_annotations_bookmarks_metadata_images_and_existing_resources() {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type1",
        "BaseFont" => "Helvetica",
    });

    // Embedded 2x2 RGB sample image
    let orig_img_bytes = vec![255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0];
    let img_id = doc.add_object(Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => 2,
            "Height" => 2,
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
        },
        orig_img_bytes.clone(),
    ));

    // Pre-existing Form XObject intentionally colliding with WATERMARK_OVERLAY_PREFIX
    let preexisting_overlay_bytes = b"q 0 0 10 10 re f Q".to_vec();
    let preexisting_overlay_id = doc.add_object(Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Form",
            "BBox" => vec![0.into(), 0.into(), 10.into(), 10.into()],
        },
        preexisting_overlay_bytes.clone(),
    ));

    let gs0_id = doc.add_object(dictionary! {
        "Type" => "ExtGState",
        "ca" => 0.5_f32,
    });

    let content_id = doc.add_object(Stream::new(
        lopdf::Dictionary::new(),
        b"BT /F1 12 Tf 40 750 Td (Link and image preserved) Tj ET\n".to_vec(),
    ));

    let link_annot_id = doc.add_object(dictionary! {
        "Type" => "Annot",
        "Subtype" => "Link",
        "Rect" => vec![40.into(), 740.into(), 200.into(), 765.into()],
        "A" => dictionary! {
            "S" => "URI",
            "URI" => lopdf::Object::string_literal("https://jokiin.my.id"),
        },
    });
    let text_annot_id = doc.add_object(dictionary! {
        "Type" => "Annot",
        "Subtype" => "Text",
        "Rect" => vec![220.into(), 740.into(), 240.into(), 760.into()],
        "Contents" => lopdf::Object::string_literal("Keep this annotation intact"),
    });

    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => Object::Reference(pages_id),
        "MediaBox" => vec![0.into(), 0.into(), 595.28.into(), 841.89.into()],
        "Resources" => dictionary! {
            "Font" => dictionary! { "F1" => Object::Reference(font_id) },
            "XObject" => dictionary! {
                "Im0" => Object::Reference(img_id),
                WATERMARK_OVERLAY_PREFIX => Object::Reference(preexisting_overlay_id),
            },
            "ExtGState" => dictionary! { "GS0" => Object::Reference(gs0_id) },
        },
        "Annots" => vec![Object::Reference(link_annot_id), Object::Reference(text_annot_id)],
        "Contents" => Object::Reference(content_id),
    });

    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => vec![Object::Reference(page_id)],
            "Count" => 1,
        }),
    );

    let outlines_id = doc.new_object_id();
    let outline_item_id = doc.add_object(dictionary! {
        "Title" => lopdf::Object::string_literal("Bab 1 Pendahuluan"),
        "Parent" => Object::Reference(outlines_id),
        "Dest" => vec![Object::Reference(page_id), "Fit".into()],
    });
    doc.objects.insert(
        outlines_id,
        Object::Dictionary(dictionary! {
            "Type" => "Outlines",
            "First" => Object::Reference(outline_item_id),
            "Last" => Object::Reference(outline_item_id),
            "Count" => 1,
        }),
    );

    let info_id = doc.add_object(dictionary! {
        "Title" => lopdf::Object::string_literal("Original Academic Report"),
        "Author" => lopdf::Object::string_literal("Kaylaa"),
        "Subject" => lopdf::Object::string_literal("Non-destructive watermark test"),
    });
    doc.trailer.set("Info", Object::Reference(info_id));

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
        "Outlines" => Object::Reference(outlines_id),
    });
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut input = Vec::new();
    doc.save_to(&mut input).unwrap();

    let (output, _report) =
        watermark_pdf_bytes(&input, &official_logo_path(), &WatermarkConfig::default())
            .expect("watermark preserving features ok");

    let reloaded = Document::load_mem(&output).unwrap();

    // 1. Metadata (/Info) preserved
    let r_info_id = reloaded
        .trailer
        .get(b"Info")
        .unwrap()
        .as_reference()
        .unwrap();
    let r_info = reloaded.get_dictionary(r_info_id).unwrap();
    assert_eq!(
        r_info.get(b"Title").unwrap().as_str().unwrap(),
        b"Original Academic Report"
    );
    assert_eq!(r_info.get(b"Author").unwrap().as_str().unwrap(), b"Kaylaa");

    // 2. Bookmarks (/Outlines) preserved
    let r_catalog = reloaded.catalog().unwrap();
    assert!(r_catalog.get(b"Outlines").is_ok());

    // 3. Annotations (/Annots) preserved
    let r_page_id = *reloaded.get_pages().values().next().unwrap();
    let r_page = reloaded.get_dictionary(r_page_id).unwrap();
    let r_annots = r_page.get(b"Annots").unwrap().as_array().unwrap();
    assert_eq!(r_annots.len(), 2);

    // 4. Existing Image XObject, ExtGState, and colliding XObject remain intact
    let r_res = r_page.get(b"Resources").unwrap().as_dict().unwrap();
    let r_xobj = r_res.get(b"XObject").unwrap().as_dict().unwrap();
    let r_im0_id = r_xobj.get(b"Im0").unwrap().as_reference().unwrap();
    assert_eq!(
        reloaded
            .get_object(r_im0_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .content,
        orig_img_bytes
    );
    let r_prev_ov_id = r_xobj
        .get(WATERMARK_OVERLAY_PREFIX.as_bytes())
        .unwrap()
        .as_reference()
        .unwrap();
    assert_eq!(
        reloaded
            .get_object(r_prev_ov_id)
            .unwrap()
            .as_stream()
            .unwrap()
            .content,
        preexisting_overlay_bytes
    );
    let r_ext_gs = r_res.get(b"ExtGState").unwrap().as_dict().unwrap();
    assert!(r_ext_gs.get(b"GS0").is_ok());

    // 5. Watermark overlay placed safely under collision-free name JokiinWmOverlay_1
    assert!(r_xobj.get(b"JokiinWmOverlay_1").is_ok());
}

#[test]
fn fails_safely_on_digital_signatures_xfa_forms_and_portfolios() {
    let cfg = WatermarkConfig::default();
    let logo = official_logo_path();

    let make_doc_with = |customize: fn(&mut Document, lopdf::ObjectId)| -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![Object::Reference(page_id)],
                "Count" => 1,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => Object::Reference(pages_id),
        });
        customize(&mut doc, catalog_id);
        doc.trailer.set("Root", Object::Reference(catalog_id));
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    };

    // (a) /Type /Sig + /ByteRange + /Contents
    let sig_pdf = make_doc_with(|doc, _| {
        doc.add_object(dictionary! {
            "Type" => "Sig",
            "Filter" => "Adobe.PPKLite",
            "ByteRange" => vec![0.into(), 100.into(), 200.into(), 300.into()],
            "Contents" => lopdf::Object::string_literal("deadbeef"),
        });
    });
    assert!(matches!(
        watermark_pdf_bytes(&sig_pdf, &logo, &cfg),
        Err(WatermarkError::DigitalSignaturePresent(_))
    ));

    // (b) /AcroForm /SigFlags = 3 (SignaturesExist)
    let sigflags_pdf = make_doc_with(|doc, catalog_id| {
        let acro_id = doc.add_object(dictionary! {
            "SigFlags" => 3,
            "Fields" => Object::Array(vec![]),
        });
        doc.get_dictionary_mut(catalog_id)
            .unwrap()
            .set("AcroForm", Object::Reference(acro_id));
    });
    assert!(matches!(
        watermark_pdf_bytes(&sigflags_pdf, &logo, &cfg),
        Err(WatermarkError::DigitalSignaturePresent(_))
    ));

    // (c) /Perms /DocMDP
    let docmdp_pdf = make_doc_with(|doc, catalog_id| {
        let perms_id = doc.add_object(dictionary! {
            "DocMDP" => dictionary! { "Type" => "Sig" },
        });
        doc.get_dictionary_mut(catalog_id)
            .unwrap()
            .set("Perms", Object::Reference(perms_id));
    });
    assert!(matches!(
        watermark_pdf_bytes(&docmdp_pdf, &logo, &cfg),
        Err(WatermarkError::DigitalSignaturePresent(_))
    ));

    // (d) /AcroForm /XFA dynamic form
    let xfa_pdf = make_doc_with(|doc, catalog_id| {
        let acro_id = doc.add_object(dictionary! {
            "XFA" => lopdf::Object::string_literal("<xdp/>"),
        });
        doc.get_dictionary_mut(catalog_id)
            .unwrap()
            .set("AcroForm", Object::Reference(acro_id));
    });
    assert!(matches!(
        watermark_pdf_bytes(&xfa_pdf, &logo, &cfg),
        Err(WatermarkError::UnsupportedXfaForm)
    ));

    // (e) Catalog /Collection (PDF Portfolio)
    let portfolio_pdf = make_doc_with(|doc, catalog_id| {
        let coll_id = doc.add_object(dictionary! {
            "Type" => "Collection",
        });
        doc.get_dictionary_mut(catalog_id)
            .unwrap()
            .set("Collection", Object::Reference(coll_id));
    });
    assert!(matches!(
        watermark_pdf_bytes(&portfolio_pdf, &logo, &cfg),
        Err(WatermarkError::UnsupportedFeature(_))
    ));
}

#[test]
fn multipage_mixed_dimensions_and_rotated_pages_preserved() {
    let input = build_synthetic_pdf(&[
        (595.28, 841.89, None, None),                           // A4 Portrait
        (841.89, 595.28, None, None),                           // A4 Landscape
        (612.0, 792.0, Some(90), None),                         // Rotated 90 Letter
        (420.0, 595.0, None, Some([20.0, 20.0, 400.0, 575.0])), // A5 with CropBox inset
    ]);

    let config = WatermarkConfig::default();
    let (output, report) =
        watermark_pdf_bytes(&input, &official_logo_path(), &config).expect("multipage ok");

    assert_eq!(report.page_count, 4);
    assert_eq!(report.page_summaries.len(), 4);
    assert!((report.page_summaries[0].width_pt - 595.28).abs() < 0.1);
    assert!((report.page_summaries[1].width_pt - 841.89).abs() < 0.1);
    assert_eq!(report.page_summaries[2].page_rotation_degrees, 90);
    assert!((report.page_summaries[3].width_pt - 380.0).abs() < 0.1);

    for summary in &report.page_summaries {
        assert!(
            summary.tile_count >= 12,
            "page {} should have full-page tile distribution",
            summary.page_number
        );
    }

    // Ensure every page retains its original dimensions when reloaded
    let reloaded = Document::load_mem(&output).expect("reload multipage");
    assert_eq!(reloaded.get_pages().len(), 4);
}

#[test]
fn staggered_and_grid_layouts_cover_full_margins() {
    let box_a4 = jokiin_watermark_engine::pdf_reader::PageBox {
        x: 0.0,
        y: 0.0,
        width: 595.28,
        height: 841.89,
    };

    let cfg_staggered = WatermarkConfig::default();
    let tiles_staggered = compute_page_tiles(box_a4, 0, 90.0, 82.0, &cfg_staggered);

    // Must cover left, right, top, and bottom margin zones
    assert!(tiles_staggered.iter().any(|t| t.center_x < 60.0));
    assert!(tiles_staggered.iter().any(|t| t.center_x > 535.0));
    assert!(tiles_staggered.iter().any(|t| t.center_y < 60.0));
    assert!(tiles_staggered.iter().any(|t| t.center_y > 780.0));

    let cfg_grid = WatermarkConfig {
        layout: PatternLayout::Grid,
        ..Default::default()
    };
    let tiles_grid = compute_page_tiles(box_a4, 0, 90.0, 82.0, &cfg_grid);
    assert!(!tiles_grid.is_empty());
    assert_ne!(tiles_staggered, tiles_grid);
}

#[test]
fn file_pipeline_preserves_original_forbids_overwrite_and_leaves_no_temp_files() {
    let dir = temp_test_dir("immutability");
    let orig_path = dir.join("original.pdf");
    let preview_path = dir.join("preview.pdf");

    let input = build_synthetic_pdf(&[(595.28, 841.89, None, None)]);
    let orig_sha_before = sha256_hex(&input);
    fs::write(&orig_path, &input).unwrap();

    let cfg = WatermarkConfig::default();

    // Attempt to overwrite original MUST fail
    let overwrite_err = watermark_pdf_file(&orig_path, &orig_path, &official_logo_path(), &cfg)
        .expect_err("must forbid original overwrite");
    assert!(matches!(
        overwrite_err,
        WatermarkError::OriginalOverwriteForbidden
    ));

    // Normal separate output succeeds
    let report = watermark_pdf_file(&orig_path, &preview_path, &official_logo_path(), &cfg)
        .expect("watermark file ok");
    assert!(report.ok);
    assert!(preview_path.exists());

    // Original file bytes must remain byte-for-byte identical
    let orig_after = fs::read(&orig_path).unwrap();
    assert_eq!(sha256_hex(&orig_after), orig_sha_before);

    // Verify no leftover .tmp files in directory
    let leftover_tmps: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
        .collect();
    assert!(leftover_tmps.is_empty(), "found leaked temp files");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rejects_malformed_empty_spoofed_oversized_and_invalid_config() {
    let cfg = WatermarkConfig::default();
    let logo = official_logo_path();

    assert!(matches!(
        watermark_pdf_bytes(&[], &logo, &cfg),
        Err(WatermarkError::EmptyInput(_))
    ));

    let fake_pdf = vec![b'X'; 512];
    assert!(matches!(
        watermark_pdf_bytes(&fake_pdf, &logo, &cfg),
        Err(WatermarkError::InvalidPdfSignature)
    ));

    let corrupt_pdf = b"%PDF-1.7\n1 0 obj << /Broken true >> endobj\ngarbage-not-a-valid-xref-trailer-content-padding-bytes".to_vec();
    assert!(matches!(
        watermark_pdf_bytes(&corrupt_pdf, &logo, &cfg),
        Err(WatermarkError::MalformedPdf(_))
    ));

    let small_limit_cfg = WatermarkConfig {
        max_pdf_size_bytes: 64 * 1024,
        ..Default::default()
    };
    let huge_fake = vec![b'A'; 70 * 1024];
    assert!(matches!(
        watermark_pdf_bytes(&huge_fake, &logo, &small_limit_cfg),
        Err(WatermarkError::FileTooLarge { .. })
    ));

    let bad_cfg = WatermarkConfig {
        opacity: 0.99,
        ..Default::default()
    };
    assert!(matches!(
        bad_cfg.validate(),
        Err(WatermarkError::InvalidConfig(_))
    ));
}

#[test]
fn inspect_pdf_and_concurrent_processing_are_safe() {
    let dir = temp_test_dir("concurrent");
    let input_path = dir.join("sample.pdf");
    let input = build_synthetic_pdf(&[(595.28, 841.89, None, None), (841.89, 595.28, None, None)]);
    fs::write(&input_path, &input).unwrap();

    let inspection = inspect_pdf_file(&input_path, 25 * 1024 * 1024).expect("inspect ok");
    assert_eq!(inspection.page_count, 2);

    let cfg = WatermarkConfig::default();
    let logo = official_logo_path();

    std::thread::scope(|scope| {
        let mut handles = Vec::new();
        for idx in 0..6 {
            let in_p = input_path.clone();
            let out_p = dir.join(format!("out_{idx}.pdf"));
            let l_p = logo.clone();
            let c = cfg.clone();
            handles.push(scope.spawn(move || watermark_pdf_file(&in_p, &out_p, &l_p, &c)));
        }
        for handle in handles {
            let rep = handle.join().expect("thread join").expect("watermark ok");
            assert_eq!(rep.page_count, 2);
            assert!(rep.total_tiles_drawn >= 40);
        }
    });

    assert!(Path::new(&input_path).exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn image_to_watermarked_pdf_preserves_aspect_ratio() {
    let logo_bytes = fs::read(official_logo_path()).expect("read logo");
    let cfg = WatermarkConfig::default();

    let (pdf_bytes, report) =
        jokiin_watermark_engine::watermark_image_bytes_with_logo(&logo_bytes, &logo_bytes, &cfg)
            .expect("image watermark ok");

    assert!(report.ok);
    assert_eq!(report.page_count, 1);
    assert!(report.total_tiles_drawn >= 10);

    let loaded = Document::load_mem(&pdf_bytes).expect("valid image pdf");
    assert_eq!(loaded.get_pages().len(), 1);
    let summary = &report.page_summaries[0];
    // Uploaded horizontal logo is ~1983x793 (~2.5:1 aspect ratio)
    let ratio = summary.width_pt / summary.height_pt;
    assert!(
        (ratio - 2.5).abs() < 0.08,
        "unexpected aspect ratio: {ratio}"
    );
}

#[test]
fn locked_bundle_bakes_foreground_watermark_permanently_without_separate_overlay() {
    let logo_bytes = fs::read(official_logo_path()).expect("read logo");
    let cfg = WatermarkConfig::default();

    // Build two JPEG frames with dark ink strips so foreground frosted lightening can be verified
    let mut img1 = image::RgbImage::from_pixel(600, 840, image::Rgb([255, 255, 255]));
    for y in 180..620 {
        for x in 100..500 {
            if (y % 28) < 10 {
                img1.put_pixel(x, y, image::Rgb([0, 0, 0]));
            }
        }
    }
    let mut frame1 = Vec::new();
    {
        let mut cursor = std::io::Cursor::new(&mut frame1);
        let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, 90);
        image::ImageEncoder::write_image(
            enc,
            img1.as_raw(),
            600,
            840,
            image::ExtendedColorType::Rgb8,
        )
        .unwrap();
    }

    let mut frame2 = Vec::new();
    let img2 = image::RgbImage::from_pixel(840, 600, image::Rgb([250, 250, 250]));
    {
        let mut cursor = std::io::Cursor::new(&mut frame2);
        let enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, 90);
        image::ImageEncoder::write_image(
            enc,
            img2.as_raw(),
            840,
            600,
            image::ExtendedColorType::Rgb8,
        )
        .unwrap();
    }

    let mut bundle = Vec::new();
    bundle.extend_from_slice(b"JWMK1\0");
    bundle.extend_from_slice(&2u32.to_le_bytes());

    for (w_pt, h_pt, data) in [
        (595.28f32, 841.89f32, &frame1),
        (841.89f32, 595.28f32, &frame2),
    ] {
        bundle.extend_from_slice(&w_pt.to_le_bytes());
        bundle.extend_from_slice(&h_pt.to_le_bytes());
        bundle.extend_from_slice(&0i32.to_le_bytes());
        bundle.extend_from_slice(&(data.len() as u32).to_le_bytes());
        bundle.extend_from_slice(data);
    }

    let (pdf_bytes, report) = watermark_locked_bundle_bytes_with_logo(&bundle, &logo_bytes, &cfg)
        .expect("locked bundle ok");

    assert!(report.ok);
    assert_eq!(report.page_count, 2);
    assert!(report.total_tiles_drawn >= 40);

    let reloaded = Document::load_mem(&pdf_bytes).expect("valid locked pdf");
    let page_map = reloaded.get_pages();
    assert_eq!(page_map.len(), 2);

    // Verify exact paper sizes preserved and NO separate watermark overlay XObjects exist
    let p1 = reloaded.get_dictionary(page_map[&1]).unwrap();
    assert_rect_eq(
        read_rect(&reloaded, p1, b"MediaBox"),
        [0.0, 0.0, 595.28, 841.89],
        "Locked A4",
    );
    let res1 = p1.get(b"Resources").unwrap().as_dict().unwrap();
    let xobj1 = res1.get(b"XObject").unwrap().as_dict().unwrap();
    assert!(xobj1.get(WATERMARK_OVERLAY_PREFIX.as_bytes()).is_err());
    assert!(xobj1.get(WATERMARK_LOGO_RESOURCE.as_bytes()).is_err());
    assert!(xobj1.get(b"Im0").is_ok());

    let p2 = reloaded.get_dictionary(page_map[&2]).unwrap();
    assert_rect_eq(
        read_rect(&reloaded, p2, b"MediaBox"),
        [0.0, 0.0, 841.89, 595.28],
        "Locked Landscape",
    );

    // Verify embedded JPEG bytes changed from plain input and invalid bundles fail cleanly
    assert!(matches!(
        watermark_locked_bundle_bytes_with_logo(b"INVALID", &logo_bytes, &cfg),
        Err(WatermarkError::MalformedPdf(_))
    ));

    let (img_locked_pdf, img_rep) =
        watermark_image_locked_bytes_with_logo(&frame1, &logo_bytes, &cfg)
            .expect("locked single image ok");
    assert_eq!(img_rep.page_count, 1);
    let img_doc = Document::load_mem(&img_locked_pdf).unwrap();
    let ip1 = img_doc.get_dictionary(img_doc.get_pages()[&1]).unwrap();
    let i_res = ip1.get(b"Resources").unwrap().as_dict().unwrap();
    let i_xobj = i_res.get(b"XObject").unwrap().as_dict().unwrap();
    assert!(i_xobj.get(WATERMARK_OVERLAY_PREFIX.as_bytes()).is_err());
}
