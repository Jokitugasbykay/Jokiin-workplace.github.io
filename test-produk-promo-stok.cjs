const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeEl(tag, id = '', listeners, byId, doc) {
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className: '',
    style: {},
    dataset: {},
    children: [],
    parentElement: null,
    value: '',
    checked: false,
    _innerHTML: '',
    _textContent: '',
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, f) { if (f === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (f) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    setAttribute() {},
    focus() { doc.activeElement = el; },
    reset() {
      const inputs = el.querySelectorAll('input, textarea');
      inputs.forEach((inp) => { inp.value = ''; });
    },
    addEventListener(type, fn) {
      if (!listeners.has(el)) listeners.set(el, new Map());
      const m = listeners.get(el);
      if (!m.has(type)) m.set(type, []);
      m.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const m = listeners.get(el);
      if (!m || !m.has(type)) return;
      m.set(type, m.get(type).filter(f => f !== fn));
    },
    async dispatch(type, ev = {}) {
      const m = listeners.get(el);
      if (!m || !m.has(type)) return;
      ev.preventDefault = ev.preventDefault || (() => {});
      ev.stopPropagation = ev.stopPropagation || (() => {});
      if (!('target' in ev)) ev.target = el;
      for (const fn of m.get(type)) await fn(ev);
    },
    appendChild(child) {
      child.parentElement = el;
      el.children.push(child);
      if (child.id) byId.set(child.id, child);
      return child;
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const sels = sel.split(',').map((s) => s.trim());
      const matchOne = (node, s) => {
        if (s.startsWith('#')) return node.id === s.slice(1);
        if (s.startsWith('.')) return node.className.split(/\s+/).includes(s.slice(1));
        if (s.startsWith('[data-')) {
          const attr = s.slice(1, -1).split('=')[0];
          return Boolean(node.attrs && attr in node.attrs);
        }
        return node.tagName.toLowerCase() === s.toLowerCase();
      };
      const walk = (node) => {
        for (const c of node.children) {
          if (sels.some((s) => matchOne(c, s))) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    }
  };

  Object.defineProperty(el, 'innerHTML', {
    get() { return el._innerHTML; },
    set(val) {
      el._innerHTML = String(val || '');
      el.children = [];
      const tagRe = /<\/?(div|form|button|input|textarea|label|span|h3|p|table|tbody|tr|td|b|small)\b([^>]*)>/gi;
      const stack = [el];
      let m;
      while ((m = tagRe.exec(el._innerHTML)) !== null) {
        const full = m[0];
        const tag = m[1].toLowerCase();
        if (full.startsWith('</')) {
          if (stack.length > 1) stack.pop();
          continue;
        }
        const attrs = m[2] || '';
        const idM = /id="([^"]+)"/.exec(attrs);
        const clsM = /class="([^"]+)"/.exec(attrs);
        const valM = /value="([^"]*)"/.exec(attrs);
        const child = makeEl(tag, idM ? idM[1] : '', listeners, byId, doc);
        child.attrs = {};
        if (clsM) child.className = clsM[1];
        if (valM) child.value = valM[1];
        if (/checked\b/.test(attrs)) child.checked = true;
        for (const am of attrs.matchAll(/(data-[a-z-]+)="([^"]*)"/gi)) {
          child.attrs[am[1]] = am[2];
        }
        const parent = stack[stack.length - 1];
        child.parentElement = parent;
        parent.children.push(child);
        if (child.id) byId.set(child.id, child);
        if (!['input'].includes(tag) && !full.endsWith('/>')) {
          stack.push(child);
        }
      }
    }
  });
  Object.defineProperty(el, 'textContent', {
    get() { return el._textContent; },
    set(v) { el._textContent = String(v || ''); }
  });
  if (id) byId.set(id, el);
  return el;
}

async function main() {
  const listeners = new Map();
  const byId = new Map();
  const doc = {
    readyState: 'loading',
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    getElementById(id) { return byId.get(id) || null; },
    createElement(tag) { return makeEl(tag, '', listeners, byId, doc); },
    querySelectorAll() { return []; }
  };
  doc.body = makeEl('body', '', listeners, byId, doc);
  doc.head = makeEl('head', '', listeners, byId, doc);

  const menuSec = makeEl('div', 'product-menu-section', listeners, byId, doc);
  const viewProducts = makeEl('section', 'view-products', listeners, byId, doc);
  viewProducts.appendChild(menuSec);
  doc.body.appendChild(viewProducts);

  const dbUpdates = [];
  const dbDeletes = [];
  let forceDeleteError = null;
  const openedUrls = [];
  const fetchCalls = [];
  let failNextPromoPatch = false;

  const sampleServices = [
    {
      id: 6,
      name: 'Joki Skripsi',
      slug: 'skripsi',
      category: 'Akademik',
      description: 'Konsultasi dan pendampingan formatting untuk tugas akhir mahasiswa.',
      price: 5000000,
      sale_percent: 0,
      stok: null,
      status: 'active',
      is_active: true,
      sale_label: 'LIMITED EDITION'
    },
    {
      id: 21,
      name: 'Gemini Pro 18 Bulan',
      slug: 'gemini-pro-18-bulan',
      category: 'Digital',
      description: 'Akses penuh 18 bulan',
      price: 50000,
      sale_percent: 60,
      stok: 0,
      status: 'active',
      is_active: true,
      is_limited_edition: true
    },
    {
      id: 22,
      name: 'Layanan Kuota Reguler',
      slug: 'kuota-reguler',
      category: 'Akademik',
      description: 'Kuota terbatas non-limited',
      price: 25000,
      sale_percent: 0,
      stok: 5,
      status: 'active',
      is_active: true,
      is_limited_edition: false
    }
  ];

  const modalConfirm = makeEl('div', 'modal-confirm', listeners, byId, doc);
  modalConfirm.className = 'modal-overlay';
  const confirmTitle = makeEl('h3', 'confirm-title', listeners, byId, doc);
  const confirmMsg = makeEl('p', 'confirm-message', listeners, byId, doc);
  const confirmOk = makeEl('button', 'btn-confirm-ok', listeners, byId, doc);
  const confirmCancel = makeEl('button', 'btn-confirm-cancel', listeners, byId, doc);
  modalConfirm.appendChild(confirmTitle);
  modalConfirm.appendChild(confirmMsg);
  modalConfirm.appendChild(confirmOk);
  modalConfirm.appendChild(confirmCancel);
  doc.body.appendChild(modalConfirm);

  const win = {
    state: {
      admin: { role: 'admin', workplace_role: 'supervisor' },
      services: sampleServices
    },
    open(url) { openedUrls.push(url); },
    getSupabase: async () => ({
      auth: { getSession: async () => ({ data: { session: { access_token: 'tok-admin' } } }) },
      from: (table) => ({
        update: (payload) => ({
          eq: (col, val) => {
            const entry = { table, payload, col, val };
            dbUpdates.push(entry);
            const res = { error: null, data: [{ id: val }] };
            const p = Promise.resolve(res);
            p.select = async () => res;
            return p;
          }
        }),
        insert: async (rows) => {
          dbUpdates.push({ table, insert: rows });
          return { error: null, data: rows };
        },
        delete: () => ({
          eq: async (col, val) => {
            if (table === 'services' && forceDeleteError) {
              return { error: forceDeleteError };
            }
            dbDeletes.push({ table, col, val });
            return { error: null };
          }
        })
      })
    }),
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      if (String(url).includes('/api/admin/promo/penawaran-spesial') && failNextPromoPatch) {
        failNextPromoPatch = false;
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: 'Simulated server failure' })
        };
      }
      if (String(url).includes('/api/admin/promo/penawaran-spesial')) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
    Intl
  };
  win.window = win;

  const ctx = vm.createContext({
    window: win,
    document: doc,
    console,
    fetch: win.fetch,
    Intl,
    setTimeout,
    clearTimeout,
    setInterval() { return 1; },
    clearInterval() {},
    localStorage: { getItem() {}, setItem() {} }
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, 'js/produk-promo.js'), 'utf8'), ctx);
  await win.ProdukPromo.init();
  win.ProdukPromo.state.selectedProductId = 6;
  win.ProdukPromo.render({ force: true });

  const mount = doc.getElementById('catalog-workplace-mount');
  assert.ok(mount, '#catalog-workplace-mount must render');

  // 1. Verify Joki Skripsi (limited edition + unlimited stock) NEVER shows 13 Slot
  const html = mount.innerHTML;
  const skripsiRowMatch = /data-select-product="6"[\s\S]*?<\/tr>/.exec(html);
  assert.ok(skripsiRowMatch, 'Joki Skripsi desktop row must exist');
  assert.ok(skripsiRowMatch[0].includes('Tidak terbatas'), 'Joki Skripsi desktop stock must display Tidak terbatas');
  assert.ok(!skripsiRowMatch[0].includes('13 Slot'), 'Joki Skripsi desktop stock must NOT display 13 Slot');

  const skripsiMobileMatch = /class="cat-ln[^"]*"[^>]*data-select-product="6"[\s\S]*?<\/label>\s*<\/div>/.exec(html);
  assert.ok(skripsiMobileMatch, 'Joki Skripsi mobile row must exist');
  assert.ok(skripsiMobileMatch[0].includes('Tidak terbatas'), 'Joki Skripsi mobile row must display Tidak terbatas');
  assert.ok(!skripsiMobileMatch[0].includes('Slot: 13'), 'Joki Skripsi mobile row must NOT display Slot: 13');

  const stokInput = mount.querySelector('#cat-form-stok');
  assert.equal(stokInput.value, 'Tidak terbatas', 'Edit form stock input must display Tidak terbatas');

  // 2. Verify zero stock limited edition product shows "0 Slot" instead of fake "13 Slot"
  const geminiRowMatch = /data-select-product="21"[\s\S]*?<\/tr>/.exec(html);
  assert.ok(geminiRowMatch, 'Gemini Pro row must exist');
  assert.ok(geminiRowMatch[0].includes('0 Slot'), 'Zero stock limited product must show 0 Slot');
  assert.ok(!geminiRowMatch[0].includes('13 Slot'), 'Zero stock limited product must NOT fall back to 13 Slot');

  const geminiMobileMatch = /class="cat-ln[^"]*"[^>]*data-select-product="21"[\s\S]*?<\/label>\s*<\/div>/.exec(html);
  assert.ok(geminiMobileMatch[0].includes('Slot: 0'), 'Gemini Pro mobile row must show Slot: 0');

  // 3. Verify non-limited numeric stock shows properly on both desktop and mobile
  const regulerMobileMatch = /class="cat-ln[^"]*"[^>]*data-select-product="22"[\s\S]*?<\/label>\s*<\/div>/.exec(html);
  assert.ok(regulerMobileMatch[0].includes('Stok: 5'), 'Non-limited numeric stock on mobile must show Stok: 5');

  // 4. Verify submitting "tak terbatas" (lowercase) with Limited Edition ON keeps null stok & shows Tidak terbatas
  const editForm = mount.querySelector('#cat-product-edit-form');
  editForm.querySelector('#cat-form-stok').value = 'tak terbatas';
  await editForm.dispatch('submit');

  const updatedSkripsi = win.ProdukPromo.state.products.find(p => p.id === 6);
  assert.equal(updatedSkripsi.stok, null, 'tak terbatas must normalize to null');
  assert.equal(updatedSkripsi.is_limited_edition, true, 'is_limited_edition remains true');

  const svcUpdate = dbUpdates.find(u => u.table === 'services' && u.val === 6);
  assert.ok(svcUpdate, 'services table update must run');
  assert.equal(svcUpdate.payload.stok, null, 'DB services.stok must receive null, never string or 13');
  assert.equal(svcUpdate.payload.sale_label, 'LIMITED EDITION', 'DB services.sale_label must sync');

  const afterSaveHtml = doc.getElementById('catalog-workplace-mount').innerHTML;
  const afterRowMatch = /data-select-product="6"[\s\S]*?<\/tr>/.exec(afterSaveHtml);
  assert.ok(afterRowMatch[0].includes('Tidak terbatas'), 'After saving, Joki Skripsi preview table must display Tidak terbatas');
  assert.ok(!afterRowMatch[0].includes('13 Slot'), 'After saving, Joki Skripsi preview table must NOT display 13 Slot');

  // 5. Verify askConfirm opens #modal-confirm with .open (NOT .active) and Hapus Layanan works end-to-end
  const deleteBtn = doc.getElementById('cat-btn-delete-product');
  assert.ok(deleteBtn, 'Delete button #cat-btn-delete-product must exist');

  // 5a. Foreign-key failure does NOT falsely remove product from catalogState
  forceDeleteError = { code: '23503', message: 'violates foreign key constraint' };
  const delFailPromise = deleteBtn.dispatch('click');
  assert.equal(modalConfirm.classList.contains('open'), true, '#modal-confirm must use .open class so CSS reveals modal');
  assert.equal(modalConfirm.classList.contains('active'), false, '#modal-confirm must NOT rely on unused .active class');
  await confirmOk.dispatch('click');
  await delFailPromise;
  assert.equal(modalConfirm.classList.contains('open'), false, '#modal-confirm must close after confirmation');
  assert.ok(win.ProdukPromo.state.products.some(p => p.id === 6), 'Failed DB delete must NOT remove product from UI state');

  // 5b. Successful DB delete removes service from catalogState and window.state.services
  forceDeleteError = null;
  const delOkPromise = doc.getElementById('cat-btn-delete-product').dispatch('click');
  assert.equal(modalConfirm.classList.contains('open'), true, '#modal-confirm opens for second delete attempt');
  await confirmOk.dispatch('click');
  await delOkPromise;
  assert.equal(win.ProdukPromo.state.products.some(p => p.id === 6), false, 'Successful delete removes service from catalogState');
  assert.equal(win.state.services.some(s => s.id === 6), false, 'Successful delete removes service from window.state.services');
  assert.ok(dbDeletes.some(d => d.table === 'services' && d.val === 6), 'Supabase services delete must execute');

  // 6. Verify Pratinjau button opens /prices and Penawaran Spesial toggle reverts on HTTP failure
  const previewBtn = doc.getElementById('cat-btn-preview-catalog');
  assert.ok(previewBtn, 'Preview button #cat-btn-preview-catalog must exist');
  await previewBtn.dispatch('click');
  assert.equal(openedUrls[openedUrls.length - 1], 'https://jokiin.my.id/prices', 'Pratinjau button must open /prices catalog page');

  const specialToggle = doc.getElementById('cat-toggle-special-offer');
  failNextPromoPatch = true;
  specialToggle.checked = false;
  const hidePromoPromise = specialToggle.dispatch('change');
  assert.equal(modalConfirm.classList.contains('open'), true, 'Hiding Penawaran Spesial opens #modal-confirm with .open');
  await confirmOk.dispatch('click');
  await hidePromoPromise;
  assert.equal(win.ProdukPromo.state.penawaranSpesialAktif, true, 'HTTP failure on Penawaran Spesial toggle must revert state instead of faking success');

  console.log('PASS: Unlimited stock, zero-slot preview, #modal-confirm .open, Hapus Layanan DB check, and Penawaran Spesial error/preview guards passed.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
