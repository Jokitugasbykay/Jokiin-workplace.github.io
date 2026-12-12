const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 1. Verify CSS syntax & Sovereign Obsidian splash replacement (no harsh #000 void)
const css = fs.readFileSync(path.join(__dirname, 'css/style.css'), 'utf8').replace(/\r\n/g, '\n');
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
assert.equal(depth, 0, 'CSS braces balanced');
assert.equal(minDepth, 0, 'CSS brace depth never negative');
assert.ok(!css.includes('#splash-screen { background: #000; }'), 'Old harsh #000 splash override must be removed');
assert.ok(!css.includes('remotion-splash-ambient'), 'Dark green radial gradient overlay must be removed');
assert.ok(css.includes('#splash-screen {\n  position: fixed;\n  inset: 0;\n  background: #F7F6F2;'), 'Splash must match Foto 4 warm-ivory white #F7F6F2');
assert.ok(css.includes('.remotion-login-curtain {\n  position: fixed;\n  inset: 0;\n  z-index: 9998;\n  display: none;\n  justify-content: center;\n  align-items: center;\n  background: #F7F6F2;'), 'Welcome curtain must match Foto 4 warm-ivory white #F7F6F2');
assert.ok(css.includes('#btn-login-submit.login-morph-btn.is-morphing'), 'Login morph CSS must exist');

// 2. Verify HTML, SW, and Remotion composition files
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
for (const id of [
  'remotion-splash-stage',
  'remotion-splash-emblem',
  'remotion-ring-progress',
  'remotion-splash-title',
  'remotion-splash-sub',
  'remotion-splash-bar',
  'login-transition-overlay',
  'remotion-curtain-halo',
  'remotion-curtain-greeting',
  'remotion-curtain-sub',
  'remotion-curtain-bar',
  'login-btn-check'
]) {
  assert.ok(html.includes(`id="${id}"`), `index.html missing #${id}`);
}
assert.ok(html.includes('./js/remotion-motion.js?v='), 'index.html must load remotion-motion.js');

const sw = fs.readFileSync(path.join(__dirname, 'service-worker.js'), 'utf8');
assert.ok(sw.includes('./js/remotion-motion.js'), 'Service Worker must precache remotion-motion.js');

const motionSpec = fs.readFileSync(path.join(__dirname, 'remotion/src/motionSpec.ts'), 'utf8');
assert.ok(motionSpec.includes('durationInFrames: 300'), 'LoginSuccess Remotion composition must be 300 frames (5s at 60fps)');
for (const file of ['remotion/package.json', 'remotion/src/Root.tsx', 'remotion/src/WorkplaceIntro.tsx', 'remotion/src/LoginSuccess.tsx', 'remotion/src/motionSpec.ts']) {
  assert.ok(fs.existsSync(path.join(__dirname, file)), `Missing Remotion source file: ${file}`);
}

// 3. Test WorkplaceRemotion physics & DOM transitions
function runRuntime({ reducedMotion }) {
  const byId = new Map();
  const rootClasses = new Set();
  const makeEl = (id = '') => {
    const el = {
      id,
      style: {},
      textContent: '',
      classList: {
        add(c) { el._cls.add(c); },
        remove(c) { el._cls.delete(c); },
        contains(c) { return el._cls.has(c); }
      },
      _cls: new Set(),
      querySelector(sel) {
        if (sel === '.login-brand-mark') return makeEl('mock-brand-mark');
        if (sel === '.login-brand-copy') return makeEl('mock-brand-copy');
        if (sel === '.login-card') return makeEl('mock-login-card');
        if (sel === '.app-header') return makeEl('mock-app-header');
        return null;
      }
    };
    if (id) byId.set(id, el);
    return el;
  };

  for (const id of [
    'splash-screen', 'remotion-splash-stage', 'remotion-splash-emblem', 'remotion-ring-progress',
    'remotion-splash-title', 'remotion-splash-sub', 'remotion-splash-bar',
    'login-transition-overlay', 'remotion-curtain-inner', 'remotion-curtain-halo', 'remotion-check-circle',
    'remotion-check-tick', 'remotion-curtain-kicker', 'remotion-curtain-greeting', 'remotion-curtain-sub', 'remotion-curtain-bar',
    'login-view', 'app-shell', 'main-content'
  ]) {
    makeEl(id);
  }
  byId.get('login-view').style.display = 'flex';

  let nowMs = 0;
  const rafQueue = [];
  const win = {
    matchMedia(q) {
      return { matches: q.includes('reduce') ? reducedMotion : false };
    }
  };
  win.window = win;

  const ctx = vm.createContext({
    console,
    Math,
    performance: { now: () => nowMs },
    requestAnimationFrame(fn) {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
    document: {
      readyState: 'complete',
      documentElement: { classList: { add(c) { rootClasses.add(c); } } },
      addEventListener() {},
      getElementById(id) { return byId.get(id) || makeEl(id); }
    },
    window: win
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, 'js/remotion-motion.js'), 'utf8'), ctx);
  return {
    rm: ctx.window.WorkplaceRemotion,
    byId,
    rootClasses,
    flushFrames(stepMs = 16.67, maxSteps = 400) {
      let count = 0;
      while (rafQueue.length && count < maxSteps) {
        const fn = rafQueue.shift();
        nowMs += stepMs;
        fn(nowMs);
        count++;
      }
    }
  };
}

// Verify spring math, intro choreography, outro & 5-second login transition
const sim = runRuntime({ reducedMotion: false });
const { rm, byId, rootClasses, flushFrames } = sim;
assert.ok(rootClasses.has('remotion-js-active'));
assert.equal(rm.spring({ frame: 0, fps: 60 }), 0);
const settled = rm.spring({ frame: 55, fps: 60, config: rm.SPRING_CONFIGS.medallion });
assert.ok(settled > 0.98 && settled < 1.04, `Unexpected spring settle value: ${settled}`);
const clamped = rm.spring({ frame: 20, fps: 60, config: { damping: 10, stiffness: 200, mass: 1, overshootClamping: true } });
assert.ok(clamped >= 0 && clamped <= 1, 'overshootClamping must bound output to [0, 1]');
assert.equal(rm.interpolate(50, [0, 100], [0, 200]), 100);
assert.equal(rm.interpolate(-20, [0, 100], [10, 50]), 10);

flushFrames(16.67, 45);
assert.ok(byId.get('remotion-ring-progress').style.strokeDasharray !== undefined);
assert.ok(String(byId.get('remotion-splash-bar').style.transform).includes('scaleX('));

let outroDone = false;
rm.playSplashOutro(() => { outroDone = true; });
flushFrames();
assert.equal(outroDone, true, 'Splash outro must invoke completion callback');
assert.equal(byId.get('splash-screen').style.display, 'none');

rm.playLoginTransition('Riski');
assert.equal(byId.get('remotion-curtain-greeting').textContent, 'Selamat datang, Kak Riski');
assert.equal(byId.get('login-transition-overlay').style.display, 'flex');
// Midway around 4.0 seconds (240 frames * 16.67ms = ~4000ms), curtain must still stay visible
flushFrames(16.67, 240);
assert.equal(byId.get('login-transition-overlay').style.display, 'flex', '5s welcome curtain must still remain active at ~4s');
// Finish remaining ~1s to reach 5.0 seconds (300 frames)
flushFrames(16.67, 100);
assert.equal(byId.get('login-transition-overlay').style.display, 'none', 'Login curtain must close cleanly at 5s timeline end');

// Reduced-motion mode completes immediately without queued rAF animations
const redSim = runRuntime({ reducedMotion: true });
let redDone = false;
redSim.rm.playSplashOutro(() => { redDone = true; });
assert.equal(redDone, true);
assert.equal(redSim.byId.get('splash-screen').style.display, 'none');

console.log('PASS: Remotion spring solver, splash intro/outro, login curtain, reduced-motion, and CSS/HTML hygiene verified.');
