---
name: watch-reference
description: Watches reference short-form videos frame by frame using FFmpeg extraction and visual inspection to capture pacing, hook structure, caption styling, and transitions.
---
# Watch Reference Video Skill
When the user provides a reference `.mp4` video or asks to replicate a viral Short style:
1. Extract key frames at 2 fps into a temporary folder (e.g. `tmp/ref-frames/frame_%03d.png`) using `ffmpeg -i <input.mp4> -vf fps=2 tmp/ref-frames/frame_%03d.png`.
2. Inspect the extracted frames chronologically to document:
   - First 3-second visual hook composition and text placement.
   - Caption font weight, highlight colors, and vertical safe-zone position.
   - Cut frequency, camera motion energy, and visual transition style.
3. Delete temporary extracted frames after analysis so the repository stays clean.
