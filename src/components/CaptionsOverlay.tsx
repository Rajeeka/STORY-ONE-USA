import React, {useMemo} from 'react';
import {
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {PreparedScene} from '../types';

export interface TimedWord {
  word: string;
  startFrame: number;
  endFrame: number;
}

export interface WordChunk {
  id: string;
  words: TimedWord[];
  startFrame: number;
  endFrame: number;
}

interface CaptionsOverlayProps {
  scenes: PreparedScene[];
}

// YouTube Shorts 1080x1920 Safe Zone Bounds:
// - Bottom 22% UI (channel handle, title, audio ticker) occupies bottom 422.4px -> keep bottom >= 452px
// - Right-side engagement icon column (Like/Dislike/Comment/Share/Remix) occupies rightmost ~156px -> keep right >= 164px
const SAFE_BOTTOM_PX = 452;
const SAFE_LEFT_PX = 148;
const SAFE_RIGHT_PX = 164;

/**
 * Splits a list of words into punchy 3-to-4-word viral USA Shorts chunks
 * without leaving awkward 1-word orphans.
 */
function groupIntoShortChunks(words: string[]): string[][] {
  const chunks: string[][] = [];
  let idx = 0;

  while (idx < words.length) {
    const remaining = words.length - idx;
    let take = 4;

    if (remaining <= 4) {
      take = remaining;
    } else if (remaining === 5 || remaining === 6) {
      take = 3;
    } else {
      const thirdWord = words[idx + 2] ?? '';
      const fourWordChars =
        words[idx].length +
        words[idx + 1].length +
        thirdWord.length +
        (words[idx + 3]?.length ?? 0) +
        3;

      if (/[.?!,:;—]$/.test(thirdWord) || fourWordChars > 24) {
        take = 3;
      }
    }

    chunks.push(words.slice(idx, idx + take));
    idx += take;
  }

  return chunks;
}

/**
 * Builds 3-to-4-word chunks with individual word start/end frames timed
 * proportionally across each scene's spoken frames.
 */
function buildEpisodeWordChunks(scenes: PreparedScene[]): WordChunk[] {
  const allChunks: WordChunk[] = [];

  for (const scene of scenes) {
    const rawText = (scene.narration || '').replace(/\s+/g, ' ').trim();
    if (!rawText) {
      continue;
    }

    const words = rawText.split(' ').filter(Boolean);
    if (words.length === 0) {
      continue;
    }

    const windowStart =
      scene.narrationDurationFrames > 0
        ? scene.narrationStartFrame
        : scene.startFrame;
    const windowDuration = Math.max(
      words.length,
      scene.narrationDurationFrames > 0
        ? scene.narrationDurationFrames
        : scene.visualDurationFrames
    );

    // Weight each word proportionally by character count + punctuation pause weight
    const weights = words.map((word) => {
      const cleanLen = word.replace(/[^a-zA-Z0-9]/g, '').length;
      const pauseBonus = /[.?!,:;—]$/.test(word) ? 2.0 : 0;
      return Math.max(2, cleanLen) + pauseBonus;
    });
    const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

    let cumulativeWeight = 0;
    const timedWords: TimedWord[] = [];
    let prevEnd = windowStart;

    for (let i = 0; i < words.length; i++) {
      const startFrame = prevEnd;
      cumulativeWeight += weights[i];
      const idealEnd =
        i === words.length - 1
          ? windowStart + windowDuration
          : windowStart +
            Math.round((cumulativeWeight / totalWeight) * windowDuration);
      const maxAllowedEnd =
        windowStart + windowDuration - (words.length - 1 - i);
      const endFrame = Math.max(
        startFrame + 1,
        Math.min(maxAllowedEnd, idealEnd)
      );

      timedWords.push({
        word: words[i],
        startFrame,
        endFrame,
      });
      prevEnd = endFrame;
    }

    const wordGroups = groupIntoShortChunks(words);
    let wordCursor = 0;

    wordGroups.forEach((group, groupIdx) => {
      const slice = timedWords.slice(wordCursor, wordCursor + group.length);
      wordCursor += group.length;
      if (slice.length === 0) {
        return;
      }

      allChunks.push({
        id: `${scene.id}-chunk-${groupIdx}`,
        words: slice,
        startFrame: slice[0].startFrame,
        endFrame: slice[slice.length - 1].endFrame,
      });
    });
  }

  return allChunks;
}

export const CaptionsOverlay: React.FC<CaptionsOverlayProps> = ({scenes}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();

  const chunks = useMemo(() => buildEpisodeWordChunks(scenes), [scenes]);

  const activeChunk = chunks.find(
    (chunk) => frame >= chunk.startFrame && frame < chunk.endFrame
  );

  if (!activeChunk) {
    return null;
  }

  const chunkElapsed = frame - activeChunk.startFrame;
  const chunkEntrance = spring({
    frame: chunkElapsed,
    fps,
    config: {
      damping: 16,
      stiffness: 290,
      mass: 0.55,
    },
  });
  const chunkScale = interpolate(chunkEntrance, [0, 1], [0.94, 1.0]);
  const chunkTranslateY = interpolate(chunkEntrance, [0, 1], [8, 0]);

  return (
    <div
      style={{
        position: 'absolute',
        left: SAFE_LEFT_PX,
        right: SAFE_RIGHT_PX,
        bottom: SAFE_BOTTOM_PX,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        pointerEvents: 'none',
        zIndex: 120,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'baseline',
          columnGap: 24,
          rowGap: 12,
          maxWidth: '100%',
          transform: `translate3d(0, ${chunkTranslateY.toFixed(
            2
          )}px, 0) scale(${chunkScale.toFixed(4)})`,
          transformOrigin: 'center center',
        }}
      >
        {activeChunk.words.map((item, idx) => {
          const isActive = frame >= item.startFrame && frame < item.endFrame;
          const wordElapsed = Math.max(0, frame - item.startFrame);

          const wordPop = isActive
            ? spring({
                frame: wordElapsed,
                fps,
                config: {
                  damping: 12,
                  stiffness: 340,
                  mass: 0.48,
                },
              })
            : 0;

          const wordScale = isActive
            ? interpolate(wordPop, [0, 1], [1.0, 1.12])
            : 1.0;
          const wordLiftY = isActive
            ? interpolate(wordPop, [0, 1], [0, -3])
            : 0;

          return (
            <span
              key={`${activeChunk.id}-w-${idx}`}
              style={{
                display: 'inline-block',
                color: isActive ? '#FFD60A' : '#FFFFFF',
                fontFamily:
                  "'Montserrat', 'Inter', 'Arial Black', 'DejaVu Sans', 'Segoe UI', system-ui, sans-serif",
                fontSize: 58,
                fontWeight: 900,
                lineHeight: 1.2,
                letterSpacing: '-0.02em',
                WebkitTextStroke: '10px #000000',
                paintOrder: 'stroke fill',
                textShadow:
                  '0 4px 12px rgba(0, 0, 0, 0.95), 0 2px 4px rgba(0, 0, 0, 0.98)',
                transform: `translate3d(0, ${wordLiftY.toFixed(
                  2
                )}px, 0) scale(${wordScale.toFixed(4)})`,
                transformOrigin: 'center bottom',
                willChange: 'transform',
              }}
            >
              {item.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};
