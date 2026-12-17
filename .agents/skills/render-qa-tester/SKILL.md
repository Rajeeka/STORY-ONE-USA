---
name: render-qa-tester
description: Verifies Remotion compositions by inspecting key beat screenshots, auditing audio/caption WordBoundary sync, checking -14 LUFS +faststart MP4 mastering, and running syntax/type checks before finalizing.
---
# Render QA & Self-Testing Skill

Inspired by Anthropic's `webapp-testing` (*Reconnaissance-Then-Action* visual screenshot inspection before full execution) and `bradautomates/claude-video` (timestamped frame + transcript/audio sync evidence), run these **4 QA gates in order** before finalizing, committing, or pushing any Remotion camera, caption, audio, or script update.

> **Black-Box Helper Rule:** Run CLI QA helpers with `--help` first (`node scripts/qa-verify.mjs --help`, `python scripts/analyze-reference.py --help`) rather than guessing flags.

## Gate 1: Static Syntax & TypeScript Verification
Confirm zero syntax or type regressions across the batch pipeline and Remotion components:
```powershell
node --check scripts/build-batch.mjs
node --check scripts/qa-verify.mjs
npx tsc --noEmit
```

## Gate 2: Key Beat Screenshot Inspection (Pre-Full-Render Visual Reconnaissance)
Before committing to a full multi-episode render, render 4 diagnostic beat stills into gitignored `.build/qa-stills/` via `npx remotion still` (pass `--props=.build/<ep>.prepared-props.json` when inspecting a prepared episode payload) and **visually inspect each PNG** (using your image reader / `read_file`):

1. **Beat 0 — Poster / Cover Frame (`--frame=0`):**
   ```powershell
   npx remotion still src/index.ts EpisodeVideo .build/qa-stills/beat_00_poster.png --frame=0
   ```
   - **Check:** Frame `0` opens on a bright, high-contrast subject composition (never solid black; `introVeilOpacity <= 0.12`, mean luma `YAVG > 17.5`) with zero corner bleed.
2. **Beat 1 — Hook Whip-Zoom & First Spoken Word (`narrationStartFrame + 2`, ~`--frame=6` to `10`):**
   ```powershell
   npx remotion still src/index.ts EpisodeVideo .build/qa-stills/beat_01_hook.png --frame=8
   ```
   - **Check:** Active spoken word pops in `#FFD60A` yellow (`1.12x` spring scale, `10px` black stroke) while companion words in the 3–4 word chunk remain crisp `#FFFFFF`.
   - **Check:** Captions sit strictly inside the `1080x1920` YouTube Shorts safe zone (`bottom >= 452px`, `left >= 148px`, `right >= 164px`), clear of the bottom 22% Shorts metadata overlay and right-side engagement rail.
   - **Check:** Comic vector overlays (`shock-marks`, `sweat-drops`, `anger-vein`, `heart-break`) frame the character without blocking eyes or colliding with captions.
3. **Beat 2 — 6-Frame Whip-Pan Cut Seam & Dutch-Tilt Corner Guard (`scenes[1].startFrame + 2` or a `DUTCH TILT ANGLE` frame):**
   - **Check:** `WhipPanTransitionOverlay` directional blur streaks and `SceneVisual` `computeSafeMinScale()` / ambient bleed-guard plate produce **zero black border triangles**, even at `2.4°–2.7°` Dutch tilt + `±96px` whip offset.
4. **Beat 3 — Climax Macro / Flow Hybrid Asset Priority Frame:**
   - **Check:** Multi-word caption chunks wrap cleanly (`<= 2` lines) without overlapping props/chins, and Flow `<NN>.mp4` (`OffthreadVideo`) > `<NN>.png` (`Img`) take strict priority over procedural `StickmanRig` fallback.

## Gate 3: Audio, Caption & Millisecond `WordBoundary` Sync Audit
Run the automated schema and sync auditor:
```powershell
node scripts/qa-verify.mjs
```
Confirm all checks pass:
- **Episode Schema & Flow Hybrid Inventory:** All `episodes/*/episode.json` files parse cleanly with valid scene text/durations, `sfxVolume` / `bgmVolume` bounds, Flow `.mp4`/`.png` asset counts, and Shot-Director choreography notes (`<= 3` Dutch tilts, no unintended back-to-back zoom clones).
- **Millisecond `WordBoundary` Sync (`.build/*.words.json` & `.build/*.prepared-props.json`):**
  - `scripts/edge_tts_synth.py` explicitly requests `boundary="WordBoundary"`, producing strictly monotonic `startMs < endMs` timestamps (including compound/hyphenated/possessive word anchoring in `buildSceneWordTimings()`).
  - Every `WordTimingCue` maps to non-overlapping 30fps `[startFrame, endFrame)` windows, bridging `<= 5`-frame intra-phrase micro-breaths so active yellow word highlights step smoothly without 1-frame flicker.
- **Tight Beat-Cut Stride & Voice-Priority Mix Balance:**
  - Trailing MP3 encoder silence is deducted safely (100% of Scene `i` narration audio completes at or before Scene `i + 1` speech begins — zero clipped syllables).
  - Gain staging keeps speech dominant: voice `1.00` (`0 dB`), explicit SFX `0.38` (`-8.4 dB` transient on cut, ducking `0.72x` to `~ -11.3 dB` once speech enters), transition `whoosh` `0.24` (`-12.4 dB`), and voice-ducked BGM `~0.094` (`-20.5 dB`) during speech / `0.12` in gaps.

## Gate 4: Final MP4 Mastering Gate & Scratch Cleanup
Whenever an MP4 is rendered in `out/*.mp4`, audit the mastered container and extract post-render verification frames:
```powershell
node scripts/qa-verify.mjs --mp4 out/<ep>.mp4 --extract-beats
```
- **Container & Streams:** `1080x1920` @ `30fps`, `H.264` (`yuv420p`) + `AAC` (`192k`, `48000 Hz`, stereo), with A/V duration drift `<= 0.15s` and non-black Frame `0` poster (`YAVG >= 17.5`).
- **Broadcast Loudness & Fast-Start:** Two-pass linear EBU R128 loudness normalized to **`-14.0 ± 1.5 LUFS`** (`-1.0 dBTP` target, `<= -0.3 dBTP` ceiling) with **`-movflags +faststart`** (`moov` atom placed ahead of `mdat` for instant YouTube Shorts and Telegram streaming).
- **Cleanup:** Delete temporary `.build/qa-stills/` PNGs and scratch QA props after visual inspection so the workspace stays clean.
