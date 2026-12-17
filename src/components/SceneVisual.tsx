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
import type {AnimPresetType, MotionType, PreparedScene} from '../types';
import {
  resolveSceneFlowAsset,
  resolveShotDirectorPreset,
} from '../utils/sceneAssets';
import {StickmanRig} from './StickmanRig';
import {VectorEffectsOverlay} from './VectorEffectsOverlay';
import {WHIP_TRANSITION_FRAMES} from './WhipPanTransitionOverlay';

interface SceneVisualProps {
  scene: PreparedScene;
  episodeId?: string;
  incomingWhipDirection?: 1 | -1;
  outgoingWhipDirection?: 1 | -1;
  outgoingFadeFrames?: number;
  episodeVisualStyle?: string;
  episodeNarratorGender?: string;
  episodeCharacterAnchor?: string;
  episodeSecondaryCharacterAnchor?: string;
}

// Shot-Director custom cubic-bezier kinetic curves
const LATERAL_TRUCK_BEZIER = Easing.bezier(0.28, 0.0, 0.18, 1.0);
const ACCEL_PUSH_BEZIER = Easing.bezier(0.42, 0.0, 0.78, 1.0);
const QUICK_PUSH_BEZIER = Easing.bezier(0.2, 0.58, 0.32, 1.0);
const WHIP_CUT_SNAP_BEZIER = Easing.bezier(0.14, 0.9, 0.24, 1.0);

// 9:16 Vertical Portrait Canvas (YouTube Shorts / Reels)
const FRAME_WIDTH = 1080;
const FRAME_HEIGHT = 1920;

const IMPACT_SFX_SET = new Set(['vine-boom', 'cash', 'whoosh', 'pop']);

export function resolveAnimPreset(
  animPreset?: AnimPresetType | string | null,
  motion?: MotionType | string | null,
  sfx?: string | null,
  sceneIndex = 0,
  cameraAngle?: string | null
): AnimPresetType {
  return resolveShotDirectorPreset({
    animPreset,
    motion,
    sfx,
    cameraAngle,
    sceneIndex,
  });
}

/**
 * Computes the geometric scale required to keep a 1080x1920 layer free of
 * black borders across translations and Z-rotation.
 */
function computeSafeMinScale({
  tx,
  ty,
  originXPct,
  originYPct,
  rotZDeg,
}: {
  tx: number;
  ty: number;
  originXPct: number;
  originYPct: number;
  rotZDeg: number;
}): number {
  const ox = Math.min(0.7, Math.max(0.3, originXPct / 100));
  const oy = Math.min(0.7, Math.max(0.3, originYPct / 100));

  const reqLeft = tx > 0 ? 1 + tx / (FRAME_WIDTH * ox) : 1;
  const reqRight = tx < 0 ? 1 + -tx / (FRAME_WIDTH * (1 - ox)) : 1;
  const reqTop = ty > 0 ? 1 + ty / (FRAME_HEIGHT * oy) : 1;
  const reqBottom = ty < 0 ? 1 + -ty / (FRAME_HEIGHT * (1 - oy)) : 1;

  const translationBase = Math.max(reqLeft, reqRight, reqTop, reqBottom);
  const rotZRad = (Math.abs(rotZDeg) * Math.PI) / 180;
  // On 1080x1920 (H/W = 1.778), rotating by rotZRad requires ~1.78 * sin(|rotZ|) margin
  const rotationMargin = Math.sin(rotZRad) * (FRAME_HEIGHT / FRAME_WIDTH) + 0.004;

  return translationBase + rotationMargin;
}

export const SceneVisual: React.FC<SceneVisualProps> = ({
  scene,
  episodeId,
  incomingWhipDirection = 1,
  outgoingWhipDirection = 1,
  outgoingFadeFrames = 0,
  episodeNarratorGender,
  episodeCharacterAnchor,
  episodeSecondaryCharacterAnchor,
}) => {
  const localFrame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const totalFrames = Math.max(scene.visualDurationFrames, 2);
  const maxFrame = totalFrames - 1;

  // 1. Strict Asset Priority: User Flow .mp4 > User Flow .png > Procedural Stickman Fallback
  const resolvedAsset = resolveSceneFlowAsset(scene, episodeId);

  // 2. Fast Viral Shot-Director Camera Preset (replaces all slow slideshow zooms)
  const activePreset = resolveAnimPreset(
    scene.animPreset,
    scene.motion,
    scene.sfx ?? scene.sfxPath,
    scene.index,
    scene.cameraAngle
  );

  const lateralBias = scene.index % 2 === 0 ? 1 : -1;
  const phase = scene.index * 1.93;

  // 3. Snappy 6-Frame Whip-Pan Cut Handover (entry & exit directional whip + 1D horizontal blur)
  const incomingWhipFrames =
    scene.index > 0 && scene.fadeInFrames > 0
      ? Math.min(WHIP_TRANSITION_FRAMES, scene.fadeInFrames)
      : 0;

  // Snap opacity to 1 within first 3 frames of the 6-frame whip cut (no slow slideshow crossfade)
  const opacity =
    incomingWhipFrames > 0
      ? interpolate(
          localFrame,
          [0, Math.max(1, Math.min(3, incomingWhipFrames - 1))],
          [0, 1],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: WHIP_CUT_SNAP_BEZIER,
          }
        )
      : 1;

  const incomingWhipOffsetX =
    incomingWhipFrames > 0 && localFrame < incomingWhipFrames
      ? interpolate(
          localFrame,
          [0, incomingWhipFrames],
          [-incomingWhipDirection * 96, 0],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: WHIP_CUT_SNAP_BEZIER,
          }
        )
      : 0;

  const incomingWhipBlurX =
    incomingWhipFrames > 0 && localFrame < incomingWhipFrames
      ? interpolate(localFrame, [0, incomingWhipFrames], [14, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: WHIP_CUT_SNAP_BEZIER,
        })
      : 0;

  const outgoingWhipCount = Math.min(WHIP_TRANSITION_FRAMES, outgoingFadeFrames);
  const outgoingStart = Math.max(0, totalFrames - outgoingWhipCount);
  const isOutgoingWhip = outgoingWhipCount > 0 && localFrame >= outgoingStart;

  const outgoingWhipOffsetX = isOutgoingWhip
    ? interpolate(
        localFrame,
        [outgoingStart, maxFrame],
        [0, outgoingWhipDirection * 96],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.in(Easing.cubic),
        }
      )
    : 0;

  const outgoingWhipBlurX = isOutgoingWhip
    ? interpolate(localFrame, [outgoingStart, maxFrame], [0, 14], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 0;

  const whipMotionBlurX = Math.max(incomingWhipBlurX, outgoingWhipBlurX);
  const whipStretchX =
    whipMotionBlurX > 0.5 ? 1 + (whipMotionBlurX / 14) * 0.045 : 1;

  // 4. Viral 2.5D Kinetic Camera Choreography ("Whip-Pan & Punch-Zoom")
  let targetScale = 1.06;
  let translateX = 0;
  let translateY = 0;
  let rotateZDeg = 0;
  let originXPct = 50;
  let originYPct = 42;
  let vignetteEdgeAlpha = 0.38;

  const normalizedCameraAngle = String(scene.cameraAngle || '')
    .trim()
    .toLowerCase();
  const normalizedSceneMotion = String(scene.motion || '')
    .trim()
    .toLowerCase();
  const isWhipZoomAngle = /\b(whip|crash)[\s-]*zoom\b/.test(
    normalizedCameraAngle
  );

  switch (activePreset) {
    case 'impact-slam': {
      // Whip-Zoom / Impact-Slam:
      // - Explicit WHIP ZOOM + zoom-in snaps rapidly INTO the subject (1.00x -> 1.16x in ~7 frames)
      // - Classic impact-slam snaps DOWN onto frame (1.18x -> 1.02x in ~8 frames) with micro camera shake
      originXPct = 50;
      originYPct = isWhipZoomAngle ? 38.5 : 40;

      const slamSpring = spring({
        frame: localFrame,
        fps,
        config: {
          damping: isWhipZoomAngle ? 13 : 12.5,
          stiffness: isWhipZoomAngle ? 380 : 360,
          mass: isWhipZoomAngle ? 0.4 : 0.44,
        },
      });

      const aliveCreep =
        localFrame > 10
          ? interpolate(localFrame, [10, Math.max(11, maxFrame)], [0, 0.016], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })
          : 0;

      const slamRange: [number, number] =
        isWhipZoomAngle && normalizedSceneMotion === 'zoom-in'
          ? [1.0, 1.16]
          : [1.18, 1.02];
      targetScale = interpolate(slamSpring, [0, 1], slamRange) + aliveCreep;

      const shakeDecay =
        localFrame <= 10
          ? interpolate(localFrame, [0, 10], [1, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })
          : 0;

      const microIdleX = Math.sin(localFrame * 0.14 + phase) * 1.4;
      const microIdleY = Math.cos(localFrame * 0.16 + phase) * 1.6;

      translateX =
        Math.sin(localFrame * 3.1 + phase) * 14 * shakeDecay * lateralBias +
        microIdleX * (1 - shakeDecay);
      translateY =
        Math.cos(localFrame * 3.9 + phase) * 10 * shakeDecay +
        microIdleY * (1 - shakeDecay);
      rotateZDeg =
        Math.sin(localFrame * 2.55 + phase) * 0.9 * shakeDecay * lateralBias;
      vignetteEdgeAlpha = 0.44;
      break;
    }

    case 'bouncy-talk': {
      // Lively rhythmic micro-bounce + gentle handheld sway (translateX/translateY + subtle 1.04x–1.09x scale pulse)
      originXPct = 50;
      originYPct = 44;

      const entrancePop = spring({
        frame: localFrame,
        fps,
        config: {
          damping: 10.5,
          stiffness: 300,
          mass: 0.46,
        },
      });

      const pulseWave = 0.5 + 0.5 * Math.sin(localFrame * 0.28 + phase);
      const rhythmicScale = interpolate(pulseWave, [0, 1], [1.04, 1.09]);
      targetScale = interpolate(entrancePop, [0, 1], [1.09, rhythmicScale]);

      translateY =
        Math.sin(localFrame * 0.36 + phase) * 8.5 +
        Math.cos(localFrame * 0.18 + phase * 0.7) * 3.5;
      translateX =
        Math.sin(localFrame * 0.17 + phase * 1.15) * 9.0 +
        Math.cos(localFrame * 0.29 + phase) * 3.0;
      rotateZDeg = Math.sin(localFrame * 0.2 + phase) * 0.75;
      break;
    }

    case 'panic-shake': {
      // Rapid high-frequency handheld jitter + quick zoom-in (1.03x -> 1.14x)
      originXPct = 50 + lateralBias * 1.2;
      originYPct = 40;

      const urgentSnap = spring({
        frame: localFrame,
        fps,
        config: {
          damping: 14,
          stiffness: 250,
          mass: 0.48,
        },
      });

      const quickPush = interpolate(
        localFrame,
        [0, Math.max(1, maxFrame)],
        [0, 1],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: QUICK_PUSH_BEZIER,
        }
      );

      const zoomProgress = Math.min(1, urgentSnap * 0.44 + quickPush * 0.56);
      targetScale = interpolate(zoomProgress, [0, 1], [1.03, 1.14]);

      const jitterGain = interpolate(zoomProgress, [0, 1], [0.55, 1.0]);
      translateX =
        (Math.sin(localFrame * 2.4 + phase) * 8.5 +
          Math.cos(localFrame * 3.9 + phase * 1.6) * 5.0) *
        jitterGain;
      translateY =
        (Math.cos(localFrame * 2.8 + phase * 0.85) * 7.5 +
          Math.sin(localFrame * 4.25 + phase * 1.3) * 4.5) *
        jitterGain;
      rotateZDeg =
        (Math.sin(localFrame * 2.15 + phase) * 0.9 +
          Math.cos(localFrame * 3.55 + phase) * 0.45) *
        jitterGain;
      vignetteEdgeAlpha = 0.46;
      break;
    }

    case 'whip-pan': {
      // Fast horizontal camera sweep across the frame (translateX from -5% to +5% at 1.12x scale)
      originXPct = 50;
      originYPct = 42;

      const whipSpring = spring({
        frame: localFrame,
        fps,
        config: {
          damping: 13,
          stiffness: 245,
          mass: 0.52,
        },
      });

      const sweepFollow = interpolate(
        localFrame,
        [0, Math.max(1, maxFrame)],
        [0, 1],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: LATERAL_TRUCK_BEZIER,
        }
      );

      const sweepProgress = Math.min(
        1,
        whipSpring * 0.72 + sweepFollow * 0.28
      );
      const sweepDir =
        String(scene.motion || '').trim().toLowerCase() === 'pan-left'
          ? -1
          : 1;
      const fivePctPx = FRAME_WIDTH * 0.05; // 54px = 5% of 1080px width

      targetScale = 1.12;
      translateX =
        interpolate(sweepProgress, [0, 1], [-fivePctPx, fivePctPx]) * sweepDir;
      translateY = Math.sin(localFrame * 0.24 + phase) * 3.5;
      rotateZDeg = (1 - whipSpring) * -sweepDir * 1.1;
      break;
    }

    case 'dramatic-zoom': {
      // Intentional 2.5D Push-In (1.00x -> 1.16x) or Pull-Out Reveal (1.15x -> 1.01x)
      // Keeps horizon level (~0.22deg organic breath) so strong tilt is reserved for DUTCH TILT ANGLE.
      const isPullOut =
        normalizedSceneMotion === 'zoom-out' ||
        /\bpull[\s-]*out\b/.test(normalizedCameraAngle);
      originXPct = 50 + lateralBias * 1.5;
      originYPct = isPullOut ? 41 : 38.5;

      const accelProgress = interpolate(
        localFrame,
        [0, Math.max(1, maxFrame)],
        [0, 1],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: isPullOut
            ? Easing.bezier(0.22, 0.61, 0.36, 1.0)
            : ACCEL_PUSH_BEZIER,
        }
      );

      targetScale = isPullOut
        ? interpolate(accelProgress, [0, 1], [1.15, 1.01])
        : interpolate(accelProgress, [0, 1], [1.0, 1.16]);
      rotateZDeg = Math.sin(localFrame * 0.12 + phase) * 0.22 * lateralBias;
      translateY = isPullOut
        ? interpolate(accelProgress, [0, 1], [-10, 0])
        : interpolate(accelProgress, [0, 1], [0, -14]);
      vignetteEdgeAlpha =
        0.4 + 0.14 * (0.5 + 0.5 * Math.sin(localFrame / 5.5));
      break;
    }
  }

  // Shot-Director 2.5D Intentional Framing Modifiers (Dutch tilt, Macro/ECU, Whip-Zoom, Low-Angle)
  if (normalizedCameraAngle) {
    if (/\bdutch\b/.test(normalizedCameraAngle)) {
      // Held canted horizon (2.4deg-2.7deg) for psychological unease/conflict (not a spinning barrel roll)
      const dutchTarget =
        (2.45 + 0.22 * Math.sin(localFrame * 0.14 + phase)) * lateralBias;
      if (Math.abs(rotateZDeg) < Math.abs(dutchTarget)) {
        rotateZDeg = dutchTarget;
      }
      vignetteEdgeAlpha = Math.max(vignetteEdgeAlpha, 0.45);
    }

    if (/\b(macro|extreme\s+close|ecu)\b/.test(normalizedCameraAngle)) {
      const isStrictMacro = /\bmacro\b/.test(normalizedCameraAngle);
      originYPct = Math.min(originYPct, isStrictMacro ? 36.0 : 36.5);
      targetScale *= isStrictMacro ? 1.055 : 1.035;
      vignetteEdgeAlpha = Math.max(vignetteEdgeAlpha, 0.44);
    } else if (/\blow[\s-]*angle\b/.test(normalizedCameraAngle)) {
      originYPct = Math.max(originYPct, 47);
      translateY -= 6;
    }

    if (isWhipZoomAngle && activePreset !== 'impact-slam' && localFrame < 9) {
      const whipZoomSnap = spring({
        frame: localFrame,
        fps,
        config: {damping: 12, stiffness: 360, mass: 0.42},
      });
      targetScale *= interpolate(whipZoomSnap, [0, 1], [1.14, 1.0]);
    }
  }

  // SFX subtle micro-punch when an impact SFX fires on a non-slam preset
  const normalizedSfx = (scene.sfx ?? scene.sfxPath ?? '')
    .replace(/^sfx\//i, '')
    .replace(/\.mp3$/i, '')
    .trim()
    .toLowerCase();
  const hasImpactSfx = IMPACT_SFX_SET.has(normalizedSfx);
  const applySfxMicroPunch = hasImpactSfx && activePreset !== 'impact-slam';

  const sfxPunchScale =
    applySfxMicroPunch && localFrame < 8
      ? interpolate(
          spring({
            frame: localFrame,
            fps,
            config: {damping: 12, stiffness: 360, mass: 0.42},
          }),
          [0, 1],
          [1.035, 1.0]
        )
      : 1.0;

  const triggerImpactFlash =
    normalizedSfx === 'vine-boom' || activePreset === 'impact-slam';
  const impactFlashOpacity =
    triggerImpactFlash && localFrame < 5
      ? interpolate(localFrame, [0, 5], [0.2, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 0;

  const combinedTranslateX =
    translateX + incomingWhipOffsetX + outgoingWhipOffsetX;
  const combinedScale = targetScale * sfxPunchScale;

  const safeMinScale = computeSafeMinScale({
    tx: combinedTranslateX,
    ty: translateY,
    originXPct,
    originYPct,
    rotZDeg: rotateZDeg,
  });

  // For .mp4 videos, enforce safeMinScale directly on the single OffthreadVideo instance
  // so no duplicate video decoder is spawned. For .png images, render an ambient blurred
  // bleed-guard backdrop whenever combinedScale < safeMinScale so exact 1.00x-1.03x scales
  // preserve full framing without black corner bleed.
  const finalScale =
    resolvedAsset.kind === 'video'
      ? Math.max(combinedScale, safeMinScale)
      : combinedScale;

  const needsImageBleedBackdrop =
    resolvedAsset.kind === 'image' && finalScale < safeMinScale + 0.008;

  const plateTransform = [
    `translate3d(${combinedTranslateX.toFixed(2)}px, ${translateY.toFixed(
      2
    )}px, 0)`,
    `rotate(${rotateZDeg.toFixed(3)}deg)`,
    `scale(${(finalScale * whipStretchX).toFixed(4)}, ${finalScale.toFixed(
      4
    )})`,
  ].join(' ');

  const whipBlurFilterId = `scene-whip-blur-${scene.index}`;
  const applyWhipBlurFilter = whipMotionBlurX > 0.45;

  // 5. Branch A: User Flow .mp4 Video Asset (Full-screen 1080x1920 cover fit, muted, NO StickmanRig)
  if (resolvedAsset.kind === 'video') {
    const videoSrc = resolvedAsset.isExternalUrl
      ? resolvedAsset.srcPath
      : staticFile(resolvedAsset.srcPath);

    const srcFrames = scene.videoDurationFrames;
    const shouldStretchToScene =
      typeof srcFrames === 'number' &&
      srcFrames > 0 &&
      srcFrames < totalFrames &&
      srcFrames >= totalFrames * 0.55;
    const shouldLoopShortClip =
      typeof srcFrames === 'number' &&
      srcFrames > 0 &&
      srcFrames < totalFrames * 0.55;

    const playbackRate = shouldStretchToScene
      ? Math.max(0.55, (srcFrames - 1) / totalFrames)
      : 1;

    const videoElement = (
      <OffthreadVideo
        src={videoSrc}
        muted
        playbackRate={playbackRate}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />
    );

    return (
      <AbsoluteFill
        style={{
          opacity,
          overflow: 'hidden',
          backgroundColor: '#000000',
          isolation: 'isolate',
          zIndex: scene.index + 1,
        }}
      >
        {applyWhipBlurFilter && (
          <svg width="0" height="0" style={{position: 'absolute'}}>
            <defs>
              <filter
                id={whipBlurFilterId}
                x="-5%"
                y="-5%"
                width="110%"
                height="110%"
              >
                <feGaussianBlur
                  in="SourceGraphic"
                  stdDeviation={`${whipMotionBlurX.toFixed(2)} 0`}
                  edgeMode="duplicate"
                />
              </filter>
            </defs>
          </svg>
        )}

        <AbsoluteFill
          style={{
            transform: plateTransform,
            transformOrigin: `${originXPct.toFixed(2)}% ${originYPct.toFixed(
              2
            )}%`,
            filter: applyWhipBlurFilter
              ? `url(#${whipBlurFilterId})`
              : undefined,
            willChange: 'transform',
          }}
        >
          {shouldLoopShortClip ? (
            <Loop durationInFrames={Math.max(1, srcFrames!)} layout="none">
              {videoElement}
            </Loop>
          ) : (
            videoElement
          )}
        </AbsoluteFill>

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

        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 50% 42%, rgba(0, 0, 0, 0) 56%, rgba(0, 0, 0, ${vignetteEdgeAlpha.toFixed(
              3
            )}) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.12) 0%, rgba(0, 0, 0, 0) 16%, rgba(0, 0, 0, 0) 62%, rgba(0, 0, 0, 0.44) 100%)`,
            pointerEvents: 'none',
          }}
        />

        {/* Procedural 2D Comic Vector Effects Overlay on top of User Flow Video */}
        <VectorEffectsOverlay
          vectorEffect={scene.vectorEffect}
          sfx={scene.sfx}
          sceneIndex={scene.index}
        />
      </AbsoluteFill>
    );
  }

  // 6. Branch B: User Flow .png Image Asset (Full-screen 1080x1920 cover fit, NO StickmanRig)
  if (resolvedAsset.kind === 'image') {
    const imageSrc = resolvedAsset.isExternalUrl
      ? resolvedAsset.srcPath
      : staticFile(resolvedAsset.srcPath);

    return (
      <AbsoluteFill
        style={{
          opacity,
          overflow: 'hidden',
          backgroundColor: '#0c0f17',
          isolation: 'isolate',
          zIndex: scene.index + 1,
        }}
      >
        {applyWhipBlurFilter && (
          <svg width="0" height="0" style={{position: 'absolute'}}>
            <defs>
              <filter
                id={whipBlurFilterId}
                x="-5%"
                y="-5%"
                width="110%"
                height="110%"
              >
                <feGaussianBlur
                  in="SourceGraphic"
                  stdDeviation={`${whipMotionBlurX.toFixed(2)} 0`}
                  edgeMode="duplicate"
                />
              </filter>
            </defs>
          </svg>
        )}

        {/* Ambient Bleed-Guard Backdrop (only active when 1.0x-1.03x tilt/whip needs corner fill) */}
        {needsImageBleedBackdrop && (
          <AbsoluteFill
            style={{
              transform: 'scale(1.18)',
              filter: 'blur(20px) brightness(0.72)',
            }}
          >
            <Img
              src={imageSrc}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
              }}
            />
          </AbsoluteFill>
        )}

        {/* Full-Screen 1080x1920 User Flow Image Subject Plate */}
        <AbsoluteFill
          style={{
            transform: plateTransform,
            transformOrigin: `${originXPct.toFixed(2)}% ${originYPct.toFixed(
              2
            )}%`,
            filter: applyWhipBlurFilter
              ? `url(#${whipBlurFilterId})`
              : undefined,
            willChange: 'transform',
          }}
        >
          <Img
            src={imageSrc}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        </AbsoluteFill>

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

        <AbsoluteFill
          style={{
            background: `radial-gradient(circle at 50% 42%, rgba(0, 0, 0, 0) 56%, rgba(0, 0, 0, ${vignetteEdgeAlpha.toFixed(
              3
            )}) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.12) 0%, rgba(0, 0, 0, 0) 16%, rgba(0, 0, 0, 0) 62%, rgba(0, 0, 0, 0.44) 100%)`,
            pointerEvents: 'none',
          }}
        />

        {/* Procedural 2D Comic Vector Effects Overlay on top of User Flow Image */}
        <VectorEffectsOverlay
          vectorEffect={scene.vectorEffect}
          sfx={scene.sfx}
          sceneIndex={scene.index}
        />
      </AbsoluteFill>
    );
  }

  // 7. Branch C: Procedural Stickman Fallback (ONLY when NO user .png or .mp4 asset exists)
  const localSpeakingStart = Math.max(
    0,
    scene.narrationStartFrame - scene.startFrame
  );

  return (
    <AbsoluteFill
      style={{
        opacity,
        overflow: 'hidden',
        backgroundColor: '#FAF3E8',
        isolation: 'isolate',
        zIndex: scene.index + 1,
      }}
    >
      {applyWhipBlurFilter && (
        <svg width="0" height="0" style={{position: 'absolute'}}>
          <defs>
            <filter
              id={whipBlurFilterId}
              x="-5%"
              y="-5%"
              width="110%"
              height="110%"
            >
              <feGaussianBlur
                in="SourceGraphic"
                stdDeviation={`${whipMotionBlurX.toFixed(2)} 0`}
                edgeMode="duplicate"
              />
            </filter>
          </defs>
        </svg>
      )}

      <AbsoluteFill
        style={{
          transform: plateTransform,
          transformOrigin: `${originXPct.toFixed(2)}% ${originYPct.toFixed(
            2
          )}%`,
          filter: applyWhipBlurFilter
            ? `url(#${whipBlurFilterId})`
            : undefined,
          willChange: 'transform',
        }}
      >
        <StickmanRig
          narration={scene.narration}
          flowImagePrompt={scene.flowImagePrompt}
          narratorGender={scene.narratorGender ?? episodeNarratorGender}
          characterAnchor={scene.characterAnchor ?? episodeCharacterAnchor}
          secondaryCharacterAnchor={
            scene.secondaryCharacterAnchor ?? episodeSecondaryCharacterAnchor
          }
          animPreset={activePreset}
          vectorEffect={scene.vectorEffect}
          sfx={scene.sfx}
          sceneIndex={scene.index}
          speakingStartFrame={localSpeakingStart}
          speakingDurationFrames={scene.narrationDurationFrames}
        />
      </AbsoluteFill>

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

      <VectorEffectsOverlay
        vectorEffect={scene.vectorEffect}
        sfx={scene.sfx}
        sceneIndex={scene.index}
      />
    </AbsoluteFill>
  );
};
