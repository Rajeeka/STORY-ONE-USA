---
name: rea-video
description: Breaks any reference video down shot by shot into exact timestamps, shot types, camera angles, narration pacing, and SFX cues.
---
# REA Video (Shot-by-Shot Breakdown & Remake Blueprint) Skill

When analyzing a reference YouTube Short or local `.mp4` to study viral pacing or design a new episode structure:
1. Check tool availability with `python scripts/analyze-reference.py --check-deps`, then run:
   ```powershell
   python scripts/analyze-reference.py "<youtube-url-or-local.mp4>"
   ```
   This uses `yt-dlp` + `ffmpeg`/`ffprobe` (gracefully falling back to `yt-dlp` subtitle/metadata pacing if `ffmpeg` is absent) to generate:
   - Exact FFmpeg scene-cut timestamps (`select='gt(scene,0.32)',showinfo`)
   - Sample keyframes in `.build/ref-analysis/<id>/keyframes/` and a single-glance contact sheet `.build/ref-analysis/<id>/storyboard.jpg`
   - EBU R128 loudness & speech-active ratio metrics (`audioProfile`)
   - A complete pacing & sealed 2.5D camera-beat JSON blueprint in `.build/ref-analysis/<id>/blueprint.json`
2. Review `storyboard.jpg`, sample keyframes, and `blueprint.json` to document each shot's Start/End/Duration (seconds & 30fps frames), Beat Role (`hook` / `setup` / `escalation` / `pre-climax-hold` / `climax-turn` / `payoff-outro`), Intentional Framing Rule (`whip-zoom` / `push-in` / `pull-out-reveal` / `dutch-tilt` / `macro-detail` / `beat-cut-whip-pan` / `dialogue-hold`), Remotion 2.5D `animPreset` + `motion`, and `sfx` / `vectorEffect` cues.
3. Map those pacing intervals and sealed camera moves into `episodes/<ep>/episode.json` while obeying `shot-director` guardrails (`<= 3` Dutch tilts, no back-to-back zoom clones, `1080x1920` Shorts safe zones, and Flow `.mp4` > `.png` > `StickmanRig` hybrid priority).
