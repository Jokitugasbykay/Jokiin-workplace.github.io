/**
 * Workplace Remotion Motion Engine
 * Synchronized browser runtime for remotion/src/WorkplaceIntro.tsx & LoginSuccess.tsx
 * Executes exact Remotion spring() damped harmonic physics and interpolate() frame curves
 * at native display refresh rate with zero layout thrash (transform / opacity / SVG dashoffset).
 */
(function (window) {
  'use strict';

  const FPS = 60;
  const RING_RADIUS = 50;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const CHECK_CIRCUMFERENCE = 2 * Math.PI * 24;
  const TICK_LENGTH = 34;

  const SPRING_CONFIGS = {
    medallion: { damping: 16, stiffness: 205, mass: 0.85 },
    wordmark: { damping: 20, stiffness: 185, mass: 0.8 },
    subtitle: { damping: 22, stiffness: 175, mass: 0.85 },
    bar: { damping: 26, stiffness: 140, mass: 0.9 },
    outro: { damping: 24, stiffness: 240, mass: 0.75, overshootClamping: true },
    loginStagger: { damping: 21, stiffness: 195, mass: 0.82 },
    curtainCheck: { damping: 15, stiffness: 200, mass: 0.82 },
    curtainExit: { damping: 24, stiffness: 200, mass: 0.85, overshootClamping: true },
    shellSettle: { damping: 22, stiffness: 205, mass: 0.82, overshootClamping: true },
  };

  const Easing = {
    linear: (t) => t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  };

  function prefersReducedMotion() {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  }

  /**
   * Analytical Remotion spring solver (underdamped / critical / overdamped harmonic oscillator).
   */
  function spring({ frame, fps = FPS, config = {}, delay = 0, from = 0, to = 1 }) {
    const f = frame - delay;
    if (f <= 0) return from;

    const damping = config.damping ?? 10;
    const mass = config.mass ?? 1;
    const stiffness = config.stiffness ?? 100;
    const overshootClamping = Boolean(config.overshootClamping);

    const t = f / Math.max(1, fps);
    const omega0 = Math.sqrt(stiffness / mass);
    const zeta = damping / (2 * Math.sqrt(stiffness * mass));

    let value;
    if (zeta < 1) {
      const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
      const envelope = Math.exp(-zeta * omega0 * t);
      value = 1 - envelope * (Math.cos(omegaD * t) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * t));
    } else if (Math.abs(zeta - 1) < 1e-6) {
      value = 1 - Math.exp(-omega0 * t) * (1 + omega0 * t);
    } else {
      const gamma = omega0 * Math.sqrt(zeta * zeta - 1);
      const s1 = -zeta * omega0 + gamma;
      const s2 = -zeta * omega0 - gamma;
      value = 1 - (s2 * Math.exp(s1 * t) - s1 * Math.exp(s2 * t)) / (s2 - s1);
    }

    if (overshootClamping) {
      value = Math.min(1, Math.max(0, value));
    }
    return from + (to - from) * value;
  }

  function interpolate(input, inputRange, outputRange, options = {}) {
    if (!inputRange.length || inputRange.length !== outputRange.length) return 0;
    const {
      extrapolateLeft = 'clamp',
      extrapolateRight = 'clamp',
      easing = Easing.linear,
    } = options;

    if (input <= inputRange[0]) {
      if (extrapolateLeft === 'clamp') return outputRange[0];
      if (extrapolateLeft === 'identity') return input;
    }
    const lastIdx = inputRange.length - 1;
    if (input >= inputRange[lastIdx]) {
      if (extrapolateRight === 'clamp') return outputRange[lastIdx];
      if (extrapolateRight === 'identity') return input;
    }

    let i = 0;
    while (i < lastIdx - 1 && input > inputRange[i + 1]) i++;
    const x0 = inputRange[i];
    const x1 = inputRange[i + 1];
    const y0 = outputRange[i];
    const y1 = outputRange[i + 1];
    if (x1 === x0) return y1;
    const rawT = (input - x0) / (x1 - x0);
    const t = easing(Math.min(1, Math.max(0, rawT)));
    return y0 + (y1 - y0) * t;
  }

  function playTimeline({ durationFrames, fps = FPS, onFrame, onComplete }) {
    if (prefersReducedMotion()) {
      onFrame(durationFrames);
      if (onComplete) onComplete();
      return () => {};
    }

    let rafId = 0;
    let cancelled = false;
    const startMs = performance.now();

    const step = (now) => {
      if (cancelled) return;
      const elapsedSec = Math.max(0, (now - startMs) / 1000);
      const frame = Math.min(durationFrames, elapsedSec * fps);
      onFrame(frame);
      if (frame >= durationFrames) {
        if (onComplete) onComplete();
        return;
      }
      rafId = requestAnimationFrame(step);
    };

    const cancel = () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
    };

    onFrame(0);
    rafId = requestAnimationFrame(step);
    return cancel;
  }

  let cancelIntro = null;
  let cancelSplashOutro = null;
  let cancelCurtain = null;

  function renderIntroFrame(frame, els) {
    const emblemP = spring({ frame, fps: FPS, config: SPRING_CONFIGS.medallion });
    const ringP = interpolate(frame, [0, 32], [0, 1], { easing: Easing.outCubic });
    const wordmarkP = spring({ frame, delay: 8, fps: FPS, config: SPRING_CONFIGS.wordmark });
    const subP = spring({ frame, delay: 14, fps: FPS, config: SPRING_CONFIGS.subtitle });

    // Continuous alive motion after initial settle so refresh never looks frozen
    const orbitDeg = (frame / FPS) * 72;
    const shuttlePhase = ((frame - 10) / 72) % 1;
    const shuttleT = frame < 10 ? 0 : Easing.inOutCubic(shuttlePhase < 0 ? 0 : shuttlePhase);

    if (els.emblem) {
      const sc = interpolate(emblemP, [0, 1], [0.72, 1], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
      const breathe = frame > 44 ? 1 + 0.015 * Math.sin(((frame - 44) / FPS) * Math.PI * 1.1) : 1;
      els.emblem.style.transform = `translate3d(0, 0, 0) scale(${(sc * breathe).toFixed(4)})`;
      els.emblem.style.opacity = interpolate(emblemP, [0, 0.55], [0, 1]).toFixed(3);
    }
    if (els.ring) {
      const arcLen = interpolate(ringP, [0, 1], [12, RING_CIRCUMFERENCE * 0.58]);
      els.ring.style.strokeDasharray = `${arcLen.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`;
      els.ring.style.strokeDashoffset = '0';
      els.ring.style.transform = `rotate(${(orbitDeg - 90).toFixed(2)}deg)`;
      els.ring.style.transformOrigin = '56px 56px';
    }
    if (els.title) {
      const y = interpolate(wordmarkP, [0, 1], [22, 0], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
      els.title.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      els.title.style.opacity = interpolate(wordmarkP, [0, 0.7], [0, 1]).toFixed(3);
    }
    if (els.sub) {
      const y = interpolate(subP, [0, 1], [16, 0], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
      els.sub.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
      els.sub.style.opacity = interpolate(subP, [0, 0.75], [0, 1]).toFixed(3);
    }
    if (els.bar) {
      const tx = interpolate(shuttleT, [0, 1], [-55, 115]);
      els.bar.style.transform = `translate3d(${tx.toFixed(2)}%, 0, 0) scaleX(0.45)`;
    }
  }

  function startRefreshIntro() {
    const splash = document.getElementById('splash-screen');
    if (!splash) return;
    document.documentElement?.classList?.add('remotion-js-active');

    const els = {
      emblem: document.getElementById('remotion-splash-emblem'),
      ring: document.getElementById('remotion-ring-progress'),
      title: document.getElementById('remotion-splash-title'),
      sub: document.getElementById('remotion-splash-sub'),
      bar: document.getElementById('remotion-splash-bar'),
    };

    if (cancelIntro) cancelIntro();
    cancelIntro = playTimeline({
      durationFrames: 720,
      fps: FPS,
      onFrame: (f) => renderIntroFrame(f, els),
    });
  }

  function playSplashOutro(onComplete) {
    const splash = document.getElementById('splash-screen');
    const stage = document.getElementById('remotion-splash-stage');
    const bar = document.getElementById('remotion-splash-bar');
    if (!splash) {
      if (onComplete) onComplete();
      return;
    }
    if (cancelIntro) {
      cancelIntro();
      cancelIntro = null;
    }
    if (prefersReducedMotion()) {
      splash.classList.add('hidden');
      splash.style.display = 'none';
      if (onComplete) onComplete();
      return;
    }
    if (cancelSplashOutro) cancelSplashOutro();

    if (bar) bar.style.transform = 'translate3d(0, 0, 0) scaleX(1)';

    const loginView = document.getElementById('login-view');
    const appShell = document.getElementById('app-shell');
    if (loginView && loginView.style.display !== 'none') {
      playLoginEntrance();
    } else if (appShell && appShell.style.display === 'block') {
      playAppShellEntrance();
    }

    cancelSplashOutro = playTimeline({
      durationFrames: 22,
      fps: FPS,
      onFrame: (f) => {
        const p = spring({ frame: f, fps: FPS, config: SPRING_CONFIGS.outro });
        if (stage) {
          const y = interpolate(p, [0, 1], [0, -14]);
          const sc = interpolate(p, [0, 1], [1, 1.03]);
          stage.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`;
          stage.style.opacity = interpolate(p, [0, 0.72], [1, 0]).toFixed(3);
        }
        splash.style.opacity = interpolate(p, [0.18, 1], [1, 0]).toFixed(3);
      },
      onComplete: () => {
        splash.classList.add('hidden');
        splash.style.display = 'none';
        splash.style.opacity = '';
        if (stage) {
          stage.style.transform = '';
          stage.style.opacity = '';
        }
        if (onComplete) onComplete();
      },
    });
  }

  function playLoginEntrance() {
    const loginView = document.getElementById('login-view');
    if (!loginView || prefersReducedMotion()) return;
    const brandMark = loginView.querySelector('.login-brand-mark');
    const brandCopy = loginView.querySelector('.login-brand-copy');
    const loginCard = loginView.querySelector('.login-card');
    const targets = [
      { el: brandMark, delay: 0, x: -12, y: 0, s: 1 },
      { el: brandCopy, delay: 5, x: -16, y: 0, s: 1 },
      { el: loginCard, delay: 7, x: 0, y: 18, s: 0.975 },
    ].filter((item) => item.el);

    if (!targets.length) return;
    playTimeline({
      durationFrames: 34,
      fps: FPS,
      onFrame: (f) => {
        for (const item of targets) {
          const p = spring({ frame: f, delay: item.delay, fps: FPS, config: SPRING_CONFIGS.loginStagger });
          const tx = interpolate(p, [0, 1], [item.x, 0], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
          const ty = interpolate(p, [0, 1], [item.y, 0], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
          const sc = interpolate(p, [0, 1], [item.s, 1], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
          item.el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`;
          item.el.style.opacity = interpolate(p, [0, 0.65], [0, 1]).toFixed(3);
        }
      },
      onComplete: () => {
        for (const item of targets) {
          item.el.style.transform = '';
          item.el.style.opacity = '';
        }
      },
    });
  }

  function playAppShellEntrance() {
    const shell = document.getElementById('app-shell');
    if (!shell || prefersReducedMotion()) return;
    const header = shell.querySelector('.app-header');
    const main = document.getElementById('main-content');
    const targets = [
      { el: header, delay: 0, y: -8 },
      { el: main, delay: 4, y: 14 },
    ].filter((t) => t.el);

    if (!targets.length) return;
    playTimeline({
      durationFrames: 26,
      fps: FPS,
      onFrame: (f) => {
        for (const item of targets) {
          const p = spring({ frame: f, delay: item.delay, fps: FPS, config: SPRING_CONFIGS.shellSettle });
          const ty = interpolate(p, [0, 1], [item.y, 0]);
          item.el.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0)`;
          item.el.style.opacity = interpolate(p, [0, 0.7], [0, 1]).toFixed(3);
        }
      },
      onComplete: () => {
        for (const item of targets) {
          item.el.style.transform = '';
          item.el.style.opacity = '';
        }
      },
    });
  }

  /**
   * 5-second (300 frames at 60fps) Remotion Welcome Transition ("Selamat datang, Kak ...")
   * Light warm-ivory #F7F6F2 canvas matching dashboard Foto 4.
   */
  function playLoginTransition(adminName) {
    const overlay = document.getElementById('login-transition-overlay');
    if (!overlay) {
      playAppShellEntrance();
      return;
    }
    if (prefersReducedMotion()) {
      overlay.style.display = 'none';
      return;
    }

    const inner = document.getElementById('remotion-curtain-inner');
    const halo = document.getElementById('remotion-curtain-halo');
    const circle = document.getElementById('remotion-check-circle');
    const tick = document.getElementById('remotion-check-tick');
    const kicker = document.getElementById('remotion-curtain-kicker');
    const greeting = document.getElementById('remotion-curtain-greeting');
    const subtitle = document.getElementById('remotion-curtain-sub');
    const bar = document.getElementById('remotion-curtain-bar');

    if (greeting) {
      greeting.textContent = adminName ? `Selamat datang, Kak ${adminName}` : 'Selamat datang';
    }

    if (cancelCurtain) cancelCurtain();
    overlay.style.display = 'flex';
    overlay.style.opacity = '1';

    let shellStarted = false;
    cancelCurtain = playTimeline({
      durationFrames: 300,
      fps: FPS,
      onFrame: (f) => {
        const cardP = spring({ frame: f, fps: FPS, config: SPRING_CONFIGS.curtainCheck });
        const ringP = interpolate(f, [4, 36], [0, 1], { easing: Easing.outCubic });
        const tickP = interpolate(f, [14, 42], [0, 1], { easing: Easing.outCubic });
        const haloP = interpolate(f, [20, 95], [0, 1], { easing: Easing.outCubic });
        const textP = spring({ frame: f, delay: 22, fps: FPS, config: SPRING_CONFIGS.wordmark });
        const subP = spring({ frame: f, delay: 42, fps: FPS, config: SPRING_CONFIGS.subtitle });
        const barP = interpolate(f, [40, 260], [0.04, 1], { easing: Easing.inOutCubic });
        const exitP = spring({ frame: f, delay: 262, fps: FPS, config: SPRING_CONFIGS.curtainExit });

        if (halo) {
          const hs = interpolate(haloP, [0, 1], [0.88, 1.45]);
          halo.style.transform = `scale(${hs.toFixed(4)})`;
          halo.style.opacity = interpolate(haloP, [0, 0.25, 1], [0, 0.6, 0]).toFixed(3);
        }
        if (circle) {
          circle.style.strokeDasharray = `${CHECK_CIRCUMFERENCE.toFixed(2)}`;
          circle.style.strokeDashoffset = (CHECK_CIRCUMFERENCE * (1 - ringP)).toFixed(2);
        }
        if (tick) {
          tick.style.strokeDasharray = `${TICK_LENGTH}`;
          tick.style.strokeDashoffset = (TICK_LENGTH * (1 - tickP)).toFixed(2);
        }
        if (inner) {
          const sc = interpolate(cardP, [0, 1], [0.92, 1], { extrapolateLeft: 'extend', extrapolateRight: 'extend' });
          const liftY = interpolate(exitP, [0, 1], [0, -14]);
          inner.style.transform = `translate3d(0, ${liftY.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`;
          inner.style.opacity = Math.min(
            interpolate(cardP, [0, 0.45], [0, 1]),
            interpolate(exitP, [0, 0.72], [1, 0])
          ).toFixed(3);
        }
        if (kicker) {
          const y = interpolate(textP, [0, 1], [10, 0]);
          kicker.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
          kicker.style.opacity = interpolate(textP, [0, 0.75], [0, 1]).toFixed(3);
        }
        if (greeting) {
          const y = interpolate(textP, [0, 1], [14, 0]);
          greeting.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
          greeting.style.opacity = interpolate(textP, [0, 0.8], [0, 1]).toFixed(3);
        }
        if (subtitle) {
          const y = interpolate(subP, [0, 1], [10, 0]);
          subtitle.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`;
          subtitle.style.opacity = interpolate(subP, [0, 0.85], [0, 1]).toFixed(3);
        }
        if (bar) {
          bar.style.transform = `scaleX(${barP.toFixed(4)})`;
        }

        if (f >= 262 && !shellStarted) {
          shellStarted = true;
          playAppShellEntrance();
        }
        overlay.style.opacity = interpolate(exitP, [0.15, 1], [1, 0]).toFixed(3);
      },
      onComplete: () => {
        overlay.style.display = 'none';
        overlay.style.opacity = '';
        if (inner) {
          inner.style.transform = '';
          inner.style.opacity = '';
        }
      },
    });
  }

  window.WorkplaceRemotion = {
    FPS,
    SPRING_CONFIGS,
    Easing,
    spring,
    interpolate,
    startRefreshIntro,
    playSplashOutro,
    playLoginEntrance,
    playLoginTransition,
    playAppShellEntrance,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startRefreshIntro, { once: true });
  } else {
    startRefreshIntro();
  }
})(window);
