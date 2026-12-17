import React, {useMemo} from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import {CaptionsOverlay} from './components/CaptionsOverlay';
import {SceneVisual} from './components/SceneVisual';
import {
  WHIP_TRANSITION_FRAMES,
  WhipPanTransitionOverlay,
  resolveCutWhipDirection,
} from './components/WhipPanTransitionOverlay';
import type {EpisodeInputProps} from './types';
import {normalizeEpisodeInputProps} from './utils/sceneAssets';

export const EpisodeComposition: React.FC<EpisodeInputProps> = (rawProps) => {
  const frame = useCurrentFrame();
  const normalized = useMemo(
    () => normalizeEpisodeInputProps(rawProps),
    [rawProps]
  );

  const {
    episodeId,
    visualStyle,
    narratorGender,
    characterAnchor,
    secondaryCharacterAnchor,
    totalDurationFrames,
    bgmPath,
    bgmVolume,
    scenes,
  } = normalized;

  if (!scenes || scenes.length === 0) {
    return (
      <AbsoluteFill
        style={{
          backgroundColor: '#0b0e14',
          justifyContent: 'center',
          alignItems: 'center',
          color: '#ffffff',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{textAlign: 'center'}}>
          <h1 style={{fontSize: 48, marginBottom: 12}}>
            Story One USA Renderer ({episodeId})
          </h1>
          <p style={{fontSize: 24, opacity: 0.75}}>
            Run <code>node scripts/build-batch.mjs</code> to build ready episodes.
          </p>
        </div>
      </AbsoluteFill>
    );
  }

  // Shot-Director Rule ("Frame 0 is the poster"): open on a composed, visible frame
  // (never solid black on frame 0), with a smooth cubic-bezier curtain fade-out at the end.
  const introVeilOpacity = interpolate(frame, [0, 6], [0.12, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.25, 0.1, 0.25, 1.0),
  });
  const outroBlackOpacity = interpolate(
    frame,
    [
      Math.max(0, totalDurationFrames - 18),
      Math.max(1, totalDurationFrames - 1),
    ],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.42, 0.0, 0.68, 1.0),
    }
  );
  const bookendFadeOpacity = Math.max(introVeilOpacity, outroBlackOpacity);

  const safeBgmVolume = typeof bgmVolume === 'number' ? bgmVolume : 0.12;

  return (
    <AbsoluteFill style={{backgroundColor: '#000000'}}>
      {/* 1. Overlapping Visual Scenes with Fast Viral 2.5D Kinetic Camera Choreography */}
      {scenes.map((scene, idx) => {
        const nextScene = idx < scenes.length - 1 ? scenes[idx + 1] : undefined;
        const incomingWhipDirection =
          idx > 0 ? resolveCutWhipDirection(scene, idx) : 1;
        const outgoingWhipDirection = nextScene
          ? resolveCutWhipDirection(nextScene, idx + 1)
          : 1;
        const outgoingWhipFrames = nextScene
          ? Math.min(
              WHIP_TRANSITION_FRAMES,
              Math.max(0, nextScene.fadeInFrames)
            )
          : 0;

        return (
          <Sequence
            key={scene.id}
            from={scene.startFrame}
            durationInFrames={scene.visualDurationFrames}
            layout="none"
          >
            <SceneVisual
              scene={scene}
              episodeId={episodeId}
              incomingWhipDirection={incomingWhipDirection}
              outgoingWhipDirection={outgoingWhipDirection}
              outgoingFadeFrames={outgoingWhipFrames}
              episodeVisualStyle={visualStyle}
              episodeNarratorGender={narratorGender}
              episodeCharacterAnchor={characterAnchor}
              episodeSecondaryCharacterAnchor={secondaryCharacterAnchor}
            />
          </Sequence>
        );
      })}

      {/* 2. Fast 6-Frame Whip-Pan Directional Swipe + Horizontal Motion-Blur Streak Overlays */}
      <WhipPanTransitionOverlay scenes={scenes} />

      {/* 3. Viral USA Shorts Word-by-Word Pop Captions (strictly inside Shorts safe zone: bottom >= 452px, clear of right icon rail) */}
      <CaptionsOverlay scenes={scenes} />

      {/* 4. Intro / Outro Cinema Bookend Fade */}
      {bookendFadeOpacity > 0.001 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#000000',
            opacity: bookendFadeOpacity,
            pointerEvents: 'none',
            zIndex: 150,
          }}
        />
      )}

      {/* 5. Background Music Ducked Under Active Voice (~9.4% during speech, 12% on gaps) with Smooth Fades */}
      {bgmPath && (
        <Audio
          src={staticFile(bgmPath)}
          loop
          volume={(f) => {
            const fadeIn = interpolate(f, [0, 18], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            });
            const fadeOut = interpolate(
              f,
              [
                Math.max(0, totalDurationFrames - 28),
                Math.max(1, totalDurationFrames - 1),
              ],
              [1, 0],
              {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              }
            );
            let speechDuck = 1.0;
            for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
              const sc = scenes[sIdx];
              if (!sc.narrationPath || sc.narrationDurationFrames <= 0) {
                continue;
              }
              const spStart = sc.narrationStartFrame;
              const spEnd = spStart + sc.narrationDurationFrames;
              if (f >= spStart - 4 && f <= spEnd + 4) {
                const attack = interpolate(f, [spStart - 4, spStart + 2], [1, 0.78], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                });
                const release = interpolate(f, [spEnd - 2, spEnd + 4], [0.78, 1], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                });
                speechDuck = Math.min(speechDuck, Math.max(attack, release));
              }
            }
            return safeBgmVolume * speechDuck * fadeIn * fadeOut;
          }}
        />
      )}

      {/* 6. Per-Scene Narration (100% Volume) & Scene-Start SFX */}
      {scenes.map((scene) => (
        <React.Fragment key={`${scene.id}-audio`}>
          {scene.narrationPath && scene.narrationDurationFrames > 0 && (
            <Sequence
              from={scene.narrationStartFrame}
              durationInFrames={scene.narrationDurationFrames}
              layout="none"
            >
              <Audio src={staticFile(scene.narrationPath)} volume={1} />
            </Sequence>
          )}

          {scene.sfxPath && (
            <Sequence
              from={scene.startFrame}
              durationInFrames={Math.max(
                45,
                Math.min(90, scene.visualDurationFrames)
              )}
              layout="none"
            >
              <Audio
                src={staticFile(scene.sfxPath)}
                volume={(localSfxFrame) => {
                  const hasSpeech =
                    Boolean(scene.narrationPath) &&
                    scene.narrationDurationFrames > 0;
                  if (!hasSpeech) {
                    return scene.sfxVolume;
                  }
                  // Full transient punch on the visual cut (frames 0..4), then gentle 0.72x tail ducking
                  // once spoken narration begins so long-tail SFX (vine-boom, cash) never mask speech.
                  const speechOffset = Math.max(
                    0,
                    scene.narrationStartFrame - scene.startFrame
                  );
                  const tailDuck = interpolate(
                    localSfxFrame,
                    [speechOffset, speechOffset + 6],
                    [1.0, 0.72],
                    {
                      extrapolateLeft: 'clamp',
                      extrapolateRight: 'clamp',
                    }
                  );
                  return scene.sfxVolume * tailDuck;
                }}
              />
            </Sequence>
          )}
        </React.Fragment>
      ))}
    </AbsoluteFill>
  );
};
