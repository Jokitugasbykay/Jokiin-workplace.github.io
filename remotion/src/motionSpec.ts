export const MOTION_FPS = 60;

export const WORKPLACE_COLORS = {
  ivoryBg: '#F7F6F2',
  cardSurface: '#FFFFFF',
  medallionBg: '#141F1A',
  inkPrimary: '#141F1A',
  inkSecondary: '#5C6961',
  emerald: '#146C43',
  emeraldSoft: '#E8F3EC',
  emeraldBorder: '#C7DFD0',
  hairlineTrack: '#E6E4DD',
  ringTrack: 'rgba(20, 31, 26, 0.1)',
} as const;

export const SPRING_CONFIGS = {
  medallion: { damping: 16, stiffness: 205, mass: 0.85 },
  wordmark: { damping: 20, stiffness: 185, mass: 0.8 },
  subtitle: { damping: 22, stiffness: 175, mass: 0.85 },
  bar: { damping: 26, stiffness: 140, mass: 0.9 },
  outro: { damping: 24, stiffness: 240, mass: 0.75, overshootClamping: true },
  curtainCheck: { damping: 15, stiffness: 200, mass: 0.82 },
  curtainExit: { damping: 24, stiffness: 200, mass: 0.85, overshootClamping: true },
} as const;

export const INTRO_TIMELINE = {
  durationInFrames: 90,
  ringStart: 0,
  ringEnd: 34,
  wordmarkStart: 10,
  subtitleStart: 16,
  barStart: 8,
  outroStart: 66,
} as const;

// 5 seconds at 60fps
export const LOGIN_SUCCESS_TIMELINE = {
  durationInFrames: 300,
  ringStart: 4,
  tickStart: 14,
  textStart: 22,
  progressStart: 40,
  progressEnd: 260,
  exitStart: 262,
} as const;
