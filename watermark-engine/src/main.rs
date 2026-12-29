#![forbid(unsafe_code)]

use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use serde::Serialize;

use jokiin_watermark_engine::config::WatermarkConfig;
use jokiin_watermark_engine::{
    inspect_pdf_file, watermark_image_file, watermark_image_locked_file,
    watermark_locked_bundle_file, watermark_pdf_file,
};

#[derive(Debug, Parser)]
#[command(
    name = "jokiin-watermark-engine",
    version,
    about = "JOKI.IN Distributed Repeating Logo PDF Watermark Engine (Rust)"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Validate and inspect a PDF document without modifying it.
    Inspect {
        #[arg(long)]
        input: PathBuf,
        #[arg(long, default_value_t = 26_214_400)]
        max_bytes: u64,
    },
    /// Apply the distributed JOKI.IN logo watermark onto a PDF document atomically.
    Watermark {
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        logo: PathBuf,
        #[arg(long)]
        config: PathBuf,
    },
    /// Convert a PNG/JPEG/WebP image into a 1-page watermarked PDF atomically.
    WatermarkImage {
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        logo: PathBuf,
        #[arg(long)]
        config: PathBuf,
        #[arg(long, default_value_t = false)]
        locked: bool,
    },
    /// Composite watermark pixels permanently into a `JWMK1` bundle of rendered PDF pages.
    WatermarkLockedBundle {
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        logo: PathBuf,
        #[arg(long)]
        config: PathBuf,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InspectOutput<T: Serialize> {
    ok: bool,
    inspection: T,
}

fn main() -> ExitCode {
    let cli = Cli::parse();

    let result = match cli.command {
        Commands::Inspect { input, max_bytes } => {
            inspect_pdf_file(&input, max_bytes).and_then(|inspection| {
                let out = InspectOutput {
                    ok: true,
                    inspection,
                };
                serde_json::to_string(&out).map_err(|e| {
                    jokiin_watermark_engine::error::WatermarkError::ExportFailed(e.to_string())
                })
            })
        }
        Commands::Watermark {
            input,
            output,
            logo,
            config,
        } => WatermarkConfig::from_file(&config).and_then(|cfg| {
            watermark_pdf_file(&input, &output, &logo, &cfg).and_then(|report| {
                serde_json::to_string(&report).map_err(|e| {
                    jokiin_watermark_engine::error::WatermarkError::ExportFailed(e.to_string())
                })
            })
        }),
        Commands::WatermarkImage {
            input,
            output,
            logo,
            config,
            locked,
        } => WatermarkConfig::from_file(&config).and_then(|cfg| {
            let res = if locked {
                watermark_image_locked_file(&input, &output, &logo, &cfg)
            } else {
                watermark_image_file(&input, &output, &logo, &cfg)
            };
            res.and_then(|report| {
                serde_json::to_string(&report).map_err(|e| {
                    jokiin_watermark_engine::error::WatermarkError::ExportFailed(e.to_string())
                })
            })
        }),
        Commands::WatermarkLockedBundle {
            input,
            output,
            logo,
            config,
        } => WatermarkConfig::from_file(&config).and_then(|cfg| {
            watermark_locked_bundle_file(&input, &output, &logo, &cfg).and_then(|report| {
                serde_json::to_string(&report).map_err(|e| {
                    jokiin_watermark_engine::error::WatermarkError::ExportFailed(e.to_string())
                })
            })
        }),
    };

    match result {
        Ok(json) => {
            println!("{json}");
            ExitCode::SUCCESS
        }
        Err(err) => {
            let payload = err.to_error_payload();
            if let Ok(json) = serde_json::to_string(&payload) {
                eprintln!("{json}");
            } else {
                eprintln!(
                    "{{\"ok\":false,\"errorCode\":\"{}\",\"message\":\"{}\"}}",
                    err.code(),
                    err
                );
            }
            ExitCode::FAILURE
        }
    }
}
