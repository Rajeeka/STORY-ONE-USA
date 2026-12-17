---
name: watch-reference
description: Watches reference short-form videos frame by frame using FFmpeg extraction and visual inspection to capture pacing, hook structure, caption styling, and transitions.
---
# Watch Reference Video Skill

When the user provides a reference YouTube Short URL or local `.mp4` video to study or replicate:
1. Run `python scripts/analyze-reference.py "<url-or-input.mp4>"` (or extract dense 2 fps study frames on a local clip into gitignored `.build/ref-frames/frame_%03d.jpg` via `ffmpeg -i <input.mp4> -vf "fps=2,scale='min(540,iw)':-2" .build/ref-frames/frame_%03d.jpg`).
2. Visually inspect `.build/ref-analysis/<id>/storyboard.jpg`, the per-shot keyframes, and any extracted transcript cues chronologically to document:
   - **0–3s Visual Hook:** Frame `0` poster composition, whip-zoom / impact opener, and focal anchor placement.
   - **Caption Choreography:** Word-by-word highlight color (`#FFD60A` active pop), 3–4 word chunking, stroke weight, and vertical 9:16 safe-zone margins.
   - **Cut Rhythm & Audio Mix:** Cuts per minute, shot-size contrast across cuts, speech-to-pause density, SFX hit timing, and integrated LUFS loudness.
3. Clean up temporary extracted frames under `.build/ref-frames/` or `.build/ref-analysis/` after completing the study so the repository stays clean.
