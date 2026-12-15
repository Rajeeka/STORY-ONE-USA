import React from 'react';
import {
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {CaptionCue} from '../types';

interface CaptionsOverlayProps {
  captions: CaptionCue[];
}

export const CaptionsOverlay: React.FC<CaptionsOverlayProps> = ({captions}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();

  const activeCue = captions.find(
    (cue) => frame >= cue.startFrame && frame < cue.endFrame
  );

  if (!activeCue || !activeCue.text.trim()) {
    return null;
  }

  const cueFrame = frame - activeCue.startFrame;
  const remainingFrames = activeCue.endFrame - frame;

  const popProgress = spring({
    frame: cueFrame,
    fps,
    config: {
      damping: 17,
      stiffness: 250,
      mass: 0.65,
    },
  });

  const scale = interpolate(popProgress, [0, 1], [0.92, 1]);
  const translateY = interpolate(popProgress, [0, 1], [12, 0]);

  const fadeIn = interpolate(cueFrame, [0, 3], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const fadeOut = interpolate(remainingFrames, [0, 3], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const opacity = Math.min(fadeIn, fadeOut);

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        // Shorts / Reels safe zone (~24% from bottom clears descriptions, channel bar & audio ticker)
        bottom: '24%',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        pointerEvents: 'none',
        zIndex: 30,
      }}
    >
      <div
        style={{
          opacity,
          transform: `translate3d(0, ${translateY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`,
          transformOrigin: 'center bottom',
          backgroundColor: 'rgba(10, 12, 18, 0.88)',
          borderRadius: 24,
          padding: '18px 32px',
          border: '1.5px solid rgba(255, 255, 255, 0.16)',
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.62)',
          width: 'fit-content',
          maxWidth: '85%',
          boxSizing: 'border-box',
        }}
      >
        <p
          style={{
            margin: 0,
            color: '#FFFFFF',
            fontFamily:
              "'Inter', 'DejaVu Sans', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
            fontSize: 44,
            fontWeight: 800,
            lineHeight: 1.25,
            letterSpacing: '-0.01em',
            textAlign: 'center',
            textShadow: '0 2px 10px rgba(0, 0, 0, 0.72)',
            wordBreak: 'break-word',
          }}
        >
          {activeCue.text}
        </p>
      </div>
    </div>
  );
};
