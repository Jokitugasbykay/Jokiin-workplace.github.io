'use strict';

const UNPAID_ALIASES = new Set([
  'UNPAID',
  'PENDING',
  'WAITING_PAYMENT',
  'BELUM_BAYAR',
  'EXPIRED',
  'NOT_PAID'
]);

const PARTIAL_ALIASES = new Set([
  'PARTIAL',
  'DP',
  'PARTIAL_PAID',
  'PARTIALLY_PAID',
  'DOWN_PAYMENT',
  'DP_PAID'
]);

const PAID_ALIASES = new Set([
  'PAID',
  'FULLY_PAID',
  'FULLYPAID',
  'LUNAS',
  'SETTLED',
  'SUCCESS'
]);

const CANCELLED_ALIASES = new Set([
  'CANCELLED',
  'CANCELED',
  'VOID',
  'VOIDED'
]);

const REFUNDED_ALIASES = new Set([
  'REFUNDED',
  'PARTIAL_REFUND',
  'CHARGEBACK'
]);

function normalizePaymentStatus(rawStatus) {
  if (typeof rawStatus !== 'string') return 'UNKNOWN';
  const normalized = rawStatus
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');
  if (!normalized) return 'UNKNOWN';
  if (UNPAID_ALIASES.has(normalized)) return 'UNPAID';
  if (PARTIAL_ALIASES.has(normalized)) return 'PARTIAL';
  if (PAID_ALIASES.has(normalized)) return 'PAID';
  if (CANCELLED_ALIASES.has(normalized)) return 'CANCELLED';
  if (REFUNDED_ALIASES.has(normalized)) return 'REFUNDED';
  return 'UNKNOWN';
}

function evaluatePaymentPolicy(rawStatus) {
  const raw = typeof rawStatus === 'string' ? rawStatus.trim() : '';
  const canonicalStatus = normalizePaymentStatus(raw);

  switch (canonicalStatus) {
    case 'UNPAID':
      return {
        rawStatus: raw || 'UNPAID',
        canonicalStatus,
        action: 'BLOCK',
        canGeneratePreview: false,
        canAccessPreview: false,
        canAccessFinal: false,
        requiresWatermark: true,
        reasonCode: 'PAYMENT_UNPAID',
        message: 'Pembayaran belum diterima (UNPAID). Distribusi dokumen dan pembuatan preview diblokir.'
      };
    case 'PARTIAL':
      return {
        rawStatus: raw || 'DP',
        canonicalStatus,
        action: 'PREVIEW_WATERMARK',
        canGeneratePreview: true,
        canAccessPreview: true,
        canAccessFinal: false,
        requiresWatermark: true,
        reasonCode: 'PAYMENT_PARTIAL_DP',
        message: 'Pembayaran berstatus DP / sebagian. Hanya dokumen preview ber-watermark logo JOKI.IN yang diizinkan.'
      };
    case 'PAID':
      return {
        rawStatus: raw || 'PAID',
        canonicalStatus,
        action: 'FINAL_CLEAN',
        canGeneratePreview: false,
        canAccessPreview: false,
        canAccessFinal: true,
        requiresWatermark: false,
        reasonCode: 'PAYMENT_FULLY_PAID',
        message: 'Pembayaran telah lunas terverifikasi. Dokumen final asli tanpa watermark dapat diakses.'
      };
    case 'CANCELLED':
      return {
        rawStatus: raw || 'CANCELLED',
        canonicalStatus,
        action: 'BLOCK',
        canGeneratePreview: false,
        canAccessPreview: false,
        canAccessFinal: false,
        requiresWatermark: true,
        reasonCode: 'ORDER_CANCELLED',
        message: 'Order dibatalkan (CANCELLED). Pembuatan dan distribusi dokumen baru diblokir.'
      };
    case 'REFUNDED':
      return {
        rawStatus: raw || 'REFUNDED',
        canonicalStatus,
        action: 'RESTRICT',
        canGeneratePreview: false,
        canAccessPreview: false,
        canAccessFinal: false,
        requiresWatermark: true,
        reasonCode: 'PAYMENT_REFUNDED',
        message: 'Pembayaran telah direfund (REFUNDED). Akses dokumen dibatasi sesuai kebijakan akses.'
      };
    default:
      return {
        rawStatus: raw || 'UNKNOWN',
        canonicalStatus: 'UNKNOWN',
        action: 'BLOCK',
        canGeneratePreview: false,
        canAccessPreview: false,
        canAccessFinal: false,
        requiresWatermark: true,
        reasonCode: 'PAYMENT_STATUS_INVALID',
        message: 'Status pembayaran tidak dikenali atau tidak valid. Distribusi dokumen diblokir demi keamanan.'
      };
  }
}

module.exports = {
  normalizePaymentStatus,
  evaluatePaymentPolicy
};
