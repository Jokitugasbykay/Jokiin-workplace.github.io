import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { INTRO_TIMELINE, SPRING_CONFIGS, WORKPLACE_COLORS } from './motionSpec';

const RING_RADIUS = 50;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const WorkplaceIntro: React.FC<{ logoSrc?: string }> = ({
  logoSrc = '../assets/logo-jokiin.png',
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const emblemProgress = spring({
    frame,
    fps,
    config: SPRING_CONFIGS.medallion,
  });

  const ringProgress = interpolate(
    frame,
    [INTRO_TIMELINE.ringStart, INTRO_TIMELINE.ringEnd],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.out(Easing.cubic),
    }
  );

  const wordmarkProgress = spring({
    frame: Math.max(0, frame - INTRO_TIMELINE.wordmarkStart),
    fps,
    config: SPRING_CONFIGS.wordmark,
  });

  const subtitleProgress = spring({
    frame: Math.max(0, frame - INTRO_TIMELINE.subtitleStart),
    fps,
    config: SPRING_CONFIGS.subtitle,
  });

  const barProgress = spring({
    frame: Math.max(0, frame - INTRO_TIMELINE.barStart),
    fps,
    config: SPRING_CONFIGS.bar,
  });

  const outroProgress = spring({
    frame: Math.max(0, frame - INTRO_TIMELINE.outroStart),
    fps,
    config: SPRING_CONFIGS.outro,
  });

  const stageScale = interpolate(outroProgress, [0, 1], [1, 1.03]);
  const stageY = interpolate(outroProgress, [0, 1], [0, -14]);
  const stageOpacity = interpolate(outroProgress, [0, 1], [1, 0]);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: WORKPLACE_COLORS.ivoryBg,
        justifyContent: 'center',
        alignItems: 'center',
        fontFamily: 'Manrope, sans-serif',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          transform: `translate3d(0, ${stageY}px, 0) scale(${stageScale})`,
          opacity: stageOpacity,
        }}
      >
        <Sequence from={0}>
          <div
            style={{
              position: 'relative',
              width: 112,
              height: 112,
              display: 'grid',
              placeItems: 'center',
              transform: `scale(${interpolate(emblemProgress, [0, 1], [0.72, 1])})`,
              opacity: interpolate(emblemProgress, [0, 0.55], [0, 1], {
                extrapolateRight: 'clamp',
              }),
            }}
          >
            <svg width={112} height={112} viewBox="0 0 112 112" style={{ position: 'absolute', inset: 0 }}>
              <circle
                cx={56}
                cy={56}
                r={RING_RADIUS}
                fill="none"
                stroke={WORKPLACE_COLORS.ringTrack}
                strokeWidth={2.2}
              />
              <circle
                cx={56}
                cy={56}
                r={RING_RADIUS}
                fill="none"
                stroke={WORKPLACE_COLORS.emerald}
                strokeWidth={2.8}
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={RING_CIRCUMFERENCE * (1 - ringProgress)}
                transform="rotate(-90 56 56)"
              />
            </svg>
            <div
              style={{
                width: 80,
                height: 80,
                borderRadius: 24,
                backgroundColor: WORKPLACE_COLORS.medallionBg,
                display: 'grid',
                placeItems: 'center',
                boxShadow: '0 12px 28px -10px rgba(20, 31, 26, 0.28)',
              }}
            >
              <img src={logoSrc} alt="JOKI.IN" style={{ width: 44, height: 44, objectFit: 'contain' }} />
            </div>
          </div>
        </Sequence>

        <div style={{ overflow: 'hidden', marginTop: 18 }}>
          <div
            style={{
              color: WORKPLACE_COLORS.inkPrimary,
              fontSize: 15,
              fontWeight: 700,
              letterSpacing: '0.28em',
              transform: `translate3d(0, ${interpolate(wordmarkProgress, [0, 1], [22, 0])}px, 0)`,
              opacity: interpolate(wordmarkProgress, [0, 0.7], [0, 1], { extrapolateRight: 'clamp' }),
            }}
          >
            JOKI.IN
          </div>
        </div>

        <div style={{ overflow: 'hidden', marginTop: 6 }}>
          <div
            style={{
              color: WORKPLACE_COLORS.inkSecondary,
              fontFamily: 'Fraunces, Georgia, serif',
              fontSize: 15,
              fontWeight: 500,
              transform: `translate3d(0, ${interpolate(subtitleProgress, [0, 1], [18, 0])}px, 0)`,
              opacity: interpolate(subtitleProgress, [0, 0.8], [0, 1], { extrapolateRight: 'clamp' }),
            }}
          >
            Workplace Management
          </div>
        </div>

        <div
          style={{
            marginTop: 18,
            width: 128,
            height: 2.5,
            borderRadius: 999,
            backgroundColor: WORKPLACE_COLORS.hairlineTrack,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              backgroundColor: WORKPLACE_COLORS.emerald,
              transformOrigin: 'left center',
              transform: `scaleX(${interpolate(barProgress, [0, 1], [0.06, 1])})`,
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};
