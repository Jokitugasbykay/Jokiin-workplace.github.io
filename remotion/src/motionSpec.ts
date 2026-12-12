export const MOTION_FPS = 60;

export const WORKPLACE_COLORS = {
  obsidian: '#141E19',
  medallionBg: '#0F1713',
  ivory: '#F4F3EF',
  emerald: '#146C43',
  emeraldBright: '#34D399',
  emeraldTrack: 'rgba(244, 243, 239, 0.14)',
  muted: '#97A49C',
} as const;

export const SPRING_CONFIGS = {
  medallion: { damping: 16, stiffness: 210, mass: 0.85 },
  wordmark: { damping: 20, stiffness: 185, mass: 0.8 },
  subtitle: { damping: 22, stiffness: 175, mass: 0.85 },
  bar: { damping: 26, stiffness: 140, mass: 0.9 },
  outro: { damping: 24, stiffness: 240, mass: 0.75, overshootClamping: true },
  curtainCheck: { damping: 15, stiffness: 220, mass: 0.8 },
  curtainExit: { damping: 24, stiffness: 210, mass: 0.8, overshootClamping: true },
} as const;

export const INTRO_TIMELINE = {
  durationInFrames: 90,
  ringStart: 0,
  ringEnd: 30,
  wordmarkStart: 10,
  subtitleStart: 16,
  barStart: 8,
  outroStart: 66,
} as const;

export const LOGIN_SUCCESS_TIMELINE = {
  durationInFrames: 48,
  ringStart: 0,
  tickStart: 8,
  textStart: 10,
  exitStart: 32,
} as const;
