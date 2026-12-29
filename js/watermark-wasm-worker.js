// JOKI.IN Rust Watermark Engine - Client-side WASM Web Worker
// Runs automatically on the uploading admin's phone/browser whenever Kaylaa's laptop engine is offline.
let wasmInstance = null;
let logoBytesCache = null;

const WASM_URL = new URL('../assets/vendor/watermark-wasm/jokiin_watermark_wasm.wasm?v=2', self.location.href).href;
const LOGO_URL = new URL('../assets/logo-jokiin-watermark.png', self.location.href).href;

function buildWasmImports() {
  return {
    __wbindgen_placeholder__: {
      __wbindgen_describe: () => {},
      __wbg_getRandomValues_2dd18d196cda08aa: () => {
        throw new Error('Encrypted PDF random source is not required for non-destructive watermarking.');
      },
      __wbindgen_object_drop_ref: () => {}
    },
    __wbindgen_externref_xform__: {
      __wbindgen_externref_statics_end: () => 0,
      __wbindgen_externref_table_set_null: () => {},
      __wbindgen_externref_table_grow: () => 0
    }
  };
}

async function ensureWasm() {
  if (wasmInstance) return wasmInstance;

  const imports = buildWasmImports();
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    try {
      const res = await fetch(WASM_URL);
      if (!res.ok) throw new Error(`Gagal memuat WASM engine (HTTP ${res.status}).`);
      const instantiated = await WebAssembly.instantiateStreaming(res, imports);
      wasmInstance = instantiated.instance;
      return wasmInstance;
    } catch {
      // Fallback for Safari / servers without application/wasm streaming support
    }
  }

  const res = await fetch(WASM_URL);
  if (!res.ok) throw new Error(`Gagal memuat WASM engine (HTTP ${res.status}).`);
  const buf = await res.arrayBuffer();
  const module = await WebAssembly.instantiate(buf, imports);
  wasmInstance = module.instance;
  return wasmInstance;
}

async function ensureLogoBytes() {
  if (logoBytesCache) return logoBytesCache;
  const res = await fetch(LOGO_URL);
  if (!res.ok) throw new Error(`Gagal memuat logo watermark JOKI.IN (HTTP ${res.status}).`);
  logoBytesCache = new Uint8Array(await res.arrayBuffer());
  return logoBytesCache;
}

self.onmessage = async (event) => {
  const { id, kind, bytes, config } = event.data || {};
  const startedAt = performance.now();

  let inputPtr = 0;
  let inputLen = 0;
  let logoPtr = 0;
  let logoLen = 0;
  let cfgPtr = 0;
  let cfgLen = 0;
  let exportsObj = null;

  try {
    const instance = await ensureWasm();
    exportsObj = instance.exports;
    const logoBytes = await ensureLogoBytes();
    const inputBytes = new Uint8Array(bytes);
    const cfgJsonBytes = new TextEncoder().encode(JSON.stringify(config || {}));

    inputLen = inputBytes.byteLength;
    logoLen = logoBytes.byteLength;
    cfgLen = cfgJsonBytes.byteLength;

    inputPtr = exportsObj.wm_alloc(inputLen);
    logoPtr = exportsObj.wm_alloc(logoLen);
    cfgPtr = exportsObj.wm_alloc(cfgLen);

    let mem = new Uint8Array(exportsObj.memory.buffer);
    mem.set(inputBytes, inputPtr);
    mem.set(logoBytes, logoPtr);
    mem.set(cfgJsonBytes, cfgPtr);

    let status;
    if (kind === 'image-locked') {
      status = exportsObj.wm_process_image_locked(inputPtr, inputLen, logoPtr, logoLen, cfgPtr, cfgLen);
    } else if (kind === 'locked-bundle') {
      status = exportsObj.wm_process_locked_bundle(inputPtr, inputLen, logoPtr, logoLen, cfgPtr, cfgLen);
    } else if (kind === 'image') {
      status = exportsObj.wm_process_image(inputPtr, inputLen, logoPtr, logoLen, cfgPtr, cfgLen);
    } else {
      status = exportsObj.wm_process_pdf(inputPtr, inputLen, logoPtr, logoLen, cfgPtr, cfgLen);
    }

    // Re-read memory view because WASM memory may have grown during processing
    mem = new Uint8Array(exportsObj.memory.buffer);
    const metaPtr = exportsObj.wm_meta_ptr();
    const metaLen = exportsObj.wm_meta_len();
    const metaText = new TextDecoder().decode(mem.subarray(metaPtr, metaPtr + metaLen));
    const meta = metaText ? JSON.parse(metaText) : {};

    if (status !== 0) {
      self.postMessage({
        id,
        ok: false,
        errorCode: meta.errorCode || 'WASM_ENGINE_ERROR',
        message: meta.message || 'Gagal memproses file di perangkat ini.'
      });
      return;
    }

    const pdfPtr = exportsObj.wm_pdf_ptr();
    const pdfLen = exportsObj.wm_pdf_len();
    const outputCopy = new Uint8Array(pdfLen);
    outputCopy.set(mem.subarray(pdfPtr, pdfPtr + pdfLen));
    meta.durationMs = Math.round(performance.now() - startedAt);

    self.postMessage(
      {
        id,
        ok: true,
        pdfBytes: outputCopy.buffer,
        report: meta
      },
      [outputCopy.buffer]
    );
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      errorCode: 'WASM_RUNTIME_ERROR',
      message: err?.message || 'Terjadi kesalahan pada Rust WASM engine di perangkat ini.'
    });
  } finally {
    if (exportsObj) {
      try { if (inputPtr) exportsObj.wm_dealloc(inputPtr, inputLen); } catch {}
      try { if (logoPtr) exportsObj.wm_dealloc(logoPtr, logoLen); } catch {}
      try { if (cfgPtr) exportsObj.wm_dealloc(cfgPtr, cfgLen); } catch {}
      try { exportsObj.wm_clear(); } catch {}
    }
  }
};
