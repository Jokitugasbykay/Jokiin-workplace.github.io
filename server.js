const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createWatermarkRouter } = require('./server/watermark/router.cjs');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.mjs': 'application/javascript; charset=UTF-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=UTF-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const FORBIDDEN_STATIC_PREFIXES = [
  '/watermark-data',
  '/watermark-engine',
  '/config',
  '/server'
];

function createWorkplaceServer(options = {}) {
  const watermarkRouter = createWatermarkRouter({
    projectRoot: ROOT,
    dataDir: options.dataDir,
    configPath: options.configPath,
    rustBinaryPath: options.rustBinaryPath,
    adapters: options.adapters,
    supabase: options.supabase
  });

  const server = http.createServer((req, res) => {
    const rawUrl = String(req.url || '/');

    // Block raw wire-level path traversal before URL normalization
    if (rawUrl.includes('..') || rawUrl.toLowerCase().includes('%2e%2e') || rawUrl.includes('\0')) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=UTF-8', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, errorCode: 'PATH_TRAVERSAL', message: '403 Forbidden' }));
      return;
    }

    let reqPath;
    try {
      reqPath = decodeURIComponent(rawUrl.split('?')[0]);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=UTF-8' });
      res.end('400 Bad Request');
      return;
    }

    // Rust-backed Watermark Engine API routes
    if (reqPath.startsWith('/api/watermark/')) {
      void watermarkRouter.handle(req, res);
      return;
    }

    // Explicitly block direct static access to private storage, engine source, config, and server internals
    if (FORBIDDEN_STATIC_PREFIXES.some((prefix) => reqPath === prefix || reqPath.startsWith(`${prefix}/`))) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=UTF-8', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, errorCode: 'DIRECT_STORAGE_ACCESS_FORBIDDEN', message: '403 Forbidden' }));
      return;
    }

    // Static assets headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    if (reqPath === '/' || reqPath === '') reqPath = '/index.html';

    const filePath = path.resolve(ROOT, '.' + reqPath);
    const rel = path.relative(ROOT, filePath);

    // Security check against directory traversal
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('403 Forbidden');
      return;
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        // Fallback to index.html for SPA routing if needed
        const indexPath = path.join(ROOT, 'index.html');
        fs.readFile(indexPath, (err2, data) => {
          if (err2) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('404 Not Found');
          } else {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
            res.end(data);
          }
        });
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(filePath).pipe(res);
    });
  });

  return { server, watermarkRouter };
}

if (require.main === module) {
  const { server } = createWorkplaceServer();
  server.listen(PORT, '0.0.0.0', () => {
    const interfaces = os.networkInterfaces();
    const addresses = [];

    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal) {
          addresses.push(iface.address);
        }
      }
    }

    console.log('\n========================================================');
    console.log('   JOKI.IN WORKPLACE ADMIN WEB SERVER AKTIF');
    console.log('   Rust Watermark Engine API: /api/watermark/*');
    console.log('========================================================\n');
    console.log('Buka di Browser Komputer ini:');
    console.log(`   http://localhost:${PORT}`);
    console.log('\nBuka di Safari pada iPhone Anda (pastikan satu Wi-Fi):');
    addresses.forEach(ip => {
      console.log(`   http://${ip}:${PORT}`);
    });
    console.log('\nTips iPhone Safari:');
    console.log('   Tekan tombol Share (Bagikan) -> Pilih "Tambah ke Layar Utama"');
    console.log('   untuk menjadikan tampilan seperti aplikasi asli iOS!\n');
    console.log('Tekan Ctrl + C di jendela ini untuk mematikan server.');
    console.log('========================================================\n');
  });
}

module.exports = { createWorkplaceServer };
