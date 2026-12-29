'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function sanitizeErrorMessage(msg) {
  if (!msg) return undefined;
  return String(msg)
    .replace(/[A-Za-z]:\\[^\s"']+/g, '[redacted-path]')
    .replace(/\/[^\s"']+\/[^\s"']+/g, '[redacted-path]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

class ProcessingHistoryStore {
  constructor(logFilePath) {
    this.logFilePath = path.resolve(logFilePath);
    fs.mkdirSync(path.dirname(this.logFilePath), { recursive: true });
  }

  record(input) {
    const entry = {
      id: `hist_${crypto.randomUUID()}`,
      orderId: String(input.orderId),
      orderCode: String(input.orderCode || input.orderId),
      documentId: input.documentId || null,
      timestamp: new Date().toISOString(),
      paymentStatusSnapshot: String(input.paymentStatusSnapshot || 'UNKNOWN'),
      canonicalPaymentStatus: String(input.canonicalPaymentStatus || 'UNKNOWN'),
      processingType: input.processingType,
      result: input.result,
      actorAdminId: String(input.actorAdminId || 'system'),
      ...(input.cacheKey ? { cacheKey: String(input.cacheKey).slice(0, 16) } : {}),
      ...(input.pageCount !== undefined ? { pageCount: input.pageCount } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.errorCode ? { errorCode: input.errorCode } : {}),
      ...(input.errorMessage ? { errorMessage: sanitizeErrorMessage(input.errorMessage) } : {})
    };
    fs.appendFileSync(this.logFilePath, JSON.stringify(entry) + '\n', 'utf8');
    return entry;
  }

  list(query = {}) {
    if (!fs.existsSync(this.logFilePath)) return [];
    const lines = fs
      .readFileSync(this.logFilePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);

    const out = [];
    const limit = query.limit && Number(query.limit) > 0 ? Math.min(Number(query.limit), 500) : 100;
    const filterOrder = query.orderId ? String(query.orderId).trim().toLowerCase() : '';

    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const entry = JSON.parse(lines[i]);
        if (filterOrder) {
          const match =
            String(entry.orderId || '').toLowerCase().includes(filterOrder) ||
            String(entry.orderCode || '').toLowerCase().includes(filterOrder);
          if (!match) continue;
        }
        if (query.documentId && entry.documentId !== query.documentId) continue;
        if (query.processingType && entry.processingType !== query.processingType) continue;
        if (query.result && entry.result !== query.result) continue;
        out.push(entry);
        if (out.length >= limit) break;
      } catch {
        // Ignore malformed log line defensively
      }
    }
    return out;
  }

  clear() {
    if (fs.existsSync(this.logFilePath)) {
      fs.writeFileSync(this.logFilePath, '', 'utf8');
    }
    return true;
  }
}

module.exports = { ProcessingHistoryStore };
