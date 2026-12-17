import React, {useMemo} from 'react';
import {
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {CaptionCue, PreparedScene} from '../types';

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
function groupIntoShortChunks<T extends {word: string}>(items: T[]): T[][] {
  const chunks: T[][] = [];
  let idx = 0;

  while (idx < items.length) {
    const remaining = items.length - idx;
    let take = 4;

    if (remaining <= 4) {
      take = remaining;
    } else if (remaining === 5 || remaining === 6) {
      take = 3;
    } else {
      const thirdWord = items[idx + 2]?.word ?? '';
      const fourWordChars =
        items[idx].word.length +
        items[idx + 1].word.length +
        thirdWord.length +
        (items[idx + 3]?.word.length ?? 0) +
        3;

      if (/[.?!,:;—]$/.test(thirdWord) || fourWordChars > 24) {
        take = 3;
      }
    }

    chunks.push(items.slice(idx, idx + take));
    idx += take;
  }

  return chunks;
}

/**
 * Distributes words proportionally across a `[windowStart, windowStart + windowDuration]`
 * frame interval using character length + punctuation pause weights.
 */
function buildWeightedTimedWords(
  words: string[],
  windowStart: number,
  windowDuration: number
): TimedWord[] {
  if (words.length === 0) {
    return [];
  }
  const safeDuration = Math.max(words.length, windowDuration);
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
        ? windowStart + safeDuration
        : windowStart +
          Math.round((cumulativeWeight / totalWeight) * safeDuration);
    const maxAllowedEnd = windowStart + safeDuration - (words.length - 1 - i);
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

  return timedWords;
}

/**
 * Expands SRT/VTT phrase cues (`scene.captions`) into per-word `TimedWord[]`.
 */
function buildTimedWordsFromCaptionCues(cues: CaptionCue[]): TimedWord[] {
  const result: TimedWord[] = [];
  for (const cue of cues) {
    const cueWords = (cue.text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (cueWords.length === 0) {
      continue;
    }
    const span = Math.max(cueWords.length, cue.endFrame - cue.startFrame);
    result.push(...buildWeightedTimedWords(cueWords, cue.startFrame, span));
  }
  return result;
}

/**
 * Builds 3-to-4-word chunks with individual word start/end frames:
 *   1. Priority 1: `scene.wordTimings` from `edge-tts` millisecond `WordBoundary` JSON.
 *   2. Priority 2: `scene.captions` from parsed SRT subtitle boundaries.
 *   3. Priority 3: Character-weighted proportional fallback (for `gtts-cli` / previews).
 */
function buildEpisodeWordChunks(scenes: PreparedScene[]): WordChunk[] {
  const allChunks: WordChunk[] = [];

  for (const scene of scenes) {
    const maxSceneEnd =
      scene.narrationDurationFrames > 0
        ? scene.narrationStartFrame + scene.narrationDurationFrames + 2
        : scene.startFrame + scene.visualDurationFrames;

    let timedWords: TimedWord[] = [];

    if (Array.isArray(scene.wordTimings) && scene.wordTimings.length > 0) {
      timedWords = scene.wordTimings
        .filter((wt) => Boolean(wt && String(wt.word || '').trim()))
        .map((wt) => ({
          word: String(wt.word).trim(),
          startFrame: wt.startFrame,
          endFrame: Math.max(
            wt.startFrame + 1,
            Math.min(maxSceneEnd, wt.endFrame)
          ),
        }));
    } else if (Array.isArray(scene.captions) && scene.captions.length > 0) {
      timedWords = buildTimedWordsFromCaptionCues(scene.captions);
    } else {
      const rawText = (scene.narration || '').replace(/\s+/g, ' ').trim();
      const words = rawText ? rawText.split(' ').filter(Boolean) : [];
      if (words.length > 0) {
        const windowStart =
          scene.narrationDurationFrames > 0
            ? scene.narrationStartFrame
            : scene.startFrame;
        const windowDuration =
          scene.narrationDurationFrames > 0
            ? scene.narrationDurationFrames
            : scene.visualDurationFrames;
        timedWords = buildWeightedTimedWords(words, windowStart, windowDuration);
      }
    }

    if (timedWords.length === 0) {
      continue;
    }

    // Ensure monotonic non-overlapping active word intervals and bridge tiny
    // <= 5-frame (<=167ms) intra-phrase micro-breaths so word highlights step cleanly
    for (let i = 0; i < timedWords.length - 1; i++) {
      const curr = timedWords[i];
      const next = timedWords[i + 1];
      if (next.startFrame <= curr.startFrame) {
        next.startFrame = curr.startFrame + 1;
      }
      if (curr.endFrame > next.startFrame) {
        curr.endFrame = next.startFrame;
      } else if (next.startFrame - curr.endFrame <= 5) {
        curr.endFrame = next.startFrame;
      }
      next.endFrame = Math.max(next.startFrame + 1, next.endFrame);
    }

    const wordGroups = groupIntoShortChunks(timedWords);

    wordGroups.forEach((slice, groupIdx) => {
      if (slice.length === 0) {
        return;
      }
      const chunkStart = slice[0].startFrame;
      const lastWordEnd = slice[slice.length - 1].endFrame;
      const nextChunkStart =
        groupIdx < wordGroups.length - 1
          ? wordGroups[groupIdx + 1][0].startFrame
          : maxSceneEnd;
      // Keep the chunk readable across brief <= 4-frame pauses between chunks without overlapping next chunk
      const chunkEnd = Math.min(
        nextChunkStart,
        Math.max(chunkStart + 2, lastWordEnd + 2)
      );

      allChunks.push({
        id: `${scene.id}-chunk-${groupIdx}`,
        words: slice,
        startFrame: chunkStart,
        endFrame: chunkEnd,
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
