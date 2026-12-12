const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 1. Verify HTML & CSS fix preventing #catalog-workplace-mount from getting trapped in 3-col quick-actions grid
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'css/style.css'), 'utf8');
assert.ok(html.includes('class="product-quick-actions"'), 'index.html must mark quick actions container explicitly');
assert.ok(css.includes('#product-menu-section > .product-quick-actions'), 'CSS must target .product-quick-actions rather than > div:last-child');
assert.ok(!css.includes('#product-menu-section > div:last-child'), 'CSS must not hijack appended #catalog-workplace-mount via :last-child');

// 2. Verify runtime behavior: body portal + persistence across background refresh
const listeners = new Map();
const byId = new Map();

function makeEl(tag, id = '') {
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
    dispatch(type, ev = {}) {
      const m = listeners.get(el);
      if (!m || !m.has(type)) return;
      ev.preventDefault = ev.preventDefault || (() => {});
      ev.stopPropagation = ev.stopPropagation || (() => {});
      if (!('target' in ev)) ev.target = el;
      for (const fn of m.get(type)) fn(ev);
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
      const tagRe = /<(div|form|button|input|textarea|label|span|h3|p|table|tbody|tr|td|b|small)\b([^>]*)>/gi;
      let m;
      while ((m = tagRe.exec(el._innerHTML)) !== null) {
        const attrs = m[2] || '';
        const idM = /id="([^"]+)"/.exec(attrs);
        const clsM = /class="([^"]+)"/.exec(attrs);
        const valM = /value="([^"]*)"/.exec(attrs);
        const child = makeEl(m[1], idM ? idM[1] : '');
        child.attrs = {};
        if (clsM) child.className = clsM[1];
        if (valM) child.value = valM[1];
        if (/checked\b/.test(attrs)) child.checked = true;
        for (const am of attrs.matchAll(/(data-[a-z-]+)="([^"]*)"/gi)) {
          child.attrs[am[1]] = am[2];
        }
        child.parentElement = el;
        el.children.push(child);
        if (child.id) byId.set(child.id, child);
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

const body = makeEl('body');
const head = makeEl('head');
const menuSec = makeEl('div', 'product-menu-section');
const viewProducts = makeEl('section', 'view-products');
viewProducts.appendChild(menuSec);
body.appendChild(viewProducts);

const doc = {
  readyState: 'complete',
  head,
  body,
  activeElement: null,
  addEventListener() {},
  getElementById(id) { return byId.get(id) || null; },
  createElement(tag) { return makeEl(tag, ''); },
  querySelectorAll() { return []; }
};

const win = {
  state: { admin: { role: 'admin', workplace_role: 'supervisor' }, services: [] },
  fetch: async () => ({ ok: false }),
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
win.ProdukPromo.render({ force: true });

// Assert modal was portaled directly under document.body (outside #view-products / #catalog-workplace-mount)
const modal = doc.getElementById('cat-modal-add-service');
assert.ok(modal, 'Modal #cat-modal-add-service must exist');
assert.equal(modal.parentElement, body, 'Modal must be mounted directly on document.body');
const mount = doc.getElementById('catalog-workplace-mount');
assert.equal(mount.contains(modal), false, 'Modal must NOT live inside #catalog-workplace-mount');

// Open modal and type a draft
const openBtn = mount.querySelector('#cat-btn-add-product');
assert.ok(openBtn, '+ Tambah Layanan button must exist');
openBtn.dispatch('click');
assert.equal(modal.style.display, 'flex', 'Modal opens cleanly');

const namaInput = modal.querySelector('#modal-add-nama');
namaInput.value = 'Joki Olah Data R Studio';

// Simulate background 15s loadData() calling ProdukPromo.render()
const mountBeforeHtml = mount.innerHTML;
win.ProdukPromo.render();
assert.equal(modal.style.display, 'flex', 'Background ProdukPromo.render() must NOT close open modal');
assert.equal(namaInput.value, 'Joki Olah Data R Studio', 'User draft input must remain intact across background refresh');
assert.equal(mount.innerHTML, mountBeforeHtml, 'Mount must not wipe DOM while modal is open');

console.log('PASS: Tambah Layanan modal portals cleanly to document.body, grid selector fixed, and survives background polling.');
