use std::collections::HashMap;
use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, GenericImageView, ImageEncoder, RgbImage, RgbaImage};
use lopdf::{dictionary, Dictionary, Document, Object, Stream};
use serde::Serialize;

use crate::config::WatermarkConfig;
use crate::error::{EngineResult, WatermarkError};
use crate::logo_processor::ProcessedLogo;
use crate::page_processor::PageWatermarkSummary;
use crate::pdf_reader::PageBox;
use crate::watermark_renderer::{compute_page_tiles, TilePlacement};

const BUNDLE_MAGIC: &[u8; 6] = b"JWMK1\0";
const MAX_BUNDLE_PAGES: usize = 500;
const LOCKED_JPEG_QUALITY: u8 = 88;
const MAX_IMAGE_PAGE_DIMENSION_PT: f32 = 1600.0;

#[derive(Debug)]
pub struct LockedPageInput<'a> {
    pub width_pt: f32,
    pub height_pt: f32,
    pub rotation_degrees: i32,
    pub image_bytes: &'a [u8],
}

struct RenderedLockedPage {
    page_number: u32,
    width_pt: f32,
    height_pt: f32,
    rotation_degrees: i32,
    width_px: u32,
    height_px: u32,
    tile_count: usize,
    jpeg_bytes: Vec<u8>,
}

#[derive(Debug, Clone)]
struct RotatedLogoSprite {
    width: u32,
    height: u32,
    // Premultiplied-ready or straight (gray, alpha) pairs stored flat for fast inner-loop compositing
    gray: Vec<u8>,
    alpha: Vec<u8>,
}

#[derive(Debug, Clone, Hash, PartialEq, Eq)]
struct SpriteKey {
    w_px: u32,
    h_px: u32,
    angle_millideg: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedPdfBuildOutput {
    pub pdf_bytes: Vec<u8>,
    pub page_summaries: Vec<PageWatermarkSummary>,
    pub total_tiles_drawn: usize,
}

pub fn parse_locked_bundle(bytes: &[u8]) -> EngineResult<Vec<LockedPageInput<'_>>> {
    if bytes.len() < 10 || &bytes[0..6] != BUNDLE_MAGIC {
        return Err(WatermarkError::MalformedPdf(
            "Invalid locked page bundle header".to_string(),
        ));
    }
    let page_count = u32::from_le_bytes([bytes[6], bytes[7], bytes[8], bytes[9]]) as usize;
    if page_count == 0 || page_count > MAX_BUNDLE_PAGES {
        return Err(WatermarkError::MalformedPdf(format!(
            "Unsupported locked bundle page count: {page_count}"
        )));
    }

    let mut offset = 10usize;
    let mut pages = Vec::with_capacity(page_count);
    for idx in 0..page_count {
        if offset + 16 > bytes.len() {
            return Err(WatermarkError::MalformedPdf(format!(
                "Truncated page header at index {idx}"
            )));
        }
        let width_pt = f32::from_le_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]);
        let height_pt = f32::from_le_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]);
        let rotation_degrees = i32::from_le_bytes([
            bytes[offset + 8],
            bytes[offset + 9],
            bytes[offset + 10],
            bytes[offset + 11],
        ]);
        let img_len = u32::from_le_bytes([
            bytes[offset + 12],
            bytes[offset + 13],
            bytes[offset + 14],
            bytes[offset + 15],
        ]) as usize;
        offset += 16;

        if !width_pt.is_finite() || !height_pt.is_finite() || width_pt <= 1.0 || height_pt <= 1.0 {
            return Err(WatermarkError::MalformedPdf(format!(
                "Invalid page dimensions on page {}",
                idx + 1
            )));
        }
        if img_len == 0 || offset + img_len > bytes.len() {
            return Err(WatermarkError::MalformedPdf(format!(
                "Truncated image frame on page {}",
                idx + 1
            )));
        }

        pages.push(LockedPageInput {
            width_pt,
            height_pt,
            rotation_degrees,
            image_bytes: &bytes[offset..offset + img_len],
        });
        offset += img_len;
    }

    Ok(pages)
}

/// Builds a rotated monochrome `(gray, alpha)` sprite once per `(w_px, h_px, angle)`.
/// Coordinates strictly match PDF's counter-clockwise `+rotation_degrees` (`35°` goes bottom-left -> top-right).
fn build_rotated_sprite(
    logo: &ProcessedLogo,
    target_w_px: u32,
    target_h_px: u32,
    rotation_degrees: f32,
) -> RotatedLogoSprite {
    let w_px = target_w_px.max(4) as f32;
    let h_px = target_h_px.max(4) as f32;

    let rad = rotation_degrees.to_radians();
    let cos = rad.cos();
    let sin = rad.sin();

    let out_w = (w_px * cos.abs() + h_px * sin.abs()).ceil().max(4.0) as u32 + 2;
    let out_h = (w_px * sin.abs() + h_px * cos.abs()).ceil().max(4.0) as u32 + 2;
    let half_out_w = (out_w as f32) * 0.5;
    let half_out_h = (out_h as f32) * 0.5;

    let src_w = logo.width_px as f32;
    let src_h = logo.height_px as f32;
    let src_w_i = logo.width_px as i32;
    let src_h_i = logo.height_px as i32;

    let scale_x = src_w / w_px;
    let scale_y = src_h / h_px;
    let half_src_w = src_w * 0.5;
    let half_src_h = src_h * 0.5;

    let len = (out_w as usize) * (out_h as usize);
    let mut out_gray = vec![255u8; len];
    let mut out_alpha = vec![0u8; len];

    for py in 0..out_h {
        let dy = (py as f32 + 0.5) - half_out_h;
        let row_offset = (py as usize) * (out_w as usize);

        for px in 0..out_w {
            let dx = (px as f32 + 0.5) - half_out_w;

            // Map pixel offset relative to center into rotated sprite coordinates:
            // u =  dx * cos - dy * sin
            // v =  dx * sin + dy * cos
            let u = dx * cos - dy * sin;
            let v = dx * sin + dy * cos;

            let sx = u * scale_x + half_src_w - 0.5;
            let sy = v * scale_y + half_src_h - 0.5;

            if sx < -0.5 || sy < -0.5 || sx > (src_w - 0.5) || sy > (src_h - 0.5) {
                continue;
            }

            let x0 = sx.floor() as i32;
            let y0 = sy.floor() as i32;
            let fx = sx - (x0 as f32);
            let fy = sy - (y0 as f32);

            let mut acc_alpha = 0.0f32;
            let mut acc_gray_w = 0.0f32;

            for ky in 0..=1 {
                let yy = y0 + ky;
                if yy < 0 || yy >= src_h_i {
                    continue;
                }
                let wy = if ky == 0 { 1.0 - fy } else { fy };
                let s_row = (yy as usize) * (logo.width_px as usize);

                for kx in 0..=1 {
                    let xx = x0 + kx;
                    if xx < 0 || xx >= src_w_i {
                        continue;
                    }
                    let wx = if kx == 0 { 1.0 - fx } else { fx };
                    let w = wx * wy;
                    let idx = s_row + (xx as usize);
                    let a = f32::from(logo.alpha_pixels[idx]);
                    if a > 0.0 {
                        let wa = w * a;
                        acc_alpha += wa;
                        acc_gray_w += wa * f32::from(logo.gray_pixels[idx]);
                    }
                }
            }

            if acc_alpha > 0.5 {
                let idx = row_offset + (px as usize);
                out_alpha[idx] = acc_alpha.round().clamp(0.0, 255.0) as u8;
                out_gray[idx] = (acc_gray_w / acc_alpha).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    RotatedLogoSprite {
        width: out_w,
        height: out_h,
        gray: out_gray,
        alpha: out_alpha,
    }
}

fn flatten_to_white_rgb(decoded: DynamicImage) -> RgbImage {
    match decoded {
        DynamicImage::ImageRgb8(rgb) => rgb,
        other => {
            let rgba: RgbaImage = other.to_rgba8();
            let (w, h) = rgba.dimensions();
            let mut rgb = RgbImage::new(w, h);
            for (dst, src) in rgb.pixels_mut().zip(rgba.pixels()) {
                let a = src[3];
                if a == 255 {
                    dst.0 = [src[0], src[1], src[2]];
                } else if a == 0 {
                    dst.0 = [255, 255, 255];
                } else {
                    let af = f32::from(a) / 255.0;
                    let inv = 255.0 * (1.0 - af);
                    dst.0 = [
                        (f32::from(src[0]) * af + inv).round() as u8,
                        (f32::from(src[1]) * af + inv).round() as u8,
                        (f32::from(src[2]) * af + inv).round() as u8,
                    ];
                }
            }
            rgb
        }
    }
}

fn composite_tiles_onto_rgb(
    canvas: &mut RgbImage,
    page_box: PageBox,
    tiles: &[TilePlacement],
    logo: &ProcessedLogo,
    opacity: f32,
    sprite_cache: &mut HashMap<SpriteKey, RotatedLogoSprite>,
) {
    let (img_w, img_h) = canvas.dimensions();
    if img_w == 0 || img_h == 0 || page_box.width <= 0.0 || page_box.height <= 0.0 {
        return;
    }

    let scale_x = (img_w as f32) / page_box.width;
    let scale_y = (img_h as f32) / page_box.height;
    let global_opacity = opacity.clamp(0.02, 0.50);
    let img_w_i = img_w as i32;
    let img_h_i = img_h as i32;
    let buf = canvas.as_mut();

    for tile in tiles {
        let w_px = (tile.width * scale_x).round().max(4.0) as u32;
        let h_px = (tile.height * scale_y).round().max(4.0) as u32;
        let angle_millideg = (tile.rotation_degrees * 1000.0).round() as i32;

        let key = SpriteKey {
            w_px,
            h_px,
            angle_millideg,
        };
        let sprite = sprite_cache
            .entry(key)
            .or_insert_with(|| build_rotated_sprite(logo, w_px, h_px, tile.rotation_degrees));

        let center_px_x = (tile.center_x - page_box.x) * scale_x;
        let center_px_y = (page_box.y + page_box.height - tile.center_y) * scale_y;

        let top_left_x = (center_px_x - (sprite.width as f32) * 0.5).round() as i32;
        let top_left_y = (center_px_y - (sprite.height as f32) * 0.5).round() as i32;

        let dst_x0 = top_left_x.max(0);
        let dst_y0 = top_left_y.max(0);
        let dst_x1 = (top_left_x + sprite.width as i32).min(img_w_i);
        let dst_y1 = (top_left_y + sprite.height as i32).min(img_h_i);

        if dst_x0 >= dst_x1 || dst_y0 >= dst_y1 {
            continue;
        }

        let sp_w = sprite.width as usize;
        let stride = (img_w as usize) * 3;

        for dy in dst_y0..dst_y1 {
            let sy = (dy - top_left_y) as usize;
            let sp_row = sy * sp_w;
            let dst_row = (dy as usize) * stride;

            for dx in dst_x0..dst_x1 {
                let sx = (dx - top_left_x) as usize;
                let sp_idx = sp_row + sx;
                let sa = sprite.alpha[sp_idx];
                if sa == 0 {
                    continue;
                }

                let eff_alpha = (f32::from(sa) / 255.0) * global_opacity;
                let inv_alpha = 1.0 - eff_alpha;
                let wm = f32::from(sprite.gray[sp_idx]) * eff_alpha;

                let off = dst_row + (dx as usize) * 3;
                // Slightly boost contrast of frosted veil over very dark text strokes
                let bg_r = f32::from(buf[off]);
                let bg_g = f32::from(buf[off + 1]);
                let bg_b = f32::from(buf[off + 2]);
                let luma = 0.299 * bg_r + 0.587 * bg_g + 0.114 * bg_b;

                let (wm_val, inv) = if luma < 85.0 {
                    // Gently lift dark letter pixels so watermark is unmistakably in front of text
                    let lifted_alpha = (eff_alpha * 1.18).min(0.62);
                    let lifted_gray = (f32::from(sprite.gray[sp_idx]) + 28.0).min(248.0);
                    (lifted_gray * lifted_alpha, 1.0 - lifted_alpha)
                } else {
                    (wm, inv_alpha)
                };

                buf[off] = (bg_r * inv + wm_val).round().clamp(0.0, 255.0) as u8;
                buf[off + 1] = (bg_g * inv + wm_val).round().clamp(0.0, 255.0) as u8;
                buf[off + 2] = (bg_b * inv + wm_val).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
}

fn encode_rgb_as_jpeg(rgb: &RgbImage) -> EngineResult<Vec<u8>> {
    let (img_w, img_h) = rgb.dimensions();
    let mut jpg_bytes = Vec::with_capacity((img_w as usize * img_h as usize) / 10);
    let mut cursor = Cursor::new(&mut jpg_bytes);
    let encoder = JpegEncoder::new_with_quality(&mut cursor, LOCKED_JPEG_QUALITY);
    encoder
        .write_image(rgb.as_raw(), img_w, img_h, image::ExtendedColorType::Rgb8)
        .map_err(|e| WatermarkError::ExportFailed(format!("JPEG encode failed: {e}")))?;
    Ok(jpg_bytes)
}

fn process_single_locked_page(
    page_number: u32,
    input: &LockedPageInput<'_>,
    logo: &ProcessedLogo,
    config: &WatermarkConfig,
    sprite_cache: &mut HashMap<SpriteKey, RotatedLogoSprite>,
) -> EngineResult<RenderedLockedPage> {
    let decoded = image::load_from_memory(input.image_bytes).map_err(|e| {
        WatermarkError::MalformedPdf(format!("Invalid page {page_number} image frame: {e}"))
    })?;
    let (img_w, img_h) = decoded.dimensions();
    if img_w == 0 || img_h == 0 {
        return Err(WatermarkError::MalformedPdf(format!(
            "Page {page_number} image frame has zero dimensions"
        )));
    }

    let mut rgb = flatten_to_white_rgb(decoded);
    let page_box = PageBox {
        x: 0.0,
        y: 0.0,
        width: input.width_pt,
        height: input.height_pt,
    };
    let logo_width_pt = config.logo_width_pt;
    let logo_height_pt = logo_width_pt * logo.aspect_ratio;
    let tiles = compute_page_tiles(
        page_box,
        input.rotation_degrees,
        logo_width_pt,
        logo_height_pt,
        config,
    );

    composite_tiles_onto_rgb(
        &mut rgb,
        page_box,
        &tiles,
        logo,
        config.opacity,
        sprite_cache,
    );

    let jpeg_bytes = encode_rgb_as_jpeg(&rgb)?;

    Ok(RenderedLockedPage {
        page_number,
        width_pt: input.width_pt,
        height_pt: input.height_pt,
        rotation_degrees: input.rotation_degrees,
        width_px: img_w,
        height_px: img_h,
        tile_count: tiles.len(),
        jpeg_bytes,
    })
}

fn assemble_locked_pdf(pages: Vec<RenderedLockedPage>) -> EngineResult<LockedPdfBuildOutput> {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut kids = Vec::with_capacity(pages.len());
    let mut summaries = Vec::with_capacity(pages.len());
    let mut total_tiles_drawn = 0usize;

    for p in pages {
        total_tiles_drawn += p.tile_count;
        summaries.push(PageWatermarkSummary {
            page_number: p.page_number,
            width_pt: p.width_pt,
            height_pt: p.height_pt,
            page_rotation_degrees: p.rotation_degrees,
            tile_count: p.tile_count,
        });

        let img_dict = dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => i64::from(p.width_px),
            "Height" => i64::from(p.height_px),
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
            "Filter" => "DCTDecode",
        };
        let img_id = doc.add_object(Stream::new(img_dict, p.jpeg_bytes));

        let ops = format!(
            "q {:.4} 0 0 {:.4} 0 0 cm /Im0 Do Q\n",
            p.width_pt, p.height_pt
        );
        let content_id = doc.add_object(Stream::new(Dictionary::new(), ops.into_bytes()));

        let mut page_dict = dictionary! {
            "Type" => "Page",
            "Parent" => Object::Reference(pages_id),
            "MediaBox" => vec![0.into(), 0.into(), p.width_pt.into(), p.height_pt.into()],
            "Resources" => dictionary! {
                "XObject" => dictionary! {
                    "Im0" => Object::Reference(img_id),
                },
            },
            "Contents" => Object::Reference(content_id),
        };
        if p.rotation_degrees != 0 {
            page_dict.set("Rotate", Object::Integer(i64::from(p.rotation_degrees)));
        }

        let page_id = doc.add_object(Object::Dictionary(page_dict));
        kids.push(Object::Reference(page_id));
    }

    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => Object::Array(kids),
            "Count" => summaries.len() as i64,
        }),
    );

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => Object::Reference(pages_id),
    });
    doc.trailer.set("Root", Object::Reference(catalog_id));

    let mut pdf_bytes = Vec::new();
    doc.save_to(&mut pdf_bytes)
        .map_err(|e| WatermarkError::ExportFailed(format!("Failed to export locked PDF: {e}")))?;

    Ok(LockedPdfBuildOutput {
        pdf_bytes,
        page_summaries: summaries,
        total_tiles_drawn,
    })
}

/// Composites the distributed foreground watermark directly into every page image inside Rust
/// (anti-PDF-editor, anti-Word conversion, anti-copy) while keeping exact per-page paper sizes.
pub fn build_locked_pdf_from_pages(
    pages: &[LockedPageInput<'_>],
    logo: &ProcessedLogo,
    config: &WatermarkConfig,
) -> EngineResult<LockedPdfBuildOutput> {
    if pages.is_empty() {
        return Err(WatermarkError::EmptyPdf);
    }

    #[cfg(not(target_arch = "wasm32"))]
    let rendered_pages = {
        let worker_count = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(2)
            .clamp(1, 8)
            .min(pages.len());

        if worker_count <= 1 || pages.len() <= 2 {
            let mut cache = HashMap::new();
            let mut out = Vec::with_capacity(pages.len());
            for (idx, p) in pages.iter().enumerate() {
                out.push(process_single_locked_page(
                    (idx + 1) as u32,
                    p,
                    logo,
                    config,
                    &mut cache,
                )?);
            }
            out
        } else {
            let indexed: Vec<(usize, &LockedPageInput<'_>)> = pages.iter().enumerate().collect();
            let chunk_size = indexed.len().div_ceil(worker_count);
            let mut chunk_results: Vec<EngineResult<Vec<RenderedLockedPage>>> = Vec::new();

            std::thread::scope(|scope| {
                let mut handles = Vec::new();
                for chunk in indexed.chunks(chunk_size) {
                    handles.push(scope.spawn(move || {
                        let mut cache = HashMap::new();
                        let mut local_out = Vec::with_capacity(chunk.len());
                        for &(idx, page_in) in chunk {
                            local_out.push(process_single_locked_page(
                                (idx + 1) as u32,
                                page_in,
                                logo,
                                config,
                                &mut cache,
                            )?);
                        }
                        Ok(local_out)
                    }));
                }
                for h in handles {
                    chunk_results.push(h.join().map_err(|_| {
                        WatermarkError::ExportFailed(
                            "Worker thread panicked during locked render".to_string(),
                        )
                    })?);
                }
                Ok::<(), WatermarkError>(())
            })?;

            let mut out = Vec::with_capacity(pages.len());
            for res in chunk_results {
                out.extend(res?);
            }
            out
        }
    };

    #[cfg(target_arch = "wasm32")]
    let rendered_pages = {
        let mut cache = HashMap::new();
        let mut out = Vec::with_capacity(pages.len());
        for (idx, p) in pages.iter().enumerate() {
            out.push(process_single_locked_page(
                (idx + 1) as u32,
                p,
                logo,
                config,
                &mut cache,
            )?);
        }
        out
    };

    assemble_locked_pdf(rendered_pages)
}

/// Converts a single PNG/JPEG/WebP image into a locked watermarked 1-page PDF where the foreground
/// watermark is baked permanently into the image pixels inside Rust.
pub fn build_locked_pdf_from_single_image(
    image_bytes: &[u8],
    logo: &ProcessedLogo,
    config: &WatermarkConfig,
) -> EngineResult<LockedPdfBuildOutput> {
    if image_bytes.is_empty() {
        return Err(WatermarkError::EmptyInput(
            "Image bytes are empty".to_string(),
        ));
    }

    let decoded = image::load_from_memory(image_bytes)
        .map_err(|e| WatermarkError::MalformedPdf(format!("Unsupported or invalid image: {e}")))?;
    let (img_w, img_h) = decoded.dimensions();
    if img_w == 0 || img_h == 0 {
        return Err(WatermarkError::MalformedPdf(
            "Image has zero width or height".to_string(),
        ));
    }

    let mut width_pt = (img_w as f32) * 0.75;
    let mut height_pt = (img_h as f32) * 0.75;
    let max_dim = width_pt.max(height_pt);
    if max_dim > MAX_IMAGE_PAGE_DIMENSION_PT {
        let scale = MAX_IMAGE_PAGE_DIMENSION_PT / max_dim;
        width_pt *= scale;
        height_pt *= scale;
    }

    let mut rgb = flatten_to_white_rgb(decoded);
    let page_box = PageBox {
        x: 0.0,
        y: 0.0,
        width: width_pt,
        height: height_pt,
    };
    let logo_width_pt = config.logo_width_pt;
    let logo_height_pt = logo_width_pt * logo.aspect_ratio;
    let tiles = compute_page_tiles(page_box, 0, logo_width_pt, logo_height_pt, config);
    let mut cache = HashMap::new();

    composite_tiles_onto_rgb(&mut rgb, page_box, &tiles, logo, config.opacity, &mut cache);

    let jpeg_bytes = encode_rgb_as_jpeg(&rgb)?;

    assemble_locked_pdf(vec![RenderedLockedPage {
        page_number: 1,
        width_pt,
        height_pt,
        rotation_degrees: 0,
        width_px: img_w,
        height_px: img_h,
        tile_count: tiles.len(),
        jpeg_bytes,
    }])
}
