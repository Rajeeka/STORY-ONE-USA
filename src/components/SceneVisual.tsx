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
import {StickmanRig} from './StickmanRig';
import {VectorEffectsOverlay} from './VectorEffectsOverlay';

interface SceneVisualProps {
  scene: PreparedScene;
  outgoingFadeFrames?: number;
  previousMotion?: MotionType;
  episodeVisualStyle?: string;
  episodeNarratorGender?: string;
  episodeCharacterAnchor?: string;
  episodeSecondaryCharacterAnchor?: string;
}

// Shot-Director custom cubic-bezier rig inertia curves
const DOLLY_PUSH_BEZIER = Easing.bezier(0.22, 0.06, 0.22, 1.0);
const DOLLY_PULL_BEZIER = Easing.bezier(0.18, 0.72, 0.28, 1.0);
const LATERAL_TRUCK_BEZIER = Easing.bezier(0.32, 0.0, 0.18, 1.0);
const SHOULDER_CREEP_BEZIER = Easing.bezier(0.25, 0.1, 0.25, 1.0);
const OPTICAL_DISSOLVE_BEZIER = Easing.bezier(0.37, 0.0, 0.23, 1.0);
const SLAM_SNAP_BEZIER = Easing.bezier(0.16, 1.0, 0.3, 1.0);

// 9:16 Vertical Portrait Canvas (YouTube Shorts / Reels)
const FRAME_WIDTH = 1080;
const FRAME_HEIGHT = 1920;

const IMPACT_SFX_SET = new Set(['vine-boom', 'cash', 'whoosh', 'pop']);

const VALID_ANIM_PRESETS = new Set<AnimPresetType>([
  'bouncy-talk',
  'impact-slam',
  'panic-shake',
  'whip-pan',
  'dramatic-zoom',
]);

export function resolveAnimPreset(
  animPreset?: AnimPresetType | string | null,
  motion?: MotionType | string | null
): AnimPresetType | null {
  if (typeof animPreset === 'string') {
    const cleaned = animPreset.trim().toLowerCase() as AnimPresetType;
    if (VALID_ANIM_PRESETS.has(cleaned)) {
      return cleaned;
    }
  }
  if (typeof motion === 'string') {
    const cleanedMotion = motion.trim().toLowerCase() as AnimPresetType;
    if (VALID_ANIM_PRESETS.has(cleanedMotion)) {
      return cleanedMotion;
    }
  }
  return null;
}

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
  episodeVisualStyle,
  episodeNarratorGender,
  episodeCharacterAnchor,
  episodeSecondaryCharacterAnchor,
}) => {
  const localFrame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const totalFrames = Math.max(scene.visualDurationFrames, 2);
  const maxFrame = totalFrames - 1;

  const activePreset = resolveAnimPreset(scene.animPreset, scene.motion);

  // 1. Dip-free filmic S-curve cross-dissolve (outgoing stays at opacity 1 beneath)
  const opacity =
    scene.fadeInFrames > 0
      ? interpolate(localFrame, [0, scene.fadeInFrames], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: OPTICAL_DISSOLVE_BEZIER,
        })
      : 1;

  // 2. SFX Impact Punch on the first 12 frames (disabled when impact-slam already drives slam+shake)
  const normalizedSfx = (scene.sfx ?? scene.sfxPath ?? '')
    .replace(/^sfx\//i, '')
    .replace(/\.mp3$/i, '')
    .trim()
    .toLowerCase();
  const hasImpactSfx = IMPACT_SFX_SET.has(normalizedSfx);
  const applySfxMicroPunch = hasImpactSfx && activePreset !== 'impact-slam';
  const lateralBias = scene.index % 2 === 0 ? 1 : -1;

  const impactSpring =
    applySfxMicroPunch && localFrame < 12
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
    applySfxMicroPunch && localFrame < 12
      ? interpolate(impactSpring, [0, 1], [1.05, 1.0])
      : 1.0;

  const impactDecay =
    applySfxMicroPunch && localFrame < 12
      ? interpolate(localFrame, [0, 12], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 0;

  const impactShakeDeg =
    impactDecay > 0
      ? Math.sin(localFrame * 2.4) * 0.8 * impactDecay * lateralBias
      : 0;

  const minShakeSafeScale =
    1 + ((Math.abs(impactShakeDeg) * Math.PI) / 180) * 1.35;
  const videoImpactScale = Math.max(rawImpactScale, minShakeSafeScale);
  const videoImpactTransform =
    applySfxMicroPunch && localFrame < 12
      ? `scale(${videoImpactScale.toFixed(4)}) rotate(${impactShakeDeg.toFixed(
          3
        )}deg)`
      : undefined;

  // Quick 6-frame warm/white impact flash overlay on impact SFX or impact-slam
  const triggerImpactFlash =
    hasImpactSfx || activePreset === 'impact-slam';
  const impactFlashOpacity =
    triggerImpactFlash && localFrame < 6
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
            transform: videoImpactTransform,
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
            background:
              'radial-gradient(circle at 50% 42%, rgba(0, 0, 0, 0) 54%, rgba(0, 0, 0, 0.42) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.14) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 60%, rgba(0, 0, 0, 0.48) 100%)',
            pointerEvents: 'none',
          }}
        />

        {/* Procedural 2D Comic Vector Effects Overlay (inside Shorts safe zone) */}
        <VectorEffectsOverlay
          vectorEffect={scene.vectorEffect}
          sfx={scene.sfx}
          sceneIndex={scene.index}
        />
      </AbsoluteFill>
    );
  }

  // 5. Branch B (Procedural Stickman): When visualStyle === "stickman" and no image/video file is provided
  const imageSrc = (scene.imageFile || scene.imagePath || '').trim();
  const effectiveVisualStyle = (
    scene.visualStyle ??
    episodeVisualStyle ??
    ''
  )
    .trim()
    .toLowerCase();
  const isProceduralStickman =
    !imageSrc &&
    (scene.renderMode === 'procedural-stickman' ||
      effectiveVisualStyle === 'stickman');

  if (isProceduralStickman) {
    let stickmanCamScale = 1.0;
    let stickmanCamX = 0;
    let stickmanCamY = 0;
    let stickmanCamRot = 0;

    if (activePreset === 'impact-slam') {
      stickmanCamScale =
        localFrame <= 8
          ? interpolate(localFrame, [0, 8], [1.15, 1.0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: SLAM_SNAP_BEZIER,
            })
          : 1.0;
      const shakeDecay =
        localFrame < 12
          ? interpolate(localFrame, [0, 12], [1, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            })
          : 0;
      stickmanCamX = Math.sin(localFrame * 2.9) * 14 * shakeDecay * lateralBias;
      stickmanCamY = Math.cos(localFrame * 3.7) * 10 * shakeDecay;
      stickmanCamRot =
        Math.sin(localFrame * 2.3) * 0.9 * shakeDecay * lateralBias;
      if (shakeDecay > 0) {
        stickmanCamScale = Math.max(stickmanCamScale, 1.035);
      }
    } else if (activePreset === 'dramatic-zoom') {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PUSH_BEZIER
      );
      stickmanCamScale = interpolate(p, [0, 1], [1.0, 1.09]);
      stickmanCamY = interpolate(p, [0, 1], [0, -14]);
    } else if (activePreset === 'panic-shake') {
      const p = computeSealedMoveProgress(
        localFrame,
        totalFrames,
        DOLLY_PUSH_BEZIER
      );
      stickmanCamScale = interpolate(p, [0, 1], [1.02, 1.08]);
      stickmanCamX = Math.sin(localFrame * 2.2) * 3.5;
      stickmanCamY = Math.cos(localFrame * 2.6) * 3.0;
    } else if (activePreset === 'whip-pan') {
      const whipSpring = spring({
        frame: localFrame,
        fps,
        config: {damping: 11, stiffness: 235, mass: 0.58},
      });
      stickmanCamScale = 1.06;
      stickmanCamX = (1 - whipSpring) * -lateralBias * 58;
    }

    const stickmanTransform =
      stickmanCamScale !== 1 ||
      stickmanCamX !== 0 ||
      stickmanCamY !== 0 ||
      stickmanCamRot !== 0
        ? `translate3d(${stickmanCamX.toFixed(2)}px, ${stickmanCamY.toFixed(
            2
          )}px, 0) rotate(${stickmanCamRot.toFixed(
            3
          )}deg) scale(${stickmanCamScale.toFixed(4)})`
        : undefined;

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
        }}
      >
        <AbsoluteFill
          style={{
            transform: stickmanTransform,
            transformOrigin: '50% 44%',
            filter:
              activeBlurPx > 0.06
                ? `blur(${activeBlurPx.toFixed(2)}px)`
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
            animPreset={scene.animPreset}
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

        {/* Procedural 2D Comic Vector Effects Overlay layered directly above StickmanRig */}
        <VectorEffectsOverlay
          vectorEffect={scene.vectorEffect}
          sfx={scene.sfx}
          sceneIndex={scene.index}
        />
      </AbsoluteFill>
    );
  }

  // 6. Branch C: Image-based 2D Vector / Editorial Scene Motion Engine
  // Driven by `scene.animPreset` (falling back smoothly to `scene.motion`)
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
  let vignetteEdgeAlpha = 0.42;
  let allowPopUnderOne = false;

  if (activePreset) {
    switch (activePreset) {
      case 'bouncy-talk': {
        // Shot-Director Dialogue / Storytelling:
        // Spring pop-in entrance (scale 0.94 -> 1.03 -> 1.0) + continuous rhythmic
        // vertical bobbing (Math.sin(frame / 4.5) * 6px) and slight tilt (±0.8 deg).
        allowPopUnderOne = true;
        originXPct = 50;
        originYPct = 44;

        const popSpring = spring({
          frame: localFrame,
          fps,
          config: {
            damping: 6.3,
            stiffness: 310,
            mass: 0.5,
          },
        });
        // Underdamped spring starts at 0 (0.94), overshoots to ~1.48 (1.029 ~ 1.03), settles at 1.0 (1.00)
        const popEnvelope = 0.94 + 0.06 * popSpring;
        // Subtle 1.045 bleed-cover base ensures 6px bob & ±0.8deg tilt stay seamless at rest
        targetScale = popEnvelope * 1.045;

        translateY = Math.sin(localFrame / 4.5) * 6;
        translateX = Math.cos(localFrame / 9 + phase) * 2.4;
        rotateZDeg = Math.sin(localFrame / 6.2 + phase) * 0.8;
        break;
      }

      case 'impact-slam': {
        // Shot-Director Hook / Shock:
        // Fast scale slam (1.22 -> 1.0 in 8 frames) + decaying X/Y camera shake for 12 frames.
        allowPopUnderOne = true;
        originXPct = 50;
        originYPct = 40;

        const slamCurve =
          localFrame <= 8
            ? interpolate(localFrame, [0, 8], [1.22, 1.0], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: SLAM_SNAP_BEZIER,
              })
            : 1.0 +
              interpolate(localFrame, [8, Math.max(9, maxFrame)], [0, 0.032], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });

        const shakeDecay =
          localFrame < 12
            ? interpolate(localFrame, [0, 12], [1, 0], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })
            : 0;

        const shakeX = Math.sin(localFrame * 2.9) * 20 * shakeDecay * lateralBias;
        const shakeY = Math.cos(localFrame * 3.7) * 15 * shakeDecay;
        const shakeRot =
          Math.sin(localFrame * 2.35) * 1.35 * shakeDecay * lateralBias;

        // 1.05 base cover margin prevents black edges during the 12-frame decaying shake
        targetScale = slamCurve * 1.05;
        translateX = shakeX + gimbalDriftX * 0.5;
        translateY = shakeY + gimbalDriftY * 0.5;
        rotateZDeg = shakeRot;
        break;
      }

      case 'panic-shake': {
        // Rapid nervous micro-tremor + gradual zoom-in tension
        const p = computeSealedMoveProgress(
          localFrame,
          totalFrames,
          DOLLY_PUSH_BEZIER
        );
        originXPct = 50 + lateralBias * 1.5;
        originYPct = 39;

        targetScale = interpolate(p, [0, 1], [1.08, 1.19]);
        translateX =
          Math.sin(localFrame * 2.15 + phase) * 4.6 +
          Math.cos(localFrame * 3.45 + phase * 1.3) * 2.3;
        translateY =
          Math.cos(localFrame * 2.55 + phase) * 4.1 +
          Math.sin(localFrame * 3.85 + phase * 0.8) * 2.0 -
          p * 10;
        rotateZDeg =
          lateralBias * 1.45 + Math.sin(localFrame * 1.9 + phase) * 0.65;
        vignetteEdgeAlpha = 0.48;
        break;
      }

      case 'whip-pan': {
        // Shot-Director Urgency / Chase:
        // Brisk horizontal pan with bouncy spring settle
        const whipSpring = spring({
          frame: localFrame,
          fps,
          config: {
            damping: 10.5,
            stiffness: 235,
            mass: 0.58,
          },
        });

        originXPct = 50;
        originYPct = 42;
        targetScale = 1.145;

        const whipOffsetX = (1 - whipSpring) * -lateralBias * 116;
        const whipBankDeg = (1 - whipSpring) * -lateralBias * 2.3;

        translateX = whipOffsetX + gimbalDriftX * 0.85;
        translateY =
          Math.sin(localFrame / 7 + phase) * 3.2 + gimbalDriftY * 0.7;
        rotateZDeg = whipBankDeg;
        rotateYDeg = (1 - whipSpring) * lateralBias * 1.6;
        break;
      }

      case 'dramatic-zoom': {
        // Shot-Director Suspense / Betrayal:
        // Smooth dolly zoom + subtle 2-deg Dutch horizon tilt + subtle vignette pulse
        const p = computeSealedMoveProgress(
          localFrame,
          totalFrames,
          DOLLY_PUSH_BEZIER
        );
        originXPct = 50 + lateralBias * 2.2;
        originYPct = 37.5;

        targetScale = interpolate(p, [0, 1], [1.07, 1.2]);
        translateX =
          interpolate(p, [0, 1], [-lateralBias * 6, lateralBias * 10]) +
          gimbalDriftX * 0.65;
        translateY = interpolate(p, [0, 1], [14, -22]) + gimbalDriftY * 0.65;
        rotateZDeg = interpolate(p, [0, 1], [0.4, 2.2]) * lateralBias;
        rotateXDeg = interpolate(p, [0, 1], [0.35, 0.05]);

        // Subtle suspense vignette pulse
        vignetteEdgeAlpha =
          0.42 + 0.2 * (0.5 + 0.5 * Math.sin(localFrame / 5.5));
        break;
      }
    }
  } else {
    // Legacy smooth fallback to `scene.motion`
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

      case 'pan-up': {
        const p = computeSealedMoveProgress(
          localFrame,
          totalFrames,
          LATERAL_TRUCK_BEZIER
        );
        originXPct = 50;
        originYPct = 44;
        targetScale = interpolate(p, [0, 1], [1.13, 1.17]);
        translateX = gimbalDriftX * 0.8;
        translateY = interpolate(p, [0, 1], [48, -48]) + gimbalDriftY * 0.7;
        rotateXDeg = interpolate(p, [0, 1], [0.6, -0.4]);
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
  }

  const safeMinScale = computeSafeMinScale({
    tx: translateX,
    ty: translateY,
    originXPct,
    originYPct,
    rotZDeg: rotateZDeg,
    rotXDeg: rotateXDeg,
    rotYDeg: rotateYDeg,
  });

  const baseMotionScale = allowPopUnderOne
    ? Math.max(0.96, targetScale + transitionScaleSettle)
    : Math.max(
        Math.min(1.24, Math.max(1.07, targetScale + transitionScaleSettle)),
        safeMinScale
      );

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

  const fgParallaxX = translateX * 1.55 + gimbalDriftX * 1.3;
  const fgParallaxY = translateY * 1.45 + gimbalDriftY * 1.3;
  const fgScale = Math.max(1.14, 1 + Math.max(0.06, baseMotionScale - 1) * 1.4);
  const fgTransform = `translate3d(${fgParallaxX.toFixed(
    2
  )}px, ${fgParallaxY.toFixed(2)}px, 0) scale(${fgScale.toFixed(4)})`;

  const keyLightX = lateralBias > 0 ? 24 : 76;

  return (
    <AbsoluteFill
      style={{
        opacity,
        overflow: 'hidden',
        backgroundColor: '#0c0f17',
      }}
    >
      {/* Ambient Bleed-Guard Backdrop (prevents black borders during bouncy-talk 0.94 pop-in or heavy shake) */}
      {imageSrc && allowPopUnderOne ? (
        <AbsoluteFill
          style={{
            transform: 'scale(1.16)',
            filter: 'blur(24px) brightness(0.62)',
          }}
        >
          <Img
            src={staticFile(imageSrc)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        </AbsoluteFill>
      ) : null}

      {/* Midground 9:16 Vertical Subject Plate */}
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

      {/* 6-Frame Warm/White SFX / Slam Impact Flash Overlay */}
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

      {/* Subtle Cinematic Dark Edge Vignette (with dramatic-zoom pulse support) */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 50% 42%, rgba(0, 0, 0, 0) 52%, rgba(0, 0, 0, ${vignetteEdgeAlpha.toFixed(
            3
          )}) 100%), linear-gradient(180deg, rgba(0, 0, 0, 0.14) 0%, rgba(0, 0, 0, 0) 18%, rgba(0, 0, 0, 0) 60%, rgba(0, 0, 0, 0.48) 100%)`,
          pointerEvents: 'none',
        }}
      />

      {/* Procedural 2D Comic Vector Effects Overlay (strictly inside Shorts safe zone) */}
      <VectorEffectsOverlay
        vectorEffect={scene.vectorEffect}
        sfx={scene.sfx}
        sceneIndex={scene.index}
      />
    </AbsoluteFill>
  );
};
