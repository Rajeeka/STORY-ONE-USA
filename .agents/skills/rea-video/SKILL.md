---
name: rea-video
description: Breaks any reference video down shot by shot into exact timestamps, shot types, camera angles, narration pacing, and SFX cues.
---
# REA Video (Shot-by-Shot Breakdown) Skill
When analyzing a reference video or designing a new episode structure:
1. Use `ffprobe` and scene-change detection (`ffmpeg -i <video> -filter:v "select='gt(scene,0.35)',showinfo" -f null -`) to find exact cut timestamps.
2. Produce a shot-by-shot breakdown table covering: Shot #, Duration (seconds), Framing (Close-Up / Medium / Wide), Camera Move, On-Screen Action, and Audio/SFX cue.
3. Map those exact pacing intervals into `episode.json` scene durations and motion presets.
