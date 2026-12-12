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

  const ringProgress = interpolate(frame, [LOGIN_SUCCESS_TIMELINE.ringStart, 16], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const tickProgress = interpolate(frame, [LOGIN_SUCCESS_TIMELINE.tickStart, 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const textSpring = spring({
    frame: Math.max(0, frame - LOGIN_SUCCESS_TIMELINE.textStart),
    fps,
    config: SPRING_CONFIGS.wordmark,
  });

  const exitSpring = spring({
    frame: Math.max(0, frame - LOGIN_SUCCESS_TIMELINE.exitStart),
    fps,
    config: SPRING_CONFIGS.curtainExit,
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: WORKPLACE_COLORS.obsidian,
        justifyContent: 'center',
        alignItems: 'center',
        opacity: interpolate(exitSpring, [0, 1], [1, 0]),
        transform: `translate3d(0, ${interpolate(exitSpring, [0, 1], [0, -16])}px, 0)`,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
          transform: `scale(${interpolate(cardSpring, [0, 1], [0.88, 1])})`,
          opacity: interpolate(cardSpring, [0, 0.5], [0, 1], { extrapolateRight: 'clamp' }),
        }}
      >
        <svg width={56} height={56} viewBox="0 0 56 56">
          <circle
            cx={28}
            cy={28}
            r={24}
            fill="rgba(20, 108, 67, 0.16)"
            stroke={WORKPLACE_COLORS.emeraldBright}
            strokeWidth={2}
            strokeDasharray={CHECK_CIRCUMFERENCE}
            strokeDashoffset={CHECK_CIRCUMFERENCE * (1 - ringProgress)}
            transform="rotate(-90 28 28)"
          />
          <path
            d="M18 28.5 L24.5 35 L38 21.5"
            fill="none"
            stroke={WORKPLACE_COLORS.ivory}
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={TICK_LENGTH}
            strokeDashoffset={TICK_LENGTH * (1 - tickProgress)}
          />
        </svg>

        <span
          style={{
            color: WORKPLACE_COLORS.emeraldBright,
            fontSize: 11,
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
            color: WORKPLACE_COLORS.ivory,
            fontFamily: 'Fraunces, Georgia, serif',
            fontSize: 28,
            fontWeight: 500,
            transform: `translate3d(0, ${interpolate(textSpring, [0, 1], [14, 0])}px, 0)`,
            opacity: textSpring,
          }}
        >
          Selamat datang, Kak {adminName}
        </div>
      </div>
    </AbsoluteFill>
  );
};
