---
name: shot-director
description: Applies purposeful cinematography and 2.5D Remotion camera language (push-ins, Dutch tilts, macro shots, whip zooms, beat cuts, and anti-monotony choreography) instead of random zooms.
---
# Shot Director Skill (2.5D Remotion Choreography)

An adjective makes the renderer guess; a sealed camera instruction tells it where the viewer stands, how the frame moves, where it settles, and what never changes.

> **Scope Guard:** Direct every scene strictly through our **2.5D Remotion camera engine** (`src/components/SceneVisual.tsx`, `src/components/WhipPanTransitionOverlay.tsx`, `src/components/VectorEffectsOverlay.tsx`, and Flow `.mp4`/`.png` hybrid plates). Do **not** add Three.js or WebGL 3D rendering.

## 1. Intentional Framing Rules Mapped to Remotion 2.5D Presets

Never apply unmotivated or repetitive zooms across consecutive scenes. Choose every shot's `cameraAngle`, `animPreset`, `motion`, `sfx`, and `vectorEffect` from what the viewer must feel or learn on that beat:

| Intentional Framing Rule | Story Purpose / Emotion | `cameraAngle` (`episode.json`) | `animPreset` + `motion` | 2.5D Remotion Mechanics (`SceneVisual.tsx`) | Recommended `sfx` + `vectorEffect` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Push-In** *(Dolly-in)* | Realization, rising pressure, confession, inner decision | `"OVER-THE-SHOULDER SHOT"` or `"DYNAMIC MEDIUM SHOT"` | `animPreset: "dramatic-zoom"`<br>`motion: "zoom-in"` | Accelerating cubic-bezier push (`1.00x -> 1.16x`, `Easing.bezier(0.42, 0, 0.78, 1)`), upper-third eye-line anchor (`originY: 38.5%`), upward `-14px` creep, level horizon (`±0.22°`), pulsing edge vignette. | `sfx: "clock-tick"` or `"none"`<br>`vectorEffect: "sweat-drops"` or `"none"` |
| **2. Pull-Out Reveal** | Isolation, aftermath, exposing wider chaos around subject | `"WIDE CHAOS SHOT"` or `"DYNAMIC MEDIUM SHOT"` | `animPreset: "dramatic-zoom"`<br>`motion: "zoom-out"` | Smooth decelerating pull-back (`1.15x -> 1.01x`), centered subject hold (`originY: 41%`), `-10px -> 0px` vertical settle. | `sfx: "cash"` or `"clock-tick"`<br>`vectorEffect: "money-burst"` or `"none"` |
| **3. Dutch Tilt** | Psychological unease, betrayal, argument, cognitive dissonance | `"DUTCH TILT ANGLE"` | `animPreset: "dramatic-zoom"`, `"panic-shake"`, or `"impact-slam"` | Held `2.4°–2.7°` canted horizon (`rotateZDeg` biased across cuts — tilts once and holds, never a spinning barrel roll), protected by `computeSafeMinScale()` + blurred bleed-guard plate so zero black corners appear. **Cap at 2–3 peak conflict beats per episode.** | `sfx: "vine-boom"` or `"clock-tick"`<br>`vectorEffect: "anger-vein"` or `"shock-marks"` |
| **4. Macro / Extreme Close-Up** | Visceral micro-reaction, single prop trigger, sensory clue | `"MACRO DETAIL SHOT"` or `"EXTREME CLOSE-UP"` | `animPreset: "panic-shake"`, `"dramatic-zoom"`, or `"impact-slam"` | Tight upper-third focal origin (`originY <= 36.0%` on Macro, `<= 36.5%` on ECU) + proximity magnification (`+5.5%` Macro / `+3.5%` ECU) + focused edge vignette isolating eyes, hands, phone screen, clock, or cup splash. Keep `flowImagePrompt` uncluttered around one hero detail. | `sfx: "pop"` or `"vine-boom"`<br>`vectorEffect: "shock-marks"` or `"sweat-drops"` |
| **5. Whip Zoom & Impact Slam** | `0–3s` hook opener, twist reveal, sudden punchline | `"WHIP ZOOM"` / `"WHIP ZOOM EXTREME CLOSE-UP"` or `"LOW-ANGLE HERO SHOT"` | `animPreset: "impact-slam"`<br>`motion: "zoom-in"` (whip-zoom in) or `"pan-left"` (slam drop) | **Whip-Zoom In (`WHIP ZOOM` + `zoom-in`):** 7-frame high-stiffness spring crash-zoom into subject (`1.00x -> 1.16x`, `stiffness: 380`).<br>**Impact Slam:** 8-frame spring slam (`1.18x -> 1.02x`) + decaying micro-shake + 5-frame radial flash. | `sfx: "vine-boom"`<br>`vectorEffect: "shock-marks"` or `"anger-vein"` |
| **6. Whip-Pan & Beat Cuts** | Rapid spatial shift, speaker-to-reaction snap, action follow | `"WIDE CHAOS SHOT"` or `"LOW-ANGLE HERO SHOT"` | `animPreset: "whip-pan"`<br>`motion: "pan-left"` or `"pan-right"` | `-5% -> +5%` (`±54px`) horizontal sweep at `1.12x` scale + `1.1°` counter-bank roll, paired with the 6-frame (`0.20s`) `WhipPanTransitionOverlay` directional swipe & 1D horizontal SVG blur (`stdDeviation="14 0"`). | `sfx: "whoosh"`<br>`vectorEffect: "speed-lines"` |
| **7. Dialogue / Pre-Climax Hold** | Setup clarity, comedic breath, held stillness before reveal | `"DYNAMIC MEDIUM SHOT"` or `"LOW-ANGLE HERO SHOT"` | `animPreset: "bouncy-talk"`<br>`motion: "pan-right"` or `"zoom-out"` | Controlled alive stillness (`1.04x–1.09x` subtle breathing bob, `±0.75°` sway). Place **one calmer held beat immediately before the biggest climax turn** so the ensuing impact lands harder. | `sfx: "pop"` or `"none"`<br>`vectorEffect: "none"` |

## 2. Six-Part Sealed Move Spec & Look-Alike Disambiguation

When writing `flowImagePrompt`, `flowVideoMotionPrompt`, or reviewing a shot list (see `references/moves.md`, `references/cheat-sheets.md`, `references/instructions.md`, and `references/review.md`), seal every shot with 6 elements:
1. **Move name & framing** (`MACRO DETAIL SHOT`, `DUTCH TILT ANGLE`, `WHIP ZOOM`, etc.)
2. **Direction** (inward push, outward pull, left-to-right, right-to-left)
3. **Speed & curve** (accelerating cubic-bezier push, 7-frame spring crash-zoom, 6-frame whip cut, or calm rhythmic hold)
4. **Focal anchor / object** (character eyes, trembling hands, hero prop in upper-middle safe zone)
5. **Start -> end state** (`1.00x -> 1.16x` medium-to-close, `-54px -> +54px` lateral sweep)
6. **Holds / invariants** (`characterAnchor` repeated verbatim, horizon held level unless `DUTCH TILT ANGLE`, no text/letters inside artwork)

**Avoid look-alike traps:**
- **Push-In vs Whip Zoom vs Random Slideshow Zoom:** A Push-In (`dramatic-zoom` + `zoom-in`) accelerates smoothly as inner tension builds; a Whip Zoom (`WHIP ZOOM` + `impact-slam`) snaps in ~7 frames (`0.23s`) on a sudden shock and holds; never put slow linear zooms on every scene.
- **Dutch Tilt vs Barrel Roll:** A Dutch Tilt cants the horizon once (`2.4°–2.7°`) and holds it for psychological wrongness; never spin continuously.
- **One Main Move Per Shot:** Never stack competing directions in a 2-second Short scene—use a 6-frame beat cut instead.

## 3. Beat Cuts, Sequence Rhythm & Anti-Monotony Guardrails

1. **Frame `0` Poster Rule:** Frame `0` is the YouTube Shorts thumbnail/cover preview. Open immediately on a clear, high-contrast subject frame (`introVeilOpacity` lifts `0.12 -> 0` in 6 frames — **never** solid black on Frame `0`), with Scene 1 defaulting to a high-energy hook (`impact-slam` or `panic-shake` on an `EXTREME CLOSE-UP` / `WHIP ZOOM`).
2. **WordBoundary-Locked Beat Cuts:**
   - Every cut is locked to `edge-tts` millisecond `WordBoundary` speech bounds (`4`-frame `0.13s` lead-in before first word; genuine trailing MP3 encoder silence deducted automatically so beat cuts fire right after the final spoken syllable without ever clipping phonemes).
   - Inter-scene handovers use the `6`-frame (`0.20s` at 30fps) `WhipPanTransitionOverlay` directional blur swipe (`transitionFrames: 6`), alternating `+1` / `-1` direction across cuts unless guided by explicit `pan-left` / `pan-right`.
3. **Anti-Monotony & Rhythm Curve:**
   - Never run two `dramatic-zoom` push-ins or two `impact-slam` whip-zooms back-to-back without a contrasting lateral move (`whip-pan`), urgent jitter (`panic-shake`), or rhythmic dialogue hold (`bouncy-talk`) in between.
   - Contrast shot scale across cuts (`WIDE CHAOS SHOT` -> `MACRO DETAIL SHOT` / `EXTREME CLOSE-UP`) so every cut registers instantly on mobile screens, shorten beat durations approaching the climax, and place one held `bouncy-talk` beat right before the climax turn.
4. **Preserve Character & Flow Hybrid Asset Continuity:**
   - Repeat `characterAnchor` verbatim inside every scene's `flowImagePrompt`.
   - Respect strict Flow hybrid playback priority: `<NN>.mp4` (`OffthreadVideo`) > `<NN>.png` (`Img`) > procedural `StickmanRig` fallback.

## 4. YouTube Shorts `1080x1920` (9:16) Safe-Zone Geometry

- **Bottom UI Exclusion (`y >= 1468`, bottom `452px`):** Reserved for word-by-word `#FFD60A` pop captions and YouTube Shorts bottom 22% UI (channel handle, title, audio ticker). Frame primary character faces and macro props in the upper-middle active zone (`y: 220..1240`).
- **Right Icon Rail Exclusion (`x >= 916`, right `164px`) & Left Margin (`x <= 148`):** Keep key expressions, hands, props, and vector reaction overlays (`sweat-drops`, `anger-vein`, `shock-marks`, `heart-break`) strictly inside `x: 148..895`.
- **Zero Edge-Bleed Invariant:** Every Z-rotation (Dutch tilt) and lateral whip translation must satisfy `computeSafeMinScale()` (or activate the blurred ambient bleed-guard plate on `1.00x–1.03x` `.png` frames) so black triangles never appear at frame corners.
