import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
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
  // Aspect-aware rotation margin for tall 9:16 (1920/1080 = 1.778) corners
  const rotationMargin = rotZRad * 1.32;
  const perspectiveMargin =
    Math.abs(rotYDeg) * 0.0065 + Math.abs(rotXDeg) * 0.0065 + 0.014;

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

  // 2. Motivated optical rack-focus & momentum handover during transition overlap only
  const incomingBlurPx =
    scene.fadeInFrames > 0
      ? interpolate(
          localFrame,
          [0, Math.max(1, scene.fadeInFrames * 0.78)],
          [2.2, 0],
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
      ? interpolate(localFrame, [outgoingStart, maxFrame], [0, 1.8], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: OPTICAL_DISSOLVE_BEZIER,
        })
      : 0;

  const activeBlurPx = Math.max(incomingBlurPx, outgoingBlurPx);

  const transitionScaleSettle =
    scene.fadeInFrames > 0
      ? interpolate(localFrame, [0, scene.fadeInFrames], [0.014, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: OPTICAL_DISSOLVE_BEZIER,
        }) * (previousMotion === 'zoom-out' ? -1 : 1)
      : 0;

  const lateralBias = scene.index % 2 === 0 ? 1 : -1;
  const phase = scene.index * 1.93;

  // Subtle gimbal breathing drift calibrated for 1080x1920 portrait dimensions
  const gimbalDriftX =
    Math.sin(localFrame * 0.048 + phase) * 1.6 +
    Math.cos(localFrame * 0.023 + phase * 0.7) * 0.85;
  const gimbalDriftY =
    Math.cos(localFrame * 0.041 + phase * 1.3) * 2.4 +
    Math.sin(localFrame * 0.019 + phase) * 1.2;

  let targetScale = 1.07;
  let translateX = 0;
  let translateY = 0;
  let rotateZDeg = 0;
  let rotateXDeg = 0;
  let rotateYDeg = 0;
  let originXPct = 50;
  let originYPct = 40;

  switch (scene.motion) {
    case 'zoom-in': {
      // 9:16 Dolly push-in: targets upper-third portrait eyeline while keeping Shorts bottom clear
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PUSH_BEZIER
      );
      originXPct = 50 + lateralBias * 3.0;
      originYPct = 38.5;
      targetScale = interpolate(p, [0, 1], [1.024, 1.158]);
      translateX =
        interpolate(p, [0, 1], [-lateralBias * 5, lateralBias * 8]) +
        gimbalDriftX;
      translateY = interpolate(p, [0, 1], [14, -22]) + gimbalDriftY;
      rotateXDeg = interpolate(p, [0, 1], [0.55, 0.05]);
      rotateYDeg = interpolate(p, [0, 1], [-lateralBias * 0.4, 0]);
      rotateZDeg = Math.sin(p * Math.PI) * lateralBias * 0.14;
      break;
    }

    case 'zoom-out': {
      // 9:16 Spatial reveal pull-out: starts tight on portrait subject, widens with vertical crane settle
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PULL_BEZIER
      );
      originXPct = 50 - lateralBias * 2.8;
      originYPct = 39.5;
      targetScale = interpolate(p, [0, 1], [1.168, 1.026]);
      translateX =
        interpolate(p, [0, 1], [lateralBias * 8, 0]) + gimbalDriftX * 0.9;
      translateY = interpolate(p, [0, 1], [-22, 8]) + gimbalDriftY * 0.9;
      rotateXDeg = interpolate(p, [0, 1], [-0.42, 0.16]);
      rotateYDeg = interpolate(p, [0, 1], [lateralBias * 0.38, 0]);
      rotateZDeg = -Math.sin(p * Math.PI) * lateralBias * 0.12;
      break;
    }

    case 'pan-left': {
      // 9:16 Portrait lateral glide left: calibrated +-48px lateral travel + vertical pedestal depth
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        LATERAL_TRUCK_BEZIER
      );
      const arcBell = Math.sin(p * Math.PI);
      originXPct = 48.5;
      originYPct = 42;
      targetScale = interpolate(p, [0, 1], [1.148, 1.172]);
      translateX = interpolate(p, [0, 1], [48, -48]) + gimbalDriftX * 0.75;
      translateY =
        interpolate(p, [0, 1], [12, -12]) - arcBell * 4.5 + gimbalDriftY * 0.8;
      rotateYDeg = interpolate(p, [0, 1], [-1.1, 1.1]);
      rotateXDeg = arcBell * 0.25;
      rotateZDeg = arcBell * 0.18;
      break;
    }

    case 'pan-right': {
      // 9:16 Portrait lateral glide right: calibrated +-48px lateral travel + vertical pedestal depth
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        LATERAL_TRUCK_BEZIER
      );
      const arcBell = Math.sin(p * Math.PI);
      originXPct = 51.5;
      originYPct = 42;
      targetScale = interpolate(p, [0, 1], [1.148, 1.172]);
      translateX = interpolate(p, [0, 1], [-48, 48]) + gimbalDriftX * 0.75;
      translateY =
        interpolate(p, [0, 1], [-12, 12]) - arcBell * 4.5 + gimbalDriftY * 0.8;
      rotateYDeg = interpolate(p, [0, 1], [1.1, -1.1]);
      rotateXDeg = arcBell * 0.25;
      rotateZDeg = -arcBell * 0.18;
      break;
    }

    case 'subtle-shake': {
      // 9:16 Restrained portrait shoulder-rig handheld: narrow lateral sway, richer vertical breath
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
        interpolate(localFrame, [Math.max(9, maxFrame - 10), maxFrame], [1, 0.6], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });

      originXPct = 50 + lateralBias * 1.8;
      originYPct = 40.5;
      targetScale = interpolate(p, [0, 1], [1.092, 1.136]);

      const shoulderSwayX =
        Math.sin(localFrame * 0.14 + phase) * 4.5 +
        Math.sin(localFrame * 0.37 + phase * 1.7) * 1.9 +
        Math.cos(localFrame * 0.63 + phase) * 0.85;
      const breathBobY =
        Math.cos(localFrame * 0.17 + phase * 0.8) * 6.0 +
        Math.sin(localFrame * 0.44 + phase * 1.4) * 2.6 +
        Math.sin(localFrame * 0.71 + phase * 0.5) * 1.1;

      translateX = shoulderSwayX * edgeDamp;
      translateY = breathBobY * edgeDamp - p * 8;
      rotateZDeg =
        (Math.sin(localFrame * 0.12 + phase) * 0.28 +
          Math.cos(localFrame * 0.31 + phase * 1.2) * 0.12) *
        edgeDamp;
      rotateXDeg = Math.cos(localFrame * 0.15 + phase) * 0.32 * edgeDamp;
      rotateYDeg = Math.sin(localFrame * 0.11 + phase) * 0.3 * edgeDamp;
      break;
    }

    default: {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PUSH_BEZIER
      );
      targetScale = interpolate(p, [0, 1], [1.024, 1.135]);
      translateX = gimbalDriftX;
      translateY = interpolate(p, [0, 1], [10, -16]) + gimbalDriftY;
      break;
    }
  }

  const desiredScale = targetScale + transitionScaleSettle;
  const safeMinScale = computeSafeMinScale({
    tx: translateX,
    ty: translateY,
    originXPct,
    originYPct,
    rotZDeg: rotateZDeg,
    rotXDeg: rotateXDeg,
    rotYDeg: rotateYDeg,
  });
  const finalScale = Math.max(desiredScale, safeMinScale);

  const plateTransform = [
    'perspective(1450px)',
    `translate3d(${translateX.toFixed(3)}px, ${translateY.toFixed(3)}px, 0)`,
    `rotateX(${rotateXDeg.toFixed(3)}deg)`,
    `rotateY(${rotateYDeg.toFixed(3)}deg)`,
    `rotateZ(${rotateZDeg.toFixed(3)}deg)`,
    `scale(${finalScale.toFixed(4)})`,
  ].join(' ');

  // Foreground 2.5D parallax atmosphere plane moves at 1.75x camera displacement
  const fgParallaxX = translateX * 1.75 + gimbalDriftX * 1.4;
  const fgParallaxY = translateY * 1.65 + gimbalDriftY * 1.4;
  const fgScale = Math.max(1.14, 1 + (finalScale - 1) * 1.45);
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
      {/* Midground 9:16 Vertical Subject Plate (fills 1080x1920 cleanly without black bars) */}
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
        <Img
          src={staticFile(scene.imagePath)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
        />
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

      {/* Vertical Shorts Depth Vignette & Lower-Third Safe-Zone Contrast Lift */}
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(circle at 50% 40%, rgba(0, 0, 0, 0) 56%, rgba(0, 0, 0, 0.34) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.10) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 58%, rgba(0, 0, 0, 0.44) 100%)',
          pointerEvents: 'none',
        }}
      />
    </AbsoluteFill>
  );
};
