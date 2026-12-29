'use strict';

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

class RustEngineError extends Error {
  constructor(code, message, exitCode = null) {
    super(message);
    this.name = 'RustEngineError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

class BoundedSemaphore {
  constructor(maxConcurrency) {
    this.active = 0;
    this.maxConcurrency = Math.max(1, maxConcurrency);
    this.queue = [];
  }

  async run(task) {
    if (this.active >= this.maxConcurrency) {
      await new Promise((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

class RustWatermarkBridge {
  constructor({ projectRoot, tmpDir, binaryPath, maxConcurrency }) {
    this.projectRoot = path.resolve(projectRoot);
    this.tmpDir = path.resolve(tmpDir);
    this.explicitBinaryPath = binaryPath;

    const envMax = Number(process.env.WATERMARK_MAX_CONCURRENCY);
    const defaultMax = Math.max(1, Math.min(4, os.cpus().length || 2));
    const concurrency =
      maxConcurrency || (Number.isFinite(envMax) && envMax >= 1 ? envMax : defaultMax);
    this.limiter = new BoundedSemaphore(concurrency);

    fs.mkdirSync(this.tmpDir, { recursive: true });
  }

  resolveBinaryPath() {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const candidates = [
      this.explicitBinaryPath,
      process.env.WATERMARK_RUST_BIN,
      path.join(this.projectRoot, 'watermark-engine', 'target', 'release', `jokiin-watermark-engine${ext}`),
      path.join(this.projectRoot, 'watermark-engine', 'target', 'debug', `jokiin-watermark-engine${ext}`)
    ].filter(Boolean);

    for (const candidate of candidates) {
      const resolved = path.resolve(candidate);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    }

    throw new RustEngineError(
      'RUST_ENGINE_BINARY_MISSING',
      'Binary Rust watermark engine belum tersedia. Jalankan `cargo build --release` di folder watermark-engine.'
    );
  }

  isBinaryAvailable() {
    try {
      this.resolveBinaryPath();
      return true;
    } catch {
      return false;
    }
  }

  execRust(args, timeoutMs) {
    const binaryPath = this.resolveBinaryPath();
    return this.limiter.run(
      () =>
        new Promise((resolve, reject) => {
          execFile(
            binaryPath,
            args,
            {
              shell: false,
              timeout: timeoutMs,
              maxBuffer: 2 * 1024 * 1024,
              windowsHide: true
            },
            (err, stdout, stderr) => {
              if (!err) {
                resolve(String(stdout || '').trim());
                return;
              }
              if (err.killed) {
                reject(
                  new RustEngineError(
                    'PROCESSING_TIMEOUT',
                    `Pemrosesan Rust watermark engine melebihi batas waktu ${timeoutMs} ms.`
                  )
                );
                return;
              }
              const trimmedErr = String(stderr || '').trim();
              if (trimmedErr) {
                try {
                  const parsed = JSON.parse(trimmedErr);
                  if (parsed && parsed.errorCode && parsed.message) {
                    reject(
                      new RustEngineError(
                        parsed.errorCode,
                        parsed.message,
                        typeof err.code === 'number' ? err.code : 1
                      )
                    );
                    return;
                  }
                } catch {
                  // fall through
                }
              }
              reject(
                new RustEngineError(
                  'RUST_ENGINE_FAILED',
                  trimmedErr || err.message || 'Gagal menjalankan Rust watermark engine.',
                  typeof err.code === 'number' ? err.code : 1
                )
              );
            }
          );
        })
    );
  }

  async inspectPdfBytes(pdfBytes, maxPdfSizeBytes, timeoutMs = 15000) {
    const tmpPath = path.join(this.tmpDir, `inspect-${crypto.randomUUID()}.pdf.tmp`);
    try {
      fs.writeFileSync(tmpPath, pdfBytes);
      const stdout = await this.execRust(
        ['inspect', '--input', tmpPath, '--max-bytes', String(maxPdfSizeBytes)],
        timeoutMs
      );
      const parsed = JSON.parse(stdout);
      if (!parsed.ok || !parsed.inspection) {
        throw new RustEngineError('INVALID_ENGINE_RESPONSE', 'Respons inspeksi Rust engine tidak valid.');
      }
      return parsed.inspection;
    } finally {
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    }
  }

  async watermarkPdfFile({ inputAbsPath, outputAbsPath, logoAbsPath, configAbsPath, timeoutMs }) {
    const stdout = await this.execRust(
      [
        'watermark',
        '--input',
        inputAbsPath,
        '--output',
        outputAbsPath,
        '--logo',
        logoAbsPath,
        '--config',
        configAbsPath
      ],
      timeoutMs
    );

    let parsed;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new RustEngineError('INVALID_ENGINE_RESPONSE', 'Output JSON Rust watermark engine tidak valid.');
    }
    if (!parsed || !parsed.ok) {
      throw new RustEngineError('RUST_ENGINE_FAILED', 'Rust watermark engine gagal menghasilkan preview.');
    }
    return parsed;
  }

  async watermarkImageFile({ inputAbsPath, outputAbsPath, logoAbsPath, configAbsPath, timeoutMs, locked = false }) {
    const args = [
      'watermark-image',
      '--input',
      inputAbsPath,
      '--output',
      outputAbsPath,
      '--logo',
      logoAbsPath,
      '--config',
      configAbsPath
    ];
    if (locked) args.push('--locked');

    const stdout = await this.execRust(args, timeoutMs);

    let parsed;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new RustEngineError('INVALID_ENGINE_RESPONSE', 'Output JSON Rust watermark engine tidak valid.');
    }
    if (!parsed || !parsed.ok) {
      throw new RustEngineError('RUST_ENGINE_FAILED', 'Rust watermark engine gagal mengonversi gambar.');
    }
    return parsed;
  }

  async watermarkLockedBundleFile({ bundleAbsPath, outputAbsPath, logoAbsPath, configAbsPath, timeoutMs }) {
    const stdout = await this.execRust(
      [
        'watermark-locked-bundle',
        '--input',
        bundleAbsPath,
        '--output',
        outputAbsPath,
        '--logo',
        logoAbsPath,
        '--config',
        configAbsPath
      ],
      timeoutMs
    );

    let parsed;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      throw new RustEngineError('INVALID_ENGINE_RESPONSE', 'Output JSON Rust watermark engine tidak valid.');
    }
    if (!parsed || !parsed.ok) {
      throw new RustEngineError('RUST_ENGINE_FAILED', 'Rust watermark engine gagal mengunci PDF.');
    }
    return parsed;
  }
}

module.exports = {
  RustWatermarkBridge,
  RustEngineError
};
