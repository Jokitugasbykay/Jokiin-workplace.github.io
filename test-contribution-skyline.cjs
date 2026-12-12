const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 1. Verify CSS syntax and mobile container isolation rules
const css = fs.readFileSync(path.join(__dirname, 'css/style.css'), 'utf8');
let depth = 0;
let minDepth = 0;
let inComment = false;
let inStr = null;
for (let i = 0; i < css.length; i++) {
  const c = css[i];
  const n = css[i + 1];
  if (inComment) {
    if (c === '*' && n === '/') {
      inComment = false;
      i++;
    }
    continue;
  }
  if (inStr) {
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === inStr) inStr = null;
    continue;
  }
  if (c === '/' && n === '*') {
    inComment = true;
    i++;
    continue;
  }
  if (c === '"' || c === "'") {
    inStr = c;
    continue;
  }
  if (c === '{') depth++;
  if (c === '}') {
    depth--;
    if (depth < minDepth) minDepth = depth;
  }
}
assert.equal(depth, 0, 'CSS brace depth must return to 0');
assert.equal(minDepth, 0, 'CSS brace depth must never go negative');
assert.equal(inComment, false, 'Unclosed CSS comment');
assert.equal(inStr, null, 'Unclosed CSS string');

const mobileSectionMatch = css.match(/\/\* Contribution table on phone and tablet[\s\S]*?@media screen and \(max-width: 1023px\) \{([\s\S]*?)\n\}/);
assert.ok(mobileSectionMatch, 'Mobile contributor table media query must exist');
assert.ok(!mobileSectionMatch[1].includes('.skyline-stage-outer {\n    overflow-x: auto'), 'skyline-stage-outer must not scroll stats/footer off-screen on mobile');
assert.ok(mobileSectionMatch[1].includes('.skyline-stage-scroll {'), 'Dedicated stage-scroll wrapper required on mobile');
assert.ok(mobileSectionMatch[1].includes('.skyline-weekday-rail {'), 'Sticky weekday rail required on mobile');
assert.ok(mobileSectionMatch[1].includes('.skyline-monthly-grid {'), 'Monthly summary grid required on mobile');

// Lightweight DOM + Canvas mock for ContributionSkyline & app.js
function createMockDom(initialWidth) {
  const listeners = new Map();
  const byId = new Map();

  function makeEl(tag, id) {
    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      style: {
        setProperty(k, v) { this[k] = v; }
      },
      dataset: {},
      children: [],
      attributes: new Map(),
      _innerHTML: '',
      _textContent: '',
      _classList: new Set(),
      clientWidth: id === 'skyline-stage-scroll' ? initialWidth - 56 : initialWidth - 32,
      scrollWidth: id === 'skyline-stage-scroll' ? 960 : initialWidth - 32,
      scrollLeft: 0,
      offsetWidth: id === 'skyline-weekday-rail' ? 36 : 160,
      width: 0,
      height: 0,
      classList: {
        add(c) { el._classList.add(c); },
        remove(c) { el._classList.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (el._classList.has(c)) el._classList.delete(c);
            else el._classList.add(c);
          } else if (force) el._classList.add(c);
          else el._classList.delete(c);
        },
        contains(c) { return el._classList.has(c); }
      },
      setAttribute(k, v) { el.attributes.set(k, String(v)); },
      getAttribute(k) { return el.attributes.has(k) ? el.attributes.get(k) : null; },
      addEventListener(type, fn) {
        if (!listeners.has(el)) listeners.set(el, new Map());
        const m = listeners.get(el);
        if (!m.has(type)) m.set(type, []);
        m.get(type).push(fn);
      },
      dispatch(type, ev = {}) {
        const m = listeners.get(el);
        if (!m || !m.has(type)) return;
        for (const fn of m.get(type)) fn(ev);
      },
      appendChild(c) { el.children.push(c); return c; },
      insertBefore(c) { el.children.push(c); return c; },
      getBoundingClientRect() { return { left: 0, top: 0, width: el.clientWidth, height: 180 }; },
      hasPointerCapture() { return false; },
      setPointerCapture() {},
      releasePointerCapture() {},
      scrollTo(opts) { if (opts && typeof opts.left === 'number') el.scrollLeft = opts.left; },
      querySelector(sel) {
        const list = el.querySelectorAll(sel);
        return list[0] || null;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (node) => {
          for (const child of node.children) {
            if (sel.startsWith('#') && child.id === sel.slice(1)) res.push(child);
            else if (sel.startsWith('.') && child._classList.has(sel.slice(1))) res.push(child);
            walk(child);
          }
        };
        walk(el);
        return res;
      },
      getContext() {
        return {
          font: '',
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          textAlign: 'left',
          textBaseline: 'top',
          save() {},
          restore() {},
          setTransform() {},
          clearRect() {},
          fillRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          arcTo() {},
          closePath() {},
          fill() {},
          stroke() {},
          fillText() {},
          measureText(txt) { return { width: String(txt || '').length * 6 }; },
          getImageData() { return { data: [20, 108, 67, 255] }; }
        };
      }
    };

    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(val) {
        el._innerHTML = String(val || '');
        el.children = [];
        // Parse minimal id and class attributes from generated template strings so querySelector works
        const tagRe = /<(div|section|header|footer|canvas|button|span|h3|p)\b([^>]*)>/gi;
        let m;
        while ((m = tagRe.exec(el._innerHTML)) !== null) {
          const attrs = m[2] || '';
          const idM = /id="([^"]+)"/.exec(attrs);
          const clsM = /class="([^"]+)"/.exec(attrs);
          const child = makeEl(m[1], idM ? idM[1] : '');
          if (clsM) clsM[1].split(/\s+/).filter(Boolean).forEach((c) => child._classList.add(c));
          const dataAdmM = /data-admin-id="([^"]+)"/.exec(attrs);
          if (dataAdmM) child.setAttribute('data-admin-id', dataAdmM[1]);
          const dataDayM = /data-day="([^"]+)"/.exec(attrs);
          if (dataDayM) child.setAttribute('data-day', dataDayM[1]);
          const dataMonthM = /data-month-idx="([^"]+)"/.exec(attrs);
          if (dataMonthM) child.setAttribute('data-month-idx', dataMonthM[1]);
          if (child.id) byId.set(child.id, child);
          el.children.push(child);
        }
      }
    });

    Object.defineProperty(el, 'textContent', {
      get() { return el._textContent; },
      set(val) { el._textContent = String(val || ''); }
    });

    if (id) byId.set(id, el);
    return el;
  }

  const mount = makeEl('div', 'home-skyline-mount');
  const rootWindow = {
    innerWidth: initialWidth,
    devicePixelRatio: 2,
    location: { search: '', href: 'https://example.test/' },
    addEventListener() {},
    matchMedia(q) {
      if (q.includes('1023')) return { matches: rootWindow.innerWidth < 1024 };
      return { matches: false };
    }
  };
  rootWindow.window = rootWindow;

  const doc = {
    readyState: 'loading',
    addEventListener() {},
    getElementById(id) {
      if (!byId.has(id)) makeEl('div', id);
      return byId.get(id);
    },
    createElement(tag) { return makeEl(tag, ''); },
    querySelectorAll() { return []; }
  };

  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-12-12T10:00:00Z'])); }
  }

  const ctx = vm.createContext({
    Date: Clock,
    console,
    Intl,
    Math,
    Number,
    String,
    Array,
    Map,
    Float32Array,
    Uint8Array,
    Object,
    window: rootWindow,
    document: doc,
    getComputedStyle() { return { color: 'rgb(20, 30, 25)', backgroundColor: 'rgb(255, 255, 255)' }; },
    performance: { now: () => 0 },
    requestAnimationFrame() { return 1; },
    ResizeObserver: class { observe() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
    setTimeout() {}
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, 'js/contribution-skyline.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'js/app.js'), 'utf8'), ctx);
  return { ctx, rootWindow, byId, mount };
}

// 2. Test Mobile Layout + 2D Lock + Scroll Separation + Sticky Rail + Monthly Summary + Tooltip Flip
{
  const { ctx, byId } = createMockDom(390);
  vm.runInContext(`
    state.admin = { id: 'adm-riski', role: 'admin', workplace_role: 'supervisor', name: 'Riski' };
    state.profiles = [
      { id: '92e7a1cb-2136-496a-913b-00cd402c04f5', role: 'admin', workplace_role: 'founder', name: 'Kayla' },
      { id: 'adm-riski', role: 'admin', workplace_role: 'supervisor', name: 'Riski' },
      { id: 'adm-serlita', role: 'admin', workplace_role: 'admin', name: 'Serlita' }
    ];
    state.orders = [
      { id: 'o1', assigned_to: 'adm-riski', status: 'completed', completed_at: '2026-10-17T08:00:00Z' },
      { id: 'o2', assigned_to: '92e7a1cb-2136-496a-913b-00cd402c04f5', status: 'completed', completed_at: '2026-10-18T08:00:00Z' }
    ];
    renderHomeSkyline();
  `, ctx);

  const inst = vm.runInContext('window._skylineInstance', ctx);
  assert.equal(inst.currentView, '2d', 'Mobile must force 2d view');
  assert.equal(inst.target, 0, 'Mobile must keep target=0');
  inst.setView('3d');
  assert.equal(inst.currentView, '2d', 'Calling setView(3d) on mobile must stay locked in 2d');

  // Toggle hidden & admin bar hidden for supervisor
  assert.equal(byId.get('skyline-toggle-group').style.display, 'none');
  assert.equal(byId.get('skyline-admin-filter-bar').style.display, 'none');

  // Scroll container isolation: stageOuter is NOT stageScroll, and stageScroll is scrolled while stageOuter stays 0
  assert.ok(inst.stageScroll !== inst.stageOuter, 'stageScroll must be dedicated element inside stageOuter');
  assert.equal(inst.stageOuter.scrollLeft, 0, 'stageOuter (holding stats & footer) must stay at scrollLeft=0');
  assert.ok(inst.stageScroll.scrollLeft > 0, 'stageScroll should scroll to latest months on mobile');

  // Sticky weekday rail populated & positioned
  assert.equal(byId.get('skyline-weekday-rail').style.display, 'block');
  const railLabels = byId.get('skyline-weekday-rail').querySelectorAll('.skyline-rail-label');
  assert.equal(railLabels.length, 7, 'All 7 weekday rows rendered in sticky rail');
  assert.ok(railLabels.every((lbl) => /px$/.test(lbl.style.top)), 'Each sticky weekday label has synced pixel top');

  // Monthly breakdown populated with accurate bucket total & jump scroll
  const monthCells = byId.get('skyline-monthly-section').querySelectorAll('.skyline-month-cell');
  assert.ok(monthCells.length >= 12, 'Monthly summary grid renders 12-13 month cells');
  assert.ok(byId.get('skyline-monthly-section').innerHTML.includes('has-activity'), 'Active month highlighted');
  monthCells[0].dispatch('click');
  assert.equal(inst.stageScroll.scrollLeft, 0, 'Clicking earliest month scrolls heatmap cleanly');

  // Tooltip top-row flip + tap readout bar
  assert.ok(byId.get('skyline-tap-readout').innerHTML.includes('Ketuk kotak tanggal'));
  inst.pinned = 0; // Row 0 cell near top edge
  inst.refreshActive();
  inst.draw();
  assert.equal(byId.get('skyline-tooltip').classList.contains('flip-below'), true, 'Row 0 tooltip flips below cell to prevent top clipping');
  assert.equal(byId.get('skyline-tap-readout').classList.contains('has-selection'), true, 'Tap readout marks active selection');
}

// 3. Test Role Scoping: Admin vs Founder
{
  const { ctx, byId } = createMockDom(390);
  vm.runInContext(`
    state.admin = { id: 'adm-serlita', role: 'admin', workplace_role: 'admin', name: 'Serlita' };
    state.profiles = [
      { id: '92e7a1cb-2136-496a-913b-00cd402c04f5', role: 'admin', workplace_role: 'founder', name: 'Kayla' },
      { id: 'adm-serlita', role: 'admin', workplace_role: 'admin', name: 'Serlita' }
    ];
    state.orders = [
      { id: 'o1', assigned_to: '92e7a1cb-2136-496a-913b-00cd402c04f5', status: 'completed', completed_at: '2026-10-18T08:00:00Z' }
    ];
    state.selectedSkylineAdminId = '92e7a1cb-2136-496a-913b-00cd402c04f5';
    renderHomeSkyline();
  `, ctx);
  assert.equal(vm.runInContext('state.selectedSkylineAdminId', ctx), 'adm-serlita', 'Admin cannot inspect Founder contributor data');
  assert.equal(byId.get('skyline-admin-filter-bar').style.display, 'none');

  // Switch to Founder on Desktop
  const desktop = createMockDom(1280);
  vm.runInContext(`
    state.admin = { id: '92e7a1cb-2136-496a-913b-00cd402c04f5', role: 'admin', workplace_role: 'founder', name: 'Kayla' };
    state.profiles = [
      { id: '92e7a1cb-2136-496a-913b-00cd402c04f5', role: 'admin', workplace_role: 'founder', name: 'Kayla' },
      { id: 'adm-riski', role: 'admin', workplace_role: 'supervisor', name: 'Riski' },
      { id: 'adm-serlita', role: 'admin', workplace_role: 'admin', name: 'Serlita' }
    ];
    state.orders = [
      { id: 'o1', assigned_to: 'adm-riski', status: 'completed', completed_at: '2026-10-17T08:00:00Z' },
      { id: 'o2', assigned_to: '92e7a1cb-2136-496a-913b-00cd402c04f5', status: 'completed', completed_at: '2026-10-18T08:00:00Z' }
    ];
    renderHomeSkyline();
  `, desktop.ctx);
  const dInst = vm.runInContext('window._skylineInstance', desktop.ctx);
  assert.equal(dInst.currentView, '3d', 'Desktop retains 3d skyline view');
  assert.equal(desktop.byId.get('skyline-toggle-group').style.display, 'inline-flex', 'Desktop displays 2D/3D toggle');
  assert.equal(desktop.byId.get('skyline-admin-filter-bar').style.display, 'flex', 'Founder sees team contributor chips');
  assert.equal(desktop.byId.get('skyline-admin-filter-bar').querySelectorAll('.skyline-admin-chip').length, 3);
  assert.equal(desktop.byId.get('skyline-weekday-rail').style.display, 'none', 'Desktop hides mobile weekday rail');
}

console.log('PASS: contributor table mobile isolation, sticky rail, monthly breakdown, tooltip flip, 2D lock, and role scoping verified.');
