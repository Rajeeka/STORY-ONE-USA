import React from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {VectorEffectType} from '../types';

export interface VectorEffectsOverlayProps {
  vectorEffect?: VectorEffectType | string | null;
  sfx?: string | null;
  sceneIndex?: number;
}

const VALID_VECTOR_EFFECTS = new Set<VectorEffectType>([
  'sweat-drops',
  'anger-vein',
  'shock-marks',
  'speed-lines',
  'money-burst',
  'heart-break',
  'none',
]);

/**
 * Resolves `scene.vectorEffect`, falling back intelligently from `scene.sfx` when omitted.
 */
export function resolveVectorEffect(
  vectorEffect?: VectorEffectType | string | null,
  sfx?: string | null
): VectorEffectType {
  if (typeof vectorEffect === 'string') {
    const cleaned = vectorEffect.trim().toLowerCase() as VectorEffectType;
    if (VALID_VECTOR_EFFECTS.has(cleaned)) {
      return cleaned;
    }
  }

  const normalizedSfx = String(sfx ?? '')
    .replace(/^sfx\//i, '')
    .replace(/\.mp3$/i, '')
    .trim()
    .toLowerCase();

  if (!normalizedSfx || normalizedSfx === 'none' || normalizedSfx === 'off') {
    return 'none';
  }
  if (
    normalizedSfx.includes('vine-boom') ||
    normalizedSfx === 'boom' ||
    normalizedSfx.includes('shock') ||
    normalizedSfx.includes('gasp')
  ) {
    return 'shock-marks';
  }
  if (
    normalizedSfx.includes('whoosh') ||
    normalizedSfx.includes('swoosh') ||
    normalizedSfx.includes('whip')
  ) {
    return 'speed-lines';
  }
  if (
    normalizedSfx.includes('cash') ||
    normalizedSfx.includes('coin') ||
    normalizedSfx.includes('money')
  ) {
    return 'money-burst';
  }
  if (
    normalizedSfx.includes('clock-tick') ||
    normalizedSfx.includes('tick') ||
    normalizedSfx.includes('sweat') ||
    normalizedSfx === 'pop'
  ) {
    return 'sweat-drops';
  }
  if (normalizedSfx.includes('anger') || normalizedSfx.includes('angry')) {
    return 'anger-vein';
  }
  if (
    normalizedSfx.includes('heart') ||
    normalizedSfx.includes('break') ||
    normalizedSfx.includes('sad')
  ) {
    return 'heart-break';
  }

  return 'none';
}

/**
 * 1. "sweat-drops": 3 animated blue cartoon sweat droplets popping and falling
 * near the upper-right character area (strictly inside Shorts safe zone: x <= 885, y >= 180)
 * with white highlight sheen.
 */
const SweatDropsEffect: React.FC<{frame: number; fps: number; uid: string}> = ({
  frame,
  fps,
  uid,
}) => {
  const drops = [
    {x: 760, y: 235, scaleBase: 1.05, delay: 0, tilt: 10},
    {x: 826, y: 288, scaleBase: 0.92, delay: 11, tilt: 15},
    {x: 785, y: 348, scaleBase: 0.84, delay: 22, tilt: 7},
  ];
  const cycleFrames = 38;

  return (
    <svg
      width="1080"
      height="1920"
      viewBox="0 0 1080 1920"
      style={{width: '100%', height: '100%', overflow: 'visible'}}
    >
      <defs>
        <linearGradient id={`${uid}-sweat-grad`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#72EFDD" />
          <stop offset="45%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>

      {drops.map((drop, idx) => {
        const local = frame - drop.delay;
        if (local < 0) {
          return null;
        }
        const loopFrame = local % cycleFrames;

        const popSpring = spring({
          frame: loopFrame,
          fps,
          config: {damping: 9, stiffness: 320, mass: 0.45},
        });

        const fallY = interpolate(loopFrame, [4, cycleFrames - 4], [0, 86], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.in(Easing.quad),
        });

        const fadeOut = interpolate(
          loopFrame,
          [cycleFrames - 11, cycleFrames - 1],
          [1, 0],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }
        );

        const stretchY = interpolate(loopFrame, [6, cycleFrames - 4], [1, 1.14], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });

        const scale = drop.scaleBase * popSpring;

        return (
          <g
            key={idx}
            opacity={fadeOut}
            transform={`translate(${drop.x.toFixed(1)}, ${(drop.y + fallY).toFixed(
              1
            )}) rotate(${drop.tilt}) scale(${scale.toFixed(3)}, ${(
              scale * stretchY
            ).toFixed(3)})`}
          >
            {/* Cartoon Teardrop Silhouette */}
            <path
              d="M 0 -44 C 10 -22, 26 -4, 26 15 C 26 31, 14.5 43, 0 43 C -14.5 43, -26 31, -26 15 C -26 -4, -10 -22, 0 -44 Z"
              fill={`url(#${uid}-sweat-grad)`}
              stroke="#0B132B"
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
            {/* Glossy White Highlight Sheen */}
            <path
              d="M -13 6 C -15 17, -10 27, -3 30"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="6"
              strokeLinecap="round"
              opacity="0.92"
            />
            <circle cx="-11" cy="-5" r="3.5" fill="#FFFFFF" opacity="0.95" />
          </g>
        );
      })}
    </svg>
  );
};

/**
 * 2. "anger-vein": pulsing red cross-shaped comic anger mark throbbing
 * with spring() physics in the upper corner (inside Shorts safe zone: x=785, y=268).
 */
const AngerVeinEffect: React.FC<{frame: number; fps: number; uid: string}> = ({
  frame,
  fps,
  uid,
}) => {
  const entrance = spring({
    frame,
    fps,
    config: {damping: 9, stiffness: 280, mass: 0.5},
  });

  const beatCycle = frame % 16;
  const throbSpring = spring({
    frame: beatCycle,
    fps,
    config: {damping: 7, stiffness: 360, mass: 0.42},
  });

  const pulseDelta = interpolate(
    beatCycle,
    [0, 5, 15],
    [0, 0.22, 0],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }
  );
  const scale = entrance * (0.96 + pulseDelta * throbSpring);
  const jitterRot = -12 + Math.sin(frame * 0.9) * 3.2;

  return (
    <svg
      width="1080"
      height="1920"
      viewBox="0 0 1080 1920"
      style={{width: '100%', height: '100%'}}
    >
      <defs>
        <radialGradient id={`${uid}-anger-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FF1E38" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#FF1E38" stopOpacity="0" />
        </radialGradient>
      </defs>

      <g
        transform={`translate(785, 268) rotate(${jitterRot.toFixed(
          2
        )}) scale(${scale.toFixed(3)})`}
      >
        {/* Subtle crimson tension halo */}
        <circle cx="0" cy="0" r="95" fill={`url(#${uid}-anger-glow)`} />

        {/* 4 Cross-Shaped Comic Anger Vein Brackets */}
        {[0, 90, 180, 270].map((angle) => (
          <g key={angle} transform={`rotate(${angle})`}>
            {/* Black Comic Shadow Offset */}
            <path
              d="M 14 -64 C 14 -28, 28 -14, 64 -14"
              fill="none"
              stroke="#111111"
              strokeWidth="22"
              strokeLinecap="round"
              transform="translate(3, 4)"
            />
            {/* Crisp Crimson Vein Body */}
            <path
              d="M 14 -64 C 14 -28, 28 -14, 64 -14"
              fill="none"
              stroke="#FF203B"
              strokeWidth="13"
              strokeLinecap="round"
            />
            {/* Hot Pink/White Highlight Core */}
            <path
              d="M 18 -56 C 18 -30, 30 -18, 56 -18"
              fill="none"
              stroke="#FF8FA3"
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>
        ))}
      </g>
    </svg>
  );
};

/**
 * 3. "shock-marks": bold yellow/red "!?" comic reaction marks bouncing in with
 * overshoot spring animation + subtle white impact flash on frames 0–3.
 */
const ShockMarksEffect: React.FC<{frame: number; fps: number; uid: string}> = ({
  frame,
  fps,
  uid,
}) => {
  const flashOpacity =
    frame <= 3
      ? interpolate(frame, [0, 3], [0.28, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 0;

  const bangSpring = spring({
    frame,
    fps,
    config: {damping: 7.5, stiffness: 320, mass: 0.52},
  });

  const questionSpring = spring({
    frame: Math.max(0, frame - 3),
    fps,
    config: {damping: 7.5, stiffness: 310, mass: 0.55},
  });

  const alertShake =
    frame < 16
      ? Math.sin(frame * 2.5) * interpolate(frame, [0, 16], [4.5, 0])
      : Math.sin(frame / 5) * 1.4;

  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {flashOpacity > 0.001 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#FFFFFF',
            opacity: flashOpacity,
          }}
        />
      )}

      <svg
        width="1080"
        height="1920"
        viewBox="0 0 1080 1920"
        style={{width: '100%', height: '100%'}}
      >
        <defs>
          <linearGradient id={`${uid}-shock-fill`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFF152" />
            <stop offset="55%" stopColor="#FFB703" />
            <stop offset="100%" stopColor="#FB5607" />
          </linearGradient>
        </defs>

        {/* Safe-zone comic reaction anchor (x=765, y=280; right edge stays < 895) */}
        <g transform={`translate(765, 280) rotate(${(8 + alertShake).toFixed(2)})`}>
          {/* Comic starburst backing spikes */}
          <polygon
            points="0,-118 28,-54 96,-82 56,-20 116,14 52,38 76,102 14,64 -26,114 -34,48 -104,62 -58,4 -108,-46 -40,-44 -52,-110 -6,-58"
            fill="#E63946"
            stroke="#0D0D0D"
            strokeWidth="7"
            strokeLinejoin="round"
            opacity={0.92}
            transform={`scale(${(bangSpring * 0.92).toFixed(3)})`}
          />

          {/* Exclamation Mark "!" */}
          <g
            transform={`translate(-36, 4) rotate(-6) scale(${bangSpring.toFixed(
              3
            )})`}
          >
            {/* Red 3D block offset */}
            <path
              d="M -18 -78 L 18 -78 L 11 16 L -11 16 Z M -15 34 L 15 34 L 15 62 L -15 62 Z"
              fill="#D90429"
              stroke="#0D0D0D"
              strokeWidth="9"
              strokeLinejoin="round"
              transform="translate(6, 7)"
            />
            <path
              d="M -18 -78 L 18 -78 L 11 16 L -11 16 Z"
              fill={`url(#${uid}-shock-fill)`}
              stroke="#0D0D0D"
              strokeWidth="8"
              strokeLinejoin="round"
            />
            <circle
              cx="0"
              cy="48"
              r="16"
              fill={`url(#${uid}-shock-fill)`}
              stroke="#0D0D0D"
              strokeWidth="8"
            />
          </g>

          {/* Question Mark "?" */}
          <g
            transform={`translate(38, 8) rotate(8) scale(${questionSpring.toFixed(
              3
            )})`}
          >
            {/* Red 3D extrusion */}
            <path
              d="M -28 -52 C -28 -76, -8 -88, 14 -86 C 36 -84, 48 -66, 46 -45 C 44 -26, 22 -18, 14 -4 L 12 12 L -12 12 L -10 -10 C -6 -28, 16 -33, 18 -46 C 19 -56, 11 -62, 1 -62 C -9 -62, -14 -54, -15 -45 Z"
              fill="#D90429"
              stroke="#0D0D0D"
              strokeWidth="9"
              strokeLinejoin="round"
              transform="translate(6, 7)"
            />
            <path
              d="M -28 -52 C -28 -76, -8 -88, 14 -86 C 36 -84, 48 -66, 46 -45 C 44 -26, 22 -18, 14 -4 L 12 12 L -12 12 L -10 -10 C -6 -28, 16 -33, 18 -46 C 19 -56, 11 -62, 1 -62 C -9 -62, -14 -54, -15 -45 Z"
              fill={`url(#${uid}-shock-fill)`}
              stroke="#0D0D0D"
              strokeWidth="8"
              strokeLinejoin="round"
            />
            <circle
              cx="0"
              cy="46"
              r="15"
              fill="#D90429"
              stroke="#0D0D0D"
              strokeWidth="8"
              transform="translate(6, 7)"
            />
            <circle
              cx="0"
              cy="46"
              r="15"
              fill={`url(#${uid}-shock-fill)`}
              stroke="#0D0D0D"
              strokeWidth="8"
            />
          </g>
        </g>
      </svg>
    </AbsoluteFill>
  );
};

/**
 * 4. "speed-lines": radial black/white manga/comic action speed lines around
 * the perimeter rotating/pulsing rapidly while keeping the center subject & safe captions crisp.
 */
const SpeedLinesEffect: React.FC<{frame: number}> = ({frame}) => {
  const rayCount = 60;
  const cx = 540;
  const cy = 840;
  const outerRadius = 1180;

  // Rapid stepped manga pulse (2-frame anime hold feel + high-frequency oscillation)
  const steppedFrame = Math.floor(frame / 2);
  const globalSpinDeg = Math.sin(steppedFrame * 1.7) * 2.6;

  return (
    <svg
      width="1080"
      height="1920"
      viewBox="0 0 1080 1920"
      style={{width: '100%', height: '100%'}}
    >
      <g
        transform={`translate(${cx}, ${cy}) rotate(${globalSpinDeg.toFixed(
          2
        )}) translate(${-cx}, ${-cy})`}
      >
        {Array.from({length: rayCount}).map((_, i) => {
          const baseAngle = (i / rayCount) * Math.PI * 2;
          const pulse = Math.sin(steppedFrame * 2.3 + i * 1.91);
          const isWhite = i % 2 === 0;

          // Elliptical inner clear window so face & safe-zone captions remain unobstructed
          const innerRx = 355 + pulse * 52 + ((i * 37) % 55);
          const innerRy = 585 + pulse * 74 + ((i * 53) % 85);

          const halfSpread = (0.011 + ((i * 13) % 7) * 0.0018) * (1 + pulse * 0.18);

          const innerX = cx + Math.cos(baseAngle) * innerRx;
          const innerY = cy + Math.sin(baseAngle) * innerRy;

          const outerX1 = cx + Math.cos(baseAngle - halfSpread) * outerRadius;
          const outerY1 = cy + Math.sin(baseAngle - halfSpread) * outerRadius;
          const outerX2 = cx + Math.cos(baseAngle + halfSpread) * outerRadius;
          const outerY2 = cy + Math.sin(baseAngle + halfSpread) * outerRadius;

          return (
            <polygon
              key={i}
              points={`${innerX.toFixed(1)},${innerY.toFixed(1)} ${outerX1.toFixed(
                1
              )},${outerY1.toFixed(1)} ${outerX2.toFixed(1)},${outerY2.toFixed(1)}`}
              fill={
                isWhite
                  ? 'rgba(255, 255, 255, 0.84)'
                  : 'rgba(12, 15, 24, 0.78)'
              }
              stroke={isWhite ? 'rgba(12, 15, 24, 0.55)' : 'none'}
              strokeWidth={isWhite ? '1.5' : '0'}
            />
          );
        })}
      </g>
    </svg>
  );
};

/**
 * 5. "money-burst": green vector dollar bills and gold sparkles floating upward
 * with gentle sine-wave sway inside the Shorts safe area (x in 120..860, y in 180..1420).
 */
const MoneyBurstEffect: React.FC<{frame: number; fps: number}> = ({
  frame,
  fps,
}) => {
  const bills = [
    {baseX: 185, startY: 1290, speed: 5.8, phase: 0.4, scale: 0.92, delay: 0},
    {baseX: 340, startY: 1360, speed: 6.5, phase: 1.8, scale: 0.84, delay: 5},
    {baseX: 515, startY: 1250, speed: 5.3, phase: 3.1, scale: 0.96, delay: 2},
    {baseX: 685, startY: 1340, speed: 6.2, phase: 4.3, scale: 0.88, delay: 8},
    {baseX: 815, startY: 1260, speed: 5.7, phase: 2.4, scale: 0.9, delay: 4},
    {baseX: 255, startY: 940, speed: 5.4, phase: 5.1, scale: 0.82, delay: 10},
    {baseX: 760, startY: 880, speed: 6.0, phase: 0.9, scale: 0.86, delay: 7},
  ];

  const sparkles = [
    {x: 155, y: 340, phase: 0.2, size: 22},
    {x: 295, y: 250, phase: 1.5, size: 26},
    {x: 475, y: 215, phase: 2.8, size: 20},
    {x: 670, y: 265, phase: 3.9, size: 28},
    {x: 835, y: 360, phase: 1.1, size: 24},
    {x: 190, y: 690, phase: 4.6, size: 21},
    {x: 825, y: 650, phase: 2.2, size: 25},
    {x: 360, y: 520, phase: 5.4, size: 18},
    {x: 710, y: 495, phase: 3.3, size: 20},
  ];

  const travelSpan = 1040;

  return (
    <svg
      width="1080"
      height="1920"
      viewBox="0 0 1080 1920"
      style={{width: '100%', height: '100%'}}
    >
      {/* Floating Green Vector Dollar Bills */}
      {bills.map((bill, idx) => {
        const local = Math.max(0, frame - bill.delay);
        const pop = spring({
          frame: local,
          fps,
          config: {damping: 12, stiffness: 240, mass: 0.55},
        });

        const travel = (local * bill.speed) % travelSpan;
        const y = bill.startY - travel;
        const clampedSafeY = Math.max(185, Math.min(1420, y));
        const swayX = Math.sin(local / 7.5 + bill.phase) * 26;
        const x = Math.min(860, Math.max(120, bill.baseX + swayX));
        const tilt = Math.sin(local / 6 + bill.phase) * 16;

        const edgeFade =
          interpolate(travel, [0, 70], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }) *
          interpolate(travel, [travelSpan - 130, travelSpan], [1, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });

        return (
          <g
            key={`bill-${idx}`}
            opacity={(edgeFade * 0.94).toFixed(3)}
            transform={`translate(${x.toFixed(1)}, ${clampedSafeY.toFixed(
              1
            )}) rotate(${tilt.toFixed(2)}) scale(${(bill.scale * pop).toFixed(
              3
            )})`}
          >
            {/* Outer Bill Note */}
            <rect
              x="-54"
              y="-28"
              width="108"
              height="56"
              rx="10"
              fill="#2ECC71"
              stroke="#0B2E13"
              strokeWidth="5"
            />
            {/* Inner Ornamental Border */}
            <rect
              x="-44"
              y="-19"
              width="88"
              height="38"
              rx="6"
              fill="#58D68D"
              stroke="#196F3D"
              strokeWidth="3"
            />
            {/* Center Medallion + Vector Dollar Glyph */}
            <circle
              cx="0"
              cy="0"
              r="14"
              fill="#27AE60"
              stroke="#0B2E13"
              strokeWidth="3"
            />
            <path
              d="M 0 -11 L 0 11 M 5 -6 C 5 -9, -5 -9, -5 -4 C -5 1, 6 -1, 6 5 C 6 9, -5 9, -5 5"
              fill="none"
              stroke="#FFF9DB"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
          </g>
        );
      })}

      {/* Twinkling Gold Comic Sparkles */}
      {sparkles.map((sp, idx) => {
        const twinkle = 0.55 + 0.45 * Math.sin(frame / 4.2 + sp.phase);
        const driftY = Math.sin(frame / 9 + sp.phase) * 12;
        const s = (sp.size / 24) * (0.7 + twinkle * 0.55);

        return (
          <g
            key={`sp-${idx}`}
            opacity={(0.45 + twinkle * 0.55).toFixed(3)}
            transform={`translate(${sp.x}, ${(sp.y + driftY).toFixed(
              1
            )}) scale(${s.toFixed(3)})`}
          >
            <path
              d="M 0 -24 Q 3 -3, 24 0 Q 3 3, 0 24 Q -3 3, -24 0 Q -3 -3, 0 -24 Z"
              fill="#FFD60A"
              stroke="#1A1400"
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <circle cx="0" cy="0" r="4.5" fill="#FFFFFF" />
          </g>
        );
      })}
    </svg>
  );
};

/**
 * 6. "heart-break": vector red heart splitting in two halves and drifting apart
 * cleanly inside the upper-right / upper-center safe zone (cx=760, cy=295).
 */
const HeartBreakEffect: React.FC<{frame: number; fps: number; uid: string}> = ({
  frame,
  fps,
  uid,
}) => {
  const popIn = spring({
    frame,
    fps,
    config: {damping: 10, stiffness: 280, mass: 0.5},
  });

  const splitStart = 9;
  const splitSpring = spring({
    frame: Math.max(0, frame - splitStart),
    fps,
    config: {damping: 13, stiffness: 140, mass: 0.75},
  });

  const preSplitTremor =
    frame < splitStart ? Math.sin(frame * 3.4) * 3.5 : 0;

  const driftX = interpolate(splitSpring, [0, 1], [0, 42]);
  const dropY = interpolate(splitSpring, [0, 1], [0, 24]);
  const tiltDeg = interpolate(splitSpring, [0, 1], [0, 16]);

  const crackFlashOpacity =
    frame >= splitStart - 2 && frame <= splitStart + 6
      ? interpolate(
          frame,
          [splitStart - 2, splitStart, splitStart + 6],
          [0, 1, 0],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }
        )
      : 0;

  return (
    <svg
      width="1080"
      height="1920"
      viewBox="0 0 1080 1920"
      style={{width: '100%', height: '100%'}}
    >
      <defs>
        <linearGradient id={`${uid}-heart-grad`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FF4D6D" />
          <stop offset="55%" stopColor="#E6194B" />
          <stop offset="100%" stopColor="#A4133C" />
        </linearGradient>
      </defs>

      <g
        transform={`translate(${(760 + preSplitTremor).toFixed(
          1
        )}, 295) scale(${popIn.toFixed(3)})`}
      >
        {/* Left Broken Heart Half with Zig-Zag Fracture Seam */}
        <g
          transform={`translate(${(-driftX).toFixed(1)}, ${dropY.toFixed(
            1
          )}) rotate(${(-tiltDeg).toFixed(2)}, -20, 25)`}
        >
          <path
            d="M 0 -46 C -16 -78, -68 -80, -84 -42 C -100 -4, -68 42, 0 88 L -11 50 L 8 24 L -12 -2 L 7 -24 Z"
            fill={`url(#${uid}-heart-grad)`}
            stroke="#14080E"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          {/* Glossy Left Highlight */}
          <path
            d="M -64 -44 C -56 -60, -36 -62, -26 -52"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="6.5"
            strokeLinecap="round"
            opacity="0.88"
          />
        </g>

        {/* Right Broken Heart Half with Matching Zig-Zag Fracture Seam */}
        <g
          transform={`translate(${driftX.toFixed(1)}, ${(dropY * 1.12).toFixed(
            1
          )}) rotate(${(tiltDeg * 1.08).toFixed(2)}, 20, 25)`}
        >
          <path
            d="M 0 -46 L 7 -24 L -12 -2 L 8 24 L -11 50 L 0 88 C 68 42, 100 -4, 84 -42 C 68 -80, 16 -78, 0 -46 Z"
            fill={`url(#${uid}-heart-grad)`}
            stroke="#14080E"
            strokeWidth="7"
            strokeLinejoin="round"
          />
        </g>

        {/* Jagged Split Flash Bolt */}
        {crackFlashOpacity > 0.01 && (
          <polyline
            points="0,-56 9,-24 -14,-2 10,24 -12,52 0,94"
            fill="none"
            stroke="#FFF8E7"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={crackFlashOpacity}
          />
        )}
      </g>
    </svg>
  );
};

/**
 * 7. "none": subtle ambient floating light particles strictly inside safe bounds.
 */
const AmbientLightParticlesEffect: React.FC<{
  frame: number;
  sceneIndex: number;
}> = ({frame, sceneIndex}) => {
  const particleCount = 14;
  const seedOffset = sceneIndex * 17;

  return (
    <svg
      width="1080"
      height="1920"
      viewBox="0 0 1080 1920"
      style={{width: '100%', height: '100%'}}
    >
      {Array.from({length: particleCount}).map((_, i) => {
        const seed = seedOffset + i * 31;
        const baseX = 110 + ((seed * 67) % 775); // Strictly 110..885 (clear of right icon rail)
        const baseY = 180 + ((seed * 97) % 1240); // Strictly 180..1420 (clear of bottom 22%)
        const radius = 3.2 + (i % 4) * 1.6;

        const floatY = ((frame * (0.7 + (i % 3) * 0.35)) % 220) - 110;
        const swayX = Math.sin(frame / (14 + (i % 5) * 3) + seed) * 18;
        const pulse =
          0.16 + 0.2 * (0.5 + 0.5 * Math.sin(frame / 11 + i * 1.4));

        const x = Math.min(890, Math.max(90, baseX + swayX));
        const y = Math.min(1450, Math.max(160, baseY - floatY));
        const fill = i % 3 === 0 ? '#FFE8A3' : '#FFFFFF';

        return (
          <circle
            key={i}
            cx={x.toFixed(1)}
            cy={y.toFixed(1)}
            r={radius.toFixed(1)}
            fill={fill}
            opacity={pulse.toFixed(3)}
          />
        );
      })}
    </svg>
  );
};

export const VectorEffectsOverlay: React.FC<VectorEffectsOverlayProps> = ({
  vectorEffect,
  sfx,
  sceneIndex = 0,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();

  const resolvedEffect = resolveVectorEffect(vectorEffect, sfx);
  const uid = `vec-fx-${sceneIndex}`;

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        zIndex: 20,
      }}
    >
      {resolvedEffect === 'sweat-drops' && (
        <SweatDropsEffect frame={frame} fps={fps} uid={uid} />
      )}
      {resolvedEffect === 'anger-vein' && (
        <AngerVeinEffect frame={frame} fps={fps} uid={uid} />
      )}
      {resolvedEffect === 'shock-marks' && (
        <ShockMarksEffect frame={frame} fps={fps} uid={uid} />
      )}
      {resolvedEffect === 'speed-lines' && <SpeedLinesEffect frame={frame} />}
      {resolvedEffect === 'money-burst' && (
        <MoneyBurstEffect frame={frame} fps={fps} />
      )}
      {resolvedEffect === 'heart-break' && (
        <HeartBreakEffect frame={frame} fps={fps} uid={uid} />
      )}
      {resolvedEffect === 'none' && (
        <AmbientLightParticlesEffect frame={frame} sceneIndex={sceneIndex} />
      )}
    </AbsoluteFill>
  );
};
