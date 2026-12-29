'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_WATERMARK_CONFIG = {
  version: '1.0.0',
  logoAssetPath: 'assets/logo-jokiin-watermark.png',
  pattern: 'repeating-tiled',
  distribution: 'full-page',
  layout: 'staggered',
  rotationDegrees: 35,
  opacity: 0.3,
  color: {
    mode: 'light-gray-monochrome',
    targetHex: '#B4BAB7',
    contrastBoost: 1.12
  },
  logoWidthPt: 90,
  horizontalSpacingPt: 145,
  verticalSpacingPt: 125,
  coverage: 'full-page',
  maxPdfSizeBytes: 25 * 1024 * 1024,
  processingTimeoutMs: 30000
};

class WatermarkConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WatermarkConfigError';
    this.code = 'INVALID_CONFIG';
    this.statusCode = 400;
  }
}

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function validateWatermarkConfig(input) {
  const rotationDegrees = Number(input.rotationDegrees);
  if (!Number.isFinite(rotationDegrees) || rotationDegrees < -180 || rotationDegrees > 180) {
    throw new WatermarkConfigError('rotationDegrees must be between -180 and 180.');
  }

  const opacity = Number(input.opacity);
  if (!Number.isFinite(opacity) || opacity < 0.02 || opacity > 0.5) {
    throw new WatermarkConfigError('opacity must be between 0.02 and 0.50.');
  }

  const logoWidthPt = Number(input.logoWidthPt);
  if (!Number.isFinite(logoWidthPt) || logoWidthPt < 20 || logoWidthPt > 300) {
    throw new WatermarkConfigError('logoWidthPt must be between 20 and 300.');
  }

  const horizontalSpacingPt = Number(input.horizontalSpacingPt);
  if (!Number.isFinite(horizontalSpacingPt) || horizontalSpacingPt < 40 || horizontalSpacingPt > 500) {
    throw new WatermarkConfigError('horizontalSpacingPt must be between 40 and 500.');
  }

  const verticalSpacingPt = Number(input.verticalSpacingPt);
  if (!Number.isFinite(verticalSpacingPt) || verticalSpacingPt < 40 || verticalSpacingPt > 500) {
    throw new WatermarkConfigError('verticalSpacingPt must be between 40 and 500.');
  }

  const layout = input.layout === 'grid' ? 'grid' : input.layout === 'staggered' ? 'staggered' : null;
  if (!layout) {
    throw new WatermarkConfigError('layout must be "staggered" or "grid".');
  }

  const targetHex = String(input.color?.targetHex || DEFAULT_WATERMARK_CONFIG.color.targetHex).trim();
  if (!HEX_COLOR_RE.test(targetHex)) {
    throw new WatermarkConfigError('color.targetHex must be a valid 6-digit hex color.');
  }

  const contrastBoost = Number(input.color?.contrastBoost ?? DEFAULT_WATERMARK_CONFIG.color.contrastBoost);
  if (!Number.isFinite(contrastBoost) || contrastBoost < 0.5 || contrastBoost > 2.0) {
    throw new WatermarkConfigError('color.contrastBoost must be between 0.5 and 2.0.');
  }

  const maxPdfSizeBytes = Number(input.maxPdfSizeBytes);
  if (!Number.isFinite(maxPdfSizeBytes) || maxPdfSizeBytes < 64 * 1024 || maxPdfSizeBytes > 200 * 1024 * 1024) {
    throw new WatermarkConfigError('maxPdfSizeBytes must be between 64 KB and 200 MB.');
  }

  const processingTimeoutMs = Number(input.processingTimeoutMs);
  if (!Number.isFinite(processingTimeoutMs) || processingTimeoutMs < 2000 || processingTimeoutMs > 120000) {
    throw new WatermarkConfigError('processingTimeoutMs must be between 2000 and 120000 ms.');
  }

  const logoAssetPath = String(input.logoAssetPath || '').trim();
  if (!logoAssetPath || logoAssetPath.includes('\0')) {
    throw new WatermarkConfigError('logoAssetPath must be a valid relative path.');
  }

  return {
    version: String(input.version || DEFAULT_WATERMARK_CONFIG.version),
    logoAssetPath,
    pattern: 'repeating-tiled',
    distribution: 'full-page',
    layout,
    rotationDegrees,
    opacity,
    color: {
      mode: 'light-gray-monochrome',
      targetHex: targetHex.toUpperCase(),
      contrastBoost
    },
    logoWidthPt,
    horizontalSpacingPt,
    verticalSpacingPt,
    coverage: 'full-page',
    maxPdfSizeBytes,
    processingTimeoutMs
  };
}

function mergeWatermarkConfig(base, overrides) {
  if (!overrides || typeof overrides !== 'object') {
    return validateWatermarkConfig(base);
  }
  return validateWatermarkConfig({
    ...base,
    ...overrides,
    color: {
      ...base.color,
      ...(overrides.color && typeof overrides.color === 'object' ? overrides.color : {})
    }
  });
}

function computeConfigFingerprint(config, logoSha256) {
  const canonical = JSON.stringify({
    version: config.version,
    logoSha256,
    pattern: config.pattern,
    distribution: config.distribution,
    layout: config.layout,
    rotationDegrees: config.rotationDegrees,
    opacity: config.opacity,
    color: config.color,
    logoWidthPt: config.logoWidthPt,
    horizontalSpacingPt: config.horizontalSpacingPt,
    verticalSpacingPt: config.verticalSpacingPt,
    coverage: config.coverage
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

class WatermarkConfigStore {
  constructor(projectRoot, configFilePath) {
    this.projectRoot = path.resolve(projectRoot);
    this.configFilePath = configFilePath
      ? path.resolve(configFilePath)
      : path.join(this.projectRoot, 'config', 'watermark.config.json');
  }

  getConfigFilePath() {
    if (!fs.existsSync(this.configFilePath)) {
      fs.mkdirSync(path.dirname(this.configFilePath), { recursive: true });
      fs.writeFileSync(
        this.configFilePath,
        JSON.stringify(DEFAULT_WATERMARK_CONFIG, null, 2) + '\n',
        'utf8'
      );
    }
    return this.configFilePath;
  }

  getConfig() {
    if (!fs.existsSync(this.configFilePath)) {
      return validateWatermarkConfig({ ...DEFAULT_WATERMARK_CONFIG });
    }
    const raw = fs.readFileSync(this.configFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    return mergeWatermarkConfig(DEFAULT_WATERMARK_CONFIG, parsed);
  }

  resolveLogoAbsolutePath(config) {
    const active = config || this.getConfig();
    const resolved = path.resolve(this.projectRoot, active.logoAssetPath);
    const rel = path.relative(this.projectRoot, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new WatermarkConfigError('logoAssetPath resolves outside project root.');
    }
    return resolved;
  }

  getConfigWithFingerprint() {
    const config = this.getConfig();
    const logoPath = this.resolveLogoAbsolutePath(config);
    if (!fs.existsSync(logoPath)) {
      const err = new Error('Aset logo resmi JOKI.IN tidak ditemukan di server.');
      err.code = 'LOGO_NOT_FOUND';
      err.statusCode = 500;
      throw err;
    }
    const logoSha = crypto.createHash('sha256').update(fs.readFileSync(logoPath)).digest('hex');
    return {
      config,
      logoPath,
      configFilePath: this.getConfigFilePath(),
      fingerprint: computeConfigFingerprint(config, logoSha)
    };
  }

  updateConfig(patch) {
    const current = this.getConfig();
    if (patch && patch.logoAssetPath !== undefined) {
      this.resolveLogoAbsolutePath({ ...current, logoAssetPath: patch.logoAssetPath });
    }
    const updated = mergeWatermarkConfig(current, patch);
    fs.mkdirSync(path.dirname(this.configFilePath), { recursive: true });
    const tmpPath = `${this.configFilePath}.tmp-${crypto.randomUUID()}`;
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');
      fs.renameSync(tmpPath, this.configFilePath);
    } finally {
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    }
    return updated;
  }
}

module.exports = {
  DEFAULT_WATERMARK_CONFIG,
  WatermarkConfigError,
  WatermarkConfigStore,
  validateWatermarkConfig,
  mergeWatermarkConfig,
  computeConfigFingerprint
};
