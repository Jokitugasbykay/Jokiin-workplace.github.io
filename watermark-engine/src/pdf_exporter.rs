#[cfg(not(target_arch = "wasm32"))]
use std::fs::{self, File};
#[cfg(not(target_arch = "wasm32"))]
use std::io::BufWriter;
#[cfg(not(target_arch = "wasm32"))]
use std::path::{Path, PathBuf};

use lopdf::Document;
#[cfg(not(target_arch = "wasm32"))]
use sha2::{Digest, Sha256};
#[cfg(not(target_arch = "wasm32"))]
use uuid::Uuid;

#[cfg(not(target_arch = "wasm32"))]
use crate::config::hex_encode;
use crate::error::{EngineResult, WatermarkError};

#[cfg(not(target_arch = "wasm32"))]
pub struct ExportSummary {
    pub output_bytes: u64,
    pub output_sha256: String,
}

#[cfg(not(target_arch = "wasm32"))]
struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

#[cfg(not(target_arch = "wasm32"))]
impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed && self.path.exists() {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// Ensures input and output paths never point to the same file, preventing original overwrite.
#[cfg(not(target_arch = "wasm32"))]
pub fn assert_distinct_paths(input_path: &Path, output_path: &Path) -> EngineResult<()> {
    let canon_in = fs::canonicalize(input_path)?;
    if output_path.exists() {
        let canon_out = fs::canonicalize(output_path)?;
        if canon_in == canon_out {
            return Err(WatermarkError::OriginalOverwriteForbidden);
        }
    } else if let (Some(out_parent), Some(out_name)) =
        (output_path.parent(), output_path.file_name())
    {
        if out_parent.exists() {
            let candidate = fs::canonicalize(out_parent)?.join(out_name);
            if canon_in == candidate {
                return Err(WatermarkError::OriginalOverwriteForbidden);
            }
        }
    }
    Ok(())
}

/// Exports the processed PDF to memory bytes (available on both Native and WASM32).
pub fn export_pdf_to_bytes(doc: &mut Document) -> EngineResult<Vec<u8>> {
    let mut buffer = Vec::new();
    doc.save_to(&mut buffer)
        .map_err(|e| WatermarkError::ExportFailed(e.to_string()))?;
    Ok(buffer)
}

/// Atomically writes the watermarked PDF via a sibling temporary file with guaranteed cleanup.
#[cfg(not(target_arch = "wasm32"))]
pub fn export_pdf_atomic(doc: &mut Document, output_path: &Path) -> EngineResult<ExportSummary> {
    let parent = output_path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;

    let tmp_name = format!(".wm-export-{}.tmp", Uuid::new_v4());
    let tmp_path = parent.join(tmp_name);
    let mut guard = TempFileGuard::new(tmp_path.clone());

    let bytes = export_pdf_to_bytes(doc)?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let output_sha256 = hex_encode(&hasher.finalize());

    {
        let file = File::create(&tmp_path)?;
        let mut writer = BufWriter::new(file);
        std::io::Write::write_all(&mut writer, &bytes)?;
        std::io::Write::flush(&mut writer)?;
    }

    if output_path.exists() {
        fs::remove_file(output_path)?;
    }
    fs::rename(&tmp_path, output_path)?;
    guard.disarm();

    Ok(ExportSummary {
        output_bytes: bytes.len() as u64,
        output_sha256,
    })
}
