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

const RING_RADIUS = 44;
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

  const stageScale = interpolate(outroProgress, [0, 1], [1, 1.035]);
  const stageY = interpolate(outroProgress, [0, 1], [0, -14]);
  const stageOpacity = interpolate(outroProgress, [0, 1], [1, 0]);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: WORKPLACE_COLORS.obsidian,
        backgroundImage:
          'radial-gradient(640px 520px at 50% 42%, rgba(20, 108, 67, 0.22), transparent 70%), radial-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 22px 22px',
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
              width: 96,
              height: 96,
              display: 'grid',
              placeItems: 'center',
              transform: `scale(${interpolate(emblemProgress, [0, 1], [0.7, 1])})`,
              opacity: interpolate(emblemProgress, [0, 0.6], [0, 1], {
                extrapolateRight: 'clamp',
              }),
            }}
          >
            <svg width={96} height={96} viewBox="0 0 96 96" style={{ position: 'absolute', inset: 0 }}>
              <circle
                cx={48}
                cy={48}
                r={RING_RADIUS}
                fill="none"
                stroke={WORKPLACE_COLORS.emeraldTrack}
                strokeWidth={2}
              />
              <circle
                cx={48}
                cy={48}
                r={RING_RADIUS}
                fill="none"
                stroke={WORKPLACE_COLORS.emeraldBright}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={RING_CIRCUMFERENCE * (1 - ringProgress)}
                transform="rotate(-90 48 48)"
              />
            </svg>
            <div
              style={{
                width: 72,
                height: 72,
                borderRadius: '50%',
                backgroundColor: WORKPLACE_COLORS.medallionBg,
                border: '1px solid rgba(244, 243, 239, 0.22)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <img src={logoSrc} alt="JOKI.IN" style={{ width: 42, height: 42, objectFit: 'contain' }} />
            </div>
          </div>
        </Sequence>

        <div style={{ overflow: 'hidden', marginTop: 18 }}>
          <div
            style={{
              color: WORKPLACE_COLORS.ivory,
              fontSize: 15,
              fontWeight: 700,
              letterSpacing: '0.28em',
              transform: `translate3d(0, ${interpolate(wordmarkProgress, [0, 1], [24, 0])}px, 0)`,
              opacity: interpolate(wordmarkProgress, [0, 0.7], [0, 1], { extrapolateRight: 'clamp' }),
            }}
          >
            JOKI.IN
          </div>
        </div>

        <div style={{ overflow: 'hidden', marginTop: 6 }}>
          <div
            style={{
              color: WORKPLACE_COLORS.muted,
              fontSize: 13,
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
            width: 120,
            height: 2,
            borderRadius: 999,
            backgroundColor: WORKPLACE_COLORS.emeraldTrack,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: '100%',
              height: '100%',
              background: `linear-gradient(90deg, ${WORKPLACE_COLORS.emerald}, ${WORKPLACE_COLORS.emeraldBright})`,
              transformOrigin: 'left center',
              transform: `scaleX(${interpolate(barProgress, [0, 1], [0.06, 1])})`,
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};
