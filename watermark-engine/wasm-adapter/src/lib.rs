use std::cell::RefCell;
use std::slice;

use jokiin_watermark_engine::config::WatermarkConfig;
use jokiin_watermark_engine::{
    watermark_image_bytes_with_logo, watermark_image_locked_bytes_with_logo,
    watermark_locked_bundle_bytes_with_logo, watermark_pdf_bytes_with_logo,
};

thread_local! {
    static LAST_PDF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static LAST_META: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn set_error(code: &str, message: &str) {
    let json = serde_json::json!({
        "ok": false,
        "errorCode": code,
        "message": message,
    });
    LAST_PDF.with(|buf| buf.borrow_mut().clear());
    LAST_META.with(|buf| *buf.borrow_mut() = json.to_string().into_bytes());
}

#[derive(Clone, Copy)]
enum WasmJobKind {
    PdfVector,
    ImageVector,
    ImageLocked,
    LockedBundle,
}

fn run_process(
    kind: WasmJobKind,
    input_ptr: *const u8,
    input_len: usize,
    logo_ptr: *const u8,
    logo_len: usize,
    cfg_ptr: *const u8,
    cfg_len: usize,
) -> i32 {
    if input_ptr.is_null() || logo_ptr.is_null() || input_len == 0 || logo_len == 0 {
        set_error("EMPTY_FILE", "Input or logo buffer is empty.");
        return 1;
    }

    let input_bytes = unsafe { slice::from_raw_parts(input_ptr, input_len) };
    let logo_bytes = unsafe { slice::from_raw_parts(logo_ptr, logo_len) };

    let config: WatermarkConfig = if cfg_ptr.is_null() || cfg_len == 0 {
        WatermarkConfig::default()
    } else {
        let cfg_bytes = unsafe { slice::from_raw_parts(cfg_ptr, cfg_len) };
        match serde_json::from_slice::<WatermarkConfig>(cfg_bytes) {
            Ok(c) => c,
            Err(e) => {
                set_error("INVALID_CONFIG", &format!("Invalid config JSON: {e}"));
                return 1;
            }
        }
    };

    let result = match kind {
        WasmJobKind::ImageVector => watermark_image_bytes_with_logo(input_bytes, logo_bytes, &config),
        WasmJobKind::ImageLocked => {
            watermark_image_locked_bytes_with_logo(input_bytes, logo_bytes, &config)
        }
        WasmJobKind::LockedBundle => {
            watermark_locked_bundle_bytes_with_logo(input_bytes, logo_bytes, &config)
        }
        WasmJobKind::PdfVector => watermark_pdf_bytes_with_logo(input_bytes, logo_bytes, &config),
    };

    match result {
        Ok((pdf_bytes, report)) => {
            let meta_json = serde_json::to_vec(&report).unwrap_or_else(|_| b"{\"ok\":true}".to_vec());
            LAST_PDF.with(|buf| *buf.borrow_mut() = pdf_bytes);
            LAST_META.with(|buf| *buf.borrow_mut() = meta_json);
            0
        }
        Err(err) => {
            let payload = err.to_error_payload();
            let meta_json = serde_json::to_vec(&payload).unwrap_or_else(|_| {
                format!(
                    "{{\"ok\":false,\"errorCode\":\"{}\",\"message\":\"{}\"}}",
                    err.code(),
                    err
                )
                .into_bytes()
            });
            LAST_PDF.with(|buf| buf.borrow_mut().clear());
            LAST_META.with(|buf| *buf.borrow_mut() = meta_json);
            1
        }
    }
}

#[no_mangle]
pub extern "C" fn wm_alloc(size: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(size.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn wm_dealloc(ptr: *mut u8, size: usize) {
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, size.max(1));
    }
}

#[no_mangle]
pub extern "C" fn wm_process_pdf(
    input_ptr: *const u8,
    input_len: usize,
    logo_ptr: *const u8,
    logo_len: usize,
    cfg_ptr: *const u8,
    cfg_len: usize,
) -> i32 {
    run_process(
        WasmJobKind::PdfVector,
        input_ptr,
        input_len,
        logo_ptr,
        logo_len,
        cfg_ptr,
        cfg_len,
    )
}

#[no_mangle]
pub extern "C" fn wm_process_image(
    input_ptr: *const u8,
    input_len: usize,
    logo_ptr: *const u8,
    logo_len: usize,
    cfg_ptr: *const u8,
    cfg_len: usize,
) -> i32 {
    run_process(
        WasmJobKind::ImageVector,
        input_ptr,
        input_len,
        logo_ptr,
        logo_len,
        cfg_ptr,
        cfg_len,
    )
}

#[no_mangle]
pub extern "C" fn wm_process_image_locked(
    input_ptr: *const u8,
    input_len: usize,
    logo_ptr: *const u8,
    logo_len: usize,
    cfg_ptr: *const u8,
    cfg_len: usize,
) -> i32 {
    run_process(
        WasmJobKind::ImageLocked,
        input_ptr,
        input_len,
        logo_ptr,
        logo_len,
        cfg_ptr,
        cfg_len,
    )
}

#[no_mangle]
pub extern "C" fn wm_process_locked_bundle(
    input_ptr: *const u8,
    input_len: usize,
    logo_ptr: *const u8,
    logo_len: usize,
    cfg_ptr: *const u8,
    cfg_len: usize,
) -> i32 {
    run_process(
        WasmJobKind::LockedBundle,
        input_ptr,
        input_len,
        logo_ptr,
        logo_len,
        cfg_ptr,
        cfg_len,
    )
}

#[no_mangle]
pub extern "C" fn wm_pdf_ptr() -> *const u8 {
    LAST_PDF.with(|buf| buf.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wm_pdf_len() -> usize {
    LAST_PDF.with(|buf| buf.borrow().len())
}

#[no_mangle]
pub extern "C" fn wm_meta_ptr() -> *const u8 {
    LAST_META.with(|buf| buf.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wm_meta_len() -> usize {
    LAST_META.with(|buf| buf.borrow().len())
}

#[no_mangle]
pub extern "C" fn wm_clear() {
    LAST_PDF.with(|buf| buf.borrow_mut().clear());
    LAST_META.with(|buf| buf.borrow_mut().clear());
}
