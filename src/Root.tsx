import React from 'react';
import {Composition} from 'remotion';
import {EpisodeComposition} from './EpisodeComposition';
import {DEFAULT_EPISODE_PROPS, type EpisodeInputProps} from './types';
import {normalizeEpisodeInputProps} from './utils/sceneAssets';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="EpisodeVideo"
      component={EpisodeComposition as unknown as React.FC<Record<string, unknown>>}
      defaultProps={DEFAULT_EPISODE_PROPS as unknown as Record<string, unknown>}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={DEFAULT_EPISODE_PROPS.totalDurationFrames}
      calculateMetadata={({props}) => {
        const typed = normalizeEpisodeInputProps(
          props as unknown as EpisodeInputProps
        );
        return {
          fps: typed.fps || 30,
          width: typed.width || 1080,
          height: typed.height || 1920,
          durationInFrames: Math.max(30, typed.totalDurationFrames || 90),
          props: typed as unknown as Record<string, unknown>,
        };
      }}
    />
  );
};
