import React from 'react';
import {AbsoluteFill, Easing, interpolate, useCurrentFrame} from 'remotion';
import type {PreparedScene} from '../types';

export const WHIP_TRANSITION_FRAMES = 6;

interface WhipPanTransitionOverlayProps {
  scenes: PreparedScene[];
}

const WHIP_SWIPE_EASING = Easing.bezier(0.35, 0.0, 0.65, 1.0);

interface StreakSpec {
  y: number;
  height: number;
  width: number;
  offsetFactor: number;
  color: string;
  alpha: number;
}

const STREAK_SPECS: StreakSpec[] = [
  {y: 120, height: 14, width: 780, offsetFactor: -0.18, color: '#FFFFFF', alpha: 0.72},
  {y: 235, height: 26, width: 980, offsetFactor: 0.08, color: '#FFF3C4', alpha: 0.58},
  {y: 340, height: 8, width: 640, offsetFactor: -0.26, color: '#38BDF8', alpha: 0.62},
  {y: 470, height: 34, width: 1120, offsetFactor: 0.0, color: '#FFFFFF', alpha: 0.82},
  {y: 590, height: 12, width: 760, offsetFactor: 0.22, color: '#FFD60A', alpha: 0.66},
  {y: 715, height: 28, width: 1040, offsetFactor: -0.12, color: '#FFFFFF', alpha: 0.76},
  {y: 835, height: 18, width: 890, offsetFactor: 0.16, color: '#FFF8E7', alpha: 0.68},
  {y: 960, height: 42, width: 1180, offsetFactor: -0.04, color: '#FFFFFF', alpha: 0.86},
  {y: 1085, height: 16, width: 820, offsetFactor: 0.24, color: '#72EFDD', alpha: 0.56},
  {y: 1210, height: 30, width: 1060, offsetFactor: -0.14, color: '#FFF3C4', alpha: 0.74},
  {y: 1335, height: 12, width: 720, offsetFactor: 0.12, color: '#FFD60A', alpha: 0.62},
  {y: 1465, height: 24, width: 960, offsetFactor: -0.08, color: '#FFFFFF', alpha: 0.72},
  {y: 1610, height: 18, width: 860, offsetFactor: 0.19, color: '#FFF8E7', alpha: 0.58},
  {y: 1760, height: 14, width: 740, offsetFactor: -0.21, color: '#FFFFFF', alpha: 0.52},
];

/**
 * Determines whip direction (+1 = left-to-right swipe, -1 = right-to-left swipe)
 * for a scene cut so consecutive cuts snap dynamically between angles.
 */
export function resolveCutWhipDirection(
  scene: PreparedScene,
  cutIndex: number
): 1 | -1 {
  const motion = String(scene.motion || '')
    .trim()
    .toLowerCase();
  if (motion === 'pan-left') {
    return -1;
  }
  if (motion === 'pan-right') {
    return 1;
  }
  return cutIndex % 2 === 1 ? 1 : -1;
}

/**
 * Fast 6-frame Whip-Pan Transition overlay rendered at every scene cut (`idx >= 1`):
 * Combines a high-velocity directional swipe curtain with 1D horizontal motion-blur streaks.
 */
export const WhipPanTransitionOverlay: React.FC<
  WhipPanTransitionOverlayProps
> = ({scenes}) => {
  const frame = useCurrentFrame();

  if (!scenes || scenes.length < 2) {
    return null;
  }

  let activeCutIndex = -1;
  let localCutFrame = 0;
  let activeScene: PreparedScene | null = null;

  for (let i = 1; i < scenes.length; i++) {
    const candidate = scenes[i];
    // Anchor the 6-frame whip-pan window right at the scene cut handover
    const cutWindowStart =
      candidate.fadeInFrames > 0
        ? candidate.startFrame
        : Math.max(0, candidate.startFrame - 3);
    const elapsed = frame - cutWindowStart;

    if (elapsed >= 0 && elapsed < WHIP_TRANSITION_FRAMES) {
      activeCutIndex = i;
      localCutFrame = elapsed;
      activeScene = candidate;
      break;
    }
  }

  if (activeCutIndex === -1 || !activeScene) {
    return null;
  }

  const direction = resolveCutWhipDirection(activeScene, activeCutIndex);
  // Normalize 6 frames [0..5] across [0.08..0.96] so frame 0 and frame 5 are already moving fast
  const rawT = (localCutFrame + 0.5) / WHIP_TRANSITION_FRAMES;
  const easedProgress = WHIP_SWIPE_EASING(Math.min(1, Math.max(0, rawT)));
  const bellEnvelope = Math.sin(rawT * Math.PI);

  // Directional swipe curtain sweeps across 1080px width from -1080px to +1080px
  // so frames 2-3 blast dead-center across the cut seam
  const swipeX =
    interpolate(easedProgress, [0, 1], [-1080, 1080]) * direction;
  const filterId = `whip-cut-blur-${activeCutIndex}`;

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        overflow: 'hidden',
        zIndex: 100,
      }}
    >
      {/* 1. Directional Motion-Blur Swipe Band (blurs & shears the cut seam horizontally) */}
      <div
        style={{
          position: 'absolute',
          top: -40,
          bottom: -40,
          left: '50%',
          width: 920,
          marginLeft: -460,
          transform: `translate3d(${swipeX.toFixed(1)}px, 0, 0) skewX(${(
            -direction * 7
          ).toFixed(1)}deg)`,
          background:
            'linear-gradient(90deg, rgba(10, 14, 24, 0) 0%, rgba(12, 16, 28, 0.34) 22%, rgba(255, 250, 235, 0.44) 50%, rgba(12, 16, 28, 0.34) 78%, rgba(10, 14, 24, 0) 100%)',
          maskImage:
            'linear-gradient(90deg, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 26%, rgba(0,0,0,1) 74%, rgba(0,0,0,0) 100%)',
          WebkitMaskImage:
            'linear-gradient(90deg, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 26%, rgba(0,0,0,1) 74%, rgba(0,0,0,0) 100%)',
          backdropFilter: `blur(${(6 + bellEnvelope * 12).toFixed(1)}px)`,
          WebkitBackdropFilter: `blur(${(6 + bellEnvelope * 12).toFixed(1)}px)`,
          opacity: Math.min(1, bellEnvelope * 1.15),
          willChange: 'transform, opacity',
        }}
      />

      {/* 2. High-Speed Horizontal Motion-Blur Streaks (1D Anisotropic SVG Motion Blur) */}
      <svg
        width="1080"
        height="1920"
        viewBox="0 0 1080 1920"
        style={{
          width: '100%',
          height: '100%',
          opacity: Math.min(1, bellEnvelope * 1.22),
        }}
      >
        <defs>
          <filter id={filterId} x="-35%" y="-10%" width="170%" height="120%">
            <feGaussianBlur
              in="SourceGraphic"
              stdDeviation={`${(22 + bellEnvelope * 26).toFixed(1)} 0`}
            />
          </filter>
        </defs>

        <g filter={`url(#${filterId})`}>
          {STREAK_SPECS.map((streak, idx) => {
            const leadOffset = streak.offsetFactor * 680 * direction;
            const centerX = 540 + swipeX * 0.92 + leadOffset;
            const dynamicWidth = streak.width * (0.75 + bellEnvelope * 0.45);

            return (
              <rect
                key={idx}
                x={(centerX - dynamicWidth / 2).toFixed(1)}
                y={streak.y}
                width={dynamicWidth.toFixed(1)}
                height={streak.height}
                rx={streak.height / 2}
                fill={streak.color}
                opacity={(streak.alpha * bellEnvelope).toFixed(3)}
              />
            );
          })}
        </g>
      </svg>
    </AbsoluteFill>
  );
};
