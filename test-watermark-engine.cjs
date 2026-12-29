'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { createWorkplaceServer } = require('./server.js');
const { AuthError } = require('./server/watermark/authAndOrders.cjs');

const repoDir = __dirname;
const helperRequire = createRequire(path.join('d:\\CODING\\Watermark Jokiin', 'package.json'));
const { PDFDocument, PDFName, PDFNumber, StandardFonts, degrees, rgb } = helperRequire('pdf-lib');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function makeMultiSizePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const specs = [
    { w: 595.28, h: 841.89, r: 0, label: 'A4 Portrait Original' },
    { w: 595.28, h: 935.43, r: 0, label: 'F4 Folio Original' },
    { w: 841.89, h: 595.28, r: 0, label: 'A4 Landscape Original' },
    { w: 612, h: 792, r: 90, label: 'Rotated 90 Letter Original' }
  ];
  for (const s of specs) {
    const page = doc.addPage([s.w, s.h]);
    if (s.r) page.setRotation(degrees(s.r));
    page.drawRectangle({ x: 42, y: s.h - 90, width: s.w - 84, height: 42, color: rgb(0.93, 0.96, 0.94) });
    page.drawText(s.label, { x: 54, y: s.h - 66, size: 13, font, color: rgb(0.06, 0.1, 0.08) });
  }
  return Buffer.from(await doc.save());
}

async function makeSignedPdf() {
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]);
  const acroRef = doc.context.register(doc.context.obj({ SigFlags: PDFNumber.of(3), Fields: [] }));
  doc.catalog.set(PDFName.of('AcroForm'), acroRef);
  return Buffer.from(await doc.save());
}

function rawHttpGet(baseUrl, rawPath) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(baseUrl);
    const req = http.request(
      { hostname: parsed.hostname, port: Number(parsed.port), method: 'GET', path: rawPath },
      (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      }
    );
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  // 1. Structural UI integration checks
  const indexHtml = fs.readFileSync(path.join(repoDir, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(repoDir, 'js', 'app.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(repoDir, 'service-worker.js'), 'utf8');
  assert.ok(indexHtml.includes('id="detail-watermark-section"'), 'missing detail-watermark-section');
  assert.ok(indexHtml.includes('id="workplace-watermark-hub"'), 'missing workplace-watermark-hub');
  assert.ok(indexHtml.includes('data-tab="watermark"'), 'missing watermark sidebar tab');
  assert.ok(indexHtml.includes('id="view-watermark"'), 'missing view-watermark section');
  assert.ok(indexHtml.includes('./js/watermark-preview.js'), 'missing watermark-preview.js script');
  assert.ok(appJs.includes('WorkplaceWatermark.mountOrderDetail'), 'missing mountOrderDetail hook');
  assert.ok(appJs.includes('WorkplaceWatermark.renderBerkasHub'), 'missing renderBerkasHub hook');
  assert.ok(swJs.includes("url.pathname.startsWith('/api/')"), 'SW must bypass /api/ routes');
  assert.ok(fs.existsSync(path.join(repoDir, 'assets', 'logo-jokiin-watermark.png')), 'missing watermark logo');
  assert.ok(fs.existsSync(path.join(repoDir, 'assets', 'vendor', 'pdfjs', 'pdf.mjs')), 'missing local pdf.mjs');
  assert.ok(fs.existsSync(path.join(repoDir, 'assets', 'vendor', 'pdfjs', 'pdf.worker.mjs')), 'missing local pdf.worker.mjs');

  // 2. Boot Workplace server with isolated temp storage and mock Supabase auth/orders
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'jokiin-wp-wm-test-'));
  const dataDir = path.join(tempRoot, 'data');
  const configPath = path.join(tempRoot, 'watermark.config.json');
  fs.copyFileSync(path.join(repoDir, 'config', 'watermark.config.json'), configPath);

  const mockOrders = new Map([
    ['JKN-DP-1', { id: '101', orderCode: 'JKN-DP-1', serviceName: 'Skripsi Bab IV', customer: { id: 'c1', name: 'Nadia', email: 'nadia@test.local' }, totalPrice: 500000, paymentStatus: 'DP', orderStatus: 'processing', createdAt: '2026-12-28T00:00:00Z' }],
    ['JKN-PAID-2', { id: '102', orderCode: 'JKN-PAID-2', serviceName: 'Laporan Final', customer: { id: 'c2', name: 'Bagas', email: 'bagas@test.local' }, totalPrice: 400000, paymentStatus: 'PAID', orderStatus: 'completed', createdAt: '2026-12-28T00:00:00Z', paidAt: '2026-12-28T05:00:00Z' }],
    ['JKN-UNPAID-3', { id: '103', orderCode: 'JKN-UNPAID-3', serviceName: 'Makalah', customer: { id: 'c3', name: 'Raka', email: 'raka@test.local' }, totalPrice: 200000, paymentStatus: 'UNPAID', orderStatus: 'pending', createdAt: '2026-12-28T00:00:00Z' }],
    ['JKN-CANCEL-4', { id: '104', orderCode: 'JKN-CANCEL-4', serviceName: 'Review Jurnal', customer: { id: 'c4', name: 'Sinta', email: 'sinta@test.local' }, totalPrice: 150000, paymentStatus: 'CANCELLED', orderStatus: 'cancelled', createdAt: '2026-12-28T00:00:00Z' }],
    ['JKN-REFUND-5', { id: '105', orderCode: 'JKN-REFUND-5', serviceName: 'Slide', customer: { id: 'c5', name: 'Dimas', email: 'dimas@test.local' }, totalPrice: 250000, paymentStatus: 'REFUNDED', orderStatus: 'cancelled', createdAt: '2026-12-28T00:00:00Z' }]
  ]);

  const adapters = {
    async verifyAdminRequest(req) {
      const auth = String(req.headers.authorization || '');
      if (auth === 'Bearer admin-token') {
        return { adminId: 'adm-1', email: 'admin@jokiin.my.id', name: 'Admin Test', role: 'admin', workplaceRole: 'founder', accessToken: 'admin-token' };
      }
      if (auth === 'Bearer customer-token') {
        throw new AuthError(403, 'ADMIN_ROLE_REQUIRED', 'Admin role required');
      }
      throw new AuthError(401, 'AUTH_REQUIRED', 'Auth required');
    },
    async fetchOrderByKey(orderKey) {
      for (const order of mockOrders.values()) {
        if (order.orderCode === orderKey || order.id === String(orderKey)) return order;
      }
      return null;
    },
    async listRecentOrders() {
      return Array.from(mockOrders.values());
    }
  };

  const { server, watermarkRouter } = createWorkplaceServer({ dataDir, configPath, adapters });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminHeaders = { Authorization: 'Bearer admin-token' };

  try {
    // Health check reports Rust engine ready + capabilities
    const health = await (await fetch(`${baseUrl}/api/watermark/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.engine, 'rust-native');
    assert.equal(health.binaryAvailable, true);
    assert.equal(health.capabilities.pdf, true);
    assert.equal(health.capabilities.image, true);

    // Direct upload: multi-page PDF -> instant watermarked PDF (Laptop Rust Native)
    const directPdfIn = await makeMultiSizePdf();
    const directPdfRes = await fetch(`${baseUrl}/api/watermark/direct`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'tugas-langsung.pdf' },
      body: directPdfIn
    });
    assert.equal(directPdfRes.status, 200);
    assert.equal(directPdfRes.headers.get('x-jokiin-engine-mode'), 'LAPTOP_RUST_NATIVE');
    assert.equal(directPdfRes.headers.get('x-jokiin-page-count'), '4');
    const directPdfOut = Buffer.from(await directPdfRes.arrayBuffer());
    assert.notEqual(sha256(directPdfOut), sha256(directPdfIn));

    // Direct upload: PNG image -> instant 1-page watermarked PDF (Laptop Rust Native)
    const logoSample = fs.readFileSync(path.join(repoDir, 'assets', 'logo-jokiin-watermark.png'));
    const directImgRes = await fetch(`${baseUrl}/api/watermark/direct`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'image/png', 'X-Document-Filename': 'foto-bukti.png' },
      body: logoSample
    });
    assert.equal(directImgRes.status, 200);
    assert.equal(directImgRes.headers.get('x-jokiin-engine-mode'), 'LAPTOP_RUST_NATIVE');
    assert.equal(directImgRes.headers.get('x-jokiin-page-count'), '1');

    // Direct upload: digitally signed PDF rejected with HTTP 422
    const directSigRes = await fetch(`${baseUrl}/api/watermark/direct`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'signed.pdf' },
      body: await makeSignedPdf()
    });
    assert.equal(directSigRes.status, 422);
    assert.equal((await directSigRes.json()).errorCode, 'UNSUPPORTED_DIGITAL_SIGNATURE');

    // Direct locked upload: JWMK1 bundle -> permanently fused foreground watermark PDF
    const makeLockedBundle = (frames) => {
      const hdrLen = 10 + frames.length * 16;
      const imgTotal = frames.reduce((s, f) => s + f.bytes.length, 0);
      const out = Buffer.alloc(hdrLen + imgTotal);
      out.write('JWMK1\0', 0, 'ascii');
      out.writeUInt32LE(frames.length, 6);
      let off = 10;
      for (const f of frames) {
        out.writeFloatLE(f.widthPt, off);
        out.writeFloatLE(f.heightPt, off + 4);
        out.writeInt32LE(0, off + 8);
        out.writeUInt32LE(f.bytes.length, off + 12);
        off += 16;
        f.bytes.copy(out, off);
        off += f.bytes.length;
      }
      return out;
    };
    const bundleIn = makeLockedBundle([
      { widthPt: 595.28, heightPt: 841.89, bytes: logoSample },
      { widthPt: 841.89, heightPt: 595.28, bytes: logoSample }
    ]);
    const lockedRes = await fetch(`${baseUrl}/api/watermark/direct-locked`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/octet-stream', 'X-Document-Filename': 'skripsi.pdf' },
      body: bundleIn
    });
    assert.equal(lockedRes.status, 200);
    assert.equal(lockedRes.headers.get('x-jokiin-document-mode'), 'LOCKED_FOREGROUND_WATERMARK');
    assert.equal(lockedRes.headers.get('x-jokiin-page-count'), '2');
    const lockedPdfBytes = Buffer.from(await lockedRes.arrayBuffer());
    const lockedParsed = await PDFDocument.load(lockedPdfBytes);
    assert.equal(lockedParsed.getPageCount(), 2);
    const lp1Size = lockedParsed.getPage(0).getSize();
    const lp2Size = lockedParsed.getPage(1).getSize();
    assert.ok(Math.abs(lp1Size.width - 595.28) < 0.1 && Math.abs(lp1Size.height - 841.89) < 0.1);
    assert.ok(Math.abs(lp2Size.width - 841.89) < 0.1 && Math.abs(lp2Size.height - 595.28) < 0.1);
    assert.ok(!lockedPdfBytes.toString('latin1').includes('JokiinWmOverlay'));
    assert.ok(!lockedPdfBytes.toString('latin1').includes('JokiinWmLogo'));

    // WASM fallback artifact exists and executes cleanly for PDF, Image, Locked Image & Locked Bundle
    const wasmBytes = fs.readFileSync(path.join(repoDir, 'assets', 'vendor', 'watermark-wasm', 'jokiin_watermark_wasm.wasm'));
    const wasmMod = await WebAssembly.instantiate(wasmBytes, {
      __wbindgen_placeholder__: {
        __wbindgen_describe: () => {},
        __wbg_getRandomValues_2dd18d196cda08aa: () => { throw new Error('unexpected random'); },
        __wbindgen_object_drop_ref: () => {}
      },
      __wbindgen_externref_xform__: {
        __wbindgen_externref_statics_end: () => 0,
        __wbindgen_externref_table_set_null: () => {},
        __wbindgen_externref_table_grow: () => 0
      }
    });
    const ex = wasmMod.instance.exports;
    const cfgBuf = Buffer.from(fs.readFileSync(configPath, 'utf8'));
    const runWasmCheck = (fnName, inBuf) => {
      const iP = ex.wm_alloc(inBuf.length);
      const lP = ex.wm_alloc(logoSample.length);
      const cP = ex.wm_alloc(cfgBuf.length);
      let mem = new Uint8Array(ex.memory.buffer);
      mem.set(inBuf, iP);
      mem.set(logoSample, lP);
      mem.set(cfgBuf, cP);
      const st = ex[fnName](iP, inBuf.length, lP, logoSample.length, cP, cfgBuf.length);
      assert.equal(st, 0, `${fnName} status must be 0`);
      mem = new Uint8Array(ex.memory.buffer);
      const meta = JSON.parse(new TextDecoder().decode(mem.subarray(ex.wm_meta_ptr(), ex.wm_meta_ptr() + ex.wm_meta_len())));
      ex.wm_dealloc(iP, inBuf.length);
      ex.wm_dealloc(lP, logoSample.length);
      ex.wm_dealloc(cP, cfgBuf.length);
      ex.wm_clear();
      return meta;
    };
    const wasmMeta = runWasmCheck('wm_process_pdf', directPdfIn);
    assert.equal(wasmMeta.pageCount, 4);
    assert.ok(wasmMeta.totalTilesDrawn >= 100);
    const wasmLockedImgMeta = runWasmCheck('wm_process_image_locked', logoSample);
    assert.equal(wasmLockedImgMeta.pageCount, 1);
    const wasmLockedBundleMeta = runWasmCheck('wm_process_locked_bundle', bundleIn);
    assert.equal(wasmLockedBundleMeta.pageCount, 2);

    // Auth & RBAC
    assert.equal((await fetch(`${baseUrl}/api/watermark/orders`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/watermark/orders`, { headers: { Authorization: 'Bearer customer-token' } })).status, 403);

    // Direct storage / config / engine / traversal strictly blocked
    for (const p of ['/watermark-data/documents-index.json', '/config/watermark.config.json', '/watermark-engine/Cargo.toml', '/server/watermark/router.cjs']) {
      assert.equal((await fetch(`${baseUrl}${p}`)).status, 403, `expected 403 on ${p}`);
    }
    assert.equal(await rawHttpGet(baseUrl, '/../package.json'), 403);
    assert.equal(await rawHttpGet(baseUrl, '/%2e%2e/package.json'), 403);

    // Upload multi-size PDF to DP order
    const multiPdf = await makeMultiSizePdf();
    const multiSha = sha256(multiPdf);
    const upDp = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'hasil-dp.pdf' },
      body: multiPdf
    });
    assert.equal(upDp.status, 201);
    const dpDoc = (await upDp.json()).document;
    assert.equal(dpDoc.pageCount, 4);
    assert.equal(dpDoc.sha256, multiSha);

    // Generate preview for DP order (ignore tampered paymentStatus: PAID)
    const gen1 = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents/${dpDoc.id}/preview`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentStatus: 'PAID' })
    });
    const gen1Json = await gen1.json();
    assert.equal(gen1.status, 200);
    assert.equal(gen1Json.preview.cacheHit, false);
    assert.equal(gen1Json.preview.pageCount, 4);

    // Second call hits cache
    const gen2 = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents/${dpDoc.id}/preview`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal((await gen2.json()).preview.cacheHit, true);

    // Download preview PDF
    const dlPrev = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents/${dpDoc.id}/preview?download=1`, { headers: adminHeaders });
    assert.equal(dlPrev.status, 200);
    assert.equal(dlPrev.headers.get('x-jokiin-document-mode'), 'PREVIEW_WATERMARK');
    const prevBytes = Buffer.from(await dlPrev.arrayBuffer());
    assert.notEqual(sha256(prevBytes), multiSha);

    // DP order MUST NOT access clean final even with tampered query
    assert.equal(
      (await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents/${dpDoc.id}/final?paymentStatus=PAID`, { headers: adminHeaders })).status,
      403
    );

    // Cross-customer / cross-order document access blocked
    assert.equal(
      (await fetch(`${baseUrl}/api/watermark/orders/JKN-PAID-2/documents/${dpDoc.id}/final`, { headers: adminHeaders })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents/${dpDoc.id}/preview?customerId=c2`, { headers: adminHeaders })).status,
      403
    );

    // PAID order clean original download byte-for-byte
    const upPaid = await fetch(`${baseUrl}/api/watermark/orders/JKN-PAID-2/documents`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'final-paid.pdf' },
      body: multiPdf
    });
    const paidDoc = (await upPaid.json()).document;
    const dlFinal = await fetch(`${baseUrl}/api/watermark/orders/JKN-PAID-2/documents/${paidDoc.id}/final?download=1`, { headers: adminHeaders });
    assert.equal(dlFinal.status, 200);
    assert.equal(dlFinal.headers.get('x-jokiin-document-mode'), 'FINAL_CLEAN');
    assert.equal(sha256(Buffer.from(await dlFinal.arrayBuffer())), multiSha);
    assert.equal(
      (await fetch(`${baseUrl}/api/watermark/orders/JKN-PAID-2/documents/${paidDoc.id}/preview`, { method: 'POST', headers: adminHeaders, body: '{}' })).status,
      403
    );

    // UNPAID, CANCELLED, REFUNDED blocked
    for (const code of ['JKN-UNPAID-3', 'JKN-CANCEL-4', 'JKN-REFUND-5']) {
      const uRes = await fetch(`${baseUrl}/api/watermark/orders/${code}/documents`, {
        method: 'POST',
        headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'doc.pdf' },
        body: multiPdf
      });
      const d = (await uRes.json()).document;
      assert.equal(
        (await fetch(`${baseUrl}/api/watermark/orders/${code}/documents/${d.id}/preview?paymentStatus=DP`, { method: 'POST', headers: adminHeaders, body: '{"paymentStatus":"DP"}' })).status,
        403
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/watermark/orders/${code}/documents/${d.id}/final?paymentStatus=PAID`, { headers: adminHeaders })).status,
        403
      );
    }

    // Corrupted and digitally signed PDFs rejected safely with 422
    const corruptUp = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'broken.pdf' },
      body: Buffer.from('%PDF-1.7\n1 0 obj << /Corrupt >> endobj\ninvalid-xref-trailer-padding-padding-padding')
    });
    assert.equal(corruptUp.status, 422);

    const signedUp = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/pdf', 'X-Document-Filename': 'signed.pdf' },
      body: await makeSignedPdf()
    });
    assert.equal(signedUp.status, 422);
    assert.equal((await signedUp.json()).errorCode, 'UNSUPPORTED_DIGITAL_SIGNATURE');

    // Config update invalidates stale cached previews
    const cfgRes = await fetch(`${baseUrl}/api/watermark/config`, {
      method: 'PUT',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotationDegrees: 38, opacity: 0.14 })
    });
    const cfgJson = await cfgRes.json();
    assert.equal(cfgRes.status, 200);
    assert.ok(cfgJson.invalidatedPreviews >= 1);

    // History audit trail populated without leaking raw filesystem paths
    const histRes = await fetch(`${baseUrl}/api/watermark/history?limit=100`, { headers: adminHeaders });
    const histJson = await histRes.json();
    assert.equal(histRes.status, 200);
    const types = new Set(histJson.entries.map((e) => e.processingType));
    assert.ok(types.has('GENERATE_PREVIEW'));
    assert.ok(types.has('PREVIEW_DOWNLOAD'));
    assert.ok(types.has('FINAL_ACCESS'));
    assert.ok(types.has('BLOCKED_ACCESS'));
    assert.ok(types.has('DOCUMENT_UPLOAD'));
    assert.ok(types.has('CONFIG_UPDATE'));
    assert.ok(types.has('DIRECT_LOCKED'));
    assert.ok(!JSON.stringify(histJson.entries).includes(tempRoot), 'raw path leaked into history');

    // Completed order folder purge & single order folder deletion remove stored files cleanly
    const purgeRes = await fetch(`${baseUrl}/api/watermark/purge-completed`, {
      method: 'POST',
      headers: adminHeaders,
      body: '{}'
    });
    assert.equal(purgeRes.status, 200);
    const purgeJson = await purgeRes.json();
    assert.equal(purgeJson.purgedOrders, 1); // JKN-PAID-2 was completed
    const afterPurgePaid = await fetch(`${baseUrl}/api/watermark/orders/JKN-PAID-2/documents`, { headers: adminHeaders });
    assert.equal((await afterPurgePaid.json()).documents.length, 0);

    const delDpFolder = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/folder`, {
      method: 'DELETE',
      headers: adminHeaders
    });
    assert.equal(delDpFolder.status, 200);
    const afterDelDp = await fetch(`${baseUrl}/api/watermark/orders/JKN-DP-1/documents`, { headers: adminHeaders });
    assert.equal((await afterDelDp.json()).documents.length, 0);

    // History clear removes all entries cleanly
    const clearHist = await fetch(`${baseUrl}/api/watermark/history`, { method: 'DELETE', headers: adminHeaders });
    assert.equal(clearHist.status, 200);
    const histAfterClear = await (await fetch(`${baseUrl}/api/watermark/history?limit=100`, { headers: adminHeaders })).json();
    assert.equal(histAfterClear.entries.length, 0);

    // Zero leaked temp files or ephemeral job directories
    assert.equal(watermarkRouter.storage.listTempFiles().length, 0);

    console.log('PASS: Workplace Rust Watermark Engine integration, security, payment rules, cache, and history verified.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
})();
