import React from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { LOGIN_SUCCESS_TIMELINE, SPRING_CONFIGS, WORKPLACE_COLORS } from './motionSpec';

const CHECK_CIRCUMFERENCE = 2 * Math.PI * 24;
const TICK_LENGTH = 34;

export const LoginSuccess: React.FC<{ adminName?: string }> = ({ adminName = 'Admin' }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardSpring = spring({
    frame,
    fps,
    config: SPRING_CONFIGS.curtainCheck,
  });

  const ringProgress = interpolate(frame, [LOGIN_SUCCESS_TIMELINE.ringStart, 36], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const tickProgress = interpolate(frame, [LOGIN_SUCCESS_TIMELINE.tickStart, 42], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const haloProgress = interpolate(frame, [20, 95], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const textSpring = spring({
    frame: Math.max(0, frame - LOGIN_SUCCESS_TIMELINE.textStart),
    fps,
    config: SPRING_CONFIGS.wordmark,
  });

  const subSpring = spring({
    frame: Math.max(0, frame - 42),
    fps,
    config: SPRING_CONFIGS.subtitle,
  });

  const progressFill = interpolate(
    frame,
    [LOGIN_SUCCESS_TIMELINE.progressStart, LOGIN_SUCCESS_TIMELINE.progressEnd],
    [0.04, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    }
  );

  const exitSpring = spring({
    frame: Math.max(0, frame - LOGIN_SUCCESS_TIMELINE.exitStart),
    fps,
    config: SPRING_CONFIGS.curtainExit,
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: WORKPLACE_COLORS.ivoryBg,
        justifyContent: 'center',
        alignItems: 'center',
        opacity: interpolate(exitSpring, [0, 1], [1, 0]),
        transform: `translate3d(0, ${interpolate(exitSpring, [0, 1], [0, -14])}px, 0)`,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 12,
          transform: `scale(${interpolate(cardSpring, [0, 1], [0.92, 1])})`,
          opacity: interpolate(cardSpring, [0, 0.5], [0, 1], { extrapolateRight: 'clamp' }),
        }}
      >
        <div style={{ position: 'relative', width: 68, height: 68, display: 'grid', placeItems: 'center' }}>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              border: `1.5px solid ${WORKPLACE_COLORS.emeraldBorder}`,
              transform: `scale(${interpolate(haloProgress, [0, 1], [0.88, 1.45])})`,
              opacity: interpolate(haloProgress, [0, 0.25, 1], [0, 0.6, 0]),
            }}
          />
          <svg width={64} height={64} viewBox="0 0 56 56">
            <circle
              cx={28}
              cy={28}
              r={24}
              fill={WORKPLACE_COLORS.emeraldSoft}
              stroke={WORKPLACE_COLORS.emerald}
              strokeWidth={2}
              strokeDasharray={CHECK_CIRCUMFERENCE}
              strokeDashoffset={CHECK_CIRCUMFERENCE * (1 - ringProgress)}
              transform="rotate(-90 28 28)"
            />
            <path
              d="M18 28.5 L24.5 35 L38 21.5"
              fill="none"
              stroke={WORKPLACE_COLORS.emerald}
              strokeWidth={2.6}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={TICK_LENGTH}
              strokeDashoffset={TICK_LENGTH * (1 - tickProgress)}
            />
          </svg>
        </div>

        <span
          style={{
            color: WORKPLACE_COLORS.emerald,
            fontFamily: 'Manrope, sans-serif',
            fontSize: 11.5,
            fontWeight: 700,
            letterSpacing: '0.2em',
            transform: `translate3d(0, ${interpolate(textSpring, [0, 1], [10, 0])}px, 0)`,
            opacity: textSpring,
          }}
        >
          AKSES TERVERIFIKASI
        </span>

        <div
          style={{
            color: WORKPLACE_COLORS.inkPrimary,
            fontFamily: 'Fraunces, Georgia, serif',
            fontSize: 32,
            fontWeight: 600,
            transform: `translate3d(0, ${interpolate(textSpring, [0, 1], [14, 0])}px, 0)`,
            opacity: textSpring,
          }}
        >
          Selamat datang, Kak {adminName}
        </div>

        <div
          style={{
            color: WORKPLACE_COLORS.inkSecondary,
            fontFamily: 'Manrope, sans-serif',
            fontSize: 13.5,
            fontWeight: 500,
            transform: `translate3d(0, ${interpolate(subSpring, [0, 1], [10, 0])}px, 0)`,
            opacity: subSpring,
          }}
        >
          Menyiapkan ruang kerja &amp; sinkronisasi data...
        </div>

        <div
          style={{
            marginTop: 8,
            width: 160,
            height: 3,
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
              transform: `scaleX(${progressFill})`,
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};
