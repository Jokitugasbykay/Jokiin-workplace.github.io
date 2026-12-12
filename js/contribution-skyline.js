/**
 * Contribution Skyline - Vanilla JS Implementation for JOKI.IN Workplace Admin
 * GitHub-style annual activity heat map that transforms into an isometric 3D skyline.
 * Converted faithfully from contribution-skyline.tsx
 */

(function (window) {
  'use strict';

  const FOUNDER_FALLBACK_ID = '92e7a1cb-2136-496a-913b-00cd402c04f5';
  const isMobileViewport = () => {
    if (typeof window === 'undefined') return false;
    if (window.innerWidth > 0) return window.innerWidth < 1024;
    return Boolean(window.matchMedia?.('(max-width: 1023px)')?.matches);
  };
  const isFounderUser = (admin) => {
    if (!admin || admin.role !== 'admin') return false;
    if (admin.workplace_role) return admin.workplace_role === 'founder';
    return admin.id === FOUNDER_FALLBACK_ID;
  };
  const escHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const DAY_MS = 86400000;

  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOutCubic = (x) => {
    const t = clamp01(x);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };
  const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
  const smoothstep = (a, b, x) => {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  const toKey = (ms) => new Date(ms).toISOString().slice(0, 10);

  const dayMs = (v) => {
    if (typeof v === 'number') return Math.floor(v / DAY_MS) * DAY_MS;
    if (typeof v === 'string') {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
      if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
      v = new Date(v);
    }
    return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  };

  // mulberry32 deterministic generator
  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const generateContributions = (endMs, seed = 7, days = 371) => {
    const r = rng(seed);
    const bursts = Array.from({ length: 4 }, () => ({
      at: r(),
      width: 0.035 + r() * 0.07,
      gain: 0.6 + r() * 1.1,
    }));
    const out = [];
    let mood = 0.5;
    for (let i = 0; i < days; i++) {
      const ms = endMs - (days - 1 - i) * DAY_MS;
      const x = i / Math.max(1, days - 1);
      const dow = new Date(ms).getUTCDay();
      const weekend = dow === 0 || dow === 6;
      let heat = 0.2;
      for (const b of bursts) heat += b.gain * Math.exp(-((x - b.at) ** 2) / (2 * b.width ** 2));
      mood = mood * 0.85 + r() * 0.15;
      heat *= 0.55 + mood * 0.9;
      const pActive = Math.min(0.94, (weekend ? 0.22 : 0.5) + heat * 0.4);
      let count = 0;
      if (r() < pActive) count = 1 + Math.floor(-Math.log(1 - r()) * (1.2 + heat * 7) * (weekend ? 0.5 : 1));
      if (r() < 0.01) count += 18 + Math.floor(r() * 24);
      out.push({ date: toKey(ms), count });
    }
    return out;
  };

  const levelOf = (count, busy) =>
    count <= 0 ? 0 : busy <= 0 ? 4 : 1 + Math.min(3, Math.floor((count / busy) * 4));

  const buildGrid = (data, endMs, weekStart = 0) => {
    const counts = new Map();
    for (const d of data) {
      if (!d || typeof d.date !== 'string') continue;
      const ms = dayMs(d.date);
      const c = Number(d.count);
      if (!Number.isFinite(ms) || !(c > 0) || !Number.isFinite(c)) continue;
      const k = toKey(ms);
      counts.set(k, (counts.get(k) ?? 0) + c);
    }
    let start = endMs - 364 * DAY_MS;
    start -= ((new Date(start).getUTCDay() - weekStart + 7) % 7) * DAY_MS;
    const cells = [];
    for (let ms = start, i = 0; ms <= endMs; ms += DAY_MS, i++) {
      const date = toKey(ms);
      cells.push({ date, count: counts.get(date) ?? 0, level: 0, week: Math.floor(i / 7), day: i % 7 });
    }
    const nz = cells.map((c) => c.count).filter((c) => c > 0).sort((a, b) => a - b);
    const busy = nz.length ? nz[Math.floor(0.95 * (nz.length - 1))] : 0;
    for (const c of cells) c.level = levelOf(c.count, busy);
    return {
      cells,
      weeks: cells.length ? cells[cells.length - 1].week + 1 : 0,
      max: nz.length ? nz[nz.length - 1] : 0,
    };
  };

  const computeStats = (cells) => {
    let total = 0;
    let best = 0;
    let bestDate = null;
    let run = 0;
    let runStart = null;
    let longest = { days: 0, start: null, end: null };
    for (const c of cells) {
      total += c.count;
      if (c.count > best) {
        best = c.count;
        bestDate = c.date;
      }
      if (c.count > 0) {
        if (run === 0) runStart = c.date;
        run++;
        if (run > longest.days) longest = { days: run, start: runStart, end: c.date };
      } else run = 0;
    }
    let j = cells.length - 1;
    if (j >= 0 && cells[j].count === 0) j--;
    const endAt = j;
    while (j >= 0 && cells[j].count > 0) j--;
    const days = endAt - j;
    const current = days > 0 ? { days, start: cells[j + 1].date, end: cells[endAt].date } : { days: 0, start: null, end: null };
    return {
      total,
      first: cells.length ? cells[0].date : null,
      last: cells.length ? cells[cells.length - 1].date : null,
      busiest: { count: best, date: bestDate },
      longest,
      current,
    };
  };

  const monthLabels = (cells, weeks, locale = 'id-ID') => {
    const fmt = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
    const out = [];
    let prev = -1;
    for (let w = 0; w < weeks; w++) {
      const c = cells[w * 7];
      if (!c) break;
      const m = +c.date.slice(5, 7);
      if (m !== prev) out.push({ week: w, label: fmt.format(dayMs(c.date)) });
      prev = m;
    }
    if (out.length > 1 && out[1].week - out[0].week < 3) out.shift();
    return out;
  };

  const barHeight = (count, max, scale = 1) =>
    count > 0 && max > 0 ? 0.4 + Math.pow(count / max, 0.85) * 7.2 * scale : 0.2;

  const WAVE = 0.42;

  const riseAt = (t, week, weeks, day) => {
    const d = (weeks > 1 ? week / (weeks - 1) : 0) * 0.36 + (day / 6) * 0.06;
    return easeOutCubic((t - d) / (1 - WAVE));
  };

  const YAW_3D = Math.PI / 4;
  const ELEV_3D = (34 * Math.PI) / 180;
  const YAW_RANGE = [(8 * Math.PI) / 180, (82 * Math.PI) / 180];
  const ELEV_RANGE = [(18 * Math.PI) / 180, (62 * Math.PI) / 180];

  const camera = (e, dYaw = 0, dElev = 0) => {
    const yaw = Math.min(YAW_RANGE[1], Math.max(0, lerp(0, YAW_3D + dYaw, e)));
    const elev = lerp(Math.PI / 2, Math.min(ELEV_RANGE[1], Math.max(ELEV_RANGE[0], ELEV_3D + dElev)), e);
    return { cs: Math.cos(yaw), sn: Math.sin(yaw), se: Math.sin(elev), ce: Math.cos(elev) };
  };

  const project = (c, x, y, z) => [
    x * c.cs - y * c.sn,
    (x * c.sn + y * c.cs) * c.se - z * c.ce,
  ];

  const mixRGB = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const luminance = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

  const PALETTES = {
    github: { light: ['#c6e48b', '#7bc96f', '#239a3b', '#196127'], dark: ['#0e4429', '#006d32', '#26a641', '#39d353'] },
    ocean: { light: ['#b8e3f5', '#6ec3eb', '#2a8fd1', '#0b4f8a'], dark: ['#0c2d4a', '#12508a', '#2a88d8', '#7cc7ff'] },
    emerald: { light: ['#CFEAD9', '#7CC69E', '#2D8A5B', '#146C43'], dark: ['#064e3b', '#047857', '#10b981', '#6ee7b7'] },
  };

  const resolvePalette = (p, dark) => {
    const pick = PALETTES[p] ? PALETTES[p][dark ? 'dark' : 'light'] : PALETTES.github[dark ? 'dark' : 'light'];
    const base = PALETTES.github[dark ? 'dark' : 'light'];
    return [0, 1, 2, 3].map((i) => pick[i] ?? base[i]);
  };

  let probe = null;
  const toRGB = (color, fallback) => {
    if (!probe) {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      probe = c.getContext('2d', { willReadFrequently: true });
    }
    if (!probe) return fallback;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = 'rgba(0,0,0,0)';
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    if (d[3] < 8) return fallback;
    return [d[0], d[1], d[2]];
  };

  const rgbString = (r, g, b) => 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')';

  const pointInQuad = (p, o, x, y) => {
    let sign = 0;
    for (let k = 0; k < 4; k++) {
      const ax = p[o + k * 2];
      const ay = p[o + k * 2 + 1];
      const bx = p[o + ((k + 1) % 4) * 2];
      const by = p[o + ((k + 1) % 4) * 2 + 1];
      const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      if (Math.abs(cross) < 1e-9) continue;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
    return sign !== 0;
  };

  const quadPath = (ctx, p, o, r) => {
    if (r < 0.3) {
      ctx.moveTo(p[o], p[o + 1]);
      ctx.lineTo(p[o + 2], p[o + 3]);
      ctx.lineTo(p[o + 4], p[o + 5]);
      ctx.lineTo(p[o + 6], p[o + 7]);
      ctx.closePath();
      return;
    }
    ctx.moveTo((p[o + 6] + p[o]) / 2, (p[o + 7] + p[o + 1]) / 2);
    for (let k = 0; k < 4; k++) {
      const b = (k + 1) % 4;
      ctx.arcTo(p[o + k * 2], p[o + k * 2 + 1], p[o + b * 2], p[o + b * 2 + 1], r);
    }
    ctx.closePath();
  };

  class SkylineController {
    constructor(mountEl, options = {}) {
      this.mountEl = mountEl;
      this.options = Object.assign(
        {
          view: '3d', // default view
          palette: 'emerald',
          title: 'Aktivitas Layanan & Order Tahunan',
          unit: 'order',
          unitPlural: 'order',
          duration: 1300,
          weekStart: 0,
          orbit: true,
          showStats: true,
          showLegend: true,
          locale: 'id-ID',
          data: null,
        },
        options
      );

      this.preferredView = this.options.view || '3d';
      this.currentView = isMobileViewport() ? '2d' : this.preferredView;
      this.mobileScrollSynced = false;
      this.legendLevel = -1;
      this.activeIdx = -1;
      this.tipW = 0;
      this.initDOM();
      this.initEngine();
    }

    initDOM() {
      const mobile = isMobileViewport();
      this.mountEl.innerHTML = `
        <section class="skyline-card">
          <header class="skyline-header">
            <div class="skyline-title-group">
              <h3 class="skyline-heading" id="skyline-header-title">
                ${this.options.title}
              </h3>
              <p class="skyline-subheading" id="skyline-subheading">${mobile ? 'Memuat tabel kontribusi...' : 'Memuat statistik 3D heat map...'}</p>
            </div>
            <div class="skyline-toggle-group skyline-view-toggle" id="skyline-toggle-group" role="group" aria-label="Tampilan grafik" style="${mobile ? 'display:none;' : ''}">
              <span class="skyline-toggle-indicator" id="skyline-toggle-ind"></span>
              <button type="button" class="skyline-toggle-btn" id="skyline-btn-2d" title="Tampilan 2D Heat Map" aria-label="Tampilan 2D Heat Map">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
                  <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/>
                  <rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/>
                  <rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/>
                  <rect x="9" y="9" width="5.5" height="5.5" rx="1"/>
                </svg>
              </button>
              <button type="button" class="skyline-toggle-btn active" id="skyline-btn-3d" title="Tampilan 3D Skyline" aria-label="Tampilan 3D Skyline">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
                  <path d="M8 1.2 14.2 4.6v6.8L8 14.8 1.8 11.4V4.6Z"/>
                  <path d="M1.8 4.6 8 8l6.2-3.4M8 8v6.8"/>
                </svg>
              </button>
            </div>
          </header>

          <!-- Filter Admin Selector -->
          <div class="skyline-admin-filter-bar" id="skyline-admin-filter-bar" style="display: none;"></div>

          <div class="skyline-stage-outer" id="skyline-stage-outer">
            <div class="skyline-stage-viewport">
              <div class="skyline-stage-scroll" id="skyline-stage-scroll">
                <div class="skyline-weekday-rail" id="skyline-weekday-rail" aria-hidden="true"></div>
                <div class="skyline-stage" id="skyline-stage">
                  <canvas class="skyline-canvas" id="skyline-canvas" tabindex="0"></canvas>
                  
                  <!-- Floating Corner Stats for 3D View -->
                  <div class="skyline-corner-stats top-right" id="skyline-corner-tr"></div>
                  <div class="skyline-corner-stats bottom-left" id="skyline-corner-bl"></div>

                  <!-- Tooltip -->
                  <div class="skyline-tooltip" id="skyline-tooltip">
                    <span id="skyline-tip-content"></span>
                    <span class="skyline-tip-arrow"></span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Selected cell readout bar (touch-friendly detail on mobile) -->
            <div class="skyline-tap-readout" id="skyline-tap-readout" aria-live="polite"></div>

            <!-- Stats Bar (shown in 2D or mobile) -->
            <div class="skyline-stats-row" id="skyline-stats-row"></div>

            <!-- Compact Monthly Breakdown Table (mobile clarity + quick jump) -->
            <div class="skyline-monthly-section" id="skyline-monthly-section"></div>

            <!-- Footer Toolbar -->
            <footer class="skyline-footer">
              <span class="skyline-hint" id="skyline-hint">Geser untuk memutar sudut 3D · Klik ganda untuk reset</span>
              <div class="skyline-legend" id="skyline-legend">
                <span class="skyline-legend-text">Sedikit</span>
                <div class="skyline-swatches" id="skyline-swatches"></div>
                <span class="skyline-legend-text">Banyak</span>
              </div>
            </footer>
          </div>
        </section>
      `;

      this.stageOuter = this.mountEl.querySelector('#skyline-stage-outer');
      this.stageScroll = this.mountEl.querySelector('#skyline-stage-scroll');
      this.weekdayRail = this.mountEl.querySelector('#skyline-weekday-rail');
      this.stage = this.mountEl.querySelector('#skyline-stage');
      this.tapReadout = this.mountEl.querySelector('#skyline-tap-readout');
      this.monthlySection = this.mountEl.querySelector('#skyline-monthly-section');
      this.canvas = this.mountEl.querySelector('#skyline-canvas');
      this.tooltip = this.mountEl.querySelector('#skyline-tooltip');
      this.tipContent = this.mountEl.querySelector('#skyline-tip-content');
      this.toggleGroup = this.mountEl.querySelector('#skyline-toggle-group');
      this.btn2D = this.mountEl.querySelector('#skyline-btn-2d');
      this.btn3D = this.mountEl.querySelector('#skyline-btn-3d');
      this.toggleInd = this.mountEl.querySelector('#skyline-toggle-ind');
      this.headerTitle = this.mountEl.querySelector('#skyline-header-title');
      this.subheading = this.mountEl.querySelector('#skyline-subheading');
      this.cornerTR = this.mountEl.querySelector('#skyline-corner-tr');
      this.cornerBL = this.mountEl.querySelector('#skyline-corner-bl');
      this.statsRow = this.mountEl.querySelector('#skyline-stats-row');
      this.hint = this.mountEl.querySelector('#skyline-hint');
      this.swatchesContainer = this.mountEl.querySelector('#skyline-swatches');
      this.adminFilterBar = this.mountEl.querySelector('#skyline-admin-filter-bar');

      this.btn2D.addEventListener('click', () => this.setView('2d'));
      this.btn3D.addEventListener('click', () => this.setView('3d'));
      this.updateToggleUI();
    }

    setView(view) {
      if (isMobileViewport()) view = '2d';
      this.preferredView = view;
      if (this.currentView === view) return;
      this.currentView = view;
      this.target = view === '3d' ? 1 : 0;
      this.updateToggleUI();
      if (this.target === 0) {
        this.yawGoal = 0;
        this.elevGoal = 0;
      }
      this.updateHintCopy();
      this.updateCornerStatsVisibility();
      this.kick();
    }

    updateHintCopy() {
      if (!this.hint) return;
      if (isMobileViewport()) {
        this.hint.textContent = 'Geser tabel untuk melihat bulan lainnya · Ketuk kotak untuk detail';
        return;
      }
      this.hint.textContent =
        this.currentView === '3d'
          ? 'Geser untuk memutar sudut 3D · Klik ganda untuk reset'
          : 'Arahkan kursor pada kotak untuk detail · Gunakan tombol panah untuk menjelajah';
    }

    updateToggleUI() {
      const mobile = isMobileViewport();
      if (this.toggleGroup) {
        this.toggleGroup.style.display = mobile ? 'none' : 'inline-flex';
      }
      const is3D = !mobile && this.currentView === '3d';
      this.btn2D.classList.toggle('active', !is3D);
      this.btn3D.classList.toggle('active', is3D);
      this.toggleInd.style.transform = is3D ? 'translateX(100%)' : 'translateX(0)';
      this.btn2D.style.color = !is3D ? '#ffffff' : 'var(--ink-secondary)';
      this.btn3D.style.color = is3D ? '#ffffff' : 'var(--ink-secondary)';
    }

    setAdminFilters(admins, activeId, onSelect) {
      if (!this.adminFilterBar) return;
      const actor = this.options.currentAdmin || window.state?.admin || null;
      const founderAccess = actor ? isFounderUser(actor) : true;
      let visibleAdmins = Array.isArray(admins) ? admins : [];
      if (!founderAccess && actor?.id) {
        visibleAdmins = visibleAdmins.filter(a => String(a.id) === String(actor.id));
      }
      if (!founderAccess || !visibleAdmins.length || visibleAdmins.length <= 1) {
        this.adminFilterBar.style.display = 'none';
        this.adminFilterBar.innerHTML = '';
        return;
      }
      this.adminFilterBar.style.display = 'flex';
      this.adminFilterBar.innerHTML = visibleAdmins.map(adm => {
        const isActive = String(adm.id) === String(activeId);
        return `
          <button type="button" class="skyline-admin-chip ${isActive ? 'active' : ''}" data-admin-id="${escHtml(adm.id)}" title="Lihat kontribusi ${escHtml(adm.label)}">
            <span>${escHtml(adm.label)}</span>
            <span class="skyline-admin-chip-badge">${escHtml(adm.count)}</span>
          </button>
        `;
      }).join('');

      this.adminFilterBar.querySelectorAll('.skyline-admin-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-admin-id');
          if (id && onSelect) onSelect(id);
        });
      });
    }

    setData(data, options = {}) {
      this.options.data = data;
      if (options.title !== undefined) this.options.title = options.title;
      if (options.subheading !== undefined) this.options.subheading = options.subheading;
      if (options.subheadingDesktop !== undefined) this.options.subheadingDesktop = options.subheadingDesktop;
      if (options.subheadingMobile !== undefined) this.options.subheadingMobile = options.subheadingMobile;
      if (options.currentAdmin !== undefined) this.options.currentAdmin = options.currentAdmin;
      if (options.unit !== undefined) this.options.unit = options.unit;
      if (options.unitPlural !== undefined) this.options.unitPlural = options.unitPlural;
      this.hovered = -1;
      this.pinned = -1;
      this.activeIdx = -1;
      this.mobileScrollSynced = false;
      if (this.tooltip) {
        this.tooltip.classList.remove('visible');
        this.tooltip.classList.remove('flip-below');
      }
      this.rebuildModel();
      this.load();
      this.retheme();
      this.relayout();
      this.updateTapReadout();
      this.kick();
    }

    rebuildModel() {
      const end = dayMs(new Date());
      const days = Array.isArray(this.options.data) ? this.options.data : generateContributions(end, 7);
      const grid = buildGrid(days, end, this.options.weekStart);
      this.model = Object.assign({}, grid, {
        stats: computeStats(grid.cells),
        months: monthLabels(grid.cells, grid.weeks, this.options.locale),
      });

      const nf = new Intl.NumberFormat(this.options.locale);
      const dfy = new Intl.DateTimeFormat(this.options.locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
      const stats = this.model.stats;

      if (this.options.title) {
        if (typeof this.options.title === 'function') {
          this.headerTitle.innerHTML = this.options.title(stats, nf);
        } else {
          this.headerTitle.innerHTML = this.options.title.replace('{total}', nf.format(stats.total));
        }
      } else {
        this.headerTitle.innerHTML = `<span style="font-weight: 800; font-variant-numeric: tabular-nums;">${nf.format(stats.total)}</span> order dikerjakan dalam 1 tahun terakhir`;
      }

      const mobile = isMobileViewport();
      if (mobile && this.options.subheadingMobile) {
        this.subheading.textContent = this.options.subheadingMobile;
      } else if (!mobile && this.options.subheadingDesktop) {
        this.subheading.textContent = this.options.subheadingDesktop;
      } else if (this.options.subheading) {
        this.subheading.textContent = this.options.subheading;
      } else {
        this.subheading.textContent = mobile
          ? 'Ringkasan kontribusi dan performa pengerjaan order admin.'
          : 'Visualisasi isometric 3D skyline performa kontribusi pengerjaan order admin.';
      }
      this.updateHintCopy();

      this.renderStatCards(stats, nf, dfy);
      this.renderMonthlySummary(nf);
    }

    renderMonthlySummary(nf) {
      if (!this.monthlySection || !this.model || !Array.isArray(this.model.cells)) return;
      const monthFmt = new Intl.DateTimeFormat(this.options.locale || 'id-ID', { month: 'short', timeZone: 'UTC' });
      const buckets = [];
      const byKey = new Map();
      for (const c of this.model.cells) {
        const key = c.date.slice(0, 7);
        let item = byKey.get(key);
        if (!item) {
          const ms = dayMs(c.date);
          const yr = c.date.slice(2, 4);
          item = {
            key,
            label: `${monthFmt.format(ms)} '${yr}`,
            count: 0,
            firstWeek: c.week,
            lastWeek: c.week,
          };
          byKey.set(key, item);
          buckets.push(item);
        }
        item.count += c.count;
        if (c.week > item.lastWeek) item.lastWeek = c.week;
      }

      const unit = escHtml(this.options.unit || 'order');
      this.monthlyBuckets = buckets;
      this.monthlySection.innerHTML = `
        <div class="skyline-monthly-head">
          <span class="skyline-monthly-title">Ringkasan per Bulan</span>
          <span class="skyline-monthly-note">Ketuk bulan untuk geser tabel</span>
        </div>
        <div class="skyline-monthly-grid">
          ${buckets
            .map((b, idx) => {
              const hasActivity = b.count > 0;
              return `
                <button type="button" class="skyline-month-cell ${hasActivity ? 'has-activity' : ''}" data-month-idx="${idx}" title="${escHtml(b.label)}: ${nf.format(b.count)} ${unit}">
                  <span class="skyline-month-name">${escHtml(b.label)}</span>
                  <span class="skyline-month-count">${nf.format(b.count)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      `;

      this.monthlySection.querySelectorAll('.skyline-month-cell').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-month-idx'));
          const b = this.monthlyBuckets && this.monthlyBuckets[idx];
          if (!b) return;
          this.monthlySection.querySelectorAll('.skyline-month-cell').forEach((el) => el.classList.remove('active'));
          btn.classList.add('active');
          this.scrollToWeek(b.firstWeek);
        });
      });
    }

    scrollToWeek(week) {
      if (!this.stageScroll || !this.weeks) return;
      const ratio = Math.max(0, Math.min(1, week / Math.max(1, this.weeks)));
      const targetX = Math.max(0, Math.round(ratio * this.W - 20));
      if (typeof this.stageScroll.scrollTo === 'function') {
        this.stageScroll.scrollTo({ left: targetX, behavior: 'smooth' });
      } else {
        this.stageScroll.scrollLeft = targetX;
      }
    }

    renderStatCards(stats, nf, dfy) {
      const formatRange = (a, b) => {
        if (!a || !b) return '-';
        return `${dfy.format(dayMs(a))} - ${dfy.format(dayMs(b))}`;
      };

      const unit = this.options.unit || 'order';
      const blocks = [
        { label: 'Total 1 Tahun', value: nf.format(stats.total), unit: unit, sub: formatRange(stats.first, stats.last) },
        { label: 'Hari Terproduktif', value: nf.format(stats.busiest.count), unit: unit, sub: stats.busiest.date ? dfy.format(dayMs(stats.busiest.date)) : '-' },
        { label: 'Rentetan Pengerjaan', value: nf.format(stats.longest.days), unit: 'hari', sub: formatRange(stats.longest.start, stats.longest.end) },
        { label: 'Rentetan Saat Ini', value: nf.format(stats.current.days), unit: 'hari', sub: formatRange(stats.current.start, stats.current.end) },
      ];

      // Corner floating stats in 3D
      this.cornerTR.innerHTML = `
        <div class="skyline-stat-pill">
          <span class="skyline-stat-label">${blocks[0].label}</span>
          <div class="skyline-stat-num-row">
            <span class="skyline-stat-num">${blocks[0].value}</span>
            <span class="skyline-stat-unit">${blocks[0].unit}</span>
          </div>
          <span class="skyline-stat-sub">${blocks[0].sub}</span>
        </div>
        <div class="skyline-stat-pill">
          <span class="skyline-stat-label">${blocks[1].label}</span>
          <div class="skyline-stat-num-row">
            <span class="skyline-stat-num">${blocks[1].value}</span>
            <span class="skyline-stat-unit">${blocks[1].unit}</span>
          </div>
          <span class="skyline-stat-sub">${blocks[1].sub}</span>
        </div>
      `;

      this.cornerBL.innerHTML = `
        <div class="skyline-stat-pill">
          <span class="skyline-stat-label">${blocks[2].label}</span>
          <div class="skyline-stat-num-row">
            <span class="skyline-stat-num">${blocks[2].value}</span>
            <span class="skyline-stat-unit">${blocks[2].unit}</span>
          </div>
          <span class="skyline-stat-sub">${blocks[2].sub}</span>
        </div>
        <div class="skyline-stat-pill">
          <span class="skyline-stat-label">${blocks[3].label}</span>
          <div class="skyline-stat-num-row">
            <span class="skyline-stat-num">${blocks[3].value}</span>
            <span class="skyline-stat-unit">${blocks[3].unit}</span>
          </div>
          <span class="skyline-stat-sub">${blocks[3].sub}</span>
        </div>
      `;

      // Static stats row (for 2D view and compact view)
      this.statsRow.innerHTML = blocks
        .map(
          (b) => `
        <div class="skyline-stat-box">
          <span class="skyline-stat-label">${b.label}</span>
          <div class="skyline-stat-num-row">
            <span class="skyline-stat-num">${b.value}</span>
            <span class="skyline-stat-unit">${b.unit}</span>
          </div>
          <span class="skyline-stat-sub">${b.sub}</span>
        </div>
      `
        )
        .join('');
    }

    updateCornerStatsVisibility() {
      const is3D = !isMobileViewport() && this.currentView === '3d';
      const isWide = this.W >= 560;
      const showCorners = is3D && isWide;
      this.cornerTR.style.display = showCorners ? 'flex' : 'none';
      this.cornerBL.style.display = showCorners ? 'flex' : 'none';
      this.statsRow.style.display = showCorners ? 'none' : 'grid';
    }

    initEngine() {
      const ctx = this.canvas.getContext('2d');
      if (!ctx) return;
      this.ctx = ctx;

      this.t = 0;
      this.target = this.currentView === '3d' ? 1 : 0;
      this.entered = false;
      this.yaw = 0;
      this.elev = 0;
      this.yawGoal = 0;
      this.elevGoal = 0;

      this.W = 0;
      this.H2 = 0;
      this.H3 = 0;
      this.Hmax = 0;
      this.lastH = -1;
      this.dpr = 1;
      this.gutter = 30;
      this.labelW = 30;
      this.font = '10px Plus Jakarta Sans, sans-serif';

      this.col = new Float32Array(15);
      this.colGoal = new Float32Array(15);
      this.colReady = false;
      this.fg = [23, 23, 23];
      this.bg = [255, 255, 255];
      this.isDark = false;

      this.n = 0;
      this.weeks = 0;
      this.wk = new Float32Array(0);
      this.dy = new Float32Array(0);
      this.lv = new Uint8Array(0);
      this.hgt = new Float32Array(0);
      this.zs = new Float32Array(0);
      this.hover = new Float32Array(0);
      this.dim = new Float32Array(0);
      this.polys = new Float32Array(0);
      this.faces = new Uint8Array(0);
      this.order = [];
      this.months = [];
      this.weekdayRows = [];

      this.hovered = -1;
      this.pinned = -1;
      this.activeIdx = -1;
      this.tipW = 0;
      this.raf = 0;
      this.last = 0;

      this.rebuildModel();
      this.load();
      this.retheme();
      this.relayout();

      this.attachEvents();

      // Intersection Observer auto-rise
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(
          (entries) => {
            if (entries.some((en) => en.isIntersecting)) {
              this.enter();
              io.disconnect();
            }
          },
          { threshold: 0.25 }
        );
        io.observe(this.stage);
      } else {
        this.enter();
      }

      // Resize Observer (observe scroll wrapper so mobile rotation/container resize always recalculates)
      const observeTarget = this.stageScroll || this.stageOuter || this.stage;
      this.lastViewportMobile = isMobileViewport();
      this.lastScrollW = Math.round(observeTarget.clientWidth || 0);
      const ro = new ResizeObserver(() => {
        const mobileNow = isMobileViewport();
        const curScrollW = Math.round((this.stageScroll || this.stageOuter || this.stage).clientWidth || 0);
        if (mobileNow !== this.lastViewportMobile || curScrollW !== this.lastScrollW) {
          this.lastViewportMobile = mobileNow;
          this.relayout();
        }
      });
      ro.observe(observeTarget);
      this.updateTapReadout();
    }

    enter() {
      if (this.entered) return;
      this.entered = true;
      this.target = !isMobileViewport() && this.currentView === '3d' ? 1 : 0;
      this.kick();
    }

    load() {
      const m = this.model;
      this.n = m.cells.length;
      this.weeks = m.weeks;
      if (this.wk.length !== this.n) {
        this.wk = new Float32Array(this.n);
        this.dy = new Float32Array(this.n);
        this.lv = new Uint8Array(this.n);
        this.hgt = new Float32Array(this.n);
        this.zs = new Float32Array(this.n);
        this.hover = new Float32Array(this.n);
        this.dim = new Float32Array(this.n);
        this.polys = new Float32Array(this.n * 24);
        this.faces = new Uint8Array(this.n);
        this.order = Array.from({ length: this.n }, (_, i) => i);
      }
      for (let i = 0; i < this.n; i++) {
        const c = m.cells[i];
        this.wk[i] = c.week;
        this.dy[i] = c.day;
        this.lv[i] = c.level;
        this.hgt[i] = barHeight(c.count, m.max, 1);
      }
      this.months = m.months;
      const wf = new Intl.DateTimeFormat(this.options.locale, { weekday: 'short', timeZone: 'UTC' });
      this.weekdayRows = [];
      this.allWeekdayRows = [];
      for (let d = 0; d < 7 && d < this.n; d++) {
        const dow = new Date(dayMs(m.cells[d].date)).getUTCDay();
        const label = wf.format(dayMs(m.cells[d].date));
        this.allWeekdayRows.push({ day: d, label });
        if (dow === 1 || dow === 3 || dow === 5) {
          this.weekdayRows.push({ day: d, label });
        }
      }
      if (this.weekdayRail) {
        this.weekdayRail.innerHTML = this.allWeekdayRows
          .map((r) => `<span class="skyline-rail-label" data-day="${r.day}">${escHtml(r.label)}</span>`)
          .join('');
      }
      if (this.hovered >= this.n) this.hovered = -1;
      if (this.pinned >= this.n) this.pinned = -1;
    }

    retheme() {
      const cs = getComputedStyle(this.mountEl);
      this.fg = toRGB(cs.color, [20, 30, 25]) || [20, 30, 25];
      const b = toRGB(cs.backgroundColor, null);
      this.bg = b || (luminance(this.fg) > 0.5 ? [10, 10, 10] : [255, 255, 255]);
      this.isDark = luminance(this.bg) < 0.45;
      this.font = isMobileViewport()
        ? '600 11px Manrope, Plus Jakarta Sans, sans-serif'
        : '500 10px Manrope, Plus Jakarta Sans, sans-serif';

      const pal = resolvePalette(this.options.palette, this.isDark);
      const empty = this.isDark ? mixRGB(this.bg, this.fg, 0.14) : [235, 232, 224];
      const all = [empty, ...pal.map((c) => toRGB(c, this.fg) || this.fg)];
      for (let k = 0; k < 5; k++) {
        for (let ch = 0; ch < 3; ch++) {
          this.colGoal[k * 3 + ch] = all[k][ch];
        }
      }
      if (!this.colReady) {
        this.col.set(this.colGoal);
        this.colReady = true;
      }
      this.ctx.font = this.font;
      this.labelW = Math.ceil(Math.max(20, ...this.weekdayRows.map((r) => this.ctx.measureText(r.label).width))) + 8;

      // Swatches in footer legend
      const sw = all.map((c) => rgbString(c[0], c[1], c[2]));
      this.swatchesContainer.innerHTML = sw
        .map(
          (color, idx) => `
        <button type="button" class="skyline-swatch-btn" data-level="${idx}" style="background-color: ${color};" title="Filter level ${idx}"></button>
      `
        )
        .join('');

      this.swatchesContainer.querySelectorAll('.skyline-swatch-btn').forEach((btn) => {
        const lvl = Number(btn.getAttribute('data-level'));
        btn.addEventListener('mouseenter', () => {
          this.legendLevel = lvl;
          this.kick();
        });
        btn.addEventListener('mouseleave', () => {
          this.legendLevel = -1;
          this.kick();
        });
        btn.addEventListener('click', () => {
          this.legendLevel = this.legendLevel === lvl ? -1 : lvl;
          this.kick();
        });
      });
    }

    extent(cam, e, full) {
      const w = lerp(0.78, 0.9, e);
      const off = (1 - w) / 2;
      let minx = Infinity,
        maxx = -Infinity,
        miny = Infinity,
        maxy = -Infinity;
      const add = (x, y, z) => {
        const p = project(cam, x, y, z);
        if (p[0] < minx) minx = p[0];
        if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1];
        if (p[1] > maxy) maxy = p[1];
      };
      for (let i = 0; i < this.n; i++) {
        const x0 = this.wk[i] + off;
        const y0 = this.dy[i] + off;
        const z = full ? this.hgt[i] * e : this.zs[i];
        add(x0, y0, z);
        add(x0 + w, y0, z);
        add(x0, y0 + w, z);
        add(x0 + w, y0 + w, 0);
        add(x0, y0 + w, 0);
        add(x0 + w, y0, 0);
      }
      add(0, 7 + 1.5 * e, 0);
      add(this.weeks, 7 + 1.5 * e, 0);
      return { minx, maxx, miny, maxy };
    }

    relayout() {
      const mobile = isMobileViewport();
      if (!mobile) {
        this.stage.style.width = '';
        this.stage.style.overflow = '';
      }
      if (this.weekdayRail) {
        this.weekdayRail.style.display = mobile ? 'block' : 'none';
      }
      const scrollHost = this.stageScroll || this.stageOuter;
      const scrollW = scrollHost ? Math.round(scrollHost.clientWidth) : 0;
      const railW = mobile && this.weekdayRail ? (this.weekdayRail.offsetWidth || 36) : 0;
      const outerW = scrollW > railW ? scrollW - railW : scrollW;
      const stageW = Math.round(this.stage.clientWidth);
      const baseW = mobile ? (outerW || stageW) : (stageW || outerW);
      if (!baseW || !this.n) return;
      this.lastScrollW = scrollW;
      if (mobile) {
        this.currentView = '2d';
        this.target = 0;
        this.t = 0;
        this.yaw = 0;
        this.elev = 0;
        this.yawGoal = 0;
        this.elevGoal = 0;
      } else if (this.preferredView === '3d' && this.currentView !== '3d') {
        this.currentView = '3d';
        this.target = 1;
      }
      this.updateToggleUI();
      this.updateHintCopy();

      if (mobile && this.options.subheadingMobile) {
        this.subheading.textContent = this.options.subheadingMobile;
      } else if (!mobile && this.options.subheadingDesktop) {
        this.subheading.textContent = this.options.subheadingDesktop;
      }

      const minMobileCanvasW = Math.max(930, (this.weeks || 53) * 17 + 16);
      this.W = mobile ? Math.max(baseW, minMobileCanvasW) : (stageW || baseW);
      this.gutter = mobile ? 6 : (this.W < 520 ? 0 : this.labelW);
      this.dpr = Math.min(2, window.devicePixelRatio || 1);

      this.stage.style.width = mobile ? `${this.W}px` : '';
      this.stage.style.overflow = mobile ? 'visible' : '';
      this.canvas.style.touchAction = mobile ? 'pan-x pan-y' : 'pan-y';

      const headerH = mobile ? 26 : 24;
      const b2 = this.extent(camera(0), 0, true);
      this.H2 = headerH + 4 + ((b2.maxy - b2.miny) / (b2.maxx - b2.minx)) * (this.W - this.gutter - 4);
      const b3 = this.extent(camera(1), 1, true);
      const natural = ((b3.maxy - b3.miny) / (b3.maxx - b3.minx)) * (this.W - 40) + 40;
      this.H3 = Math.max(Math.min(natural, this.W * 0.72, 620), Math.min(natural, 240));
      this.Hmax = Math.ceil(mobile ? this.H2 : Math.max(this.H2, this.H3));

      this.canvas.width = Math.round(this.W * this.dpr);
      this.canvas.height = Math.round(this.Hmax * this.dpr);
      this.canvas.style.width = this.W + 'px';
      this.canvas.style.height = this.Hmax + 'px';
      this.lastH = -1;

      this.updateCornerStatsVisibility();
      this.draw();
      if (mobile && !this.mobileScrollSynced && this.stageScroll && this.stageScroll.scrollWidth > this.stageScroll.clientWidth) {
        this.stageScroll.scrollLeft = this.stageScroll.scrollWidth;
        this.mobileScrollSynced = true;
      } else if (!mobile) {
        this.mobileScrollSynced = false;
      }
    }

    draw() {
      if (!this.W || !this.n) return;
      const mobile = isMobileViewport();
      const e = easeInOutCubic(this.t);
      const cam = camera(e, this.yaw, this.elev);
      const Hc = lerp(this.H2, this.H3, e);
      if (Math.abs(Hc - this.lastH) > 0.2) {
        this.stage.style.height = Hc.toFixed(1) + 'px';
        if (this.weekdayRail) this.weekdayRail.style.height = Hc.toFixed(1) + 'px';
        this.lastH = Hc;
      }
      for (let i = 0; i < this.n; i++) {
        this.zs[i] = riseAt(this.t, this.wk[i], this.weeks, this.dy[i]) * this.hgt[i];
      }
      const b = this.extent(cam, e, false);
      const pad = lerp(2, 20, e);
      const left = pad + this.gutter * (1 - e);
      const headerH = mobile ? 26 : 24;
      const top = pad + headerH * (1 - e);
      const aw = this.W - left - pad;
      const ah = Hc - top - pad;
      const bw = Math.max(1e-6, b.maxx - b.minx);
      const bh = Math.max(1e-6, b.maxy - b.miny);
      const s = Math.min(aw / bw, ah / bh);
      const ox = left + (aw - bw * s) / 2 - b.minx * s;
      const oy = top + (ah - bh * s) / 2 - b.miny * s;
      const { cs, sn, se, ce } = cam;
      const px = (x, y) => ox + (x * cs - y * sn) * s;
      const py = (x, y, z) => oy + ((x * sn + y * cs) * se - z * ce) * s;

      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.W, this.Hmax);

      this.order.sort(
        (a, c) =>
          (this.wk[a] + 0.5) * sn + (this.dy[a] + 0.5) * cs - ((this.wk[c] + 0.5) * sn + (this.dy[c] + 0.5) * cs)
      );

      const w = lerp(0.78, 0.9, e);
      const off = (1 - w) / 2;
      const radius = lerp(0.18, 0.03, e) * s;
      const outline = (1 - e) * 0.14;
      const lift = 0.7 * e;
      const ex = this.col[0];
      const ey = this.col[1];
      const ez = this.col[2];

      // Subtle vertical month separators in 2D mobile mode for table readability
      if (e < 0.05 && mobile && this.months.length) {
        ctx.save();
        ctx.strokeStyle = 'rgba(20, 30, 25, 0.08)';
        ctx.lineWidth = 1;
        const yTop = py(0, 0.05, 0);
        const yBot = py(0, 6.95, 0);
        for (let mi = 1; mi < this.months.length; mi++) {
          const mx = Math.round(px(this.months[mi].week, 0)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(mx, yTop);
          ctx.lineTo(mx, yBot);
          ctx.stroke();
        }
        ctx.restore();
      }

      for (let k = 0; k < this.n; k++) {
        const i = this.order[k];
        const x0 = this.wk[i] + off;
        const y0 = this.dy[i] + off;
        const x1 = x0 + w;
        const y1 = y0 + w;
        const z = this.zs[i] + this.hover[i] * lift;
        const o = i * 24;

        // top face
        this.polys[o] = px(x0, y0);
        this.polys[o + 1] = py(x0, y0, z);
        this.polys[o + 2] = px(x1, y0);
        this.polys[o + 3] = py(x1, y0, z);
        this.polys[o + 4] = px(x1, y1);
        this.polys[o + 5] = py(x1, y1, z);
        this.polys[o + 6] = px(x0, y1);
        this.polys[o + 7] = py(x0, y1, z);

        // left face (+y)
        this.polys[o + 8] = px(x0, y1);
        this.polys[o + 9] = py(x0, y1, 0);
        this.polys[o + 10] = px(x1, y1);
        this.polys[o + 11] = py(x1, y1, 0);
        this.polys[o + 12] = this.polys[o + 4];
        this.polys[o + 13] = this.polys[o + 5];
        this.polys[o + 14] = this.polys[o + 6];
        this.polys[o + 15] = this.polys[o + 7];

        // right face (+x)
        this.polys[o + 16] = px(x1, y0);
        this.polys[o + 17] = py(x1, y0, 0);
        this.polys[o + 18] = this.polys[o + 10];
        this.polys[o + 19] = this.polys[o + 11];
        this.polys[o + 20] = this.polys[o + 4];
        this.polys[o + 21] = this.polys[o + 5];
        this.polys[o + 22] = this.polys[o + 2];
        this.polys[o + 23] = this.polys[o + 3];

        const tall = z * ce * s;
        let f = 0;
        if (tall > 0.35 && w * cs * s > 0.35) f |= 1;
        if (tall > 0.35 && w * sn * s > 0.35) f |= 2;
        this.faces[i] = f;

        const L = this.lv[i] * 3;
        let r = this.col[L];
        let g = this.col[L + 1];
        let bl = this.col[L + 2];
        const d = this.dim[i];
        if (d > 0.002) {
          r += (ex - r) * 0.72 * d;
          g += (ey - g) * 0.72 * d;
          bl += (ez - bl) * 0.72 * d;
        }
        const hv = this.hover[i];
        if (hv > 0.002) {
          const m = 0.16 * hv;
          r += (this.fg[0] - r) * m;
          g += (this.fg[1] - g) * m;
          bl += (this.fg[2] - bl) * m;
        }

        if (f & 1) {
          ctx.beginPath();
          quadPath(ctx, this.polys, o + 8, 0);
          ctx.fillStyle = rgbString(r * 0.84, g * 0.84, bl * 0.84);
          ctx.fill();
        }
        if (f & 2) {
          ctx.beginPath();
          quadPath(ctx, this.polys, o + 16, 0);
          ctx.fillStyle = rgbString(r * 0.68, g * 0.68, bl * 0.68);
          ctx.fill();
        }

        ctx.beginPath();
        quadPath(ctx, this.polys, o, radius);
        ctx.fillStyle = rgbString(r, g, bl);
        ctx.fill();

        if (outline > 0.004) {
          ctx.strokeStyle = 'rgba(' + this.fg[0] + ',' + this.fg[1] + ',' + this.fg[2] + ',' + outline.toFixed(3) + ')';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        if (hv > 0.02) {
          ctx.strokeStyle = 'rgba(' + this.fg[0] + ',' + this.fg[1] + ',' + this.fg[2] + ',' + (0.85 * hv).toFixed(3) + ')';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      // Labels: month headers and weekday names
      const muted = mixRGB(this.bg, this.fg, mobile ? 0.68 : 0.55);
      ctx.font = this.font;
      const a2 = 1 - smoothstep(0, 0.4, e);
      const a3 = smoothstep(0.62, 1, e);
      if (a2 > 0.004) {
        ctx.fillStyle = 'rgba(' + Math.round(muted[0]) + ',' + Math.round(muted[1]) + ',' + Math.round(muted[2]) + ',' + a2.toFixed(3) + ')';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        let edge = -Infinity;
        for (let mi = 0; mi < this.months.length; mi++) {
          const m = this.months[mi];
          const tw = ctx.measureText(m.label).width;
          let x = px(m.week + off, -0.3);
          if (mi === this.months.length - 1 && x + tw > this.W - 2) {
            x = this.W - tw - 2;
          }
          if (x < edge || x + tw > this.W) continue;
          const labelY = Math.max(13, py(m.week + off, 0.11, 0) - 6);
          ctx.fillText(m.label, x, labelY);
          edge = x + tw + 6;
        }
        if (!mobile && this.gutter > 0) {
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          for (const r of this.weekdayRows) {
            ctx.fillText(r.label, px(0, r.day + 0.5) - 6, py(0, r.day + 0.5, 0));
          }
        }
      }
      if (mobile && this.weekdayRail && e < 0.05) {
        this.weekdayRail.querySelectorAll('.skyline-rail-label').forEach((el) => {
          const d = Number(el.getAttribute('data-day'));
          const cy = py(0, d + 0.5, 0);
          el.style.top = cy.toFixed(1) + 'px';
        });
      }
      if (a3 > 0.004) {
        ctx.fillStyle = 'rgba(' + Math.round(muted[0]) + ',' + Math.round(muted[1]) + ',' + Math.round(muted[2]) + ',' + a3.toFixed(3) + ')';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        let edge = -Infinity;
        for (const m of this.months) {
          const x = px(m.week + 0.5, 7.3);
          if (x < edge || x + ctx.measureText(m.label).width > this.W) continue;
          ctx.fillText(m.label, x, py(m.week + 0.5, 7.3, 0) + 2);
          edge = x + ctx.measureText(m.label).width + 10;
        }
      }

      // Position Tooltip (auto-flips below cell when near top edge so it never clips)
      if (this.activeIdx >= 0 && this.activeIdx < this.n) {
        const i = this.activeIdx;
        const z = this.zs[i] + this.hover[i] * lift;
        const tx = px(this.wk[i] + 0.5, this.dy[i] + 0.5);
        const ty = Math.min(
          py(this.wk[i] + off, this.dy[i] + off, z),
          py(this.wk[i] + off + w, this.dy[i] + off, z),
          py(this.wk[i] + off, this.dy[i] + off + w, z)
        );
        const by = Math.max(
          py(this.wk[i] + off, this.dy[i] + off + w, z),
          py(this.wk[i] + off + w, this.dy[i] + off + w, z)
        );
        const half = this.tipW / 2;
        const scrollHost = this.stageScroll || this.stageOuter || this.stage;
        const railW = mobile && this.weekdayRail ? (this.weekdayRail.offsetWidth || 36) : 0;
        const viewLeft = Math.max(0, (scrollHost.scrollLeft || 0) - railW);
        const viewW = Math.max(120, (scrollHost.clientWidth || this.W) - railW);
        const cx = Math.min(viewLeft + viewW - half - 4, Math.max(viewLeft + half + 4, tx));
        const flipBelow = ty < 46;
        this.tooltip.classList.toggle('flip-below', flipBelow);
        if (flipBelow) {
          this.tooltip.style.transform = `translate(${(cx - half).toFixed(1)}px, ${(by + 8).toFixed(1)}px)`;
        } else {
          this.tooltip.style.transform = `translate(${(cx - half).toFixed(1)}px, ${(ty - 8).toFixed(1)}px) translateY(-100%)`;
        }
        this.tooltip.style.setProperty('--arrow', `${(tx - cx + half).toFixed(1)}px`);
      }
    }

    tick(now) {
      this.raf = 0;
      const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      let moving = false;

      if (this.t !== this.target) {
        const step = (dt * 1000) / Math.max(1, this.options.duration);
        this.t = this.target > this.t ? Math.min(this.target, this.t + step) : Math.max(this.target, this.t - step);
        moving = true;
      }

      const ko = 1 - Math.exp(-dt * 12);
      this.yaw += (this.yawGoal - this.yaw) * ko;
      this.elev += (this.elevGoal - this.elev) * ko;
      if (Math.abs(this.yawGoal - this.yaw) > 1e-4 || Math.abs(this.elevGoal - this.elev) > 1e-4) {
        moving = true;
      } else {
        this.yaw = this.yawGoal;
        this.elev = this.elevGoal;
      }

      const kc = 1 - Math.exp(-dt * 7);
      for (let k = 0; k < 15; k++) {
        const d = this.colGoal[k] - this.col[k];
        if (Math.abs(d) > 0.4) {
          this.col[k] += d * kc;
          moving = true;
        } else {
          this.col[k] = this.colGoal[k];
        }
      }

      const kh = 1 - Math.exp(-dt * 16);
      const kd = 1 - Math.exp(-dt * 10);
      const leg = this.legendLevel;
      for (let i = 0; i < this.n; i++) {
        const hg = i === this.activeIdx ? 1 : 0;
        const dg = leg >= 0 && this.lv[i] !== leg ? 1 : 0;
        const h = this.hover[i];
        const d = this.dim[i];
        if (h !== hg) {
          this.hover[i] = Math.abs(hg - h) < 0.003 ? hg : h + (hg - h) * kh;
          moving = true;
        }
        if (d !== dg) {
          this.dim[i] = Math.abs(dg - d) < 0.003 ? dg : d + (dg - d) * kd;
          moving = true;
        }
      }

      this.draw();
      if (moving) this.raf = requestAnimationFrame((n) => this.tick(n));
    }

    kick() {
      if (this.raf) return;
      this.last = performance.now();
      this.raf = requestAnimationFrame((n) => this.tick(n));
    }

    refreshActive() {
      const next = this.hovered >= 0 ? this.hovered : this.pinned;
      if (next === this.activeIdx) return;
      this.activeIdx = next;
      if (this.activeIdx >= 0 && this.model.cells[this.activeIdx]) {
        const c = this.model.cells[this.activeIdx];
        const count = c.count;
        const dfy = new Intl.DateTimeFormat(this.options.locale, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        });
        const dateStr = dfy.format(dayMs(c.date));
        const unitStr = escHtml(this.options.unit || 'order');
        this.tipContent.innerHTML = `<strong>${count ? `${count} ${unitStr}` : 'Tidak ada aktivitas'}</strong> · ${escHtml(dateStr)}`;
        this.tooltip.classList.add('visible');
        this.tipW = this.tooltip.offsetWidth;
      } else {
        this.tooltip.classList.remove('visible');
        this.tooltip.classList.remove('flip-below');
      }
      this.updateTapReadout();
      this.kick();
    }

    updateTapReadout() {
      if (!this.tapReadout) return;
      if (this.activeIdx >= 0 && this.model && this.model.cells[this.activeIdx]) {
        const c = this.model.cells[this.activeIdx];
        const dfy = new Intl.DateTimeFormat(this.options.locale, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        });
        const dateStr = dfy.format(dayMs(c.date));
        const unitStr = escHtml(this.options.unit || 'order');
        this.tapReadout.classList.add('has-selection');
        this.tapReadout.innerHTML = `<span class="skyline-tap-dot ${c.count > 0 ? 'active' : ''}"></span><span><strong>${c.count ? `${c.count} ${unitStr} dikerjakan` : 'Belum ada aktivitas'}</strong> · ${escHtml(dateStr)}</span>`;
      } else {
        this.tapReadout.classList.remove('has-selection');
        this.tapReadout.innerHTML = '<span class="skyline-tap-dot"></span><span>Ketuk kotak tanggal pada tabel untuk melihat detail harian</span>';
      }
    }

    hit(x, y) {
      for (let k = this.n - 1; k >= 0; k--) {
        const i = this.order[k];
        const o = i * 24;
        if (pointInQuad(this.polys, o, x, y)) return i;
        if (this.faces[i] & 1 && pointInQuad(this.polys, o + 8, x, y)) return i;
        if (this.faces[i] & 2 && pointInQuad(this.polys, o + 16, x, y)) return i;
      }
      return -1;
    }

    local(ev) {
      const r = this.canvas.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    }

    attachEvents() {
      let drag = null;

      const onDown = (ev) => {
        if (ev.button !== 0) return;
        const can = this.options.orbit && this.target === 1 && !isMobileViewport();
        drag = {
          id: ev.pointerId,
          x: ev.clientX,
          y: ev.clientY,
          yaw: this.yawGoal,
          elev: this.elevGoal,
          moved: false,
          orbit: can,
          mouse: ev.pointerType === 'mouse',
        };
        if (can) {
          try {
            this.canvas.setPointerCapture(ev.pointerId);
          } catch (_) {}
        }
      };

      const onMove = (ev) => {
        if (drag && drag.orbit && ev.pointerId === drag.id) {
          const dx = ev.clientX - drag.x;
          const dyy = ev.clientY - drag.y;
          if (drag.moved || Math.hypot(dx, dyy) > 4) {
            drag.moved = true;
            this.yawGoal = Math.min(YAW_RANGE[1] - YAW_3D, Math.max(YAW_RANGE[0] - YAW_3D, drag.yaw + dx * 0.006));
            if (drag.mouse) {
              this.elevGoal = Math.min(ELEV_RANGE[1] - ELEV_3D, Math.max(ELEV_RANGE[0] - ELEV_3D, drag.elev + dyy * 0.004));
            }
            this.canvas.style.cursor = 'grabbing';
            this.hovered = -1;
            this.refreshActive();
            this.kick();
            return;
          }
        }
        if (ev.pointerType !== 'mouse') return;
        const [x, y] = this.local(ev);
        const i = this.hit(x, y);
        if (i !== this.hovered) {
          this.hovered = i;
          this.refreshActive();
        }
        this.canvas.style.cursor = this.options.orbit && this.target === 1 ? 'grab' : i >= 0 ? 'pointer' : 'default';
      };

      const onUp = (ev) => {
        if (!drag || ev.pointerId !== drag.id) return;
        const wasMoved = drag.moved;
        drag = null;
        if (this.canvas.hasPointerCapture(ev.pointerId)) this.canvas.releasePointerCapture(ev.pointerId);
        this.canvas.style.cursor = this.options.orbit && this.target === 1 ? 'grab' : 'default';
        if (wasMoved) return;
        const [x, y] = this.local(ev);
        const i = this.hit(x, y);
        this.pinned = i === this.pinned ? -1 : i;
        if (ev.pointerType !== 'mouse') this.hovered = -1;
        this.refreshActive();
      };

      const onLeave = () => {
        if (drag) return;
        this.hovered = -1;
        this.refreshActive();
      };

      const onDbl = () => {
        this.yawGoal = 0;
        this.elevGoal = 0;
        this.kick();
      };

      const onKey = (ev) => {
        const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape', 'Enter', ' '];
        if (!keys.includes(ev.key) || !this.n) return;
        ev.preventDefault();
        if (ev.key === 'Escape') {
          this.pinned = -1;
          this.hovered = -1;
          this.refreshActive();
          return;
        }
        let i = this.pinned >= 0 ? this.pinned : this.activeIdx >= 0 ? this.activeIdx : this.n - 1;
        if (this.pinned >= 0 || this.activeIdx >= 0) {
          if (ev.key === 'ArrowLeft') i -= 7;
          if (ev.key === 'ArrowRight') i += 7;
          if (ev.key === 'ArrowUp') i -= 1;
          if (ev.key === 'ArrowDown') i += 1;
          if (ev.key === 'Home') i = 0;
          if (ev.key === 'End') i = this.n - 1;
        }
        i = Math.max(0, Math.min(this.n - 1, i));
        this.pinned = i;
        this.hovered = -1;
        this.refreshActive();
      };

      this.canvas.addEventListener('pointerdown', onDown);
      this.canvas.addEventListener('pointermove', onMove);
      this.canvas.addEventListener('pointerup', onUp);
      this.canvas.addEventListener('pointercancel', () => (drag = null));
      this.canvas.addEventListener('pointerleave', onLeave);
      this.canvas.addEventListener('dblclick', onDbl);
      this.canvas.addEventListener('keydown', onKey);
      this.canvas.addEventListener('blur', () => {
        this.pinned = -1;
        this.refreshActive();
      });
    }
  }

  // Global helper
  window.ContributionSkyline = {
    init: function (container, options) {
      const el = typeof container === 'string' ? document.getElementById(container) : container;
      if (!el) return null;
      return new SkylineController(el, options);
    },
  };
})(window);
