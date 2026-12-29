use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{EngineResult, WatermarkError};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PatternLayout {
    #[default]
    Staggered,
    Grid,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkColorConfig {
    #[serde(default = "default_color_mode")]
    pub mode: String,
    #[serde(default = "default_target_hex")]
    pub target_hex: String,
    #[serde(default = "default_contrast_boost")]
    pub contrast_boost: f32,
}

impl Default for WatermarkColorConfig {
    fn default() -> Self {
        Self {
            mode: default_color_mode(),
            target_hex: default_target_hex(),
            contrast_boost: default_contrast_boost(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatermarkConfig {
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default = "default_logo_asset_path")]
    pub logo_asset_path: String,
    #[serde(default = "default_pattern")]
    pub pattern: String,
    #[serde(default = "default_distribution")]
    pub distribution: String,
    #[serde(default)]
    pub layout: PatternLayout,
    #[serde(default = "default_rotation_degrees")]
    pub rotation_degrees: f32,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default)]
    pub color: WatermarkColorConfig,
    #[serde(default = "default_logo_width_pt")]
    pub logo_width_pt: f32,
    #[serde(default = "default_horizontal_spacing_pt")]
    pub horizontal_spacing_pt: f32,
    #[serde(default = "default_vertical_spacing_pt")]
    pub vertical_spacing_pt: f32,
    #[serde(default = "default_coverage")]
    pub coverage: String,
    #[serde(default = "default_max_pdf_size_bytes")]
    pub max_pdf_size_bytes: u64,
    #[serde(default = "default_processing_timeout_ms")]
    pub processing_timeout_ms: u64,
}

fn default_version() -> String {
    "1.0.0".to_string()
}
fn default_logo_asset_path() -> String {
    "assets/logo-jokiin-watermark.png".to_string()
}
fn default_pattern() -> String {
    "repeating-tiled".to_string()
}
fn default_distribution() -> String {
    "full-page".to_string()
}
fn default_rotation_degrees() -> f32 {
    35.0
}
fn default_opacity() -> f32 {
    0.30
}
fn default_color_mode() -> String {
    "light-gray-monochrome".to_string()
}
fn default_target_hex() -> String {
    "#B4BAB7".to_string()
}
fn default_contrast_boost() -> f32 {
    1.12
}
fn default_logo_width_pt() -> f32 {
    90.0
}
fn default_horizontal_spacing_pt() -> f32 {
    145.0
}
fn default_vertical_spacing_pt() -> f32 {
    125.0
}
fn default_coverage() -> String {
    "full-page".to_string()
}
fn default_max_pdf_size_bytes() -> u64 {
    25 * 1024 * 1024
}
fn default_processing_timeout_ms() -> u64 {
    30_000
}

impl Default for WatermarkConfig {
    fn default() -> Self {
        Self {
            version: default_version(),
            logo_asset_path: default_logo_asset_path(),
            pattern: default_pattern(),
            distribution: default_distribution(),
            layout: PatternLayout::Staggered,
            rotation_degrees: default_rotation_degrees(),
            opacity: default_opacity(),
            color: WatermarkColorConfig::default(),
            logo_width_pt: default_logo_width_pt(),
            horizontal_spacing_pt: default_horizontal_spacing_pt(),
            vertical_spacing_pt: default_vertical_spacing_pt(),
            coverage: default_coverage(),
            max_pdf_size_bytes: default_max_pdf_size_bytes(),
            processing_timeout_ms: default_processing_timeout_ms(),
        }
    }
}

impl WatermarkConfig {
    pub fn from_file(path: &Path) -> EngineResult<Self> {
        let raw = fs::read_to_string(path).map_err(|e| {
            WatermarkError::InvalidConfig(format!("Failed to read config file: {e}"))
        })?;
        let cfg: Self = serde_json::from_str(&raw).map_err(|e| {
            WatermarkError::InvalidConfig(format!("Failed to parse config JSON: {e}"))
        })?;
        cfg.validate()?;
        Ok(cfg)
    }

    pub fn validate(&self) -> EngineResult<()> {
        if !self.rotation_degrees.is_finite()
            || self.rotation_degrees < -180.0
            || self.rotation_degrees > 180.0
        {
            return Err(WatermarkError::InvalidConfig(
                "rotationDegrees must be between -180 and 180".to_string(),
            ));
        }
        if !self.opacity.is_finite() || self.opacity < 0.02 || self.opacity > 0.50 {
            return Err(WatermarkError::InvalidConfig(
                "opacity must be between 0.02 and 0.50".to_string(),
            ));
        }
        if !self.logo_width_pt.is_finite()
            || self.logo_width_pt < 20.0
            || self.logo_width_pt > 300.0
        {
            return Err(WatermarkError::InvalidConfig(
                "logoWidthPt must be between 20 and 300".to_string(),
            ));
        }
        if !self.horizontal_spacing_pt.is_finite()
            || self.horizontal_spacing_pt < 40.0
            || self.horizontal_spacing_pt > 500.0
        {
            return Err(WatermarkError::InvalidConfig(
                "horizontalSpacingPt must be between 40 and 500".to_string(),
            ));
        }
        if !self.vertical_spacing_pt.is_finite()
            || self.vertical_spacing_pt < 40.0
            || self.vertical_spacing_pt > 500.0
        {
            return Err(WatermarkError::InvalidConfig(
                "verticalSpacingPt must be between 40 and 500".to_string(),
            ));
        }
        if !self.color.contrast_boost.is_finite()
            || self.color.contrast_boost < 0.5
            || self.color.contrast_boost > 2.0
        {
            return Err(WatermarkError::InvalidConfig(
                "color.contrastBoost must be between 0.5 and 2.0".to_string(),
            ));
        }
        if !is_valid_hex_color(&self.color.target_hex) {
            return Err(WatermarkError::InvalidConfig(
                "color.targetHex must be a valid #RRGGBB hex string".to_string(),
            ));
        }
        if self.max_pdf_size_bytes < 64 * 1024 || self.max_pdf_size_bytes > 200 * 1024 * 1024 {
            return Err(WatermarkError::InvalidConfig(
                "maxPdfSizeBytes must be between 64 KB and 200 MB".to_string(),
            ));
        }
        Ok(())
    }

    pub fn fingerprint(&self, logo_sha256: &str) -> String {
        let canonical = format!(
            "v={}|logo={}|layout={:?}|rot={:.4}|op={:.4}|hex={}|cb={:.4}|w={:.4}|hx={:.4}|vy={:.4}",
            self.version,
            logo_sha256,
            self.layout,
            self.rotation_degrees,
            self.opacity,
            self.color.target_hex.to_uppercase(),
            self.color.contrast_boost,
            self.logo_width_pt,
            self.horizontal_spacing_pt,
            self.vertical_spacing_pt
        );
        let mut hasher = Sha256::new();
        hasher.update(canonical.as_bytes());
        hex_encode(&hasher.finalize())
    }
}

pub fn is_valid_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

pub fn hex_encode(bytes: &[u8]) -> String {
    const LUT: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(LUT[(b >> 4) as usize] as char);
        out.push(LUT[(b & 0x0f) as usize] as char);
    }
    out
}
