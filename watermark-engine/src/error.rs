use serde::Serialize;
use thiserror::Error;

/// Structured error domain for the JOKI.IN Rust PDF Watermark Engine.
#[derive(Debug, Error)]
pub enum WatermarkError {
    #[error("Empty PDF input: {0}")]
    EmptyInput(String),

    #[error("PDF exceeds maximum allowed size ({actual_bytes} > {max_bytes} bytes)")]
    FileTooLarge { actual_bytes: u64, max_bytes: u64 },

    #[error("Invalid PDF file signature: missing %PDF- header")]
    InvalidPdfSignature,

    #[error(
        "Encrypted PDF documents cannot be safely watermarked without compromising protection"
    )]
    EncryptedPdf,

    #[error("Digitally signed PDF detected ({0}). Watermarking would invalidate the original cryptographic signature; refusing to modify.")]
    DigitalSignaturePresent(String),

    #[error("Dynamic XFA form PDF detected. Non-destructive static overlay cannot safely preserve XFA form state; refusing to modify.")]
    UnsupportedXfaForm,

    #[error("Unsupported PDF structure cannot be preserved reliably: {0}")]
    UnsupportedFeature(String),

    #[error("Malformed or unreadable PDF document: {0}")]
    MalformedPdf(String),

    #[error("PDF document contains no pages")]
    EmptyPdf,

    #[error("Invalid watermark configuration: {0}")]
    InvalidConfig(String),

    #[error("Official logo asset error: {0}")]
    LogoAssetError(String),

    #[error(
        "Refused to overwrite original PDF document: input and output resolve to the same file"
    )]
    OriginalOverwriteForbidden,

    #[error("PDF export failed: {0}")]
    ExportFailed(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

impl WatermarkError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::EmptyInput(_) => "EMPTY_FILE",
            Self::FileTooLarge { .. } => "FILE_TOO_LARGE",
            Self::InvalidPdfSignature => "INVALID_PDF_SIGNATURE",
            Self::EncryptedPdf => "ENCRYPTED_PDF",
            Self::DigitalSignaturePresent(_) => "UNSUPPORTED_DIGITAL_SIGNATURE",
            Self::UnsupportedXfaForm => "UNSUPPORTED_XFA_FORM",
            Self::UnsupportedFeature(_) => "UNSUPPORTED_PDF_FEATURE",
            Self::MalformedPdf(_) => "MALFORMED_PDF",
            Self::EmptyPdf => "EMPTY_PDF",
            Self::InvalidConfig(_) => "INVALID_CONFIG",
            Self::LogoAssetError(_) => "LOGO_ASSET_ERROR",
            Self::OriginalOverwriteForbidden => "ORIGINAL_OVERWRITE_FORBIDDEN",
            Self::ExportFailed(_) => "EXPORT_FAILED",
            Self::Io(_) => "IO_ERROR",
        }
    }

    pub fn to_error_payload(&self) -> ErrorPayload {
        ErrorPayload {
            ok: false,
            error_code: self.code().to_string(),
            message: self.to_string(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorPayload {
    pub ok: bool,
    pub error_code: String,
    pub message: String,
}

pub type EngineResult<T> = Result<T, WatermarkError>;
