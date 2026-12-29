'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_PDF_MIMES = new Set(['application/pdf', 'application/x-pdf']);
const PDF_HEADER_MARKER = Buffer.from('%PDF-', 'ascii');

class DocumentStorageError extends Error {
  constructor(code, message, statusCode = 500) {
    super(message);
    this.name = 'DocumentStorageError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function sanitizeFilename(rawName, fallback = 'document.pdf') {
  const base = path.basename(String(rawName || '').replace(/\0/g, '').trim());
  const cleaned = base
    .replace(/[^A-Za-z0-9._\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function resolveSafeSubpath(baseDir, unsafeRelativePath) {
  if (typeof unsafeRelativePath !== 'string' || !unsafeRelativePath.trim()) {
    throw new DocumentStorageError('INVALID_PATH', 'Path tidak valid.', 400);
  }
  if (unsafeRelativePath.includes('\0')) {
    throw new DocumentStorageError('PATH_TRAVERSAL', 'Path mengandung karakter ilegal.', 403);
  }
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, unsafeRelativePath);
  const rel = path.relative(normalizedBase, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new DocumentStorageError('PATH_TRAVERSAL', 'Akses file di luar direktori yang diizinkan ditolak.', 403);
  }
  return candidate;
}

function validateUploadBasics(bytes, { maxSizeBytes, mimeType }) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw new DocumentStorageError('EMPTY_FILE', 'File PDF kosong atau tidak ditemukan.', 422);
  }
  if (bytes.byteLength === 0) {
    throw new DocumentStorageError('EMPTY_FILE', 'File PDF kosong.', 422);
  }
  if (bytes.byteLength > maxSizeBytes) {
    const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(1);
    throw new DocumentStorageError('FILE_TOO_LARGE', `Ukuran file melebihi batas maksimum ${maxMb} MB.`, 422);
  }
  if (mimeType) {
    const cleanMime = String(mimeType).split(';')[0].trim().toLowerCase();
    if (!ALLOWED_PDF_MIMES.has(cleanMime)) {
      throw new DocumentStorageError(
        'INVALID_MIME_TYPE',
        `Tipe MIME tidak valid (${cleanMime}). Hanya application/pdf yang diizinkan.`,
        422
      );
    }
  }
  const headerSlice = Buffer.from(bytes.subarray(0, Math.min(1024, bytes.byteLength)));
  if (headerSlice.indexOf(PDF_HEADER_MARKER) === -1) {
    throw new DocumentStorageError(
      'INVALID_PDF_SIGNATURE',
      'Signature file bukan PDF yang valid (header %PDF- tidak ditemukan).',
      422
    );
  }
  if (bytes.byteLength < 64) {
    throw new DocumentStorageError('MALFORMED_PDF', 'Dokumen PDF rusak atau terpotong.', 422);
  }
}

class DocumentStorage {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.originalsDir = path.join(this.dataDir, 'originals');
    this.previewsDir = path.join(this.dataDir, 'previews');
    this.tmpDir = path.join(this.dataDir, 'tmp');
    this.cacheIndexPath = path.join(this.previewsDir, '.cache-index.json');
    this.docsIndexPath = path.join(this.dataDir, 'documents-index.json');

    fs.mkdirSync(this.originalsDir, { recursive: true });
    fs.mkdirSync(this.previewsDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });
  }

  static sha256(bytes) {
    return crypto.createHash('sha256').update(bytes).digest('hex');
  }

  static computePreviewCacheKey({ orderId, documentId, originalSha256, configFingerprint }) {
    const payload = JSON.stringify({ orderId, documentId, originalSha256, configFingerprint });
    return crypto.createHash('sha256').update(payload).digest('hex');
  }

  readJsonFile(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return parsed !== null && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  writeJsonAtomic(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpFile = path.join(this.tmpDir, `json-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(value, null, 2) + '\n', 'utf8');
      fs.renameSync(tmpFile, filePath);
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.rmSync(tmpFile, { force: true });
      }
    }
  }

  listDocumentsForOrder(orderId) {
    const all = this.readJsonFile(this.docsIndexPath, []);
    if (!Array.isArray(all)) return [];
    const target = String(orderId || '');
    return all.filter((d) => String(d.orderId) === target);
  }

  findDocumentById(documentId) {
    const all = this.readJsonFile(this.docsIndexPath, []);
    if (!Array.isArray(all)) return null;
    return all.find((d) => d.id === documentId) || null;
  }

  countDocumentsByOrder() {
    const all = this.readJsonFile(this.docsIndexPath, []);
    const counts = new Map();
    if (!Array.isArray(all)) return counts;
    for (const d of all) {
      const key = String(d.orderId);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }

  attachDocumentRecord(record) {
    const all = this.readJsonFile(this.docsIndexPath, []);
    const list = Array.isArray(all) ? all : [];
    list.push(record);
    this.writeJsonAtomic(this.docsIndexPath, list);
    return record;
  }

  saveOriginalImmutable(orderId, documentId, pdfBytes) {
    const safeOrder = String(orderId).replace(/[^A-Za-z0-9_-]/g, '_');
    const safeDoc = String(documentId).replace(/[^A-Za-z0-9_-]/g, '_');
    const relPath = path.join(safeOrder, `${safeDoc}.pdf`);
    const absTarget = resolveSafeSubpath(this.originalsDir, relPath);

    if (fs.existsSync(absTarget)) {
      throw new DocumentStorageError(
        'ORIGINAL_IMMUTABLE',
        'Dokumen original sudah ada dan tidak diperbolehkan ditimpa.',
        409
      );
    }

    fs.mkdirSync(path.dirname(absTarget), { recursive: true });
    const tmpFile = path.join(this.tmpDir, `orig-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(tmpFile, pdfBytes);
      fs.copyFileSync(tmpFile, absTarget, fs.constants.COPYFILE_EXCL);
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        throw new DocumentStorageError(
          'ORIGINAL_IMMUTABLE',
          'Dokumen original sudah ada dan tidak diperbolehkan ditimpa.',
          409
        );
      }
      throw err;
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.rmSync(tmpFile, { force: true });
      }
    }

    return {
      storageRelPath: relPath.replace(/\\/g, '/'),
      sha256: DocumentStorage.sha256(pdfBytes),
      sizeBytes: pdfBytes.byteLength
    };
  }

  resolveOriginalAbsolutePath(storageRelPath) {
    const absPath = resolveSafeSubpath(this.originalsDir, storageRelPath);
    if (!fs.existsSync(absPath)) {
      throw new DocumentStorageError(
        'ORIGINAL_NOT_FOUND',
        'File dokumen original tidak ditemukan di penyimpanan.',
        404
      );
    }
    return absPath;
  }

  readOriginalVerified(storageRelPath, expectedSha256) {
    const absPath = this.resolveOriginalAbsolutePath(storageRelPath);
    const bytes = new Uint8Array(fs.readFileSync(absPath));
    const actualSha256 = DocumentStorage.sha256(bytes);
    if (actualSha256 !== expectedSha256) {
      throw new DocumentStorageError(
        'ORIGINAL_INTEGRITY_FAILED',
        'Integritas dokumen original gagal diverifikasi (checksum tidak cocok).',
        500
      );
    }
    return bytes;
  }

  resolvePreviewTargetPath(cacheKey) {
    if (!/^[a-f0-9]{64}$/i.test(String(cacheKey || ''))) {
      throw new DocumentStorageError('INVALID_CACHE_KEY', 'Cache key preview tidak valid.', 400);
    }
    return resolveSafeSubpath(this.previewsDir, `${cacheKey}.pdf`);
  }

  hasCachedPreview(cacheKey) {
    try {
      return fs.existsSync(this.resolvePreviewTargetPath(cacheKey));
    } catch {
      return false;
    }
  }

  readCachedPreview(cacheKey) {
    const absPath = this.resolvePreviewTargetPath(cacheKey);
    if (!fs.existsSync(absPath)) return null;
    return new Uint8Array(fs.readFileSync(absPath));
  }

  registerGeneratedPreview(meta, sizeBytes) {
    const cacheKey = DocumentStorage.computePreviewCacheKey(meta);
    const index = this.readJsonFile(this.cacheIndexPath, {});
    index[cacheKey] = {
      cacheKey,
      orderId: String(meta.orderId),
      documentId: meta.documentId,
      originalSha256: meta.originalSha256,
      configFingerprint: meta.configFingerprint,
      createdAt: new Date().toISOString(),
      sizeBytes
    };
    this.writeJsonAtomic(this.cacheIndexPath, index);
    return cacheKey;
  }

  invalidatePreviews(filter = {}) {
    const index = this.readJsonFile(this.cacheIndexPath, {});
    let removed = 0;
    for (const [key, entry] of Object.entries(index)) {
      const matchOrder = !filter.orderId || String(entry.orderId) === String(filter.orderId);
      const matchDoc = !filter.documentId || entry.documentId === filter.documentId;
      const matchStale =
        !filter.exceptConfigFingerprint || entry.configFingerprint !== filter.exceptConfigFingerprint;

      if (matchOrder && matchDoc && matchStale) {
        try {
          const absPath = this.resolvePreviewTargetPath(key);
          if (fs.existsSync(absPath)) {
            fs.rmSync(absPath, { force: true });
          }
        } catch {
          // ignore malformed entry
        }
        delete index[key];
        removed += 1;
      }
    }
    this.writeJsonAtomic(this.cacheIndexPath, index);
    return removed;
  }

  cleanupTempFiles(maxAgeMs = 0) {
    if (!fs.existsSync(this.tmpDir)) return 0;
    const now = Date.now();
    let cleaned = 0;
    for (const name of fs.readdirSync(this.tmpDir)) {
      const fullPath = resolveSafeSubpath(this.tmpDir, name);
      const stat = fs.statSync(fullPath);
      if (maxAgeMs <= 0 || now - stat.mtimeMs >= maxAgeMs) {
        fs.rmSync(fullPath, { recursive: true, force: true });
        cleaned += 1;
      }
    }
    return cleaned;
  }

  deleteDocument(orderId, documentId) {
    const all = this.readJsonFile(this.docsIndexPath, []);
    const list = Array.isArray(all) ? all : [];
    const targetOrder = String(orderId || '');
    const targetDoc = list.find((d) => String(d.orderId) === targetOrder && d.id === documentId);
    if (!targetDoc) return false;

    const remaining = list.filter((d) => !(String(d.orderId) === targetOrder && d.id === documentId));
    this.writeJsonAtomic(this.docsIndexPath, remaining);

    try {
      const absOrig = resolveSafeSubpath(this.originalsDir, targetDoc.storageRelPath);
      if (fs.existsSync(absOrig)) fs.rmSync(absOrig, { force: true });
      const parentDir = path.dirname(absOrig);
      if (fs.existsSync(parentDir) && fs.readdirSync(parentDir).length === 0) {
        fs.rmSync(parentDir, { recursive: true, force: true });
      }
    } catch {
      // ignore missing file cleanup
    }

    this.invalidatePreviews({ orderId: targetOrder, documentId });
    return true;
  }

  deleteOrderFolder(orderId) {
    const targetOrder = String(orderId || '');
    if (!targetOrder) return { removedDocs: 0, removedPreviews: 0 };

    const all = this.readJsonFile(this.docsIndexPath, []);
    const list = Array.isArray(all) ? all : [];
    const matching = list.filter((d) => String(d.orderId) === targetOrder);
    if (matching.length > 0) {
      const remaining = list.filter((d) => String(d.orderId) !== targetOrder);
      this.writeJsonAtomic(this.docsIndexPath, remaining);
    }

    const safeOrder = targetOrder.replace(/[^A-Za-z0-9_-]/g, '_');
    try {
      const orderDir = resolveSafeSubpath(this.originalsDir, safeOrder);
      if (fs.existsSync(orderDir)) {
        fs.rmSync(orderDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup errors
    }

    const removedPreviews = this.invalidatePreviews({ orderId: targetOrder });
    return { removedDocs: matching.length, removedPreviews };
  }

  purgeCompletedOrderFolders(completedOrderIds) {
    const idSet = new Set(Array.from(completedOrderIds || []).map((id) => String(id)));
    if (idSet.size === 0) return { purgedOrders: 0, removedDocs: 0, removedPreviews: 0 };

    const all = this.readJsonFile(this.docsIndexPath, []);
    const list = Array.isArray(all) ? all : [];
    const ordersToPurge = new Set();
    for (const d of list) {
      if (idSet.has(String(d.orderId))) {
        ordersToPurge.add(String(d.orderId));
      }
    }
    for (const id of idSet) {
      const safeOrder = id.replace(/[^A-Za-z0-9_-]/g, '_');
      try {
        const candidate = resolveSafeSubpath(this.originalsDir, safeOrder);
        if (fs.existsSync(candidate)) ordersToPurge.add(id);
      } catch {}
    }

    let removedDocs = 0;
    let removedPreviews = 0;
    for (const oid of ordersToPurge) {
      const res = this.deleteOrderFolder(oid);
      removedDocs += res.removedDocs;
      removedPreviews += res.removedPreviews;
    }

    return { purgedOrders: ordersToPurge.size, removedDocs, removedPreviews };
  }

  listTempFiles() {
    if (!fs.existsSync(this.tmpDir)) return [];
    return fs.readdirSync(this.tmpDir);
  }
}

module.exports = {
  DocumentStorage,
  DocumentStorageError,
  sanitizeFilename,
  resolveSafeSubpath,
  validateUploadBasics
};
