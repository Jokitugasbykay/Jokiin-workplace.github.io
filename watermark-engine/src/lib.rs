#![forbid(unsafe_code)]

pub mod config;
pub mod error;
pub mod locked_compositor;
pub mod logo_processor;
pub mod page_processor;
pub mod pdf_exporter;
pub mod pdf_reader;
pub mod watermark_renderer;

#[cfg(not(target_arch = "wasm32"))]
use std::fs::{self, File};
#[cfg(not(target_arch = "wasm32"))]
use std::io::Write;
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::config::WatermarkConfig;
use crate::error::EngineResult;
use crate::locked_compositor::{
    build_locked_pdf_from_pages, build_locked_pdf_from_single_image, parse_locked_bundle,
};
#[cfg(not(target_arch = "wasm32"))]
use crate::logo_processor::load_and_process_logo;
use crate::logo_processor::{encode_image_bytes_as_single_page_pdf, load_and_process_logo_bytes};
use crate::page_processor::{
    apply_watermark_to_page, embed_shared_watermark_assets, PageWatermarkSummary,
};
use crate::pdf_exporter::export_pdf_to_bytes;
#[cfg(not(target_arch = "wasm32"))]
use crate::pdf_exporter::{assert_distinct_paths, export_pdf_atomic};
use crate::pdf_reader::load_pdf_from_bytes;
#[cfg(not(target_arch = "wasm32"))]
use crate::pdf_reader::{load_pdf_from_path, PdfInspection};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkReport {
    pub ok: bool,
    pub page_count: usize,
    pub total_tiles_drawn: usize,
    pub input_sha256: String,
    pub output_sha256: String,
    pub output_bytes: u64,
    pub config_fingerprint: String,
    pub duration_ms: u128,
    pub page_summaries: Vec<PageWatermarkSummary>,
}

/// Validates and inspects a PDF document on disk without modifying it.
#[cfg(not(target_arch = "wasm32"))]
pub fn inspect_pdf_file(input_path: &Path, max_size_bytes: u64) -> EngineResult<PdfInspection> {
    let loaded = load_pdf_from_path(input_path, max_size_bytes)?;
    Ok(loaded.inspection)
}

/// Portable in-memory PDF watermarking (works identically on Native Rust and WASM32).
pub fn watermark_pdf_bytes_with_logo(
    input_pdf_bytes: &[u8],
    logo_png_bytes: &[u8],
    config: &WatermarkConfig,
) -> EngineResult<(Vec<u8>, WatermarkReport)> {
    #[cfg(not(target_arch = "wasm32"))]
    let started = Instant::now();
    config.validate()?;

    let mut loaded = load_pdf_from_bytes(input_pdf_bytes, config.max_pdf_size_bytes)?;
    let processed_logo = load_and_process_logo_bytes(logo_png_bytes, &config.color)?;
    let shared_assets =
        embed_shared_watermark_assets(&mut loaded.document, &processed_logo, config);

    let mut page_summaries = Vec::with_capacity(loaded.inspection.pages.len());
    let mut total_tiles_drawn = 0usize;

    for page in &loaded.inspection.pages {
        let summary = apply_watermark_to_page(&mut loaded.document, page, &shared_assets, config)?;
        total_tiles_drawn += summary.tile_count;
        page_summaries.push(summary);
    }

    let output_bytes_vec = export_pdf_to_bytes(&mut loaded.document)?;
    let mut hasher = Sha256::new();
    hasher.update(&output_bytes_vec);
    let output_sha256 = config::hex_encode(&hasher.finalize());

    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = started.elapsed().as_millis();
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0u128;

    let report = WatermarkReport {
        ok: true,
        page_count: page_summaries.len(),
        total_tiles_drawn,
        input_sha256: loaded.inspection.sha256,
        output_sha256,
        output_bytes: output_bytes_vec.len() as u64,
        config_fingerprint: config.fingerprint(&processed_logo.source_sha256),
        duration_ms,
        page_summaries,
    };

    Ok((output_bytes_vec, report))
}

/// Converts a PNG/JPEG/WebP image into a 1-page PDF and applies the distributed logo watermark.
/// Works identically on both Native Rust and WASM32.
pub fn watermark_image_bytes_with_logo(
    input_image_bytes: &[u8],
    logo_png_bytes: &[u8],
    config: &WatermarkConfig,
) -> EngineResult<(Vec<u8>, WatermarkReport)> {
    config.validate()?;
    let base_pdf = encode_image_bytes_as_single_page_pdf(input_image_bytes)?;
    watermark_pdf_bytes_with_logo(&base_pdf, logo_png_bytes, config)
}

/// Composites the foreground JOKI.IN watermark permanently into a `JWMK1` bundle of rendered
/// page frames and exports a locked anti-edit/anti-copy PDF (works on Native Rust & WASM32).
pub fn watermark_locked_bundle_bytes_with_logo(
    bundle_bytes: &[u8],
    logo_png_bytes: &[u8],
    config: &WatermarkConfig,
) -> EngineResult<(Vec<u8>, WatermarkReport)> {
    #[cfg(not(target_arch = "wasm32"))]
    let started = Instant::now();
    config.validate()?;

    let mut in_hasher = Sha256::new();
    in_hasher.update(bundle_bytes);
    let input_sha256 = config::hex_encode(&in_hasher.finalize());

    let pages = parse_locked_bundle(bundle_bytes)?;
    let processed_logo = load_and_process_logo_bytes(logo_png_bytes, &config.color)?;
    let built = build_locked_pdf_from_pages(&pages, &processed_logo, config)?;

    let mut out_hasher = Sha256::new();
    out_hasher.update(&built.pdf_bytes);
    let output_sha256 = config::hex_encode(&out_hasher.finalize());

    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = started.elapsed().as_millis();
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0u128;

    let report = WatermarkReport {
        ok: true,
        page_count: built.page_summaries.len(),
        total_tiles_drawn: built.total_tiles_drawn,
        input_sha256,
        output_sha256,
        output_bytes: built.pdf_bytes.len() as u64,
        config_fingerprint: config.fingerprint(&processed_logo.source_sha256),
        duration_ms,
        page_summaries: built.page_summaries,
    };
    Ok((built.pdf_bytes, report))
}

/// Converts a PNG/JPEG/WebP image into a locked 1-page PDF with watermark pixels permanently
/// composited inside Rust (zero separate watermark objects).
pub fn watermark_image_locked_bytes_with_logo(
    input_image_bytes: &[u8],
    logo_png_bytes: &[u8],
    config: &WatermarkConfig,
) -> EngineResult<(Vec<u8>, WatermarkReport)> {
    #[cfg(not(target_arch = "wasm32"))]
    let started = Instant::now();
    config.validate()?;

    let mut in_hasher = Sha256::new();
    in_hasher.update(input_image_bytes);
    let input_sha256 = config::hex_encode(&in_hasher.finalize());

    let processed_logo = load_and_process_logo_bytes(logo_png_bytes, &config.color)?;
    let built = build_locked_pdf_from_single_image(input_image_bytes, &processed_logo, config)?;

    let mut out_hasher = Sha256::new();
    out_hasher.update(&built.pdf_bytes);
    let output_sha256 = config::hex_encode(&out_hasher.finalize());

    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = started.elapsed().as_millis();
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0u128;

    let report = WatermarkReport {
        ok: true,
        page_count: built.page_summaries.len(),
        total_tiles_drawn: built.total_tiles_drawn,
        input_sha256,
        output_sha256,
        output_bytes: built.pdf_bytes.len() as u64,
        config_fingerprint: config.fingerprint(&processed_logo.source_sha256),
        duration_ms,
        page_summaries: built.page_summaries,
    };
    Ok((built.pdf_bytes, report))
}

/// Applies the JOKI.IN Distributed Repeating Logo Pattern completely in memory (native helper).
#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_pdf_bytes(
    input_pdf_bytes: &[u8],
    logo_path: &Path,
    config: &WatermarkConfig,
) -> EngineResult<(Vec<u8>, WatermarkReport)> {
    let logo_bytes = fs::read(logo_path).map_err(|e| {
        error::WatermarkError::LogoAssetError(format!(
            "Unable to read official logo '{}': {e}",
            logo_path.display()
        ))
    })?;
    watermark_pdf_bytes_with_logo(input_pdf_bytes, &logo_bytes, config)
}

/// Full file-to-file Rust PDF watermark pipeline.
#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_pdf_file(
    input_path: &Path,
    output_path: &Path,
    logo_path: &Path,
    config: &WatermarkConfig,
) -> EngineResult<WatermarkReport> {
    let started = Instant::now();
    config.validate()?;
    assert_distinct_paths(input_path, output_path)?;

    let mut loaded = load_pdf_from_path(input_path, config.max_pdf_size_bytes)?;
    let processed_logo = load_and_process_logo(logo_path, &config.color)?;
    let shared_assets =
        embed_shared_watermark_assets(&mut loaded.document, &processed_logo, config);

    let mut page_summaries = Vec::with_capacity(loaded.inspection.pages.len());
    let mut total_tiles_drawn = 0usize;

    for page in &loaded.inspection.pages {
        let summary = apply_watermark_to_page(&mut loaded.document, page, &shared_assets, config)?;
        total_tiles_drawn += summary.tile_count;
        page_summaries.push(summary);
    }

    let export_summary = export_pdf_atomic(&mut loaded.document, output_path)?;

    Ok(WatermarkReport {
        ok: true,
        page_count: page_summaries.len(),
        total_tiles_drawn,
        input_sha256: loaded.inspection.sha256,
        output_sha256: export_summary.output_sha256,
        output_bytes: export_summary.output_bytes,
        config_fingerprint: config.fingerprint(&processed_logo.source_sha256),
        duration_ms: started.elapsed().as_millis(),
        page_summaries,
    })
}

/// Full file-to-file Rust image -> watermarked PDF pipeline (PNG/JPEG/WebP).
#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_image_file(
    input_path: &Path,
    output_path: &Path,
    logo_path: &Path,
    config: &WatermarkConfig,
) -> EngineResult<WatermarkReport> {
    watermark_image_file_with_mode(input_path, output_path, logo_path, config, false)
}

/// Full file-to-file Rust image -> locked watermarked PDF pipeline.
#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_image_locked_file(
    input_path: &Path,
    output_path: &Path,
    logo_path: &Path,
    config: &WatermarkConfig,
) -> EngineResult<WatermarkReport> {
    watermark_image_file_with_mode(input_path, output_path, logo_path, config, true)
}

#[cfg(not(target_arch = "wasm32"))]
fn watermark_image_file_with_mode(
    input_path: &Path,
    output_path: &Path,
    logo_path: &Path,
    config: &WatermarkConfig,
    locked: bool,
) -> EngineResult<WatermarkReport> {
    config.validate()?;
    assert_distinct_paths(input_path, output_path)?;
    let img_bytes = fs::read(input_path)?;
    let logo_bytes = fs::read(logo_path).map_err(|e| {
        error::WatermarkError::LogoAssetError(format!(
            "Unable to read official logo '{}': {e}",
            logo_path.display()
        ))
    })?;
    let (pdf_bytes, report) = if locked {
        watermark_image_locked_bytes_with_logo(&img_bytes, &logo_bytes, config)?
    } else {
        watermark_image_bytes_with_logo(&img_bytes, &logo_bytes, config)?
    };
    write_atomic_bytes(output_path, &pdf_bytes)?;
    Ok(report)
}

/// Full file-to-file Rust `JWMK1` locked page bundle -> anti-edit PDF pipeline.
#[cfg(not(target_arch = "wasm32"))]
pub fn watermark_locked_bundle_file(
    bundle_path: &Path,
    output_path: &Path,
    logo_path: &Path,
    config: &WatermarkConfig,
) -> EngineResult<WatermarkReport> {
    config.validate()?;
    assert_distinct_paths(bundle_path, output_path)?;
    let bundle_bytes = fs::read(bundle_path)?;
    let logo_bytes = fs::read(logo_path).map_err(|e| {
        error::WatermarkError::LogoAssetError(format!(
            "Unable to read official logo '{}': {e}",
            logo_path.display()
        ))
    })?;
    let (pdf_bytes, report) =
        watermark_locked_bundle_bytes_with_logo(&bundle_bytes, &logo_bytes, config)?;
    write_atomic_bytes(output_path, &pdf_bytes)?;
    Ok(report)
}

#[cfg(not(target_arch = "wasm32"))]
fn write_atomic_bytes(output_path: &Path, pdf_bytes: &[u8]) -> EngineResult<()> {
    let parent = output_path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;
    let tmp_path = parent.join(format!(".wm-out-{}.tmp", uuid::Uuid::new_v4()));
    {
        let mut f = File::create(&tmp_path)?;
        f.write_all(pdf_bytes)?;
        f.flush()?;
    }
    if output_path.exists() {
        fs::remove_file(output_path)?;
    }
    if let Err(e) = fs::rename(&tmp_path, output_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(error::WatermarkError::Io(e));
    }
    Ok(())
}
