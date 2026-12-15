import React from 'react';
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
import type {EpisodeInputProps} from './types';

export const EpisodeComposition: React.FC<EpisodeInputProps> = ({
  episodeId,
  visualStyle,
  narratorGender,
  characterAnchor,
  secondaryCharacterAnchor,
  totalDurationFrames,
  bgmPath,
  bgmVolume,
  scenes,
}) => {
  const frame = useCurrentFrame();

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
  const introVeilOpacity = interpolate(frame, [0, 8], [0.14, 0], {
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
      {/* 1. Overlapping Visual Scenes with Shot-Director 2.5D Camera & Optical Dissolves */}
      {scenes.map((scene, idx) => {
        const nextScene = idx < scenes.length - 1 ? scenes[idx + 1] : undefined;
        const prevScene = idx > 0 ? scenes[idx - 1] : undefined;
        return (
          <Sequence
            key={scene.id}
            from={scene.startFrame}
            durationInFrames={scene.visualDurationFrames}
            layout="none"
          >
            <SceneVisual
              scene={scene}
              outgoingFadeFrames={nextScene ? nextScene.fadeInFrames : 0}
              previousMotion={prevScene?.motion}
              episodeVisualStyle={visualStyle}
              episodeNarratorGender={narratorGender}
              episodeCharacterAnchor={characterAnchor}
              episodeSecondaryCharacterAnchor={secondaryCharacterAnchor}
            />
          </Sequence>
        );
      })}

      {/* 2. Viral USA Shorts Word-by-Word Pop Captions (strictly inside Shorts safe zone: bottom >= 452px, clear of right icon rail) */}
      <CaptionsOverlay scenes={scenes} />

      {/* 3. Intro / Outro Cinema Bookend Fade */}
      {bookendFadeOpacity > 0.001 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#000000',
            opacity: bookendFadeOpacity,
            pointerEvents: 'none',
            zIndex: 50,
          }}
        />
      )}

      {/* 4. Background Music Ducked to ~12% with Smooth Intro/Outro Fades */}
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
            return safeBgmVolume * fadeIn * fadeOut;
          }}
        />
      )}

      {/* 5. Per-Scene Narration (100% Volume) & Scene-Start SFX */}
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
              <Audio src={staticFile(scene.sfxPath)} volume={scene.sfxVolume} />
            </Sequence>
          )}
        </React.Fragment>
      ))}
    </AbsoluteFill>
  );
};
