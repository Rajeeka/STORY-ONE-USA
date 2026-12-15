import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  Loop,
  OffthreadVideo,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {MotionType, PreparedScene} from '../types';

interface SceneVisualProps {
  scene: PreparedScene;
  outgoingFadeFrames?: number;
  previousMotion?: MotionType;
}

// Shot-Director custom cubic-bezier rig inertia curves
const DOLLY_PUSH_BEZIER = Easing.bezier(0.22, 0.06, 0.22, 1.0);
const DOLLY_PULL_BEZIER = Easing.bezier(0.18, 0.72, 0.28, 1.0);
const LATERAL_TRUCK_BEZIER = Easing.bezier(0.32, 0.0, 0.18, 1.0);
const SHOULDER_CREEP_BEZIER = Easing.bezier(0.25, 0.1, 0.25, 1.0);
const OPTICAL_DISSOLVE_BEZIER = Easing.bezier(0.37, 0.0, 0.23, 1.0);

// 9:16 Vertical Portrait Canvas (YouTube Shorts / Reels)
const FRAME_WIDTH = 1080;
const FRAME_HEIGHT = 1920;

const IMPACT_SFX_SET = new Set(['vine-boom', 'cash', 'whoosh', 'pop']);

/**
 * Guarantees zero black bars or edge bleed on 1080x1920 vertical frames across
 * off-center portrait focal anchors, translations, Z-roll, and 3D perspective tilt.
 */
function computeSafeMinScale({
  tx,
  ty,
  originXPct,
  originYPct,
  rotZDeg,
  rotXDeg,
  rotYDeg,
}: {
  tx: number;
  ty: number;
  originXPct: number;
  originYPct: number;
  rotZDeg: number;
  rotXDeg: number;
  rotYDeg: number;
}): number {
  const ox = Math.min(0.7, Math.max(0.3, originXPct / 100));
  const oy = Math.min(0.7, Math.max(0.3, originYPct / 100));

  const reqLeft = tx > 0 ? 1 + tx / (FRAME_WIDTH * ox) : 1;
  const reqRight = tx < 0 ? 1 + -tx / (FRAME_WIDTH * (1 - ox)) : 1;
  const reqTop = ty > 0 ? 1 + ty / (FRAME_HEIGHT * oy) : 1;
  const reqBottom = ty < 0 ? 1 + -ty / (FRAME_HEIGHT * (1 - oy)) : 1;

  const translationBase = Math.max(reqLeft, reqRight, reqTop, reqBottom);
  const rotZRad = (Math.abs(rotZDeg) * Math.PI) / 180;
  const rotationMargin = rotZRad * 1.32;
  const perspectiveMargin =
    Math.abs(rotYDeg) * 0.0065 + Math.abs(rotXDeg) * 0.0065 + 0.012;

  return translationBase + rotationMargin + perspectiveMargin;
}

/**
 * Computes a sealed Shot-Director travel progress [0 -> 1]:
 * brief weighted rig pickup -> move-specific cubic-bezier travel -> cushioned pre-cut settle.
 */
function computeSealedMoveProgress(
  localFrame: number,
  totalFrames: number,
  easingFn: (t: number) => number
): number {
  const maxFrame = Math.max(totalFrames - 1, 1);
  const pickupFrames = totalFrames > 40 ? 2 : 0;
  const settleHoldFrames =
    totalFrames > 54 ? Math.min(12, Math.floor(totalFrames * 0.09)) : 0;
  const moveEndFrame = Math.max(pickupFrames + 1, maxFrame - settleHoldFrames);

  return interpolate(localFrame, [pickupFrames, moveEndFrame], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easingFn,
  });
}

export const SceneVisual: React.FC<SceneVisualProps> = ({
  scene,
  outgoingFadeFrames = 0,
  previousMotion,
}) => {
  const localFrame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const totalFrames = Math.max(scene.visualDurationFrames, 2);
  const maxFrame = totalFrames - 1;

  // 1. Dip-free filmic S-curve cross-dissolve (outgoing stays at opacity 1 beneath)
  const opacity =
    scene.fadeInFrames > 0
      ? interpolate(localFrame, [0, scene.fadeInFrames], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: OPTICAL_DISSOLVE_BEZIER,
        })
      : 1;

  // 2. SFX Impact Punch on the first 12 frames for "vine-boom", "cash", "whoosh", or "pop"
  const normalizedSfx = (scene.sfx ?? scene.sfxPath ?? '')
    .replace(/^sfx\//i, '')
    .replace(/\.mp3$/i, '')
    .trim()
    .toLowerCase();
  const hasImpactPunch = IMPACT_SFX_SET.has(normalizedSfx);
  const lateralBias = scene.index % 2 === 0 ? 1 : -1;

  const impactSpring =
    hasImpactPunch && localFrame < 12
      ? spring({
          frame: localFrame,
          fps,
          durationInFrames: 12,
          config: {
            damping: 11,
            stiffness: 320,
            mass: 0.45,
          },
        })
      : 1;

  const rawImpactScale =
    hasImpactPunch && localFrame < 12
      ? interpolate(impactSpring, [0, 1], [1.06, 1.0])
      : 1.0;

  const impactDecay =
    hasImpactPunch && localFrame < 12
      ? interpolate(localFrame, [0, 12], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 0;

  const impactShakeDeg =
    impactDecay > 0
      ? Math.sin(localFrame * 2.4) * 0.9 * impactDecay * lateralBias
      : 0;

  const minShakeSafeScale =
    1 + ((Math.abs(impactShakeDeg) * Math.PI) / 180) * 1.35;
  const impactScale = Math.max(rawImpactScale, minShakeSafeScale);
  const impactTransform =
    hasImpactPunch && localFrame < 12
      ? `scale(${impactScale.toFixed(4)}) rotate(${impactShakeDeg.toFixed(3)}deg)`
      : undefined;

  // Quick 6-frame white/warm impact flash overlay (opacity: 0.22 -> 0)
  const impactFlashOpacity =
    hasImpactPunch && localFrame < 6
      ? interpolate(localFrame, [0, 6], [0.22, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 0;

  // 3. Motivated optical rack-focus handover during transition overlap only
  const incomingBlurPx =
    scene.fadeInFrames > 0
      ? interpolate(
          localFrame,
          [0, Math.max(1, scene.fadeInFrames * 0.75)],
          [2.0, 0],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: OPTICAL_DISSOLVE_BEZIER,
          }
        )
      : 0;

  const outgoingStart = Math.max(0, maxFrame - outgoingFadeFrames);
  const outgoingBlurPx =
    outgoingFadeFrames > 0 && localFrame > outgoingStart
      ? interpolate(localFrame, [outgoingStart, maxFrame], [0, 1.6], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: OPTICAL_DISSOLVE_BEZIER,
        })
      : 0;

  const activeBlurPx = Math.max(incomingBlurPx, outgoingBlurPx);

  // 4. Branch A: Hybrid Animated Video Clip (<NN>.mp4 via OffthreadVideo)
  if (scene.videoFile) {
    const loopFrames = Math.max(
      1,
      scene.videoDurationFrames ?? scene.visualDurationFrames
    );

    return (
      <AbsoluteFill
        style={{
          opacity,
          overflow: 'hidden',
          backgroundColor: '#000000',
        }}
      >
        <AbsoluteFill
          style={{
            transform: impactTransform,
            transformOrigin: '50% 50%',
            filter:
              activeBlurPx > 0.06
                ? `blur(${activeBlurPx.toFixed(2)}px)`
                : undefined,
            willChange: 'transform',
          }}
        >
          <Loop durationInFrames={loopFrames} layout="none">
            <OffthreadVideo
              src={staticFile(scene.videoFile)}
              muted
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
              }}
            />
          </Loop>
        </AbsoluteFill>

        {/* 6-Frame Warm/White SFX Impact Flash Overlay */}
        {impactFlashOpacity > 0.001 && (
          <AbsoluteFill
            style={{
              opacity: impactFlashOpacity,
              background:
                'radial-gradient(circle at 50% 44%, rgba(255, 253, 244, 1) 0%, rgba(255, 234, 194, 0.94) 100%)',
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Subtle Cinematic Dark Edge Vignette */}
        <AbsoluteFill
          style={{
            background:
              'radial-gradient(circle at 50% 42%, rgba(0, 0, 0, 0) 54%, rgba(0, 0, 0, 0.42) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.14) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 60%, rgba(0, 0, 0, 0.48) 100%)',
            pointerEvents: 'none',
          }}
        />
      </AbsoluteFill>
    );
  }

  // 5. Branch B: Image-only 2.5D Ken Burns Camera Motion (1.08x - 1.18x safe scale)
  const imageSrc = scene.imageFile || scene.imagePath;
  const phase = scene.index * 1.93;

  const transitionScaleSettle =
    scene.fadeInFrames > 0
      ? interpolate(localFrame, [0, scene.fadeInFrames], [0.01, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: OPTICAL_DISSOLVE_BEZIER,
        }) * (previousMotion === 'zoom-out' ? -1 : 1)
      : 0;

  const gimbalDriftX =
    Math.sin(localFrame * 0.048 + phase) * 1.5 +
    Math.cos(localFrame * 0.023 + phase * 0.7) * 0.8;
  const gimbalDriftY =
    Math.cos(localFrame * 0.041 + phase * 1.3) * 2.2 +
    Math.sin(localFrame * 0.019 + phase) * 1.1;

  let targetScale = 1.1;
  let translateX = 0;
  let translateY = 0;
  let rotateZDeg = 0;
  let rotateXDeg = 0;
  let rotateYDeg = 0;
  let originXPct = 50;
  let originYPct = 40;

  switch (scene.motion) {
    case 'zoom-in': {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PUSH_BEZIER
      );
      originXPct = 50 + lateralBias * 2.8;
      originYPct = 38.5;
      targetScale = interpolate(p, [0, 1], [1.08, 1.175]);
      translateX =
        interpolate(p, [0, 1], [-lateralBias * 5, lateralBias * 8]) +
        gimbalDriftX;
      translateY = interpolate(p, [0, 1], [12, -20]) + gimbalDriftY;
      rotateXDeg = interpolate(p, [0, 1], [0.45, 0.05]);
      rotateYDeg = interpolate(p, [0, 1], [-lateralBias * 0.35, 0]);
      rotateZDeg = Math.sin(p * Math.PI) * lateralBias * 0.12;
      break;
    }

    case 'zoom-out': {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PULL_BEZIER
      );
      originXPct = 50 - lateralBias * 2.6;
      originYPct = 39.5;
      targetScale = interpolate(p, [0, 1], [1.175, 1.08]);
      translateX =
        interpolate(p, [0, 1], [lateralBias * 8, 0]) + gimbalDriftX * 0.9;
      translateY = interpolate(p, [0, 1], [-20, 8]) + gimbalDriftY * 0.9;
      rotateXDeg = interpolate(p, [0, 1], [-0.38, 0.14]);
      rotateYDeg = interpolate(p, [0, 1], [lateralBias * 0.35, 0]);
      rotateZDeg = -Math.sin(p * Math.PI) * lateralBias * 0.11;
      break;
    }

    case 'pan-left': {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        LATERAL_TRUCK_BEZIER
      );
      const arcBell = Math.sin(p * Math.PI);
      originXPct = 48.5;
      originYPct = 42;
      targetScale = interpolate(p, [0, 1], [1.148, 1.174]);
      translateX = interpolate(p, [0, 1], [44, -44]) + gimbalDriftX * 0.75;
      translateY =
        interpolate(p, [0, 1], [11, -11]) - arcBell * 4 + gimbalDriftY * 0.8;
      rotateYDeg = interpolate(p, [0, 1], [-0.95, 0.95]);
      rotateXDeg = arcBell * 0.22;
      rotateZDeg = arcBell * 0.16;
      break;
    }

    case 'pan-right': {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        LATERAL_TRUCK_BEZIER
      );
      const arcBell = Math.sin(p * Math.PI);
      originXPct = 51.5;
      originYPct = 42;
      targetScale = interpolate(p, [0, 1], [1.148, 1.174]);
      translateX = interpolate(p, [0, 1], [-44, 44]) + gimbalDriftX * 0.75;
      translateY =
        interpolate(p, [0, 1], [-11, 11]) - arcBell * 4 + gimbalDriftY * 0.8;
      rotateYDeg = interpolate(p, [0, 1], [0.95, -0.95]);
      rotateXDeg = arcBell * 0.22;
      rotateZDeg = -arcBell * 0.16;
      break;
    }

    case 'subtle-shake': {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        SHOULDER_CREEP_BEZIER
      );
      const edgeDamp =
        interpolate(localFrame, [0, 8], [0.55, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        }) *
        interpolate(
          localFrame,
          [Math.max(9, maxFrame - 10), maxFrame],
          [1, 0.6],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }
        );

      originXPct = 50 + lateralBias * 1.8;
      originYPct = 40.5;
      targetScale = interpolate(p, [0, 1], [1.095, 1.145]);

      const shoulderSwayX =
        Math.sin(localFrame * 0.14 + phase) * 4.4 +
        Math.sin(localFrame * 0.37 + phase * 1.7) * 1.8 +
        Math.cos(localFrame * 0.63 + phase) * 0.85;
      const breathBobY =
        Math.cos(localFrame * 0.17 + phase * 0.8) * 5.8 +
        Math.sin(localFrame * 0.44 + phase * 1.4) * 2.5 +
        Math.sin(localFrame * 0.71 + phase * 0.5) * 1.0;

      translateX = shoulderSwayX * edgeDamp;
      translateY = breathBobY * edgeDamp - p * 8;
      rotateZDeg =
        (Math.sin(localFrame * 0.12 + phase) * 0.28 +
          Math.cos(localFrame * 0.31 + phase * 1.2) * 0.12) *
        edgeDamp;
      rotateXDeg = Math.cos(localFrame * 0.15 + phase) * 0.3 * edgeDamp;
      rotateYDeg = Math.sin(localFrame * 0.11 + phase) * 0.28 * edgeDamp;
      break;
    }

    default: {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PUSH_BEZIER
      );
      targetScale = interpolate(p, [0, 1], [1.08, 1.16]);
      translateX = gimbalDriftX;
      translateY = interpolate(p, [0, 1], [10, -16]) + gimbalDriftY;
      break;
    }
  }

  const desiredScale = Math.min(
    1.18,
    Math.max(1.08, targetScale + transitionScaleSettle)
  );
  const safeMinScale = computeSafeMinScale({
    tx: translateX,
    ty: translateY,
    originXPct,
    originYPct,
    rotZDeg: rotateZDeg,
    rotXDeg: rotateXDeg,
    rotYDeg: rotateYDeg,
  });
  const baseMotionScale = Math.max(desiredScale, safeMinScale);
  const finalScale = baseMotionScale * rawImpactScale;
  const finalRotateZ = rotateZDeg + impactShakeDeg;

  const plateTransform = [
    'perspective(1450px)',
    `translate3d(${translateX.toFixed(3)}px, ${translateY.toFixed(3)}px, 0)`,
    `rotateX(${rotateXDeg.toFixed(3)}deg)`,
    `rotateY(${rotateYDeg.toFixed(3)}deg)`,
    `rotateZ(${finalRotateZ.toFixed(3)}deg)`,
    `scale(${finalScale.toFixed(4)})`,
  ].join(' ');

  const fgParallaxX = translateX * 1.75 + gimbalDriftX * 1.4;
  const fgParallaxY = translateY * 1.65 + gimbalDriftY * 1.4;
  const fgScale = Math.max(1.14, 1 + (baseMotionScale - 1) * 1.45);
  const fgTransform = `translate3d(${fgParallaxX.toFixed(
    2
  )}px, ${fgParallaxY.toFixed(2)}px, 0) scale(${fgScale.toFixed(4)})`;

  const keyLightX = lateralBias > 0 ? 24 : 76;

  return (
    <AbsoluteFill
      style={{
        opacity,
        overflow: 'hidden',
        backgroundColor: '#000000',
      }}
    >
      {/* Midground 9:16 Vertical Subject Plate (1.08x-1.18x safe overscale + SFX punch) */}
      <AbsoluteFill
        style={{
          transform: plateTransform,
          transformOrigin: `${originXPct.toFixed(2)}% ${originYPct.toFixed(2)}%`,
          filter:
            activeBlurPx > 0.06
              ? `blur(${activeBlurPx.toFixed(2)}px)`
              : undefined,
          willChange: 'transform',
        }}
      >
        {imageSrc ? (
          <Img
            src={staticFile(imageSrc)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        ) : null}
      </AbsoluteFill>

      {/* Foreground 2.5D Parallax Motivated Key-Light & Atmospheric Depth Plane */}
      <AbsoluteFill
        style={{
          transform: fgTransform,
          transformOrigin: '50% 50%',
          background: `radial-gradient(circle at ${keyLightX}% 15%, rgba(255, 244, 218, 0.085) 0%, rgba(255, 244, 218, 0.02) 34%, rgba(0, 0, 0, 0) 64%), radial-gradient(circle at ${
            100 - keyLightX
          }% 85%, rgba(18, 28, 48, 0.16) 0%, rgba(0, 0, 0, 0) 56%)`,
          pointerEvents: 'none',
          willChange: 'transform',
        }}
      />

      {/* 6-Frame Warm/White SFX Impact Flash Overlay */}
      {impactFlashOpacity > 0.001 && (
        <AbsoluteFill
          style={{
            opacity: impactFlashOpacity,
            background:
              'radial-gradient(circle at 50% 44%, rgba(255, 253, 244, 1) 0%, rgba(255, 234, 194, 0.94) 100%)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Subtle Cinematic Dark Edge Vignette */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(0, 0, 0, 0) 54%, rgba(0, 0, 0, 0.42) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.14) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 60%, rgba(0, 0, 0, 0.48) 100%)',
          pointerEvents: 'none',
        }}
      />
    </AbsoluteFill>
  );
};
