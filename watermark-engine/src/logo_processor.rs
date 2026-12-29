#[cfg(not(target_arch = "wasm32"))]
use std::fs;
use std::io::Write;
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;

use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::imageops::FilterType;
use image::{GenericImageView, RgbaImage};
use lopdf::{dictionary, Dictionary, Document, Object, Stream};
use sha2::{Digest, Sha256};

use crate::config::{hex_encode, WatermarkColorConfig};
use crate::error::{EngineResult, WatermarkError};

/// Preprocessed official JOKI.IN logo split into compact DeviceGray color + SMask alpha streams,
/// plus grayscale/alpha pixel buffers for direct pixel compositing in Locked mode.
#[derive(Debug, Clone)]
pub struct ProcessedLogo {
    pub width_px: u32,
    pub height_px: u32,
    pub aspect_ratio: f32,
    pub source_sha256: String,
    pub gray_pixels: Vec<u8>,
    pub alpha_pixels: Vec<u8>,
    pub compressed_gray_stream: Vec<u8>,
    pub compressed_smask_stream: Vec<u8>,
}

const DEFAULT_TARGET_WIDTH_PX: u32 = 480;
const MAX_IMAGE_PAGE_DIMENSION_PT: f32 = 1600.0;

#[cfg(not(target_arch = "wasm32"))]
pub fn load_and_process_logo(
    logo_path: &Path,
    color_config: &WatermarkColorConfig,
) -> EngineResult<ProcessedLogo> {
    let raw_bytes = fs::read(logo_path).map_err(|e| {
        WatermarkError::LogoAssetError(format!(
            "Unable to read official logo '{}': {e}",
            logo_path.display()
        ))
    })?;
    load_and_process_logo_bytes(&raw_bytes, color_config)
}

/// Processes official JOKI.IN logo bytes completely in memory (works on both Native & WASM32).
pub fn load_and_process_logo_bytes(
    raw_bytes: &[u8],
    color_config: &WatermarkColorConfig,
) -> EngineResult<ProcessedLogo> {
    if raw_bytes.is_empty() {
        return Err(WatermarkError::LogoAssetError(
            "Official logo byte buffer is empty".to_string(),
        ));
    }

    let mut hasher = Sha256::new();
    hasher.update(raw_bytes);
    let source_sha256 = hex_encode(&hasher.finalize());

    let decoded = image::load_from_memory(raw_bytes)
        .map_err(|e| WatermarkError::LogoAssetError(format!("Invalid PNG logo image: {e}")))?;

    let mut rgba = decoded.to_rgba8();

    // Detect if corners are opaque near-white matte (handles white-backed logos gracefully)
    if detect_opaque_white_corners(&rgba) {
        strip_white_matte(&mut rgba);
    }

    // Trim transparent margins so logoWidthPt matches visible symbol geometry accurately
    let cropped = trim_transparent_bounds(&rgba)?;
    let (crop_w, crop_h) = cropped.dimensions();
    if crop_w == 0 || crop_h == 0 {
        return Err(WatermarkError::LogoAssetError(
            "Official logo contains no visible foreground pixels".to_string(),
        ));
    }

    let target_w = DEFAULT_TARGET_WIDTH_PX;
    let target_h = ((crop_h as f64 / crop_w as f64) * target_w as f64)
        .round()
        .max(1.0) as u32;

    let resized = image::imageops::resize(&cropped, target_w, target_h, FilterType::Lanczos3);

    // Measure luminance span across foreground pixels so monochrome shading keeps crisp depth
    let mut min_lum = 255.0_f32;
    let mut max_lum = 0.0_f32;
    for px in resized.pixels() {
        if px[3] < 16 {
            continue;
        }
        let lum = rgb_luminance(px[0], px[1], px[2]);
        if lum < min_lum {
            min_lum = lum;
        }
        if lum > max_lum {
            max_lum = lum;
        }
    }
    let lum_span = (max_lum - min_lum).max(1.0);

    let target_mid = parse_hex_luminance(&color_config.target_hex)?;
    let half_spread = (34.0 * color_config.contrast_boost).clamp(18.0, 52.0);
    let dark_tone = (target_mid - half_spread).max(95.0);
    let light_tone = (target_mid + half_spread).min(228.0);

    let pixel_count = (target_w as usize) * (target_h as usize);
    let mut base_gray = Vec::with_capacity(pixel_count);
    let mut base_alpha = Vec::with_capacity(pixel_count);

    for px in resized.pixels() {
        let a = px[3];
        if a == 0 {
            base_gray.push(255);
            base_alpha.push(0);
            continue;
        }

        let lum = rgb_luminance(px[0], px[1], px[2]);
        let norm = ((lum - min_lum) / lum_span).clamp(0.0, 1.0);
        let mono_gray = (dark_tone + norm * (light_tone - dark_tone))
            .round()
            .clamp(0.0, 255.0) as u8;

        base_gray.push(mono_gray);
        base_alpha.push(a);
    }

    // Add a subtle white frosted rim around foreground strokes: invisible on white paper (255),
    // yet brightens underlying black ink right along stroke edges so the logo clearly sits in front.
    let w_usize = target_w as usize;
    let h_usize = target_h as usize;
    let mut gray_raw = base_gray.clone();
    let mut alpha_raw = base_alpha.clone();
    for y in 0..h_usize {
        for x in 0..w_usize {
            let idx = y * w_usize + x;
            if base_alpha[idx] >= 28 {
                continue;
            }
            let y0 = y.saturating_sub(2);
            let y1 = (y + 2).min(h_usize - 1);
            let x0 = x.saturating_sub(2);
            let x1 = (x + 2).min(w_usize - 1);
            let mut max_nb = 0u8;
            for ny in y0..=y1 {
                let row = ny * w_usize;
                for nx in x0..=x1 {
                    let a = base_alpha[row + nx];
                    if a > max_nb {
                        max_nb = a;
                    }
                }
            }
            if max_nb >= 72 {
                gray_raw[idx] = 252;
                let rim_alpha = ((f32::from(max_nb) * 0.45).round() as u16).min(130) as u8;
                if rim_alpha > alpha_raw[idx] {
                    alpha_raw[idx] = rim_alpha;
                }
            }
        }
    }

    let compressed_gray_stream = zlib_compress(&gray_raw)?;
    let compressed_smask_stream = zlib_compress(&alpha_raw)?;

    Ok(ProcessedLogo {
        width_px: target_w,
        height_px: target_h,
        aspect_ratio: target_h as f32 / target_w as f32,
        source_sha256,
        gray_pixels: gray_raw,
        alpha_pixels: alpha_raw,
        compressed_gray_stream,
        compressed_smask_stream,
    })
}

/// Converts a PNG/JPEG/WebP image into a valid 1-page PDF preserving its exact aspect ratio
/// without stretching or cropping (pure Rust, runs on both Native and WASM32).
pub fn encode_image_bytes_as_single_page_pdf(image_bytes: &[u8]) -> EngineResult<Vec<u8>> {
    if image_bytes.is_empty() {
        return Err(WatermarkError::EmptyInput(
            "Image bytes are empty".to_string(),
        ));
    }

    let decoded = image::load_from_memory(image_bytes)
        .map_err(|e| WatermarkError::MalformedPdf(format!("Unsupported or invalid image: {e}")))?;
    let rgba = decoded.to_rgba8();
    let (img_w, img_h) = rgba.dimensions();
    if img_w == 0 || img_h == 0 {
        return Err(WatermarkError::MalformedPdf(
            "Image has zero width or height".to_string(),
        ));
    }

    // Preserve natural proportions at 96 DPI (0.75 pt/px), clamping ultra-large canvases cleanly
    let mut page_w = (img_w as f32) * 0.75;
    let mut page_h = (img_h as f32) * 0.75;
    let max_dim = page_w.max(page_h);
    if max_dim > MAX_IMAGE_PAGE_DIMENSION_PT {
        let scale = MAX_IMAGE_PAGE_DIMENSION_PT / max_dim;
        page_w *= scale;
        page_h *= scale;
    }

    let has_alpha = rgba.pixels().any(|px| px[3] < 255);
    let pixel_count = (img_w as usize) * (img_h as usize);
    let mut rgb_raw = Vec::with_capacity(pixel_count * 3);
    let mut alpha_raw = if has_alpha {
        Vec::with_capacity(pixel_count)
    } else {
        Vec::new()
    };

    for px in rgba.pixels() {
        let a = px[3];
        if has_alpha {
            // Composite onto white for clean RGB channel fallback alongside SMask
            let af = f32::from(a) / 255.0;
            let r = (f32::from(px[0]) * af + 255.0 * (1.0 - af)).round() as u8;
            let g = (f32::from(px[1]) * af + 255.0 * (1.0 - af)).round() as u8;
            let b = (f32::from(px[2]) * af + 255.0 * (1.0 - af)).round() as u8;
            rgb_raw.push(r);
            rgb_raw.push(g);
            rgb_raw.push(b);
            alpha_raw.push(a);
        } else {
            rgb_raw.push(px[0]);
            rgb_raw.push(px[1]);
            rgb_raw.push(px[2]);
        }
    }

    let rgb_compressed = zlib_compress(&rgb_raw)?;

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();

    let mut img_dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Image",
        "Width" => i64::from(img_w),
        "Height" => i64::from(img_h),
        "ColorSpace" => "DeviceRGB",
        "BitsPerComponent" => 8,
        "Filter" => "FlateDecode",
    };

    if has_alpha {
        let smask_compressed = zlib_compress(&alpha_raw)?;
        let smask_id = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => i64::from(img_w),
                "Height" => i64::from(img_h),
                "ColorSpace" => "DeviceGray",
                "BitsPerComponent" => 8,
                "Filter" => "FlateDecode",
            },
            smask_compressed,
        ));
        img_dict.set("SMask", Object::Reference(smask_id));
    }

    let img_id = doc.add_object(Stream::new(img_dict, rgb_compressed));
    let content_ops = format!("q {page_w:.4} 0 0 {page_h:.4} 0 0 cm /Im0 Do Q\n");
    let content_id = doc.add_object(Stream::new(Dictionary::new(), content_ops.into_bytes()));

    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => Object::Reference(pages_id),
        "MediaBox" => vec![0.into(), 0.into(), page_w.into(), page_h.into()],
        "Resources" => dictionary! {
            "XObject" => dictionary! {
                "Im0" => Object::Reference(img_id),
            },
        },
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

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    });
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut pdf_bytes = Vec::new();
    doc.save_to(&mut pdf_bytes)
        .map_err(|e| WatermarkError::ExportFailed(format!("Failed to build image PDF: {e}")))?;
    Ok(pdf_bytes)
}

fn rgb_luminance(r: u8, g: u8, b: u8) -> f32 {
    0.299 * f32::from(r) + 0.587 * f32::from(g) + 0.114 * f32::from(b)
}

fn parse_hex_luminance(hex: &str) -> EngineResult<f32> {
    let trimmed = hex.trim_start_matches('#');
    if trimmed.len() != 6 {
        return Err(WatermarkError::InvalidConfig(format!(
            "Invalid hex color: {hex}"
        )));
    }
    let r = u8::from_str_radix(&trimmed[0..2], 16)
        .map_err(|_| WatermarkError::InvalidConfig(format!("Invalid hex color: {hex}")))?;
    let g = u8::from_str_radix(&trimmed[2..4], 16)
        .map_err(|_| WatermarkError::InvalidConfig(format!("Invalid hex color: {hex}")))?;
    let b = u8::from_str_radix(&trimmed[4..6], 16)
        .map_err(|_| WatermarkError::InvalidConfig(format!("Invalid hex color: {hex}")))?;
    Ok(rgb_luminance(r, g, b))
}

fn detect_opaque_white_corners(img: &RgbaImage) -> bool {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return false;
    }
    let corners = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)];
    corners.iter().all(|&(x, y)| {
        let p = img.get_pixel(x, y);
        p[3] > 240 && p[0] > 245 && p[1] > 245 && p[2] > 245
    })
}

fn strip_white_matte(img: &mut RgbaImage) {
    for px in img.pixels_mut() {
        let whiteness = px[0].min(px[1]).min(px[2]);
        if whiteness > 246 {
            px[3] = 0;
        } else if whiteness > 225 {
            let factor = f32::from(246 - whiteness) / 21.0;
            px[3] = (f32::from(px[3]) * factor).round().clamp(0.0, 255.0) as u8;
        }
    }
}

fn trim_transparent_bounds(img: &RgbaImage) -> EngineResult<RgbaImage> {
    let (w, h) = img.dimensions();
    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0_u32;
    let mut max_y = 0_u32;
    let mut found = false;

    for y in 0..h {
        for x in 0..w {
            if img.get_pixel(x, y)[3] > 12 {
                found = true;
                if x < min_x {
                    min_x = x;
                }
                if y < min_y {
                    min_y = y;
                }
                if x > max_x {
                    max_x = x;
                }
                if y > max_y {
                    max_y = y;
                }
            }
        }
    }

    if !found {
        return Err(WatermarkError::LogoAssetError(
            "Logo image appears completely transparent".to_string(),
        ));
    }

    let crop_w = max_x - min_x + 1;
    let crop_h = max_y - min_y + 1;
    Ok(img.view(min_x, min_y, crop_w, crop_h).to_image())
}

pub fn zlib_compress(raw: &[u8]) -> EngineResult<Vec<u8>> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(raw)?;
    Ok(encoder.finish()?)
}
