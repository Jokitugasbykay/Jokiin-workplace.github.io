'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { AuthError, createSupabaseReadOnlyAdapters } = require('./authAndOrders.cjs');
const { WatermarkConfigError, WatermarkConfigStore, mergeWatermarkConfig } = require('./configStore.cjs');
const {
  DocumentStorage,
  DocumentStorageError,
  sanitizeFilename,
  validateUploadBasics
} = require('./documentStorage.cjs');
const { ProcessingHistoryStore } = require('./historyStore.cjs');
const { ALL_OFFICE_EXTS, OfficeConversionError, convertOfficeToPdf, detectOfficeCapabilities } = require('./officeConverter.cjs');
const { evaluatePaymentPolicy } = require('./paymentPolicy.cjs');
const { RustEngineError, RustWatermarkBridge } = require('./rustBridge.cjs');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function applyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Document-Filename, X-Watermark-Config, X-Watermark-Protection'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Disposition, X-Jokiin-Engine-Mode, X-Jokiin-Document-Mode, X-Jokiin-Page-Count, X-Jokiin-Duration-Ms, X-Jokiin-Tiles-Drawn'
  );
}

const CLIENT_VALIDATION_CODES = new Set([
  'EMPTY_FILE',
  'FILE_TOO_LARGE',
  'INVALID_MIME_TYPE',
  'INVALID_PDF_SIGNATURE',
  'ENCRYPTED_PDF',
  'UNSUPPORTED_DIGITAL_SIGNATURE',
  'UNSUPPORTED_XFA_FORM',
  'UNSUPPORTED_PDF_FEATURE',
  'MALFORMED_PDF',
  'EMPTY_PDF'
]);

function applyApiSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

function sendJson(res, statusCode, body) {
  applyApiSecurityHeaders(res);
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(payload.byteLength));
  res.end(payload);
}

function sendPdf(res, pdfBytes, filename, download, extraHeaders = {}) {
  applyApiSecurityHeaders(res);
  const safeName = String(filename || 'document.pdf').replace(/["\\\r\n]/g, '_');
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(pdfBytes.byteLength));
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(Buffer.from(pdfBytes));
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        settled = true;
        const err = new Error(`Ukuran payload melebihi batas maksimum ${(maxBytes / (1024 * 1024)).toFixed(1)} MB.`);
        err.code = 'FILE_TOO_LARGE';
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      err.statusCode = 400;
      reject(err);
    });
  });
}

async function readJsonBody(req, maxBytes = 128 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  if (buf.byteLength === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Body JSON harus berupa objek.');
      err.statusCode = 400;
      err.code = 'INVALID_JSON';
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err.code === 'INVALID_JSON') throw err;
    const out = new Error('Format JSON tidak valid.');
    out.statusCode = 400;
    out.code = 'INVALID_JSON';
    throw out;
  }
}

function extractMultipartFile(rawBody, contentTypeHeader) {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentTypeHeader);
  if (!boundaryMatch) {
    const err = new Error('Header boundary multipart tidak ditemukan.');
    err.statusCode = 400;
    err.code = 'INVALID_MULTIPART';
    throw err;
  }
  const delimiter = Buffer.from(`--${boundaryMatch[1] || boundaryMatch[2]}`, 'latin1');
  const headerSep = Buffer.from('\r\n\r\n', 'latin1');
  let pos = rawBody.indexOf(delimiter);

  while (pos !== -1) {
    const partStart = pos + delimiter.length;
    if (rawBody[partStart] === 0x2d && rawBody[partStart + 1] === 0x2d) break;
    const nextBoundary = rawBody.indexOf(delimiter, partStart);
    if (nextBoundary === -1) break;

    const sliceStart = rawBody[partStart] === 0x0d && rawBody[partStart + 1] === 0x0a ? partStart + 2 : partStart;
    const sliceEnd =
      nextBoundary >= 2 && rawBody[nextBoundary - 2] === 0x0d && rawBody[nextBoundary - 1] === 0x0a
        ? nextBoundary - 2
        : nextBoundary;
    const partSlice = rawBody.subarray(sliceStart, sliceEnd);
    const sepIdx = partSlice.indexOf(headerSep);
    if (sepIdx !== -1) {
      const headersText = partSlice.subarray(0, sepIdx).toString('utf8');
      const bodyData = partSlice.subarray(sepIdx + 4);
      const dispMatch = /content-disposition:[^\r\n]*filename="([^"]+)"/i.exec(headersText);
      if (dispMatch) {
        const mimeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headersText);
        return {
          filename: dispMatch[1],
          mimeType: mimeMatch ? mimeMatch[1].trim().toLowerCase() : 'application/pdf',
          data: Buffer.from(bodyData)
        };
      }
    }
    pos = nextBoundary;
  }

  const err = new Error('File PDF tidak ditemukan dalam unggahan multipart.');
  err.statusCode = 400;
  err.code = 'MISSING_FILE';
  throw err;
}

function buildPreviewDownloadName(orderCode, originalFilename) {
  const safeBase = sanitizeFilename(originalFilename).replace(/\.pdf$/i, '');
  const safeCode = String(orderCode || 'ORDER').replace(/[^A-Za-z0-9_-]/g, '');
  return `PREVIEW-${safeCode}-${safeBase}.pdf`;
}

function createWatermarkRouter(options = {}) {
  const projectRoot = path.resolve(options.projectRoot);
  const dataDir = path.resolve(options.dataDir || path.join(projectRoot, 'watermark-data'));
  const configStore = new WatermarkConfigStore(projectRoot, options.configPath);
  const storage = new DocumentStorage(dataDir);
  storage.cleanupTempFiles(0);

  const history = new ProcessingHistoryStore(
    path.join(dataDir, 'history', 'processing-history.jsonl')
  );
  const rustBridge = new RustWatermarkBridge({
    projectRoot,
    tmpDir: storage.tmpDir,
    binaryPath: options.rustBinaryPath
  });

  const adapters = options.adapters || createSupabaseReadOnlyAdapters(options.supabase);

  function toPublicDocument(doc, configFingerprint) {
    let hasCachedPreview;
    if (configFingerprint) {
      const cacheKey = DocumentStorage.computePreviewCacheKey({
        orderId: doc.orderId,
        documentId: doc.id,
        originalSha256: doc.sha256,
        configFingerprint
      });
      hasCachedPreview = storage.hasCachedPreview(cacheKey);
    }
    return {
      id: doc.id,
      orderId: doc.orderId,
      customerId: doc.customerId,
      filename: doc.filename,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      sha256: doc.sha256,
      pageCount: doc.pageCount,
      uploadedAt: doc.uploadedAt,
      uploadedBy: doc.uploadedBy,
      ...(hasCachedPreview !== undefined ? { hasCachedPreview } : {})
    };
  }

  async function resolveOrderAndOwnedDocument(orderKey, documentId, adminSession, expectedCustomerId) {
    const order = await adapters.fetchOrderByKey(orderKey, adminSession);
    if (!order) {
      const err = new Error('Order tidak ditemukan.');
      err.statusCode = 404;
      err.code = 'ORDER_NOT_FOUND';
      throw err;
    }

    const policy = evaluatePaymentPolicy(order.paymentStatus);

    if (expectedCustomerId && String(expectedCustomerId).trim() !== String(order.customer.id)) {
      history.record({
        orderId: order.id,
        orderCode: order.orderCode,
        documentId,
        paymentStatusSnapshot: order.paymentStatus,
        canonicalPaymentStatus: policy.canonicalStatus,
        processingType: 'BLOCKED_ACCESS',
        result: 'BLOCKED',
        actorAdminId: adminSession.adminId,
        errorCode: 'CROSS_CUSTOMER_ACCESS',
        errorMessage: 'Identitas customer tidak cocok dengan pemilik order.'
      });
      const err = new Error('Akses lintas customer ditolak.');
      err.statusCode = 403;
      err.code = 'CROSS_CUSTOMER_ACCESS';
      err.policy = policy;
      throw err;
    }

    const doc = storage.findDocumentById(documentId);
    if (!doc) {
      const err = new Error('Dokumen tidak ditemukan pada order ini.');
      err.statusCode = 404;
      err.code = 'DOCUMENT_NOT_FOUND';
      throw err;
    }

    if (String(doc.orderId) !== String(order.id) || String(doc.customerId) !== String(order.customer.id)) {
      history.record({
        orderId: order.id,
        orderCode: order.orderCode,
        documentId,
        paymentStatusSnapshot: order.paymentStatus,
        canonicalPaymentStatus: policy.canonicalStatus,
        processingType: 'BLOCKED_ACCESS',
        result: 'BLOCKED',
        actorAdminId: adminSession.adminId,
        errorCode: 'CROSS_CUSTOMER_DOCUMENT_ACCESS',
        errorMessage: 'Dokumen yang diminta bukan milik order atau customer ini.'
      });
      const err = new Error('Akses ditolak. Dokumen tersebut milik order atau customer lain.');
      err.statusCode = 403;
      err.code = 'CROSS_CUSTOMER_DOCUMENT_ACCESS';
      err.policy = policy;
      throw err;
    }

    return { order, document: doc, policy };
  }

  async function generatePreviewForDocument(order, document, policy, adminSession) {
    const startMs = Date.now();
    if (!policy.canGeneratePreview) {
      history.record({
        orderId: order.id,
        orderCode: order.orderCode,
        documentId: document.id,
        paymentStatusSnapshot: order.paymentStatus,
        canonicalPaymentStatus: policy.canonicalStatus,
        processingType: 'BLOCKED_ACCESS',
        result: 'BLOCKED',
        actorAdminId: adminSession.adminId,
        errorCode: policy.reasonCode,
        errorMessage: policy.message
      });
      const err = new Error(
        policy.canonicalStatus === 'PAID'
          ? 'Order sudah lunas (PAID). Gunakan akses Dokumen Final tanpa watermark.'
          : policy.message
      );
      err.statusCode = 403;
      err.code = policy.reasonCode;
      err.policy = policy;
      throw err;
    }

    const { config, logoPath, configFilePath, fingerprint } = configStore.getConfigWithFingerprint();
    const cacheKey = DocumentStorage.computePreviewCacheKey({
      orderId: order.id,
      documentId: document.id,
      originalSha256: document.sha256,
      configFingerprint: fingerprint
    });

    const cached = storage.readCachedPreview(cacheKey);
    if (cached) {
      const durationMs = Date.now() - startMs;
      history.record({
        orderId: order.id,
        orderCode: order.orderCode,
        documentId: document.id,
        paymentStatusSnapshot: order.paymentStatus,
        canonicalPaymentStatus: policy.canonicalStatus,
        processingType: 'GENERATE_PREVIEW',
        result: 'CACHE_HIT',
        actorAdminId: adminSession.adminId,
        cacheKey,
        pageCount: document.pageCount,
        durationMs
      });
      return {
        pdfBytes: cached,
        filename: buildPreviewDownloadName(order.orderCode, document.filename),
        cacheHit: true,
        cacheKey,
        pageCount: document.pageCount,
        durationMs,
        sizeBytes: cached.byteLength
      };
    }

    const previewTargetPath = storage.resolvePreviewTargetPath(cacheKey);
    try {
      const originalAbsPath = storage.resolveOriginalAbsolutePath(document.storageRelPath);
      const report = await rustBridge.watermarkPdfFile({
        inputAbsPath: originalAbsPath,
        outputAbsPath: previewTargetPath,
        logoAbsPath: logoPath,
        configAbsPath: configFilePath,
        timeoutMs: config.processingTimeoutMs
      });

      if (report.inputSha256 !== document.sha256) {
        if (fs.existsSync(previewTargetPath)) fs.rmSync(previewTargetPath, { force: true });
        throw new DocumentStorageError(
          'ORIGINAL_INTEGRITY_FAILED',
          'Integritas dokumen original gagal diverifikasi saat pemrosesan Rust.'
        );
      }

      storage.registerGeneratedPreview(
        {
          orderId: order.id,
          documentId: document.id,
          originalSha256: document.sha256,
          configFingerprint: fingerprint
        },
        report.outputBytes
      );

      const emittedBytes = storage.readCachedPreview(cacheKey);
      if (!emittedBytes) {
        throw new DocumentStorageError('PREVIEW_READ_FAILED', 'Gagal membaca preview hasil Rust engine.');
      }

      history.record({
        orderId: order.id,
        orderCode: order.orderCode,
        documentId: document.id,
        paymentStatusSnapshot: order.paymentStatus,
        canonicalPaymentStatus: policy.canonicalStatus,
        processingType: 'GENERATE_PREVIEW',
        result: 'SUCCESS',
        actorAdminId: adminSession.adminId,
        cacheKey,
        pageCount: report.pageCount,
        durationMs: report.durationMs
      });

      return {
        pdfBytes: emittedBytes,
        filename: buildPreviewDownloadName(order.orderCode, document.filename),
        cacheHit: false,
        cacheKey,
        pageCount: report.pageCount,
        durationMs: report.durationMs,
        sizeBytes: emittedBytes.byteLength
      };
    } catch (err) {
      const code = err.code || 'WATERMARK_PROCESSING_FAILED';
      history.record({
        orderId: order.id,
        orderCode: order.orderCode,
        documentId: document.id,
        paymentStatusSnapshot: order.paymentStatus,
        canonicalPaymentStatus: policy.canonicalStatus,
        processingType: 'GENERATE_PREVIEW',
        result: 'FAILED',
        actorAdminId: adminSession.adminId,
        durationMs: Date.now() - startMs,
        errorCode: code,
        errorMessage: err.message
      });
      if (err instanceof RustEngineError) {
        const out = new Error(err.message);
        out.code = err.code;
        out.statusCode = CLIENT_VALIDATION_CODES.has(err.code) ? 422 : 500;
        out.policy = policy;
        throw out;
      }
      throw err;
    }
  }

  async function handle(req, res) {
    const method = (req.method || 'GET').toUpperCase();
    const rawUrl = String(req.url || '/');
    const url = new URL(rawUrl, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);

    applyCorsHeaders(req, res);
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      // Public non-sensitive engine health check (also tells remote phones whether laptop engine is online)
      if (method === 'GET' && pathname === '/api/watermark/health') {
        const cfg = configStore.getConfig();
        const officeCaps = detectOfficeCapabilities();
        sendJson(res, 200, {
          ok: true,
          engine: 'rust-native',
          host: 'laptop',
          binaryAvailable: rustBridge.isBinaryAvailable(),
          officeAvailable: officeCaps.available,
          capabilities: {
            pdf: rustBridge.isBinaryAvailable(),
            image: rustBridge.isBinaryAvailable(),
            office: officeCaps.available
          },
          version: cfg.version
        });
        return;
      }

      // All other /api/watermark/* endpoints require verified Workplace admin JWT
      const adminSession = await adapters.verifyAdminRequest(req);

      // Helpers for ephemeral isolated job folders (deleted immediately after completion, never stored in Supabase)
      const createEphemeralJobDir = () => {
        const jobDir = path.join(storage.tmpDir, `job-${crypto.randomUUID()}`);
        fs.mkdirSync(jobDir, { recursive: true });
        return jobDir;
      };
      const removeJobDir = (jobDir) => {
        try {
          if (jobDir && fs.existsSync(jobDir)) {
            fs.rmSync(jobDir, { recursive: true, force: true });
          }
        } catch {
          // ignore cleanup errors
        }
      };
      const resolveConfigForDirectJob = (jobDir) => {
        const baseConfig = configStore.getConfig();
        const overrideHeader = req.headers['x-watermark-config'];
        if (typeof overrideHeader === 'string' && overrideHeader.trim()) {
          const parsedOverride = JSON.parse(overrideHeader);
          const effectiveConfig = mergeWatermarkConfig(baseConfig, parsedOverride);
          const cfgPath = path.join(jobDir, 'cfg.json');
          fs.writeFileSync(cfgPath, JSON.stringify(effectiveConfig), 'utf8');
          return { effectiveConfig, activeConfigPath: cfgPath };
        }
        return { effectiveConfig: baseConfig, activeConfigPath: configStore.getConfigFilePath() };
      };

      // POST /api/watermark/convert-office — Convert Word/PPT/Excel to PDF cleanly in ephemeral job folder
      if (method === 'POST' && pathname === '/api/watermark/convert-office') {
        const baseConfig = configStore.getConfig();
        const originalName = String(req.headers['x-document-filename'] || 'dokumen.docx');
        const ext = path.extname(path.basename(originalName)).toLowerCase();
        if (!ALL_OFFICE_EXTS.has(ext)) {
          sendJson(res, 422, {
            ok: false,
            errorCode: 'UNSUPPORTED_FILE_TYPE',
            message: `Format file ${ext || '(tanpa ekstensi)'} bukan dokumen Office.`
          });
          return;
        }
        const fileBuffer = await readRawBody(req, baseConfig.maxPdfSizeBytes);
        if (!fileBuffer || fileBuffer.byteLength === 0) {
          sendJson(res, 422, { ok: false, errorCode: 'EMPTY_FILE', message: 'File Office kosong.' });
          return;
        }
        const jobDir = createEphemeralJobDir();
        try {
          const inPath = path.join(jobDir, `in${ext}`);
          const outPath = path.join(jobDir, 'converted.pdf');
          fs.writeFileSync(inPath, fileBuffer);
          await convertOfficeToPdf(inPath, outPath, Math.max(45000, baseConfig.processingTimeoutMs));
          const pdfBytes = fs.readFileSync(outPath);
          sendPdf(res, pdfBytes, 'converted.pdf', false, {
            'X-Jokiin-Engine-Mode': 'LAPTOP_OFFICE_CONVERT'
          });
          return;
        } catch (err) {
          if (err instanceof OfficeConversionError) {
            sendJson(res, err.statusCode, { ok: false, errorCode: err.code, message: err.message });
            return;
          }
          throw err;
        } finally {
          removeJobDir(jobDir);
        }
      }

      // POST /api/watermark/direct-locked — Bake foreground watermark permanently into JWMK1 page bundle via Rust
      if (method === 'POST' && pathname === '/api/watermark/direct-locked') {
        const startMs = Date.now();
        const baseConfig = configStore.getConfig();
        const maxBundleBytes = Math.max(baseConfig.maxPdfSizeBytes, 128 * 1024 * 1024);
        const bundleBuffer = await readRawBody(req, maxBundleBytes);
        if (!bundleBuffer || bundleBuffer.byteLength === 0) {
          sendJson(res, 422, { ok: false, errorCode: 'EMPTY_FILE', message: 'Bundle halaman kosong.' });
          return;
        }

        const originalName = String(req.headers['x-document-filename'] || 'dokumen.pdf');
        const ext = path.extname(path.basename(originalName)).toLowerCase();
        const baseStem =
          path.basename(originalName, ext).replace(/[^A-Za-z0-9._\- ]+/g, '_').trim().slice(0, 100) || 'dokumen';
        const downloadName = `WATERMARK-${baseStem}.pdf`;

        const jobDir = createEphemeralJobDir();
        try {
          let effectiveConfig;
          let activeConfigPath;
          try {
            ({ effectiveConfig, activeConfigPath } = resolveConfigForDirectJob(jobDir));
          } catch {
            sendJson(res, 400, { ok: false, errorCode: 'INVALID_CONFIG', message: 'Header X-Watermark-Config bukan JSON valid.' });
            return;
          }

          const logoAbsPath = configStore.resolveLogoAbsolutePath(effectiveConfig);
          const bundlePath = path.join(jobDir, 'pages.jwmk1');
          const outTmp = path.join(jobDir, 'locked-out.pdf');
          fs.writeFileSync(bundlePath, bundleBuffer);

          const report = await rustBridge.watermarkLockedBundleFile({
            bundleAbsPath: bundlePath,
            outputAbsPath: outTmp,
            logoAbsPath,
            configAbsPath: activeConfigPath,
            timeoutMs: Math.max(60000, effectiveConfig.processingTimeoutMs)
          });

          const pdfBytes = fs.readFileSync(outTmp);
          const durationMs = Date.now() - startMs;
          history.record({
            orderId: 'DIRECT',
            orderCode: 'UPLOAD-CEPAT',
            documentId: null,
            paymentStatusSnapshot: 'DIRECT',
            canonicalPaymentStatus: 'PARTIAL',
            processingType: 'DIRECT_LOCKED',
            result: 'SUCCESS',
            actorAdminId: adminSession.adminId,
            pageCount: report.pageCount,
            durationMs
          });

          sendPdf(res, pdfBytes, downloadName, false, {
            'X-Jokiin-Engine-Mode': 'LAPTOP_RUST_NATIVE',
            'X-Jokiin-Document-Mode': 'LOCKED_FOREGROUND_WATERMARK',
            'X-Jokiin-Page-Count': String(report.pageCount),
            'X-Jokiin-Tiles-Drawn': String(report.totalTilesDrawn || 0),
            'X-Jokiin-Duration-Ms': String(durationMs)
          });
          return;
        } catch (err) {
          const code = err.code || 'WATERMARK_PROCESSING_FAILED';
          history.record({
            orderId: 'DIRECT',
            orderCode: 'UPLOAD-CEPAT',
            documentId: null,
            paymentStatusSnapshot: 'DIRECT',
            canonicalPaymentStatus: 'PARTIAL',
            processingType: 'DIRECT_LOCKED',
            result: 'FAILED',
            actorAdminId: adminSession.adminId,
            durationMs: Date.now() - startMs,
            errorCode: code,
            errorMessage: err.message
          });
          if (err instanceof RustEngineError) {
            const status = CLIENT_VALIDATION_CODES.has(err.code) ? 422 : 500;
            sendJson(res, status, { ok: false, errorCode: err.code, message: err.message });
            return;
          }
          throw err;
        } finally {
          removeJobDir(jobDir);
        }
      }

      // POST /api/watermark/direct — Upload any supported file (PDF, Image, Office) -> Instant Watermarked PDF
      if (method === 'POST' && pathname === '/api/watermark/direct') {
        const startMs = Date.now();
        const baseConfig = configStore.getConfig();
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        const protectionHeader = String(req.headers['x-watermark-protection'] || 'locked').toLowerCase();
        const useLockedImage = protectionHeader !== 'vector';

        let originalName = 'dokumen.pdf';
        let fileBuffer;
        if (contentType.includes('multipart/form-data')) {
          const raw = await readRawBody(req, baseConfig.maxPdfSizeBytes + 512 * 1024);
          const extracted = extractMultipartFile(raw, String(req.headers['content-type'] || ''));
          originalName = extracted.filename;
          fileBuffer = extracted.data;
        } else {
          fileBuffer = await readRawBody(req, baseConfig.maxPdfSizeBytes);
          originalName = String(req.headers['x-document-filename'] || 'dokumen.pdf');
        }

        if (!fileBuffer || fileBuffer.byteLength === 0) {
          sendJson(res, 422, { ok: false, errorCode: 'EMPTY_FILE', message: 'File yang diunggah kosong.' });
          return;
        }

        const ext = path.extname(path.basename(originalName)).toLowerCase() || '.pdf';
        const baseStem = path
          .basename(originalName, ext)
          .replace(/[^A-Za-z0-9._\- ]+/g, '_')
          .trim()
          .slice(0, 100) || 'dokumen';
        const downloadName = `WATERMARK-${baseStem}.pdf`;

        const jobDir = createEphemeralJobDir();
        try {
          let effectiveConfig;
          let activeConfigPath;
          try {
            ({ effectiveConfig, activeConfigPath } = resolveConfigForDirectJob(jobDir));
          } catch {
            sendJson(res, 400, { ok: false, errorCode: 'INVALID_CONFIG', message: 'Header X-Watermark-Config bukan JSON valid.' });
            return;
          }

          const logoAbsPath = configStore.resolveLogoAbsolutePath(effectiveConfig);
          const inputTmp = path.join(jobDir, `direct-in${ext}`);
          const outTmp = path.join(jobDir, 'direct-out.pdf');
          fs.writeFileSync(inputTmp, fileBuffer);
          let report;

          if (ext === '.pdf') {
            report = await rustBridge.watermarkPdfFile({
              inputAbsPath: inputTmp,
              outputAbsPath: outTmp,
              logoAbsPath,
              configAbsPath: activeConfigPath,
              timeoutMs: effectiveConfig.processingTimeoutMs
            });
          } else if (IMAGE_EXTS.has(ext)) {
            report = await rustBridge.watermarkImageFile({
              inputAbsPath: inputTmp,
              outputAbsPath: outTmp,
              logoAbsPath,
              configAbsPath: activeConfigPath,
              timeoutMs: effectiveConfig.processingTimeoutMs,
              locked: useLockedImage
            });
          } else if (ALL_OFFICE_EXTS.has(ext)) {
            const convertedTmp = path.join(jobDir, 'direct-conv.pdf');
            await convertOfficeToPdf(inputTmp, convertedTmp, Math.max(45000, effectiveConfig.processingTimeoutMs));
            report = await rustBridge.watermarkPdfFile({
              inputAbsPath: convertedTmp,
              outputAbsPath: outTmp,
              logoAbsPath,
              configAbsPath: activeConfigPath,
              timeoutMs: effectiveConfig.processingTimeoutMs
            });
          } else {
            sendJson(res, 422, {
              ok: false,
              errorCode: 'UNSUPPORTED_FILE_TYPE',
              message: `Format file ${ext} tidak didukung. Gunakan PDF, Gambar (PNG/JPG/WebP), atau Office (DOCX/PPTX/XLSX).`
            });
            return;
          }

          const pdfBytes = fs.readFileSync(outTmp);
          const durationMs = Date.now() - startMs;
          history.record({
            orderId: 'DIRECT',
            orderCode: 'UPLOAD-CEPAT',
            documentId: null,
            paymentStatusSnapshot: 'DIRECT',
            canonicalPaymentStatus: 'PARTIAL',
            processingType: 'DIRECT_WATERMARK',
            result: 'SUCCESS',
            actorAdminId: adminSession.adminId,
            pageCount: report.pageCount,
            durationMs
          });

          sendPdf(res, pdfBytes, downloadName, false, {
            'X-Jokiin-Engine-Mode': 'LAPTOP_RUST_NATIVE',
            'X-Jokiin-Document-Mode': 'PREVIEW_WATERMARK',
            'X-Jokiin-Page-Count': String(report.pageCount),
            'X-Jokiin-Tiles-Drawn': String(report.totalTilesDrawn || 0),
            'X-Jokiin-Duration-Ms': String(durationMs)
          });
          return;
        } catch (err) {
          const code = err.code || 'WATERMARK_PROCESSING_FAILED';
          history.record({
            orderId: 'DIRECT',
            orderCode: 'UPLOAD-CEPAT',
            documentId: null,
            paymentStatusSnapshot: 'DIRECT',
            canonicalPaymentStatus: 'PARTIAL',
            processingType: 'DIRECT_WATERMARK',
            result: 'FAILED',
            actorAdminId: adminSession.adminId,
            durationMs: Date.now() - startMs,
            errorCode: code,
            errorMessage: err.message
          });
          if (err instanceof OfficeConversionError) {
            sendJson(res, err.statusCode, { ok: false, errorCode: err.code, message: err.message });
            return;
          }
          if (err instanceof RustEngineError) {
            const status = CLIENT_VALIDATION_CODES.has(err.code) ? 422 : 500;
            sendJson(res, status, { ok: false, errorCode: err.code, message: err.message });
            return;
          }
          throw err;
        } finally {
          removeJobDir(jobDir);
        }
      }

      // GET /api/watermark/orders
      if (method === 'GET' && pathname === '/api/watermark/orders') {
        const orders = await adapters.listRecentOrders(adminSession);
        const counts = storage.countDocumentsByOrder();
        sendJson(res, 200, {
          ok: true,
          orders: orders.map((order) => ({
            ...order,
            policy: evaluatePaymentPolicy(order.paymentStatus),
            documentCount: counts.get(String(order.id)) || 0
          }))
        });
        return;
      }

      // GET /api/watermark/orders/:orderKey/documents
      const docsMatch = /^\/api\/watermark\/orders\/([^/]+)\/documents$/.exec(pathname);
      if (docsMatch && method === 'GET') {
        const orderKey = decodeURIComponent(docsMatch[1]);
        const order = await adapters.fetchOrderByKey(orderKey, adminSession);
        if (!order) {
          sendJson(res, 404, { ok: false, errorCode: 'ORDER_NOT_FOUND', message: 'Order tidak ditemukan.' });
          return;
        }
        const { fingerprint } = configStore.getConfigWithFingerprint();
        const policy = evaluatePaymentPolicy(order.paymentStatus);
        const docs = storage.listDocumentsForOrder(order.id).map((d) => toPublicDocument(d, fingerprint));
        sendJson(res, 200, {
          ok: true,
          order: { ...order, policy },
          policy,
          documents: docs
        });
        return;
      }

      // POST /api/watermark/orders/:orderKey/documents
      if (docsMatch && method === 'POST') {
        const startMs = Date.now();
        const orderKey = decodeURIComponent(docsMatch[1]);
        const order = await adapters.fetchOrderByKey(orderKey, adminSession);
        if (!order) {
          sendJson(res, 404, { ok: false, errorCode: 'ORDER_NOT_FOUND', message: 'Order tidak ditemukan.' });
          return;
        }
        const policy = evaluatePaymentPolicy(order.paymentStatus);
        const config = configStore.getConfig();
        const contentType = String(req.headers['content-type'] || '').toLowerCase();

        let filename = 'dokumen-hasil.pdf';
        let mimeType = 'application/pdf';
        let pdfBuffer;

        if (contentType.includes('multipart/form-data')) {
          const raw = await readRawBody(req, config.maxPdfSizeBytes + 512 * 1024);
          const extracted = extractMultipartFile(raw, String(req.headers['content-type'] || ''));
          filename = extracted.filename;
          mimeType = extracted.mimeType;
          pdfBuffer = extracted.data;
        } else {
          pdfBuffer = await readRawBody(req, config.maxPdfSizeBytes);
          filename = String(req.headers['x-document-filename'] || 'dokumen-hasil.pdf');
          mimeType = contentType || 'application/pdf';
        }

        try {
          validateUploadBasics(pdfBuffer, {
            maxSizeBytes: config.maxPdfSizeBytes,
            mimeType
          });
          // Authoritative structural validation & compatibility checks performed inside Rust
          const inspection = await rustBridge.inspectPdfBytes(
            pdfBuffer,
            config.maxPdfSizeBytes,
            config.processingTimeoutMs
          );
          const documentId = `doc_${crypto.randomUUID().slice(0, 12)}`;
          const safeFilename = sanitizeFilename(filename);
          const saved = storage.saveOriginalImmutable(order.id, documentId, pdfBuffer);
          const record = {
            id: documentId,
            orderId: String(order.id),
            customerId: String(order.customer.id),
            filename: safeFilename,
            mimeType: 'application/pdf',
            sizeBytes: saved.sizeBytes,
            sha256: saved.sha256,
            pageCount: inspection.pageCount,
            storageRelPath: saved.storageRelPath,
            uploadedAt: new Date().toISOString(),
            uploadedBy: adminSession.adminId
          };
          storage.attachDocumentRecord(record);
          history.record({
            orderId: order.id,
            orderCode: order.orderCode,
            documentId: record.id,
            paymentStatusSnapshot: order.paymentStatus,
            canonicalPaymentStatus: policy.canonicalStatus,
            processingType: 'DOCUMENT_UPLOAD',
            result: 'SUCCESS',
            actorAdminId: adminSession.adminId,
            pageCount: inspection.pageCount,
            durationMs: Date.now() - startMs
          });
          sendJson(res, 201, { ok: true, document: toPublicDocument(record) });
          return;
        } catch (err) {
          const code = err.code || 'UPLOAD_FAILED';
          history.record({
            orderId: order.id,
            orderCode: order.orderCode,
            documentId: null,
            paymentStatusSnapshot: order.paymentStatus,
            canonicalPaymentStatus: policy.canonicalStatus,
            processingType: 'DOCUMENT_UPLOAD',
            result: 'FAILED',
            actorAdminId: adminSession.adminId,
            durationMs: Date.now() - startMs,
            errorCode: code,
            errorMessage: err.message
          });
          const status = CLIENT_VALIDATION_CODES.has(code) ? 422 : err.statusCode || 500;
          sendJson(res, status, { ok: false, errorCode: code, message: err.message });
          return;
        }
      }

      // POST / GET /api/watermark/orders/:orderKey/documents/:documentId/preview
      const previewMatch = /^\/api\/watermark\/orders\/([^/]+)\/documents\/([^/]+)\/preview$/.exec(pathname);
      if (previewMatch && (method === 'POST' || method === 'GET')) {
        const orderKey = decodeURIComponent(previewMatch[1]);
        const documentId = decodeURIComponent(previewMatch[2]);
        let expectedCustomerId = url.searchParams.get('customerId') || undefined;

        if (method === 'POST') {
          const body = await readJsonBody(req);
          // Payment status in body/query is INTENTIONALLY ignored.
          if (body.customerId && !expectedCustomerId) {
            expectedCustomerId = String(body.customerId);
          }
          const { order, document, policy } = await resolveOrderAndOwnedDocument(
            orderKey,
            documentId,
            adminSession,
            expectedCustomerId
          );
          const result = await generatePreviewForDocument(order, document, policy, adminSession);
          sendJson(res, 200, {
            ok: true,
            preview: {
              orderId: order.id,
              orderCode: order.orderCode,
              documentId: document.id,
              filename: result.filename,
              sizeBytes: result.sizeBytes,
              pageCount: result.pageCount,
              cacheHit: result.cacheHit,
              cacheKey: result.cacheKey.slice(0, 16),
              durationMs: result.durationMs,
              policy
            }
          });
          return;
        }

        const asDownload = url.searchParams.get('download') === '1';
        const { order, document, policy } = await resolveOrderAndOwnedDocument(
          orderKey,
          documentId,
          adminSession,
          expectedCustomerId
        );
        const result = await generatePreviewForDocument(order, document, policy, adminSession);
        history.record({
          orderId: order.id,
          orderCode: order.orderCode,
          documentId: document.id,
          paymentStatusSnapshot: order.paymentStatus,
          canonicalPaymentStatus: policy.canonicalStatus,
          processingType: asDownload ? 'PREVIEW_DOWNLOAD' : 'PREVIEW_VIEW',
          result: result.cacheHit ? 'CACHE_HIT' : 'SUCCESS',
          actorAdminId: adminSession.adminId,
          cacheKey: result.cacheKey,
          pageCount: result.pageCount,
          durationMs: result.durationMs
        });
        sendPdf(res, result.pdfBytes, result.filename, asDownload, {
          'X-Jokiin-Document-Mode': 'PREVIEW_WATERMARK',
          'X-Jokiin-Cache-Hit': result.cacheHit ? '1' : '0',
          'X-Jokiin-Page-Count': String(result.pageCount)
        });
        return;
      }

      // GET /api/watermark/orders/:orderKey/documents/:documentId/final
      const finalMatch = /^\/api\/watermark\/orders\/([^/]+)\/documents\/([^/]+)\/final$/.exec(pathname);
      if (finalMatch && method === 'GET') {
        const startMs = Date.now();
        const orderKey = decodeURIComponent(finalMatch[1]);
        const documentId = decodeURIComponent(finalMatch[2]);
        const asDownload = url.searchParams.get('download') === '1';
        const expectedCustomerId = url.searchParams.get('customerId') || undefined;

        const { order, document, policy } = await resolveOrderAndOwnedDocument(
          orderKey,
          documentId,
          adminSession,
          expectedCustomerId
        );

        if (!policy.canAccessFinal) {
          history.record({
            orderId: order.id,
            orderCode: order.orderCode,
            documentId: document.id,
            paymentStatusSnapshot: order.paymentStatus,
            canonicalPaymentStatus: policy.canonicalStatus,
            processingType: 'BLOCKED_ACCESS',
            result: 'BLOCKED',
            actorAdminId: adminSession.adminId,
            errorCode: 'FINAL_DOCUMENT_FORBIDDEN',
            errorMessage: `Dokumen final ditolak untuk status pembayaran ${policy.canonicalStatus}.`
          });
          sendJson(res, 403, {
            ok: false,
            errorCode: 'FINAL_DOCUMENT_FORBIDDEN',
            message:
              policy.canonicalStatus === 'PARTIAL'
                ? 'Pembayaran masih berstatus DP. Dokumen final tanpa watermark hanya dapat diakses setelah pelunasan.'
                : policy.message,
            policy
          });
          return;
        }

        const originalBytes = storage.readOriginalVerified(document.storageRelPath, document.sha256);
        history.record({
          orderId: order.id,
          orderCode: order.orderCode,
          documentId: document.id,
          paymentStatusSnapshot: order.paymentStatus,
          canonicalPaymentStatus: policy.canonicalStatus,
          processingType: 'FINAL_ACCESS',
          result: 'SUCCESS',
          actorAdminId: adminSession.adminId,
          pageCount: document.pageCount,
          durationMs: Date.now() - startMs
        });
        sendPdf(res, originalBytes, sanitizeFilename(document.filename), asDownload, {
          'X-Jokiin-Document-Mode': 'FINAL_CLEAN',
          'X-Jokiin-Original-Sha256': document.sha256
        });
        return;
      }

      // GET / PUT /api/watermark/config
      if (pathname === '/api/watermark/config') {
        if (method === 'GET') {
          sendJson(res, 200, { ok: true, config: configStore.getConfig() });
          return;
        }
        if (method === 'PUT') {
          const patch = await readJsonBody(req);
          const updated = configStore.updateConfig(patch);
          const { fingerprint } = configStore.getConfigWithFingerprint();
          const invalidatedPreviews = storage.invalidatePreviews({
            exceptConfigFingerprint: fingerprint
          });
          history.record({
            orderId: 'SYSTEM',
            orderCode: 'CONFIG',
            documentId: null,
            paymentStatusSnapshot: 'N/A',
            canonicalPaymentStatus: 'UNKNOWN',
            processingType: 'CONFIG_UPDATE',
            result: 'SUCCESS',
            actorAdminId: adminSession.adminId,
            cacheKey: fingerprint
          });
          sendJson(res, 200, { ok: true, config: updated, invalidatedPreviews });
          return;
        }
      }

      // GET / DELETE /api/watermark/history
      if (pathname === '/api/watermark/history') {
        if (method === 'GET') {
          const entries = history.list({
            orderId: url.searchParams.get('orderId') || undefined,
            documentId: url.searchParams.get('documentId') || undefined,
            limit: Number(url.searchParams.get('limit') || 100)
          });
          sendJson(res, 200, { ok: true, entries });
          return;
        }
        if (method === 'DELETE') {
          history.clear();
          sendJson(res, 200, { ok: true, cleared: true });
          return;
        }
      }

      // DELETE /api/watermark/orders/:orderKey/folder — Remove all local watermark/original files for an order
      const folderDelMatch = /^\/api\/watermark\/orders\/([^/]+)\/folder$/.exec(pathname);
      if (folderDelMatch && method === 'DELETE') {
        const orderKey = decodeURIComponent(folderDelMatch[1]);
        const order = await adapters.fetchOrderByKey(orderKey, adminSession);
        const targetId = order ? order.id : orderKey;
        const result = storage.deleteOrderFolder(targetId);
        sendJson(res, 200, { ok: true, orderId: targetId, ...result });
        return;
      }

      // DELETE /api/watermark/orders/:orderKey/documents/:documentId — Remove one stored document + previews
      const docDelMatch = /^\/api\/watermark\/orders\/([^/]+)\/documents\/([^/]+)$/.exec(pathname);
      if (docDelMatch && method === 'DELETE') {
        const orderKey = decodeURIComponent(docDelMatch[1]);
        const documentId = decodeURIComponent(docDelMatch[2]);
        const order = await adapters.fetchOrderByKey(orderKey, adminSession);
        const targetId = order ? order.id : orderKey;
        const removed = storage.deleteDocument(targetId, documentId);
        sendJson(res, 200, { ok: true, removed });
        return;
      }

      // POST /api/watermark/purge-completed — Auto-delete local folders of orders whose status is completed/selesai
      if (method === 'POST' && pathname === '/api/watermark/purge-completed') {
        const orders = await adapters.listRecentOrders(adminSession);
        const completedIds = orders
          .filter((o) => {
            const st = String(o.orderStatus || '').toLowerCase();
            return st === 'completed' || st === 'selesai';
          })
          .map((o) => o.id);
        const stats = storage.purgeCompletedOrderFolders(completedIds);
        storage.cleanupTempFiles(0);
        sendJson(res, 200, { ok: true, ...stats });
        return;
      }

      sendJson(res, 404, { ok: false, errorCode: 'NOT_FOUND', message: 'Endpoint watermark tidak ditemukan.' });
    } catch (err) {
      if (err instanceof AuthError || err instanceof WatermarkConfigError || err instanceof DocumentStorageError) {
        sendJson(res, err.statusCode || 500, {
          ok: false,
          errorCode: err.code || 'WATERMARK_ERROR',
          message: err.message
        });
        return;
      }
      if (err && err.statusCode) {
        sendJson(res, err.statusCode, {
          ok: false,
          errorCode: err.code || 'WATERMARK_ERROR',
          message: err.message,
          ...(err.policy ? { policy: err.policy } : {})
        });
        return;
      }
      sendJson(res, 500, {
        ok: false,
        errorCode: 'INTERNAL_SERVER_ERROR',
        message: 'Terjadi kesalahan internal pada layanan watermark.'
      });
    }
  }

  return { handle, configStore, storage, history, rustBridge };
}

module.exports = { createWatermarkRouter };
