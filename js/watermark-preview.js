// JOKI.IN Workplace - Hybrid Rust Watermark Studio
// Primary: Laptop Rust Native Engine (PDF, Image, MS Office/Word/PPT/Excel)
// Fallback: Admin Device / HP Rust WebAssembly Worker (PDF & Image, zero server required)
(() => {
  const LS_ENGINE_URL = 'jokiin_wm_laptop_url';
  const LS_ENGINE_MODE = 'jokiin_wm_engine_mode';
  const LS_PROTECTION_MODE = 'jokiin_wm_protection_mode';
  const LS_CONFIG = 'jokiin_wm_config';
  const LS_LOCAL_HISTORY = 'jokiin_wm_local_history';

  const DEFAULT_CONFIG = {
    version: '1.1.0',
    logoAssetPath: 'assets/logo-jokiin-watermark.png',
    pattern: 'repeating-tiled',
    distribution: 'full-page',
    layout: 'staggered',
    rotationDegrees: 35,
    opacity: 0.30,
    color: { mode: 'light-gray-monochrome', targetHex: '#B4BAB7', contrastBoost: 1.12 },
    logoWidthPt: 90,
    horizontalSpacingPt: 145,
    verticalSpacingPt: 125,
    coverage: 'full-page',
    maxPdfSizeBytes: 26214400,
    processingTimeoutMs: 30000
  };

  const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
  const OFFICE_EXTS = new Set(['.docx', '.doc', '.pptx', '.ppt', '.xlsx', '.xls', '.rtf', '.odt', '.odp', '.ods']);

  const ENGINE_MODE_OPTIONS = [
    { value: 'auto', label: 'Otomatis (Laptop ke HP)', sub: 'Utama di Laptop, pindah ke HP jika mati' },
    { value: 'laptop', label: 'Laptop Saja', sub: 'Wajib Laptop Rust Native' },
    { value: 'wasm', label: 'HP / Perangkat Ini (WASM)', sub: 'Proses lokal di browser ini' }
  ];

  const LAYOUT_OPTIONS = [
    { value: 'staggered', label: 'Staggered (Default)', sub: 'Berselang diagonal penuh halaman' },
    { value: 'grid', label: 'Grid', sub: 'Sejajar baris dan kolom' }
  ];

  let activeDropdownBinder = null;

  const hubState = {
    tab: 'upload', // upload | orders | history | config
    engineMode: loadLocal(LS_ENGINE_MODE, 'auto'), // auto | laptop | wasm
    protectionMode: loadLocal(LS_PROTECTION_MODE, 'locked'), // locked | vector
    laptopUrl: loadLocal(LS_ENGINE_URL, detectDefaultLaptopUrl()),
    laptopStatus: { checked: false, online: false, officeAvailable: false, checking: false },
    config: loadLocalConfig(),
    processing: false,
    progressText: '',
    errorText: '',
    result: null, // { filename, pdfBytes, engineLabel, pageCount, tilesDrawn, durationMs, sizeBytes }
    orders: [],
    ordersSearch: '',
    showCancelledOrders: false,
    history: [],
    historyFilter: '',
    configMessage: ''
  };

  const inlineViewer = {
    pdfjs: null,
    pdfDoc: null,
    page: 1,
    scale: 1.0,
    renderTask: null
  };

  const modalViewer = {
    pdfjs: null,
    pdfDoc: null,
    page: 1,
    scale: 1.0,
    activeBytes: null,
    activeFilename: 'document.pdf',
    renderTask: null
  };

  let wasmWorker = null;
  let wasmReqSeq = 1;
  const wasmPending = new Map();

  function loadLocal(key, fallback) {
    try {
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch {
      return fallback;
    }
  }

  function saveLocal(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch {}
  }

  function loadLocalConfig() {
    try {
      const raw = window.localStorage.getItem(LS_CONFIG);
      if (!raw) return structuredClone(DEFAULT_CONFIG);
      const parsed = JSON.parse(raw);
      // Migrate previous 1.0.0 light-background preset to 1.1.0 frosted foreground preset
      if (parsed && (!parsed.version || parsed.version === '1.0.0') && Number(parsed.opacity) === 0.12) {
        const migrated = {
          ...DEFAULT_CONFIG,
          ...parsed,
          version: DEFAULT_CONFIG.version,
          opacity: DEFAULT_CONFIG.opacity,
          color: { ...DEFAULT_CONFIG.color }
        };
        saveLocal(LS_CONFIG, JSON.stringify(migrated));
        return migrated;
      }
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        color: { ...DEFAULT_CONFIG.color, ...(parsed.color || {}) }
      };
    } catch {
      return structuredClone(DEFAULT_CONFIG);
    }
  }

  function loadLocalHistory() {
    try {
      const raw = window.localStorage.getItem(LS_LOCAL_HISTORY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function pushLocalHistory(entry) {
    try {
      const list = loadLocalHistory();
      list.unshift({
        timestamp: new Date().toISOString(),
        ...entry
      });
      window.localStorage.setItem(LS_LOCAL_HISTORY, JSON.stringify(list.slice(0, 60)));
    } catch {}
  }

  function detectDefaultLaptopUrl() {
    try {
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || /^192\.168\./.test(window.location.hostname)) {
        return window.location.origin;
      }
    } catch {}
    return '';
  }

  function getApiBase() {
    const raw = String(hubState.laptopUrl || '').trim().replace(/\/+$/, '');
    if (raw) return `${raw}/api/watermark`;
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      return '/api/watermark';
    }
    return '';
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d);
  }

  function fileExt(name) {
    const clean = String(name || '').toLowerCase();
    const dot = clean.lastIndexOf('.');
    return dot >= 0 ? clean.slice(dot) : '';
  }

  function outputPdfName(originalName) {
    const ext = fileExt(originalName);
    const stem = String(originalName || 'dokumen')
      .slice(0, ext ? originalName.length - ext.length : undefined)
      .replace(/[^A-Za-z0-9._\- ]+/g, '_')
      .trim()
      .slice(0, 100) || 'dokumen';
    return `WATERMARK-${stem}.pdf`;
  }

  function notify(msg) {
    if (typeof showNotice === 'function') showNotice(msg);
  }

  function badgeMeta(canonicalStatus) {
    switch (canonicalStatus) {
      case 'PAID': return { cls: 'wm-badge-paid', label: 'Lunas (Final)' };
      case 'PARTIAL': return { cls: 'wm-badge-partial', label: 'DP (Preview)' };
      case 'UNPAID': return { cls: 'wm-badge-blocked', label: 'Unpaid' };
      case 'CANCELLED': return { cls: 'wm-badge-blocked', label: 'Dibatalkan' };
      case 'REFUNDED': return { cls: 'wm-badge-blocked', label: 'Refunded' };
      default: return { cls: 'wm-badge-blocked', label: 'Tidak Valid' };
    }
  }

  async function getAccessToken() {
    if (typeof getSupabase !== 'function') throw new Error('Klien Supabase belum siap.');
    const client = await getSupabase();
    const { data: { session } } = await client.auth.getSession();
    if (!session?.access_token) throw new Error('Sesi login Workplace berakhir. Silakan login kembali.');
    return session.access_token;
  }

  async function apiFetch(pathname, options = {}) {
    const base = getApiBase();
    if (!base) throw new Error('URL Engine Laptop belum diatur.');
    const token = await getAccessToken();
    return fetch(`${base}${pathname}`, {
      cache: 'no-store',
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {})
      }
    });
  }

  async function apiJson(pathname, options = {}) {
    const res = await apiFetch(pathname, {
      ...options,
      headers: {
        ...(options.body && typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error('Laptop Engine tidak merespons pada alamat tersebut.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.message || `Permintaan gagal (HTTP ${res.status}).`);
    }
    return data;
  }

  // ========================================================
  // Laptop Engine Health Check & Rust WASM Worker
  // ========================================================
  async function checkLaptopHealth() {
    const base = getApiBase();
    if (!base) {
      hubState.laptopStatus = { checked: true, online: false, officeAvailable: false, checking: false };
      return hubState.laptopStatus;
    }

    hubState.laptopStatus.checking = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch(`${base}/health`, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) throw new Error('Offline');
      const data = await res.json();
      hubState.laptopStatus = {
        checked: true,
        online: Boolean(data && data.ok && data.binaryAvailable !== false),
        officeAvailable: Boolean(data && data.officeAvailable),
        checking: false
      };
    } catch {
      hubState.laptopStatus = { checked: true, online: false, officeAvailable: false, checking: false };
    } finally {
      clearTimeout(timer);
    }
    return hubState.laptopStatus;
  }

  function ensureWasmWorker() {
    if (wasmWorker) return wasmWorker;
    const workerUrl = new URL('./js/watermark-wasm-worker.js?v=2', window.location.href).href;
    wasmWorker = new Worker(workerUrl);
    wasmWorker.onmessage = (event) => {
      const msg = event.data || {};
      const entry = wasmPending.get(msg.id);
      if (!entry) return;
      wasmPending.delete(msg.id);
      if (msg.ok) entry.resolve(msg);
      else entry.reject(new Error(msg.message || 'Gagal memproses di perangkat ini.'));
    };
    wasmWorker.onerror = (err) => {
      for (const [, entry] of wasmPending) {
        entry.reject(new Error(err?.message || 'Worker WASM gagal dijalankan.'));
      }
      wasmPending.clear();
    };
    return wasmWorker;
  }

  function runWasmWatermark(kind, arrayBuffer, config) {
    const worker = ensureWasmWorker();
    const id = wasmReqSeq++;
    const copy = arrayBuffer.slice(0);
    return new Promise((resolve, reject) => {
      wasmPending.set(id, { resolve, reject });
      worker.postMessage({ id, kind, bytes: copy, config }, [copy]);
    });
  }

  async function ensurePdfJs() {
    if (inlineViewer.pdfjs) return inlineViewer.pdfjs;
    const modUrl = new URL('./assets/vendor/pdfjs/pdf.mjs', window.location.href).href;
    const workerUrl = new URL('./assets/vendor/pdfjs/pdf.worker.mjs', window.location.href).href;
    const lib = await import(modUrl);
    lib.GlobalWorkerOptions.workerSrc = workerUrl;
    inlineViewer.pdfjs = lib;
    modalViewer.pdfjs = lib;
    return lib;
  }

  async function buildLockedBundleFromPdfBytes(pdfArrayBuffer, onProgress) {
    const pdfjs = await ensurePdfJs();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(pdfArrayBuffer.slice(0)) });
    const pdfDoc = await loadingTask.promise;
    const numPages = pdfDoc.numPages;
    const frameChunks = [];
    let totalImageBytes = 0;

    const targetDpi = numPages > 80 ? 120 : numPages > 45 ? 140 : 150;
    const jpegQuality = numPages > 80 ? 0.85 : 0.89;
    const maxPxSide = numPages > 80 ? 1600 : 1880;

    try {
      for (let p = 1; p <= numPages; p += 1) {
        if (typeof onProgress === 'function') {
          onProgress(p, numPages);
        }
        const page = await pdfDoc.getPage(p);
        const vp1 = page.getViewport({ scale: 1 });
        const widthPt = vp1.width;
        const heightPt = vp1.height;
        const maxPt = Math.max(widthPt, heightPt, 1);
        const scale = Math.min(targetDpi / 72, maxPxSide / maxPt);
        const vp = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error(`Gagal mengodekan halaman ${p}.`))),
            'image/jpeg',
            jpegQuality
          );
        });
        const imgBytes = new Uint8Array(await blob.arrayBuffer());
        frameChunks.push({ widthPt, heightPt, imgBytes });
        totalImageBytes += imgBytes.byteLength;

        canvas.width = 0;
        canvas.height = 0;
        if (typeof page.cleanup === 'function') {
          try { page.cleanup(); } catch {}
        }
      }
    } finally {
      try { await pdfDoc.destroy(); } catch {}
    }

    const headerSize = 10 + frameChunks.length * 16;
    const out = new Uint8Array(headerSize + totalImageBytes);
    const dv = new DataView(out.buffer);
    out.set([0x4a, 0x57, 0x4d, 0x4b, 0x31, 0x00], 0); // "JWMK1\0"
    dv.setUint32(6, frameChunks.length, true);

    let offset = 10;
    for (const frame of frameChunks) {
      dv.setFloat32(offset, frame.widthPt, true);
      dv.setFloat32(offset + 4, frame.heightPt, true);
      dv.setInt32(offset + 8, 0, true);
      dv.setUint32(offset + 12, frame.imgBytes.byteLength, true);
      offset += 16;
      out.set(frame.imgBytes, offset);
      offset += frame.imgBytes.byteLength;
    }

    return {
      bundleBuffer: out.buffer,
      pageCount: frameChunks.length
    };
  }

  function updateBusyProgressText(root, text) {
    hubState.progressText = text;
    const el = root.querySelector('#wm-busy-text');
    if (el) el.textContent = text;
  }

  // ========================================================
  // Hybrid Auto-Watermark Processing (Laptop -> HP WASM Fallback)
  // ========================================================
  async function processUploadedFile(file, root) {
    if (!file || hubState.processing) return;

    const ext = fileExt(file.name);
    const isPdf = ext === '.pdf' || file.type === 'application/pdf';
    const isImage = IMAGE_EXTS.has(ext) || /^image\/(png|jpeg|webp)$/i.test(file.type || '');
    const isOffice = OFFICE_EXTS.has(ext);

    if (!isPdf && !isImage && !isOffice) {
      hubState.errorText = `Format "${file.name}" belum didukung. Gunakan PDF, Word/PPT/Excel, atau Gambar (PNG/JPG/WebP).`;
      renderUploadBody(root);
      return;
    }

    const useLocked = hubState.protectionMode !== 'vector';
    hubState.processing = true;
    hubState.errorText = '';
    hubState.result = null;
    hubState.progressText = 'Memeriksa engine pemrosesan (Laptop / Perangkat ini)...';
    renderUploadBody(root);

    const fileBytes = await file.arrayBuffer();
    const wantLaptop = hubState.engineMode !== 'wasm';
    const health = wantLaptop
      ? await checkLaptopHealth()
      : { checked: true, online: false, officeAvailable: false, checking: false };

    let usedLaptop = false;
    let laptopError = null;
    const outName = outputPdfName(file.name);

    // For Locked PDF / Office mode, render crisp pages first, then send JWMK1 bundle to Rust
    let payloadBuffer = fileBytes;
    let laptopEndpoint = '/direct';
    let wasmKind = isImage ? (useLocked ? 'image-locked' : 'image') : 'pdf';
    let sourceFilename = file.name;

    try {
      if (useLocked && (isPdf || isOffice)) {
        let pdfSourceBytes = fileBytes;

        if (isOffice) {
          if (!health.online) {
            throw new Error(
              'Laptop Engine sedang offline. Konversi otomatis Word/PPT/Excel membutuhkan Laptop Engine aktif. Export file ke PDF terlebih dahulu, lalu unggah lagi supaya bisa langsung di-watermark & dikunci di HP/perangkat ini (Rust WASM).'
            );
          }
          updateBusyProgressText(root, 'Mengonversi dokumen Office di Laptop (folder kerja otomatis dihapus)...');
          const convRes = await apiFetch('/convert-office', {
            method: 'POST',
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'X-Document-Filename': file.name
            },
            body: fileBytes
          });
          if (!convRes.ok) {
            const errJson = await convRes.json().catch(() => ({}));
            throw new Error(errJson.message || `Gagal mengonversi dokumen Office (HTTP ${convRes.status}).`);
          }
          pdfSourceBytes = await convRes.arrayBuffer();
        }

        const built = await buildLockedBundleFromPdfBytes(pdfSourceBytes, (p, total) => {
          updateBusyProgressText(
            root,
            `Menyiapkan halaman ${p}/${total} untuk dikunci permanen dengan watermark di depan teks...`
          );
        });
        payloadBuffer = built.bundleBuffer;
        laptopEndpoint = '/direct-locked';
        wasmKind = 'locked-bundle';
      }

      if (health.online) {
        updateBusyProgressText(
          root,
          useLocked
            ? 'Menyatukan watermark JOKI.IN di depan teks & mengunci PDF di Laptop (Rust Native)...'
            : isOffice
              ? 'Mengonversi dokumen Office & menerapkan watermark di depan teks di Laptop (Rust)...'
              : 'Menerapkan watermark di depan teks di Laptop (Rust Native)...'
        );

        try {
          const res = await apiFetch(laptopEndpoint, {
            method: 'POST',
            headers: {
              'Content-Type': laptopEndpoint === '/direct-locked' ? 'application/octet-stream' : (file.type || 'application/octet-stream'),
              'X-Document-Filename': sourceFilename,
              'X-Watermark-Protection': useLocked ? 'locked' : 'vector',
              'X-Watermark-Config': JSON.stringify(hubState.config)
            },
            body: payloadBuffer
          });
          if (!res.ok) {
            const errJson = await res.json().catch(() => ({}));
            const msg = errJson.message || `Laptop Engine mengembalikan HTTP ${res.status}.`;
            if (res.status === 422 || res.status === 400 || res.status === 401 || res.status === 403) {
              throw Object.assign(new Error(msg), { hardStop: true });
            }
            throw new Error(msg);
          }

          const pdfBuf = await res.arrayBuffer();
          const pageCount = Number(res.headers.get('x-jokiin-page-count') || 1);
          const tilesDrawn = Number(res.headers.get('x-jokiin-tiles-drawn') || 0);
          const durationMs = Number(res.headers.get('x-jokiin-duration-ms') || 0);

          hubState.result = {
            filename: outName,
            originalName: file.name,
            pdfBytes: new Uint8Array(pdfBuf),
            engineLabel: useLocked ? 'Laptop (Rust Terkunci Permanen)' : 'Laptop (Rust Non-Destruktif)',
            pageCount,
            tilesDrawn,
            durationMs,
            sizeBytes: pdfBuf.byteLength
          };
          pushLocalHistory({
            orderCode: 'UPLOAD-CEPAT',
            filename: file.name,
            processingType: useLocked ? 'DIRECT_LOCKED' : 'DIRECT_WATERMARK',
            engine: 'LAPTOP_RUST_NATIVE',
            result: 'SUCCESS',
            pageCount,
            durationMs
          });
          usedLaptop = true;
        } catch (err) {
          if (err.hardStop || hubState.engineMode === 'laptop') {
            throw err;
          }
          laptopError = err;
        }
      }

      // Automatic Fallback to Admin's Device / HP (Rust WASM)
      if (!usedLaptop) {
        if (isOffice && !useLocked) {
          throw new Error(
            'Laptop Engine sedang offline. Konversi otomatis Word/PPT/Excel membutuhkan Laptop Engine aktif. Export file ke PDF terlebih dahulu, lalu unggah lagi supaya bisa langsung di-watermark di HP/perangkat ini (Rust WASM).'
          );
        }

        updateBusyProgressText(
          root,
          laptopError
            ? 'Laptop sedang offline. Mengalihkan otomatis ke HP / Perangkat Ini (Rust WASM)...'
            : useLocked
              ? 'Mengunci watermark di depan teks langsung di HP / Perangkat Ini (Rust WASM)...'
              : 'Memproses langsung di HP / Perangkat Ini (Rust WASM)...'
        );

        const wasmOut = await runWasmWatermark(wasmKind, payloadBuffer, hubState.config);
        const pdfBuf = wasmOut.pdfBytes;
        const rep = wasmOut.report || {};

        hubState.result = {
          filename: outName,
          originalName: file.name,
          pdfBytes: new Uint8Array(pdfBuf),
          engineLabel: useLocked ? 'Perangkat Ini / HP (Rust WASM Terkunci)' : 'Perangkat Ini / HP (Rust WASM)',
          pageCount: Number(rep.pageCount || 1),
          tilesDrawn: Number(rep.totalTilesDrawn || 0),
          durationMs: Number(rep.durationMs || 0),
          sizeBytes: pdfBuf.byteLength
        };
        pushLocalHistory({
          orderCode: 'UPLOAD-CEPAT',
          filename: file.name,
          processingType: useLocked ? 'DIRECT_LOCKED' : 'DIRECT_WATERMARK',
          engine: 'DEVICE_RUST_WASM',
          result: 'SUCCESS',
          pageCount: Number(rep.pageCount || 1),
          durationMs: Number(rep.durationMs || 0)
        });
      }
    } catch (err) {
      hubState.processing = false;
      hubState.errorText = err.message || 'Gagal memproses file.';
      pushLocalHistory({
        orderCode: 'UPLOAD-CEPAT',
        filename: file.name,
        processingType: useLocked ? 'DIRECT_LOCKED' : 'DIRECT_WATERMARK',
        engine: health.online ? 'LAPTOP_RUST_NATIVE' : 'DEVICE_RUST_WASM',
        result: 'FAILED',
        errorMessage: err.message
      });
      renderUploadBody(root);
      return;
    }

    hubState.processing = false;
    hubState.progressText = '';
    renderUploadBody(root);
    if (hubState.result) {
      notify(`PDF watermark siap diunduh (${hubState.result.engineLabel}). Folder sementara sudah dihapus.`);
      await mountInlinePreview(hubState.result.pdfBytes);
    }
  }

  function triggerDownloadBytes(uint8, filename) {
    const blob = new Blob([uint8], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function mountInlinePreview(pdfBytes) {
    try {
      const pdfjs = await ensurePdfJs();
      if (inlineViewer.pdfDoc) {
        try { await inlineViewer.pdfDoc.destroy(); } catch {}
      }
      const copy = new Uint8Array(pdfBytes.slice(0));
      inlineViewer.pdfDoc = await pdfjs.getDocument({ data: copy }).promise;
      inlineViewer.page = 1;
      await fitInlineWidth();
    } catch (err) {
      const errBox = document.getElementById('wm-inline-error');
      if (errBox) {
        errBox.hidden = false;
        errBox.textContent = err.message || 'Gagal menampilkan pratinjau PDF.';
      }
    }
  }

  async function fitInlineWidth() {
    if (!inlineViewer.pdfDoc) return;
    const stage = document.getElementById('wm-inline-stage');
    const page = await inlineViewer.pdfDoc.getPage(inlineViewer.page);
    const vp = page.getViewport({ scale: 1 });
    const avail = Math.max(280, (stage?.clientWidth || 720) - 48);
    inlineViewer.scale = Number(Math.min(1.4, Math.max(0.45, avail / vp.width)).toFixed(2));
    await renderInlinePage(inlineViewer.page);
  }

  async function renderInlinePage(num) {
    if (!inlineViewer.pdfDoc) return;
    if (inlineViewer.renderTask) {
      try { inlineViewer.renderTask.cancel(); } catch {}
    }
    inlineViewer.page = num;
    const page = await inlineViewer.pdfDoc.getPage(num);
    const viewport = page.getViewport({ scale: inlineViewer.scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.getElementById('wm-inline-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pageInput = document.getElementById('wm-in-page');
    const totalEl = document.getElementById('wm-in-total');
    const zoomEl = document.getElementById('wm-in-zoom');
    if (pageInput) pageInput.value = String(num);
    if (totalEl) totalEl.textContent = String(inlineViewer.pdfDoc.numPages);
    if (zoomEl) zoomEl.textContent = `${Math.round(inlineViewer.scale * 100)}%`;

    const task = page.render({ canvasContext: ctx, viewport });
    inlineViewer.renderTask = task;
    await task.promise;
    inlineViewer.renderTask = null;
  }

  // ========================================================
  // Tab Watermark PDF Hub (#workplace-watermark-hub)
  // ========================================================
  async function renderBerkasHub() {
    const root = document.getElementById('workplace-watermark-hub');
    if (!root) return;
    renderHubShell(root);

    if (hubState.tab === 'upload') {
      renderUploadBody(root);
      if (!hubState.laptopStatus.checked) {
        void checkLaptopHealth().then(() => {
          if (hubState.tab === 'upload' && !hubState.processing) renderEngineBanner(root);
        });
      }
      if (hubState.result) {
        void mountInlinePreview(hubState.result.pdfBytes);
      }
    } else if (hubState.tab === 'orders') {
      await loadHubOrders(root);
    } else if (hubState.tab === 'history') {
      await loadHubHistory(root);
    } else if (hubState.tab === 'config') {
      await loadHubConfig(root);
    }
  }

  function renderHubShell(root) {
    root.innerHTML = `
      <div class="wm-hub-card">
        <div class="wm-hub-header">
          <div>
            <h2 class="berkas-card-title">Watermark PDF</h2>
            <p class="berkas-card-desc">Upload file, otomatis jadi PDF ber-watermark logo resmi JOKI.IN. Diproses di laptop Anda, atau otomatis pindah ke HP/perangkat admin (Rust WASM) jika laptop mati.</p>
          </div>
          <div class="wm-hub-tabs">
            <button type="button" class="wm-tab-btn ${hubState.tab === 'upload' ? 'active' : ''}" data-hub-tab="upload">Upload Cepat</button>
            <button type="button" class="wm-tab-btn ${hubState.tab === 'orders' ? 'active' : ''}" data-hub-tab="orders">Tautkan Order</button>
            <button type="button" class="wm-tab-btn ${hubState.tab === 'history' ? 'active' : ''}" data-hub-tab="history">Riwayat</button>
            <button type="button" class="wm-tab-btn ${hubState.tab === 'config' ? 'active' : ''}" data-hub-tab="config">Konfigurasi</button>
          </div>
        </div>
        <div id="wm-hub-body" class="wm-hub-body"></div>
      </div>
    `;
    for (const btn of root.querySelectorAll('[data-hub-tab]')) {
      btn.addEventListener('click', () => {
        hubState.tab = btn.dataset.hubTab;
        void renderBerkasHub();
      });
    }
  }

  function dropdownHtml({ id, options, selectedValue, fullWidth = false, alignEnd = false, ariaLabel = 'Pilih opsi' }) {
    const selected = options.find((o) => o.value === selectedValue) || options[0];
    const items = options
      .map((opt) => {
        const isActive = opt.value === selected.value;
        return `
          <button
            type="button"
            class="wm-dropdown-item ${isActive ? 'active' : ''}"
            role="option"
            aria-selected="${isActive ? 'true' : 'false'}"
            data-dd-value="${esc(opt.value)}"
          >
            <span class="wm-dropdown-item-text">
              <span class="wm-dropdown-item-label">${esc(opt.label)}</span>
              ${opt.sub ? `<span class="wm-dropdown-item-sub">${esc(opt.sub)}</span>` : ''}
            </span>
            <span class="wm-dropdown-check" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </span>
          </button>
        `;
      })
      .join('');

    return `
      <div class="wm-dropdown ${fullWidth ? 'wm-dropdown-full' : ''}" id="${esc(id)}" data-value="${esc(selected.value)}">
        <button
          type="button"
          class="wm-dropdown-trigger"
          aria-haspopup="listbox"
          aria-expanded="false"
          aria-label="${esc(ariaLabel)}"
        >
          <span class="wm-dropdown-value">${esc(selected.label)}</span>
          <svg class="wm-dropdown-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
        </button>
        <div class="wm-dropdown-menu ${alignEnd ? 'wm-dropdown-menu-end' : ''}" role="listbox" hidden>
          ${items}
        </div>
      </div>
    `;
  }

  function closeOpenDropdowns(exceptEl = null) {
    for (const dd of document.querySelectorAll('.wm-dropdown.open')) {
      if (exceptEl && dd === exceptEl) continue;
      dd.classList.remove('open');
      const btn = dd.querySelector('.wm-dropdown-trigger');
      const menu = dd.querySelector('.wm-dropdown-menu');
      if (btn) btn.setAttribute('aria-expanded', 'false');
      if (menu) menu.hidden = true;
    }
  }

  function bindCustomDropdown(scopeEl, id, options, onSelect) {
    const dd = scopeEl.querySelector(`#${id}`);
    if (!dd) return;
    const trigger = dd.querySelector('.wm-dropdown-trigger');
    const menu = dd.querySelector('.wm-dropdown-menu');
    const valueSpan = dd.querySelector('.wm-dropdown-value');
    if (!trigger || !menu) return;

    if (!activeDropdownBinder) {
      activeDropdownBinder = true;
      document.addEventListener('click', (evt) => {
        if (!evt.target.closest('.wm-dropdown')) {
          closeOpenDropdowns();
        }
      });
      document.addEventListener('keydown', (evt) => {
        if (evt.key === 'Escape') {
          closeOpenDropdowns();
        }
      });
    }

    trigger.addEventListener('click', (evt) => {
      evt.stopPropagation();
      const willOpen = !dd.classList.contains('open');
      closeOpenDropdowns(dd);
      dd.classList.toggle('open', willOpen);
      trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      menu.hidden = !willOpen;
    });

    for (const item of menu.querySelectorAll('[data-dd-value]')) {
      item.addEventListener('click', () => {
        const val = item.dataset.ddValue;
        const chosen = options.find((o) => o.value === val);
        dd.dataset.value = val;
        if (valueSpan && chosen) valueSpan.textContent = chosen.label;
        for (const optEl of menu.querySelectorAll('[data-dd-value]')) {
          const active = optEl.dataset.ddValue === val;
          optEl.classList.toggle('active', active);
          optEl.setAttribute('aria-selected', active ? 'true' : 'false');
        }
        closeOpenDropdowns();
        if (typeof onSelect === 'function') onSelect(val, chosen);
      });
    }
  }

  function engineBannerHtml() {
    const ls = hubState.laptopStatus;
    let dotCls = 'wm-dot-amber';
    let label = 'Memeriksa status Laptop Engine...';
    if (ls.checked && ls.online) {
      dotCls = 'wm-dot-green';
      label = ls.officeAvailable
        ? 'Laptop Engine Aktif (Rust Native · PDF, Word/PPT/Excel, Gambar)'
        : 'Laptop Engine Aktif (Rust Native · PDF & Gambar)';
    } else if (ls.checked && !ls.online) {
      dotCls = 'wm-dot-blue';
      label = 'Laptop Offline · Otomatis pakai HP / Perangkat Ini (Rust WASM · PDF & Gambar)';
    }
    return `
      <div class="wm-engine-bar" id="wm-engine-bar">
        <div class="wm-engine-status">
          <span class="wm-status-dot ${dotCls}"></span>
          <span>${esc(label)}</span>
        </div>
        <div class="wm-engine-controls">
          ${dropdownHtml({
            id: 'wm-engine-dropdown',
            options: ENGINE_MODE_OPTIONS,
            selectedValue: hubState.engineMode,
            alignEnd: true,
            ariaLabel: 'Pilih mode engine'
          })}
          <button type="button" id="wm-engine-recheck" class="wm-btn wm-btn-ghost wm-btn-xs">Cek</button>
        </div>
      </div>
    `;
  }

  function renderEngineBanner(root) {
    const existing = root.querySelector('#wm-engine-bar');
    if (!existing) return;
    const temp = document.createElement('div');
    temp.innerHTML = engineBannerHtml();
    const next = temp.firstElementChild;
    existing.replaceWith(next);
    bindEngineBarEvents(root);
  }

  function bindEngineBarEvents(root) {
    bindCustomDropdown(root, 'wm-engine-dropdown', ENGINE_MODE_OPTIONS, (val) => {
      hubState.engineMode = val;
      saveLocal(LS_ENGINE_MODE, val);
    });
    const recheck = root.querySelector('#wm-engine-recheck');
    if (recheck) {
      recheck.addEventListener('click', () => {
        void checkLaptopHealth().then(() => renderEngineBanner(root));
      });
    }
  }

  function renderUploadBody(root) {
    const body = root.querySelector('#wm-hub-body');
    if (!body) return;

    const resultHtml = hubState.result
      ? `
        <div class="wm-result-card">
          <div class="wm-result-bar">
            <div class="wm-result-meta">
              <strong>${esc(hubState.result.filename)}</strong>
              <span class="wm-sub">
                ${esc(hubState.result.engineLabel)} · ${hubState.result.pageCount} halaman · ${hubState.result.durationMs} ms · ${esc(formatBytes(hubState.result.sizeBytes))}
              </span>
            </div>
            <div class="wm-result-actions">
              <button type="button" id="wm-res-download" class="wm-btn wm-btn-primary">Unduh PDF Watermark</button>
              <button type="button" id="wm-res-new" class="wm-btn wm-btn-outline">Upload File Baru</button>
            </div>
          </div>

          <div class="wm-inline-toolbar">
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-in-prev">Sebelumnya</button>
            <span class="wm-viewer-page-info">
              Hal <input type="number" id="wm-in-page" min="1" value="1" class="wm-page-input" aria-label="Nomor halaman"> / <strong id="wm-in-total">${hubState.result.pageCount}</strong>
            </span>
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-in-next">Berikutnya</button>
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-in-zout">-</button>
            <span id="wm-in-zoom" class="wm-zoom-label">100%</span>
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-in-zin">+</button>
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-in-fit">Pas Lebar</button>
          </div>

          <div id="wm-inline-error" class="wm-callout wm-callout-blocked" hidden></div>
          <div id="wm-inline-stage" class="wm-inline-stage">
            <div class="wm-canvas-wrap">
              <canvas id="wm-inline-canvas"></canvas>
            </div>
          </div>
        </div>
      `
      : '';

    const isLocked = hubState.protectionMode !== 'vector';
    const protectionHtml = `
      <div class="wm-prot-bar">
        <div class="wm-prot-switch" role="group" aria-label="Pilih mode proteksi watermark">
          <button type="button" class="wm-prot-pill ${isLocked ? 'active' : ''}" data-prot-mode="locked">Kunci Permanen Menyatu (Disarankan)</button>
          <button type="button" class="wm-prot-pill ${!isLocked ? 'active' : ''}" data-prot-mode="vector">Teks Asli Non-Destruktif</button>
        </div>
        <span class="wm-prot-hint">${
          isLocked
            ? 'Watermark JOKI.IN menyatu di depan teks per halaman (anti hapus PDF editor, anti Word, anti copy). Folder sementara langsung dihapus setelah selesai &amp; tidak disimpan di Supabase.'
            : 'Watermark diperjelas di depan teks dengan teks PDF asli tetap bisa disalin. Folder sementara langsung dihapus setelah selesai &amp; tidak disimpan di Supabase.'
        }</span>
      </div>
    `;

    const dropzoneHtml = hubState.processing
      ? `
        <div class="wm-dropzone wm-dropzone-busy">
          <div class="wm-spinner"></div>
          <strong class="wm-drop-title">Memproses file...</strong>
          <p class="wm-muted" id="wm-busy-text">${esc(hubState.progressText)}</p>
        </div>
      `
      : `
        <div class="wm-dropzone" id="wm-dropzone">
          <input type="file" id="wm-quick-file" accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.rtf,.odt,.odp,.ods,.png,.jpg,.jpeg,.webp,application/pdf,image/*" hidden>
          <div class="wm-drop-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="17 8 12 3 7 8"></polyline>
              <line x1="12" y1="3" x2="12" y2="15"></line>
            </svg>
          </div>
          <strong class="wm-drop-title">Pilih atau tarik file ke sini</strong>
          <p class="wm-muted">Otomatis langsung jadi PDF ber-watermark logo JOKI.IN di depan teks (ukuran kertas &amp; tampilan dokumen asli tetap sama).</p>
          <div class="wm-format-pills">
            <span class="wm-pill">PDF</span>
            <span class="wm-pill">Word / PPT / Excel*</span>
            <span class="wm-pill">PNG / JPG / WebP</span>
          </div>
          <button type="button" id="wm-pick-btn" class="wm-btn wm-btn-primary">Pilih File &amp; Auto Watermark</button>
          <span class="wm-drop-note">*Konversi Office otomatis aktif saat Laptop Engine menyala; PDF &amp; Gambar selalu jalan di HP/perangkat admin via Rust WASM. Tidak disimpan di Supabase.</span>
        </div>
      `;

    body.innerHTML = `
      ${engineBannerHtml()}
      ${protectionHtml}
      ${hubState.errorText ? `<div class="wm-callout wm-callout-blocked">${esc(hubState.errorText)}</div>` : ''}
      ${hubState.result ? resultHtml : dropzoneHtml}
    `;

    bindEngineBarEvents(root);
    for (const pBtn of body.querySelectorAll('[data-prot-mode]')) {
      pBtn.addEventListener('click', () => {
        hubState.protectionMode = pBtn.dataset.protMode === 'vector' ? 'vector' : 'locked';
        saveLocal(LS_PROTECTION_MODE, hubState.protectionMode);
        if (!hubState.processing) renderUploadBody(root);
      });
    }

    if (hubState.result) {
      body.querySelector('#wm-res-download').addEventListener('click', () => {
        triggerDownloadBytes(hubState.result.pdfBytes, hubState.result.filename);
      });
      body.querySelector('#wm-res-new').addEventListener('click', () => {
        hubState.result = null;
        hubState.errorText = '';
        if (inlineViewer.pdfDoc) {
          try { void inlineViewer.pdfDoc.destroy(); } catch {}
          inlineViewer.pdfDoc = null;
        }
        renderUploadBody(root);
      });
      body.querySelector('#wm-in-prev').addEventListener('click', () => {
        if (inlineViewer.page > 1) void renderInlinePage(inlineViewer.page - 1);
      });
      body.querySelector('#wm-in-next').addEventListener('click', () => {
        if (inlineViewer.pdfDoc && inlineViewer.page < inlineViewer.pdfDoc.numPages) {
          void renderInlinePage(inlineViewer.page + 1);
        }
      });
      body.querySelector('#wm-in-page').addEventListener('change', (e) => {
        if (!inlineViewer.pdfDoc) return;
        const p = Math.max(1, Math.min(inlineViewer.pdfDoc.numPages, Math.round(Number(e.target.value) || 1)));
        void renderInlinePage(p);
      });
      body.querySelector('#wm-in-zout').addEventListener('click', () => {
        inlineViewer.scale = Math.max(0.4, Number((inlineViewer.scale - 0.15).toFixed(2)));
        void renderInlinePage(inlineViewer.page);
      });
      body.querySelector('#wm-in-zin').addEventListener('click', () => {
        inlineViewer.scale = Math.min(2.5, Number((inlineViewer.scale + 0.15).toFixed(2)));
        void renderInlinePage(inlineViewer.page);
      });
      body.querySelector('#wm-in-fit').addEventListener('click', () => void fitInlineWidth());
      return;
    }

    const dropzone = body.querySelector('#wm-dropzone');
    const fileInput = body.querySelector('#wm-quick-file');
    const pickBtn = body.querySelector('#wm-pick-btn');
    if (pickBtn && fileInput) {
      pickBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0];
        if (f) void processUploadedFile(f, root);
        fileInput.value = '';
      });
    }
    if (dropzone) {
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const f = e.dataTransfer?.files?.[0];
        if (f) void processUploadedFile(f, root);
      });
    }
  }

  // ========================================================
  // Secondary Tab: Tautkan Order (Payment-Gated Order Workflow)
  // ========================================================
  async function loadHubOrders(root) {
    const body = root.querySelector('#wm-hub-body');
    let errMsg = '';
    try {
      const data = await apiJson('/orders');
      hubState.orders = Array.isArray(data.orders) ? data.orders : [];
    } catch (err) {
      errMsg = err.message;
    }
    if (!body || !body.isConnected) return;
    if (errMsg) {
      body.innerHTML = `<div class="wm-callout wm-callout-blocked">Memerlukan Laptop Engine aktif untuk membaca &amp; menyimpan berkas per order. (${esc(errMsg)})</div>`;
      return;
    }

    const q = hubState.ordersSearch.trim().toLowerCase();
    const list = hubState.orders.filter((o) => {
      if (!hubState.showCancelledOrders && o.policy.canonicalStatus === 'CANCELLED') return false;
      if (!q) return true;
      return [o.orderCode, o.customer?.name, o.serviceName, o.paymentStatus]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });

    body.innerHTML = `
      <div class="wm-hub-toolbar">
        <input type="search" id="wm-hub-search" class="form-input" placeholder="Cari kode order atau customer..." value="${esc(hubState.ordersSearch)}">
        <label class="wm-check-label">
          <input type="checkbox" id="wm-show-cancel" ${hubState.showCancelledOrders ? 'checked' : ''}> Tampilkan batal
        </label>
        <button type="button" id="wm-purge-completed" class="wm-btn wm-btn-danger wm-btn-xs">Hapus Folder Selesai</button>
        <button type="button" id="wm-hub-refresh" class="wm-btn wm-btn-outline wm-btn-xs">Muat Ulang</button>
      </div>
      <p class="wm-privacy-bar">Penyimpanan lokal saja (tidak disimpan ke Supabase). Klik Hapus Folder Selesai untuk menghapus folder PDF order yang berstatus Selesai.</p>
      <div class="wm-table-wrap">
        <table class="wm-table">
          <thead><tr><th>Order</th><th>Customer</th><th>Status Bayar</th><th>Dokumen</th><th>Aksi</th></tr></thead>
          <tbody>
            ${
              list.length
                ? list.map((o) => {
                    const b = badgeMeta(o.policy.canonicalStatus);
                    const isCompleted = String(o.orderStatus || '').toLowerCase() === 'completed';
                    const docCount = Number(o.documentCount || 0);
                    return `
                      <tr>
                        <td><strong>${esc(o.orderCode)}</strong><div class="wm-sub">${esc(o.serviceName)}${isCompleted ? ' · Selesai' : ''}</div></td>
                        <td>${esc(o.customer?.name || '-')}</td>
                        <td><span class="wm-badge ${b.cls}">${esc(b.label)}</span></td>
                        <td>${docCount} PDF</td>
                        <td>
                          <div class="wm-doc-actions">
                            <button type="button" class="wm-btn wm-btn-outline wm-btn-xs" data-hub-open="${esc(o.orderCode)}">Kelola</button>
                            ${docCount > 0 ? `<button type="button" class="wm-btn wm-btn-danger wm-btn-xs" data-hub-del-folder="${esc(o.orderCode)}">Hapus Folder</button>` : ''}
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')
                : '<tr><td colspan="5" class="wm-empty">Tidak ada order aktif. Centang "Tampilkan batal" untuk melihat order dibatalkan.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    `;
    body.querySelector('#wm-hub-search').addEventListener('input', (e) => {
      hubState.ordersSearch = e.target.value;
      void loadHubOrders(root);
    });
    body.querySelector('#wm-show-cancel').addEventListener('change', (e) => {
      hubState.showCancelledOrders = Boolean(e.target.checked);
      void loadHubOrders(root);
    });
    body.querySelector('#wm-hub-refresh').addEventListener('click', () => void loadHubOrders(root));
    body.querySelector('#wm-purge-completed').addEventListener('click', async () => {
      try {
        const res = await apiJson('/purge-completed', { method: 'POST', body: '{}' });
        notify(`Folder selesai dibersihkan (${res.purgedOrders || 0} order, ${res.removedDocs || 0} dokumen dihapus).`);
        await loadHubOrders(root);
      } catch (err) {
        notify(err.message);
      }
    });
    for (const delBtn of body.querySelectorAll('[data-hub-del-folder]')) {
      delBtn.addEventListener('click', async () => {
        const key = delBtn.dataset.hubDelFolder;
        try {
          await apiJson(`/orders/${encodeURIComponent(key)}/folder`, { method: 'DELETE' });
          notify(`Folder lokal order ${key} berhasil dihapus.`);
          await loadHubOrders(root);
        } catch (err) {
          notify(err.message);
        }
      });
    }
    for (const btn of body.querySelectorAll('[data-hub-open]')) {
      btn.addEventListener('click', () => {
        const key = btn.dataset.hubOpen;
        body.innerHTML = `<button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-hub-back" style="margin-bottom:10px;">Kembali ke Daftar</button><div id="wm-hub-inline-detail"></div>`;
        body.querySelector('#wm-hub-back').addEventListener('click', () => void loadHubOrders(root));
        const inlineHost = body.querySelector('#wm-hub-inline-detail');
        void apiJson(`/orders/${encodeURIComponent(key)}/documents`)
          .then((d) => renderOrderDetailSection(inlineHost, key, d))
          .catch((err) => {
            inlineHost.innerHTML = `<div class="wm-callout wm-callout-blocked">${esc(err.message)}</div>`;
          });
      });
    }
  }

  // ========================================================
  // Secondary Tab: Riwayat Proses
  // ========================================================
  async function loadHubHistory(root) {
    const body = root.querySelector('#wm-hub-body');
    const localRows = loadLocalHistory();
    let serverRows = [];
    try {
      const qs = hubState.historyFilter.trim()
        ? `?orderId=${encodeURIComponent(hubState.historyFilter.trim())}&limit=100`
        : '?limit=100';
      const data = await apiJson(`/history${qs}`);
      serverRows = Array.isArray(data.entries) ? data.entries : [];
    } catch {
      // Show local history seamlessly when laptop is offline
    }
    const merged = serverRows.length ? serverRows : localRows;
    if (!body || !body.isConnected) return;
    body.innerHTML = `
      <div class="wm-hub-toolbar">
        <input type="search" id="wm-hist-filter" class="form-input" placeholder="Filter Order / Kode..." value="${esc(hubState.historyFilter)}">
        <button type="button" id="wm-hist-refresh" class="wm-btn wm-btn-outline wm-btn-xs">Muat Ulang</button>
        <button type="button" id="wm-hist-clear" class="wm-btn wm-btn-danger wm-btn-xs">Hapus Riwayat</button>
      </div>
      <p class="wm-privacy-bar">Log ringan di perangkat lokal saja (file dokumen tidak disimpan di sini maupun di Supabase; folder sementara Upload Cepat otomatis dihapus setelah selesai).</p>
      <div class="wm-table-wrap">
        <table class="wm-table">
          <thead><tr><th>Waktu</th><th>Sumber</th><th>Operasi</th><th>Hasil</th><th>Detail</th></tr></thead>
          <tbody>
            ${
              merged.length
                ? merged.map((h) => {
                    const cls = h.result === 'SUCCESS' || h.result === 'CACHE_HIT' ? 'wm-badge-paid' : h.result === 'BLOCKED' ? 'wm-badge-partial' : 'wm-badge-blocked';
                    const detail = [
                      h.filename || '',
                      h.engine || '',
                      h.pageCount ? `${h.pageCount} hal` : '',
                      h.durationMs !== undefined ? `${h.durationMs} ms` : '',
                      h.errorMessage || ''
                    ].filter(Boolean).join(' · ');
                    return `
                      <tr>
                        <td>${esc(formatDate(h.timestamp))}</td>
                        <td><strong>${esc(h.orderCode || 'UPLOAD-CEPAT')}</strong></td>
                        <td>${esc(h.processingType || '-')}</td>
                        <td><span class="wm-badge ${cls}">${esc(h.result)}</span></td>
                        <td class="wm-sub">${esc(detail || '-')}</td>
                      </tr>
                    `;
                  }).join('')
                : '<tr><td colspan="5" class="wm-empty">Belum ada riwayat pemrosesan watermark.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    `;
    body.querySelector('#wm-hist-refresh').addEventListener('click', () => {
      hubState.historyFilter = body.querySelector('#wm-hist-filter').value;
      void loadHubHistory(root);
    });
    body.querySelector('#wm-hist-clear').addEventListener('click', async () => {
      try {
        window.localStorage.removeItem(LS_LOCAL_HISTORY);
      } catch {}
      try {
        await apiJson('/history', { method: 'DELETE' });
      } catch {
        // Offline / WASM only still clears local history
      }
      notify('Riwayat pemrosesan watermark berhasil dihapus.');
      void loadHubHistory(root);
    });
  }

  // ========================================================
  // Secondary Tab: Konfigurasi Watermark & URL Laptop Engine
  // ========================================================
  async function loadHubConfig(root) {
    const body = root.querySelector('#wm-hub-body');
    try {
      const data = await apiJson('/config');
      if (data.config) {
        hubState.config = data.config;
        saveLocal(LS_CONFIG, JSON.stringify(data.config));
      }
    } catch {
      // Edit local config seamlessly when laptop is offline
    }
    if (!body || !body.isConnected) return;
    const c = hubState.config;
    body.innerHTML = `
      <form id="wm-cfg-form" class="wm-cfg-grid">
        <div class="form-group wm-cfg-full">
          <label class="form-label" for="wm-c-laptop">URL Engine Laptop (opsional untuk HP / GitHub Pages)</label>
          <input id="wm-c-laptop" type="url" class="form-input" placeholder="Contoh: http://192.168.10.232:3000" value="${esc(hubState.laptopUrl)}">
          <small class="wm-sub">Kosongkan bila membuka dari laptop sendiri. Bila laptop mati, otomatis beralih ke Rust WASM di HP admin.</small>
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-rot">Rotasi Diagonal (derajat)</label>
          <input id="wm-c-rot" type="number" class="form-input" min="-180" max="180" step="1" value="${esc(c.rotationDegrees)}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-op">Opasitas (%)</label>
          <input id="wm-c-op" type="number" class="form-input" min="2" max="50" step="1" value="${esc(Math.round(c.opacity * 100))}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-width">Lebar Logo (pt)</label>
          <input id="wm-c-width" type="number" class="form-input" min="20" max="300" step="1" value="${esc(c.logoWidthPt)}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-sx">Jarak Horizontal (pt)</label>
          <input id="wm-c-sx" type="number" class="form-input" min="40" max="500" step="1" value="${esc(c.horizontalSpacingPt)}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-sy">Jarak Vertikal (pt)</label>
          <input id="wm-c-sy" type="number" class="form-input" min="40" max="500" step="1" value="${esc(c.verticalSpacingPt)}" required>
        </div>
        <div class="form-group">
          <label class="form-label">Layout Pola</label>
          <input type="hidden" id="wm-c-layout" value="${esc(c.layout)}">
          ${dropdownHtml({
            id: 'wm-c-layout-dropdown',
            options: LAYOUT_OPTIONS,
            selectedValue: c.layout,
            fullWidth: true,
            ariaLabel: 'Pilih layout pola watermark'
          })}
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-hex">Monokrom Hex</label>
          <input id="wm-c-hex" type="text" class="form-input" pattern="^#[0-9A-Fa-f]{6}$" value="${esc(c.color.targetHex)}" required>
        </div>
        <div class="form-group">
          <label class="form-label" for="wm-c-cb">Kontras Shading</label>
          <input id="wm-c-cb" type="number" class="form-input" min="0.5" max="2.0" step="0.02" value="${esc(c.color.contrastBoost)}" required>
        </div>
        <div class="wm-cfg-actions">
          <button type="submit" class="wm-btn wm-btn-primary">Simpan Konfigurasi</button>
          <button type="button" id="wm-c-reset" class="wm-btn wm-btn-outline">Default PRD</button>
        </div>
      </form>
      <div id="wm-cfg-msg" class="wm-feedback wm-feedback-success" ${hubState.configMessage ? '' : 'hidden'}>${esc(hubState.configMessage)}</div>
    `;

    bindCustomDropdown(body, 'wm-c-layout-dropdown', LAYOUT_OPTIONS, (val) => {
      const hiddenInput = body.querySelector('#wm-c-layout');
      if (hiddenInput) hiddenInput.value = val;
    });

    const applyPatch = async (patch, newLaptopUrl) => {
      if (newLaptopUrl !== undefined) {
        hubState.laptopUrl = String(newLaptopUrl).trim();
        saveLocal(LS_ENGINE_URL, hubState.laptopUrl);
        hubState.laptopStatus.checked = false;
      }
      hubState.config = {
        ...hubState.config,
        ...patch,
        color: { ...hubState.config.color, ...(patch.color || {}) }
      };
      saveLocal(LS_CONFIG, JSON.stringify(hubState.config));

      let syncedServer = false;
      try {
        await apiJson('/config', { method: 'PUT', body: JSON.stringify(patch) });
        syncedServer = true;
      } catch {
        // Stored locally for WASM fallback
      }
      hubState.configMessage = syncedServer
        ? 'Konfigurasi tersimpan di perangkat ini & Laptop Engine.'
        : 'Konfigurasi tersimpan di perangkat ini (otomatis dipakai oleh mode Rust WASM).';
      notify(hubState.configMessage);
      void loadHubConfig(root);
    };

    body.querySelector('#wm-cfg-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void applyPatch(
        {
          rotationDegrees: Number(body.querySelector('#wm-c-rot').value),
          opacity: Number(body.querySelector('#wm-c-op').value) / 100,
          logoWidthPt: Number(body.querySelector('#wm-c-width').value),
          horizontalSpacingPt: Number(body.querySelector('#wm-c-sx').value),
          verticalSpacingPt: Number(body.querySelector('#wm-c-sy').value),
          layout: body.querySelector('#wm-c-layout').value,
          color: {
            mode: 'light-gray-monochrome',
            targetHex: body.querySelector('#wm-c-hex').value.trim(),
            contrastBoost: Number(body.querySelector('#wm-c-cb').value)
          }
        },
        body.querySelector('#wm-c-laptop').value
      );
    });

    body.querySelector('#wm-c-reset').addEventListener('click', () => {
      void applyPatch({
        version: '1.1.0',
        rotationDegrees: 35,
        opacity: 0.30,
        logoWidthPt: 90,
        horizontalSpacingPt: 145,
        verticalSpacingPt: 125,
        layout: 'staggered',
        color: { mode: 'light-gray-monochrome', targetHex: '#B4BAB7', contrastBoost: 1.12 }
      });
    });
  }

  // ========================================================
  // Order Detail Modal Integration (#detail-watermark-section)
  // ========================================================
  async function mountOrderDetail(order) {
    const host = document.getElementById('detail-watermark-section');
    if (!host || !order) return;
    const orderKey = String(order.order_code || order.id || '').trim();
    if (!orderKey) return;

    host.innerHTML = `<h3 class="odm-section-heading">DOKUMEN &amp; WATERMARK PREVIEW</h3><div class="wm-card"><p class="wm-muted">Memeriksa status pembayaran &amp; dokumen...</p></div>`;
    try {
      const data = await apiJson(`/orders/${encodeURIComponent(orderKey)}/documents`);
      if (!host.isConnected) return;
      renderOrderDetailSection(host, orderKey, data);
    } catch (err) {
      if (!host.isConnected) return;
      host.innerHTML = `<h3 class="odm-section-heading">DOKUMEN &amp; WATERMARK PREVIEW</h3><div class="wm-card wm-card-muted"><p class="wm-muted">${esc(err.message)}</p></div>`;
    }
  }

  function renderOrderDetailSection(host, orderKey, payload) {
    const policy = payload.policy;
    const badge = badgeMeta(policy.canonicalStatus);
    const docs = Array.isArray(payload.documents) ? payload.documents : [];
    const calloutCls = policy.canonicalStatus === 'PAID' ? 'wm-callout-paid' : policy.canonicalStatus === 'PARTIAL' ? 'wm-callout-partial' : 'wm-callout-blocked';

    const docsHtml = docs.length
      ? docs.map((doc) => {
          const actions = policy.canGeneratePreview
            ? `
              <button type="button" class="wm-btn wm-btn-primary wm-btn-xs" data-wm-gen="${esc(doc.id)}">Generate Preview</button>
              <button type="button" class="wm-btn wm-btn-outline wm-btn-xs" data-wm-view="preview" data-wm-doc="${esc(doc.id)}" data-wm-name="${esc(doc.filename)}">Lihat</button>
              <button type="button" class="wm-btn wm-btn-outline wm-btn-xs" data-wm-dl="preview" data-wm-doc="${esc(doc.id)}" data-wm-name="${esc(doc.filename)}">Unduh</button>
            `
            : policy.canAccessFinal
              ? `
                <button type="button" class="wm-btn wm-btn-primary wm-btn-xs" data-wm-view="final" data-wm-doc="${esc(doc.id)}" data-wm-name="${esc(doc.filename)}">Lihat Final</button>
                <button type="button" class="wm-btn wm-btn-outline wm-btn-xs" data-wm-dl="final" data-wm-doc="${esc(doc.id)}" data-wm-name="${esc(doc.filename)}">Unduh Final</button>
              `
              : `<span class="wm-badge wm-badge-blocked">Diblokir</span>`;
          return `
            <div class="wm-doc-row">
              <div class="wm-doc-info">
                <strong class="wm-doc-name">${esc(doc.filename)}</strong>
                <span class="wm-doc-meta">${doc.pageCount} hal · ${esc(formatBytes(doc.sizeBytes))}</span>
              </div>
              <div class="wm-doc-actions">${actions}</div>
            </div>
          `;
        }).join('')
      : '<p class="wm-muted">Belum ada PDF hasil pengerjaan pada order ini.</p>';

    host.innerHTML = `
      <h3 class="odm-section-heading">DOKUMEN &amp; WATERMARK PREVIEW</h3>
      <div class="wm-card">
        <div class="wm-card-top">
          <span class="wm-badge ${badge.cls}">${esc(badge.label)}</span>
          <div class="wm-doc-actions">
            ${docs.length ? '<button type="button" class="wm-btn wm-btn-danger wm-btn-xs wm-del-folder-btn">Hapus Folder Order</button>' : ''}
            <input type="file" accept="application/pdf,.pdf" class="wm-upload-input" hidden>
            <button type="button" class="wm-btn wm-btn-outline wm-btn-xs wm-upload-btn">Unggah PDF Hasil</button>
          </div>
        </div>
        <div class="wm-callout ${calloutCls}">${esc(policy.message)}</div>
        <div class="wm-doc-list">${docsHtml}</div>
        <div class="wm-feedback" hidden></div>
      </div>
    `;

    const feedback = host.querySelector('.wm-feedback');
    const showFb = (msg, tone = 'info') => {
      feedback.hidden = false;
      feedback.className = `wm-feedback wm-feedback-${tone}`;
      feedback.textContent = msg;
    };

    const delFolderBtn = host.querySelector('.wm-del-folder-btn');
    if (delFolderBtn) {
      delFolderBtn.addEventListener('click', async () => {
        try {
          await apiJson(`/orders/${encodeURIComponent(orderKey)}/folder`, { method: 'DELETE' });
          const refreshed = await apiJson(`/orders/${encodeURIComponent(orderKey)}/documents`);
          renderOrderDetailSection(host, orderKey, refreshed);
          notify(`Folder dokumen order ${orderKey} dihapus.`);
        } catch (err) {
          showFb(err.message, 'error');
        }
      });
    }

    const upInput = host.querySelector('.wm-upload-input');
    host.querySelector('.wm-upload-btn').addEventListener('click', () => upInput.click());
    upInput.addEventListener('change', async () => {
      const f = upInput.files?.[0];
      if (!f) return;
      showFb(`Mengunggah ${f.name}...`, 'info');
      try {
        const res = await apiFetch(`/orders/${encodeURIComponent(orderKey)}/documents`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf', 'X-Document-Filename': f.name },
          body: await f.arrayBuffer()
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || d.ok === false) throw new Error(d.message || 'Upload gagal.');
        const refreshed = await apiJson(`/orders/${encodeURIComponent(orderKey)}/documents`);
        renderOrderDetailSection(host, orderKey, refreshed);
      } catch (err) {
        showFb(err.message, 'error');
      } finally {
        upInput.value = '';
      }
    });

    for (const btn of host.querySelectorAll('[data-wm-gen]')) {
      btn.addEventListener('click', async () => {
        const docId = btn.dataset.wmGen;
        btn.disabled = true;
        showFb('Memproses watermark di Rust engine...', 'info');
        try {
          const r = await apiJson(`/orders/${encodeURIComponent(orderKey)}/documents/${encodeURIComponent(docId)}/preview`, { method: 'POST', body: '{}' });
          const refreshed = await apiJson(`/orders/${encodeURIComponent(orderKey)}/documents`);
          renderOrderDetailSection(host, orderKey, refreshed);
          await openPdfViewer(orderKey, docId, 'preview', r.preview.filename);
        } catch (err) {
          showFb(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    }
    for (const btn of host.querySelectorAll('[data-wm-view]')) {
      btn.addEventListener('click', () => void openPdfViewer(orderKey, btn.dataset.wmDoc, btn.dataset.wmView, btn.dataset.wmName));
    }
    for (const btn of host.querySelectorAll('[data-wm-dl]')) {
      btn.addEventListener('click', () => void downloadOrderPdf(orderKey, btn.dataset.wmDoc, btn.dataset.wmDl, btn.dataset.wmName));
    }
  }

  function ensureViewerModal() {
    let modal = document.getElementById('wm-pdf-viewer-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'wm-pdf-viewer-modal';
    modal.className = 'wm-viewer-overlay';
    modal.hidden = true;
    modal.innerHTML = `
      <div class="wm-viewer-dialog" role="dialog" aria-modal="true" aria-label="Pratinjau Dokumen PDF">
        <div class="wm-viewer-header">
          <div class="wm-viewer-title-wrap"><strong id="wm-viewer-title">Pratinjau PDF</strong><span id="wm-viewer-mode" class="wm-badge"></span></div>
          <div class="wm-viewer-controls">
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-v-prev">Sebelumnya</button>
            <span class="wm-viewer-page-info">Hal <input type="number" id="wm-v-page" min="1" value="1" class="wm-page-input"> / <strong id="wm-v-total">0</strong></span>
            <button type="button" class="wm-btn wm-btn-ghost wm-btn-xs" id="wm-v-next">Berikutnya</button>
            <button type="button" class="wm-btn wm-btn-outline wm-btn-xs" id="wm-v-download">Unduh PDF</button>
            <button type="button" class="wm-btn wm-btn-outline wm-btn-xs" id="wm-v-close">Tutup</button>
          </div>
        </div>
        <div class="wm-viewer-stage" id="wm-v-stage">
          <div class="wm-viewer-state" id="wm-v-loading" hidden><div class="wm-spinner"></div><p>Memuat PDF...</p></div>
          <div class="wm-viewer-state wm-viewer-error" id="wm-v-error" hidden><p id="wm-v-error-text"></p></div>
          <div class="wm-canvas-wrap" id="wm-v-canvas-wrap" hidden><canvas id="wm-v-canvas"></canvas></div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#wm-v-close').addEventListener('click', () => { modal.hidden = true; });
    modal.querySelector('#wm-v-download').addEventListener('click', () => {
      if (modalViewer.activeBytes) triggerDownloadBytes(modalViewer.activeBytes, modalViewer.activeFilename);
    });
    modal.querySelector('#wm-v-prev').addEventListener('click', () => { if (modalViewer.page > 1) void renderModalPage(modalViewer.page - 1); });
    modal.querySelector('#wm-v-next').addEventListener('click', () => { if (modalViewer.pdfDoc && modalViewer.page < modalViewer.pdfDoc.numPages) void renderModalPage(modalViewer.page + 1); });
    return modal;
  }

  async function renderModalPage(num) {
    if (!modalViewer.pdfDoc) return;
    modalViewer.page = num;
    const page = await modalViewer.pdfDoc.getPage(num);
    const vp = page.getViewport({ scale: modalViewer.scale });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.getElementById('wm-v-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = `${Math.floor(vp.width)}px`;
    canvas.style.height = `${Math.floor(vp.height)}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    document.getElementById('wm-v-loading').hidden = true;
    document.getElementById('wm-v-error').hidden = true;
    document.getElementById('wm-v-canvas-wrap').hidden = false;
    document.getElementById('wm-v-page').value = String(num);
    document.getElementById('wm-v-total').textContent = String(modalViewer.pdfDoc.numPages);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
  }

  async function openPdfViewer(orderKey, documentId, mode, filenameHint) {
    const modal = ensureViewerModal();
    modal.hidden = false;
    document.getElementById('wm-v-loading').hidden = false;
    document.getElementById('wm-v-error').hidden = true;
    document.getElementById('wm-v-canvas-wrap').hidden = true;
    document.getElementById('wm-viewer-title').textContent = filenameHint || 'Pratinjau PDF';
    const mb = document.getElementById('wm-viewer-mode');
    mb.className = mode === 'final' ? 'wm-badge wm-badge-paid' : 'wm-badge wm-badge-partial';
    mb.textContent = mode === 'final' ? 'FINAL BERSIH' : 'PREVIEW WATERMARK';
    try {
      const ep = mode === 'final'
        ? `/orders/${encodeURIComponent(orderKey)}/documents/${encodeURIComponent(documentId)}/final`
        : `/orders/${encodeURIComponent(orderKey)}/documents/${encodeURIComponent(documentId)}/preview`;
      const res = await apiFetch(ep);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      modalViewer.activeBytes = new Uint8Array(buf.slice(0));
      modalViewer.activeFilename = filenameHint || 'document.pdf';
      const pdfjs = await ensurePdfJs();
      modalViewer.pdfDoc = await pdfjs.getDocument({ data: buf }).promise;
      const p1 = await modalViewer.pdfDoc.getPage(1);
      const vp1 = p1.getViewport({ scale: 1 });
      modalViewer.scale = Number(Math.min(1.4, Math.max(0.5, ((document.getElementById('wm-v-stage')?.clientWidth || 720) - 48) / vp1.width)).toFixed(2));
      await renderModalPage(1);
    } catch (err) {
      document.getElementById('wm-v-loading').hidden = true;
      document.getElementById('wm-v-error').hidden = false;
      document.getElementById('wm-v-error-text').textContent = err.message;
    }
  }

  async function downloadOrderPdf(orderKey, documentId, mode, fallbackName) {
    try {
      const ep = mode === 'final'
        ? `/orders/${encodeURIComponent(orderKey)}/documents/${encodeURIComponent(documentId)}/final?download=1`
        : `/orders/${encodeURIComponent(orderKey)}/documents/${encodeURIComponent(documentId)}/preview?download=1`;
      const res = await apiFetch(ep);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `HTTP ${res.status}`);
      triggerDownloadBytes(new Uint8Array(await res.arrayBuffer()), fallbackName || 'document.pdf');
    } catch (err) {
      notify(err.message);
    }
  }

  async function purgeOrderFolderIfExists(orderKey) {
    if (!orderKey) return;
    try {
      await apiJson(`/orders/${encodeURIComponent(String(orderKey))}/folder`, { method: 'DELETE' });
    } catch {
      // Ignore quietly if laptop engine is offline or order has no local folder
    }
  }

  window.WorkplaceWatermark = {
    mountOrderDetail,
    renderBerkasHub,
    openPdfViewer,
    purgeOrderFolderIfExists
  };
})();
