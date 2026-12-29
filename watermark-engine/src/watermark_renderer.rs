use std::fmt::Write as _;

use crate::config::{PatternLayout, WatermarkConfig};
use crate::error::EngineResult;
use crate::logo_processor::zlib_compress;
use crate::pdf_reader::PageBox;

pub const WATERMARK_LOGO_RESOURCE: &str = "JokiinWmLogo";
pub const WATERMARK_GS_RESOURCE: &str = "JokiinWmGs";
pub const WATERMARK_OVERLAY_PREFIX: &str = "JokiinWmOverlay";

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TilePlacement {
    pub center_x: f32,
    pub center_y: f32,
    pub width: f32,
    pub height: f32,
    pub rotation_degrees: f32,
    pub row: i32,
    pub col: i32,
}

fn normalize_angle(deg: f32) -> f32 {
    let mut m = deg % 360.0;
    if m < 0.0 {
        m += 360.0;
    }
    if m > 180.0 {
        m -= 360.0;
    }
    m
}

/// Computes the 6-element PDF `cm` affine transform matrix `[a, b, c, d, e, f]`
/// that maps the Image XObject unit square `[0,1]x[0,1]` to a rectangle of size `(w, h)`
/// centered at `(cx, cy)` and rotated counter-clockwise by `rotation_degrees`.
pub fn compute_pdf_image_matrix(
    cx: f32,
    cy: f32,
    w: f32,
    h: f32,
    rotation_degrees: f32,
) -> [f32; 6] {
    let rad = rotation_degrees.to_radians();
    let cos = rad.cos();
    let sin = rad.sin();

    let a = w * cos;
    let b = w * sin;
    let c = -h * sin;
    let d = h * cos;
    let e = cx - 0.5 * (w * cos - h * sin);
    let f = cy - 0.5 * (w * sin + h * cos);

    [a, b, c, d, e, f]
}

fn rotated_half_extents(w: f32, h: f32, rotation_degrees: f32) -> (f32, f32) {
    let rad = rotation_degrees.to_radians();
    let cos = rad.cos().abs();
    let sin = rad.sin().abs();
    let half_x = 0.5 * (w * cos + h * sin);
    let half_y = 0.5 * (w * sin + h * cos);
    (half_x, half_y)
}

/// Generates a full-page staggered (or grid) repeating diagonal logo lattice adapted
/// independently to the page's exact dimensions, rotation, and optional `/UserUnit` scale.
pub fn compute_page_tiles(
    page_box: PageBox,
    page_rotation_degrees: i32,
    logo_width_pt: f32,
    logo_height_pt: f32,
    config: &WatermarkConfig,
) -> Vec<TilePlacement> {
    compute_page_tiles_with_unit(
        page_box,
        page_rotation_degrees,
        1.0,
        logo_width_pt,
        logo_height_pt,
        config,
    )
}

pub fn compute_page_tiles_with_unit(
    page_box: PageBox,
    page_rotation_degrees: i32,
    user_unit: f32,
    logo_width_pt: f32,
    logo_height_pt: f32,
    config: &WatermarkConfig,
) -> Vec<TilePlacement> {
    if page_box.width <= 0.0 || page_box.height <= 0.0 {
        return Vec::new();
    }

    // Divide configured pt sizes by page /UserUnit (1.0 for standard PDFs) so physical
    // watermark dimensions remain consistent without ever altering the original page scale.
    let inv_unit = if user_unit.is_finite() && user_unit > 0.0 {
        1.0 / user_unit
    } else {
        1.0
    };
    let tile_w = logo_width_pt * inv_unit;
    let tile_h = logo_height_pt * inv_unit;
    let h_space = config.horizontal_spacing_pt * inv_unit;
    let v_space = config.vertical_spacing_pt * inv_unit;

    // PDF /Rotate is clockwise; adding page_rotation_degrees compensates so the viewer
    // displays the watermark consistently at +config.rotation_degrees.
    let effective_rotation =
        normalize_angle(config.rotation_degrees + page_rotation_degrees as f32);

    // For 90/270 rotated pages, swap X/Y lattice spacing in PDF user space so visual
    // horizontal and vertical spacing remain consistent on screen.
    let is_quarter_turn = (page_rotation_degrees.abs() % 180) == 90;
    let step_x = if is_quarter_turn { v_space } else { h_space };
    let step_y = if is_quarter_turn { h_space } else { v_space };

    let (half_x, half_y) = rotated_half_extents(tile_w, tile_h, effective_rotation);
    let bleed_x = half_x + step_x;
    let bleed_y = half_y + step_y;

    let min_x = page_box.x - bleed_x;
    let max_x = page_box.x + page_box.width + bleed_x;
    let min_y = page_box.y - bleed_y;
    let max_y = page_box.y + page_box.height + bleed_y;

    let center_x_origin = page_box.x + page_box.width * 0.5;
    let center_y_origin = page_box.y + page_box.height * 0.5;

    let min_row = ((min_y - center_y_origin) / step_y).floor() as i32;
    let max_row = ((max_y - center_y_origin) / step_y).ceil() as i32;
    let min_col = ((min_x - center_x_origin) / step_x).floor() as i32 - 1;
    let max_col = ((max_x - center_x_origin) / step_x).ceil() as i32 + 1;

    let mut tiles = Vec::new();

    for row in min_row..=max_row {
        let cy = center_y_origin + (row as f32) * step_y;
        let is_staggered_row =
            config.layout == PatternLayout::Staggered && (row.unsigned_abs() % 2 == 1);
        let shift_x = if is_staggered_row { step_x * 0.5 } else { 0.0 };

        for col in min_col..=max_col {
            let cx = center_x_origin + (col as f32) * step_x + shift_x;

            let overlaps_x =
                cx + half_x >= page_box.x && cx - half_x <= page_box.x + page_box.width;
            let overlaps_y =
                cy + half_y >= page_box.y && cy - half_y <= page_box.y + page_box.height;

            if !overlaps_x || !overlaps_y {
                continue;
            }

            tiles.push(TilePlacement {
                center_x: cx,
                center_y: cy,
                width: tile_w,
                height: tile_h,
                rotation_degrees: effective_rotation,
                row,
                col,
            });
        }
    }

    tiles
}

/// Builds the compressed PDF content stream for a self-contained Form XObject watermark overlay.
/// Strictly clips drawing inside the original page box and emits ONLY official JOKI.IN logo
/// XObject invocations under isolated `q ... Q` graphics states (zero text operators).
pub fn build_overlay_form_stream(
    page_box: PageBox,
    tiles: &[TilePlacement],
) -> EngineResult<Vec<u8>> {
    let mut ops = String::with_capacity(tiles.len() * 72 + 128);

    ops.push_str("q\n");
    let _ = writeln!(
        ops,
        "{:.4} {:.4} {:.4} {:.4} re W n",
        page_box.x, page_box.y, page_box.width, page_box.height
    );
    let _ = writeln!(ops, "/{} gs", WATERMARK_GS_RESOURCE);

    for tile in tiles {
        let [a, b, c, d, e, f] = compute_pdf_image_matrix(
            tile.center_x,
            tile.center_y,
            tile.width,
            tile.height,
            tile.rotation_degrees,
        );
        let _ = writeln!(
            ops,
            "q {:.4} {:.4} {:.4} {:.4} {:.4} {:.4} cm /{} Do Q",
            a, b, c, d, e, f, WATERMARK_LOGO_RESOURCE
        );
    }

    ops.push_str("Q\n");

    zlib_compress(ops.as_bytes())
}

/// Builds the minimal page-level overlay invocation stream appended after the untouched
/// original page content stream(s).
pub fn build_page_overlay_invocation(
    overlay_resource_name: &str,
    close_wrapped_original_state: bool,
) -> Vec<u8> {
    let mut ops = String::with_capacity(48);
    if close_wrapped_original_state {
        ops.push_str("Q\n");
    }
    let _ = writeln!(ops, "q /{} Do Q", overlay_resource_name);
    ops.into_bytes()
}
