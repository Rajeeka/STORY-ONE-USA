#!/usr/bin/env python3
"""
Story One USA — Reference Video Shot & Pacing Blueprint Analyzer
================================================================
Lightweight helper script inspired by `JuneYaooo/rea-video` and
`bradautomates/claude-video` that takes a reference YouTube URL (or local
`.mp4` file), uses `yt-dlp` + `ffmpeg`/`ffprobe` (when installed/available),
extracts sample keyframes, a contact-sheet storyboard, exact cut timestamps,
and audio loudness/pacing metrics, and outputs a structured pacing & 2.5D
Remotion camera-beat JSON blueprint to study.

Usage examples:
  python scripts/analyze-reference.py "https://www.youtube.com/shorts/VIDEO_ID"
  python scripts/analyze-reference.py ./reference.mp4 --scene-threshold 0.30
  python scripts/analyze-reference.py --check-deps
"""

from __future__ import annotations

import argparse
import html
import importlib.util
import json
import math
import re
import shutil
import statistics
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_WORK_ROOT = ROOT_DIR / ".build" / "ref-analysis"
FPS_TARGET = 30
MAX_DUTCH_TILTS_PER_EPISODE = 3

PTS_TIME_RE = re.compile(r"pts_time:([0-9]+(?:\.[0-9]+)?)")
SILENCE_START_RE = re.compile(r"silence_start:\s*([0-9]+(?:\.[0-9]+)?)")
SILENCE_END_RE = re.compile(
    r"silence_end:\s*([0-9]+(?:\.[0-9]+)?)\s*\|\s*silence_duration:\s*([0-9]+(?:\.[0-9]+)?)"
)
VTT_CUE_RE = re.compile(
    r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})"
)
URL_RE = re.compile(r"^https?://", re.IGNORECASE)


def detect_dependencies() -> dict[str, Any]:
    """Check availability of yt_dlp (Python module or CLI), ffmpeg, and ffprobe."""
    yt_dlp_mod = importlib.util.find_spec("yt_dlp") is not None
    yt_dlp_bin = shutil.which("yt-dlp")
    ffmpeg_bin = shutil.which("ffmpeg")
    ffprobe_bin = shutil.which("ffprobe")
    return {
        "python": sys.version.split()[0],
        "pythonExecutable": sys.executable,
        "yt_dlp_python_module": yt_dlp_mod,
        "yt_dlp_cli": yt_dlp_bin,
        "yt_dlp_available": bool(yt_dlp_mod or yt_dlp_bin),
        "ffmpeg": ffmpeg_bin,
        "ffprobe": ffprobe_bin,
        "ffmpeg_available": bool(ffmpeg_bin and ffprobe_bin),
    }


def slugify(value: str, fallback: str = "reference") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", value.strip()).strip("_")
    return (cleaned[:48] if cleaned else fallback).lower()


def extract_youtube_id_hint(url: str) -> str:
    patterns = [
        r"shorts/([a-zA-Z0-9_-]{6,20})",
        r"[?&]v=([a-zA-Z0-9_-]{6,20})",
        r"youtu\.be/([a-zA-Z0-9_-]{6,20})",
        r"embed/([a-zA-Z0-9_-]{6,20})",
        r"live/([a-zA-Z0-9_-]{6,20})",
    ]
    for pat in patterns:
        match = re.search(pat, url)
        if match:
            return match.group(1)
    return slugify(url.split("/")[-1].split("?")[0], "yt_ref")


def download_reference_video(
    url: str,
    work_dir: Path,
    deps: dict[str, Any],
    skip_video_download: bool = False,
) -> tuple[Path | None, dict[str, Any], Path | None]:
    """Download reference URL + metadata + optional English captions via yt-dlp."""
    work_dir.mkdir(parents=True, exist_ok=True)
    out_tmpl = str(work_dir / "source.%(ext)s")
    fmt = (
        "mp4[height<=1080]/bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]"
        "/best[height<=1080]/best"
    )

    meta: dict[str, Any] = {"url": url}

    if deps["yt_dlp_python_module"]:
        import yt_dlp  # type: ignore[import-not-found]

        ydl_opts: dict[str, Any] = {
            "format": fmt,
            "outtmpl": out_tmpl,
            "noplaylist": True,
            "skip_download": skip_video_download,
            "writesubtitles": True,
            "writeautomaticsub": True,
            "subtitleslangs": ["en", "en-US", "en-orig"],
            "subtitlesformat": "vtt/srt/best",
            "quiet": True,
            "no_warnings": True,
        }
        if not skip_video_download and deps["ffmpeg_available"]:
            ydl_opts["merge_output_format"] = "mp4"

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True) or {}
            meta.update(
                {
                    "id": info.get("id"),
                    "title": info.get("title"),
                    "uploader": info.get("uploader") or info.get("channel"),
                    "webpageUrl": info.get("webpage_url") or url,
                    "durationSec": float(info.get("duration") or 0.0) or None,
                    "width": info.get("width"),
                    "height": info.get("height"),
                    "fps": info.get("fps"),
                    "viewCount": info.get("view_count"),
                    "likeCount": info.get("like_count"),
                    "uploadDate": info.get("upload_date"),
                    "chapters": info.get("chapters") or [],
                }
            )
    elif deps["yt_dlp_cli"]:
        cmd = [
            deps["yt_dlp_cli"],
            "--no-playlist",
            "--write-info-json",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            "en.*,en",
            "-o",
            out_tmpl,
        ]
        if skip_video_download:
            cmd.append("--skip-download")
        else:
            cmd.extend(["-f", fmt])
            if deps["ffmpeg_available"]:
                cmd.extend(["--merge-output-format", "mp4", "--convert-subs", "vtt"])
        cmd.append(url)

        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            raise RuntimeError(
                f"yt-dlp failed (exit {proc.returncode}): {proc.stderr.strip()[:400]}"
            )
        info_files = sorted(work_dir.glob("source*.info.json"))
        if info_files:
            try:
                info = json.loads(info_files[0].read_text(encoding="utf-8"))
                meta.update(
                    {
                        "id": info.get("id"),
                        "title": info.get("title"),
                        "uploader": info.get("uploader") or info.get("channel"),
                        "webpageUrl": info.get("webpage_url") or url,
                        "durationSec": float(info.get("duration") or 0.0) or None,
                        "width": info.get("width"),
                        "height": info.get("height"),
                        "fps": info.get("fps"),
                        "viewCount": info.get("view_count"),
                        "likeCount": info.get("like_count"),
                        "uploadDate": info.get("upload_date"),
                        "chapters": info.get("chapters") or [],
                    }
                )
            except Exception:
                pass
    else:
        raise RuntimeError(
            "yt-dlp is required to download YouTube URLs. Install with: pip install yt-dlp"
        )

    sub_candidates = [
        p
        for p in sorted(work_dir.glob("source*"))
        if p.suffix.lower() in {".vtt", ".srt"}
    ]
    subtitle_path = sub_candidates[0] if sub_candidates else None

    if skip_video_download:
        return None, meta, subtitle_path

    video_candidates = [
        p
        for p in sorted(work_dir.glob("source.*"))
        if p.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov"}
    ]
    if not video_candidates:
        raise RuntimeError(f"yt-dlp completed but no video file was found in {work_dir}")

    return video_candidates[0], meta, subtitle_path


def parse_rate(raw_rate: str | None) -> float:
    if not raw_rate:
        return 30.0
    if "/" in raw_rate:
        num_s, den_s = raw_rate.split("/", 1)
        try:
            num, den = float(num_s), float(den_s)
            return round(num / den, 3) if den > 0 else 30.0
        except ValueError:
            return 30.0
    try:
        return round(float(raw_rate), 3)
    except ValueError:
        return 30.0


def probe_video_metadata(video_path: Path, ffprobe_bin: str) -> dict[str, Any]:
    """Probe container & stream metadata via ffprobe."""
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=True)
    payload = json.loads(proc.stdout or "{}")

    streams = payload.get("streams") or []
    fmt = payload.get("format") or {}

    v_stream = next((s for s in streams if s.get("codec_type") == "video"), {})
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), {})

    duration_sec = float(
        fmt.get("duration") or v_stream.get("duration") or 0.0
    )
    if duration_sec <= 0:
        raise RuntimeError(f"Invalid video duration reported by ffprobe for {video_path}")

    width = int(v_stream.get("width") or 0)
    height = int(v_stream.get("height") or 0)
    fps = parse_rate(v_stream.get("avg_frame_rate") or v_stream.get("r_frame_rate"))

    return {
        "durationSec": round(duration_sec, 3),
        "width": width,
        "height": height,
        "fps": fps,
        "isVertical9x16": bool(height > width),
        "videoCodec": v_stream.get("codec_name"),
        "pixelFormat": v_stream.get("pix_fmt"),
        "hasAudio": bool(a_stream),
        "audioCodec": a_stream.get("codec_name") if a_stream else None,
        "audioSampleRate": int(a_stream["sample_rate"])
        if a_stream and a_stream.get("sample_rate")
        else None,
    }


def probe_audio_dynamics(
    video_path: Path,
    ffmpeg_bin: str,
    duration_sec: float,
) -> dict[str, Any] | None:
    """
    Measure integrated EBU R128 loudness (LUFS / dBTP / LRA) and speech-pause
    density via a single fast FFmpeg audio analysis pass.
    """
    af_chain = (
        "silencedetect=noise=-34dB:d=0.22,"
        "loudnorm=I=-14:TP=-1.0:LRA=11:print_format=json"
    )
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-nostats",
        "-i",
        str(video_path),
        "-af",
        af_chain,
        "-vn",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    combined = f"{proc.stdout or ''}\n{proc.stderr or ''}"

    silence_gaps: list[dict[str, float]] = []
    pending_start: float | None = None
    for line in combined.splitlines():
        s_match = SILENCE_START_RE.search(line)
        if s_match:
            pending_start = float(s_match.group(1))
            continue
        e_match = SILENCE_END_RE.search(line)
        if e_match:
            end_t = float(e_match.group(1))
            dur_t = float(e_match.group(2))
            start_t = pending_start if pending_start is not None else max(0.0, end_t - dur_t)
            silence_gaps.append(
                {
                    "startSec": round(start_t, 3),
                    "endSec": round(end_t, 3),
                    "durationSec": round(dur_t, 3),
                }
            )
            pending_start = None

    total_silence_sec = sum(g["durationSec"] for g in silence_gaps)
    speech_active_ratio = round(
        max(0.0, min(1.0, (duration_sec - total_silence_sec) / max(0.001, duration_sec))),
        3,
    )

    loudness: dict[str, float | None] = {
        "integratedLufs": None,
        "truePeakDb": None,
        "lraLu": None,
    }
    json_blocks = re.findall(r"\{[\s\S]*?\"input_i\"[\s\S]*?\}", combined)
    if json_blocks:
        try:
            stats = json.loads(json_blocks[-1])
            in_i = float(stats.get("input_i"))
            in_tp = float(stats.get("input_tp"))
            in_lra = float(stats.get("input_lra"))
            if math.isfinite(in_i):
                loudness["integratedLufs"] = round(in_i, 2)
            if math.isfinite(in_tp):
                loudness["truePeakDb"] = round(in_tp, 2)
            if math.isfinite(in_lra):
                loudness["lraLu"] = round(in_lra, 2)
        except Exception:
            pass

    return {
        **loudness,
        "targetShortsLufs": -14.0,
        "speechActiveRatio": speech_active_ratio,
        "silenceGapCount": len(silence_gaps),
        "totalSilenceSec": round(total_silence_sec, 3),
    }


def detect_scene_cuts(
    video_path: Path,
    ffmpeg_bin: str,
    scene_threshold: float,
    min_shot_sec: float,
    duration_sec: float,
) -> tuple[list[float], str]:
    """Run FFmpeg scene-change filter to find exact visual cut timestamps."""
    filter_expr = f"select='gt(scene,{scene_threshold:.3f})',showinfo"
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-nostats",
        "-i",
        str(video_path),
        "-filter:v",
        filter_expr,
        "-an",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    stderr_text = proc.stderr or ""

    raw_cuts: list[float] = []
    for line in stderr_text.splitlines():
        if "Parsed_showinfo" not in line and "pts_time:" not in line:
            continue
        match = PTS_TIME_RE.search(line)
        if match:
            ts = float(match.group(1))
            if 0.05 < ts < max(0.05, duration_sec - min_shot_sec):
                raw_cuts.append(ts)

    # Deduplicate rapid flash cuts closer than min_shot_sec
    filtered_cuts: list[float] = []
    prev_ts = 0.0
    for ts in sorted(raw_cuts):
        if ts - prev_ts >= min_shot_sec:
            filtered_cuts.append(round(ts, 3))
            prev_ts = ts

    if not filtered_cuts and duration_sec > 4.0:
        # Continuous single-take fallback: sample rhythmic 2.5s study intervals
        step = 2.5
        cursor = step
        while cursor < duration_sec - 1.0:
            filtered_cuts.append(round(cursor, 3))
            cursor += step
        return filtered_cuts, "uniform-interval-fallback"

    return filtered_cuts, "ffmpeg-scene-threshold"


def parse_subtitles(sub_path: Path | None) -> list[dict[str, Any]]:
    """Parse VTT or SRT subtitle cues into timestamped transcript entries."""
    if not sub_path or not sub_path.is_file():
        return []

    raw = sub_path.read_text(encoding="utf-8", errors="ignore").replace("\r\n", "\n")
    cues: list[dict[str, Any]] = []

    for block in re.split(r"\n\s*\n", raw):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        time_idx = -1
        match = None
        for idx, line in enumerate(lines):
            m = VTT_CUE_RE.search(line)
            if m:
                time_idx = idx
                match = m
                break
        if time_idx == -1 or not match:
            continue

        sh, sm, ss, sms, eh, em, es, ems = match.groups()
        start_sec = (
            int(sh or 0) * 3600 + int(sm) * 60 + int(ss) + int(sms) / 1000.0
        )
        end_sec = (
            int(eh or 0) * 3600 + int(em) * 60 + int(es) + int(ems) / 1000.0
        )
        text_raw = " ".join(lines[time_idx + 1 :])
        # Strip inline WebVTT tags (<00:00:01.200><c>word</c>)
        clean_text = re.sub(r"<[^>]+>", "", text_raw)
        clean_text = html.unescape(re.sub(r"\s+", " ", clean_text)).strip()
        if clean_text and end_sec > start_sec:
            if cues and cues[-1]["text"] == clean_text:
                cues[-1]["endSec"] = max(cues[-1]["endSec"], round(end_sec, 3))
            else:
                cues.append(
                    {
                        "startSec": round(start_sec, 3),
                        "endSec": round(end_sec, 3),
                        "text": clean_text,
                    }
                )
    return cues


def derive_cuts_from_transcript(
    cues: list[dict[str, Any]],
    duration_sec: float,
    min_shot_sec: float,
) -> list[float]:
    """Fallback cut estimator using subtitle/chapter boundaries when FFmpeg is unavailable."""
    cuts: list[float] = []
    prev = 0.0
    for cue in cues:
        ts = float(cue["startSec"])
        if ts - prev >= max(1.6, min_shot_sec) and ts < duration_sec - 1.0:
            cuts.append(round(ts, 3))
            prev = ts
    if not cuts and duration_sec > 4.0:
        cursor = 2.5
        while cursor < duration_sec - 1.0:
            cuts.append(round(cursor, 3))
            cursor += 2.5
    return cuts


def match_transcript_for_window(
    cues: list[dict[str, Any]],
    start_sec: float,
    end_sec: float,
) -> str:
    snippets: list[str] = []
    for cue in cues:
        overlap = min(end_sec, cue["endSec"]) - max(start_sec, cue["startSec"])
        if overlap > 0.12:
            if not snippets or snippets[-1] != cue["text"]:
                snippets.append(cue["text"])
    return " ".join(snippets).strip()


def extract_shot_keyframe(
    video_path: Path,
    ffmpeg_bin: str,
    sample_sec: float,
    output_image: Path,
) -> bool:
    """Extract a lightweight sample keyframe (max width 540px) at sample_sec."""
    output_image.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{max(0.0, sample_sec):.3f}",
        "-i",
        str(video_path),
        "-frames:v",
        "1",
        "-vf",
        "scale='min(540,iw)':-2",
        "-q:v",
        "3",
        str(output_image),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    return proc.returncode == 0 and output_image.is_file() and output_image.stat().st_size > 0


def build_contact_sheet_storyboard(
    frames_dir: Path,
    ffmpeg_bin: str,
    output_storyboard: Path,
) -> bool:
    """
    Combine extracted `shot_*.jpg` sample keyframes into a single contact-sheet
    `storyboard.jpg` (inspired by `JuneYaooo/rea-video`) for quick visual review.
    """
    keyframes = sorted(frames_dir.glob("shot_*.jpg"))
    count = len(keyframes)
    if count < 2:
        return False

    cols = min(6, max(2, math.ceil(math.sqrt(count * 1.5))))
    rows = math.ceil(count / cols)
    concat_manifest = frames_dir / "_storyboard_inputs.txt"
    try:
        lines = []
        for kf in keyframes:
            escaped = str(kf.resolve()).replace("\\", "/").replace("'", "'\\''")
            lines.append(f"file '{escaped}'")
        concat_manifest.write_text("\n".join(lines) + "\n", encoding="utf-8")

        vf = (
            f"scale=270:480:force_original_aspect_ratio=decrease,"
            f"pad=270:480:(ow-iw)/2:(oh-ih)/2:black,"
            f"tile={cols}x{rows}:padding=6:margin=6:color=0x10141d"
        )
        cmd = [
            ffmpeg_bin,
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_manifest),
            "-frames:v",
            "1",
            "-vf",
            vf,
            "-q:v",
            "3",
            str(output_storyboard),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        return (
            proc.returncode == 0
            and output_storyboard.is_file()
            and output_storyboard.stat().st_size > 0
        )
    finally:
        try:
            concat_manifest.unlink(missing_ok=True)
        except OSError:
            pass


def build_sealed_move_spec(
    framing_rule: str,
    camera_angle: str,
    anim_preset: str,
    motion: str,
) -> str:
    """Return a concise 6-part sealed 2.5D camera move instruction for Remotion."""
    if framing_rule == "whip-zoom":
        return (
            f"{camera_angle} ({anim_preset}/{motion}): 7-8f high-stiffness spring snap "
            f"(1.18x->1.02x or 1.00x->1.17x), anchor (50%, 40%), settle into steady reaction hold."
        )
    if framing_rule == "dutch-tilt":
        return (
            f"{camera_angle} ({anim_preset}/{motion}): held 2.4deg-2.7deg canted horizon "
            f"with safe-scale corner guard, tightening pressure on peak conflict beat."
        )
    if framing_rule == "macro-detail":
        return (
            f"{camera_angle} ({anim_preset}/{motion}): +3.5%-5.5% macro proximity boost, "
            f"upper-third focal anchor (50%, <=36.5%), isolate single hero prop/expression."
        )
    if framing_rule == "push-in":
        return (
            f"{camera_angle} ({anim_preset}/zoom-in): accelerating cubic-bezier dolly push "
            f"(1.00x->1.16x), upper-third eye-line anchor (50%, 38.5%), level horizon."
        )
    if framing_rule == "pull-out-reveal":
        return (
            f"{camera_angle} ({anim_preset}/zoom-out): smooth reveal pull-back "
            f"(1.15x->1.01x), keeping subject centered inside 9:16 safe zone."
        )
    if framing_rule == "beat-cut-whip-pan":
        direction = "right-to-left" if motion == "pan-left" else "left-to-right"
        return (
            f"{camera_angle} ({anim_preset}/{motion}): 6-frame 1D horizontal blur swipe + "
            f"{direction} lateral sweep (-5%->+5% at 1.12x scale) with 1.1deg counter-bank."
        )
    return (
        f"{camera_angle} ({anim_preset}/{motion}): controlled alive dialogue hold "
        f"(1.04x-1.09x gentle breathing sway) giving viewer eye rest before next kinetic peak."
    )


def recommend_shot_director_preset(
    shot_index: int,
    total_shots: int,
    start_sec: float,
    duration_sec: float,
    total_duration_sec: float,
    prev_preset: str | None,
    dutch_count: int,
) -> tuple[dict[str, str], int]:
    """
    Map shot timing & narrative position onto Story-One-USA's 2.5D Remotion
    Shot-Director presets (`animPreset`, `motion`, `cameraAngle`, `sfx`, `vectorEffect`),
    enforcing the anti-monotony rule and capping Dutch tilts to <= 3 peak beats.
    """
    progress = start_sec / max(0.001, total_duration_sec)
    is_pre_climax_breath = (
        total_shots >= 6 and shot_index == max(2, int(total_shots * 0.68) - 1)
    )

    if shot_index == 0 or start_sec < 2.8:
        beat_role = "hook"
    elif progress < 0.28:
        beat_role = "setup"
    elif is_pre_climax_breath:
        beat_role = "pre-climax-hold"
    elif progress < 0.68:
        beat_role = "escalation"
    elif progress < 0.86:
        beat_role = "climax-turn"
    else:
        beat_role = "payoff-outro"

    if duration_sec < 1.35:
        pacing_tier = "rapid-beat-cut"
    elif duration_sec <= 2.6:
        pacing_tier = "fast-viral"
    elif duration_sec <= 4.0:
        pacing_tier = "story-hold"
    else:
        pacing_tier = "dramatic-push-hold"

    framing_rule = "dialogue-hold"

    if beat_role == "hook":
        if shot_index == 0:
            framing_rule = "whip-zoom"
            anim_preset = "impact-slam"
            camera_angle = "WHIP ZOOM EXTREME CLOSE-UP"
            motion = "zoom-in"
            sfx = "vine-boom"
            vector_effect = "shock-marks"
        else:
            framing_rule = "beat-cut-whip-pan"
            anim_preset = "whip-pan"
            camera_angle = "LOW-ANGLE HERO SHOT"
            motion = "pan-right"
            sfx = "whoosh"
            vector_effect = "speed-lines"
    elif beat_role == "pre-climax-hold":
        # AustinZ21/cinematic-skills rule: place one held moment of stillness before the climax
        framing_rule = "dialogue-hold"
        anim_preset = "bouncy-talk"
        camera_angle = "DYNAMIC MEDIUM SHOT"
        motion = "zoom-out"
        sfx = "clock-tick"
        vector_effect = "none"
    elif pacing_tier == "rapid-beat-cut":
        if shot_index % 2 == 1:
            framing_rule = "macro-detail"
            anim_preset = "whip-pan"
            camera_angle = "MACRO DETAIL SHOT"
            motion = "pan-left"
            sfx = "whoosh"
            vector_effect = "speed-lines"
        elif dutch_count < MAX_DUTCH_TILTS_PER_EPISODE and progress >= 0.45:
            framing_rule = "dutch-tilt"
            anim_preset = "panic-shake"
            camera_angle = "DUTCH TILT ANGLE"
            motion = "subtle-shake"
            sfx = "pop"
            vector_effect = "sweat-drops"
            dutch_count += 1
        else:
            framing_rule = "macro-detail"
            anim_preset = "panic-shake"
            camera_angle = "EXTREME CLOSE-UP"
            motion = "subtle-shake"
            sfx = "pop"
            vector_effect = "sweat-drops"
    elif beat_role == "climax-turn":
        anim_preset = "dramatic-zoom" if duration_sec >= 2.2 else "impact-slam"
        if dutch_count < MAX_DUTCH_TILTS_PER_EPISODE:
            framing_rule = "dutch-tilt"
            camera_angle = "DUTCH TILT ANGLE"
            dutch_count += 1
        else:
            framing_rule = "whip-zoom" if anim_preset == "impact-slam" else "push-in"
            camera_angle = "MACRO DETAIL SHOT"
        motion = "zoom-in"
        sfx = "vine-boom" if anim_preset == "impact-slam" else "clock-tick"
        vector_effect = "anger-vein" if anim_preset == "impact-slam" else "sweat-drops"
    elif beat_role == "payoff-outro":
        if shot_index == total_shots - 1:
            framing_rule = "pull-out-reveal"
            anim_preset = "dramatic-zoom"
            camera_angle = "DYNAMIC MEDIUM SHOT"
            motion = "zoom-out"
            sfx = "cash"
            vector_effect = "money-burst"
        else:
            framing_rule = "dialogue-hold"
            anim_preset = "bouncy-talk"
            camera_angle = "DYNAMIC MEDIUM SHOT"
            motion = "pan-right"
            sfx = "pop"
            vector_effect = "none"
    else:
        cycle = [
            ("dialogue-hold", "bouncy-talk", "DYNAMIC MEDIUM SHOT", "pan-right", "pop", "none"),
            ("push-in", "dramatic-zoom", "OVER-THE-SHOULDER SHOT", "zoom-in", "none", "none"),
            ("beat-cut-whip-pan", "whip-pan", "WIDE CHAOS SHOT", "pan-left", "whoosh", "speed-lines"),
            ("macro-detail", "panic-shake", "MACRO DETAIL SHOT", "subtle-shake", "clock-tick", "sweat-drops"),
        ]
        (
            framing_rule,
            anim_preset,
            camera_angle,
            motion,
            sfx,
            vector_effect,
        ) = cycle[shot_index % len(cycle)]

    # Shot-Director anti-monotony guard: never repeat consecutive zoom/slam presets
    if prev_preset and anim_preset == prev_preset and anim_preset in {
        "dramatic-zoom",
        "impact-slam",
    }:
        anim_preset = "whip-pan" if shot_index % 2 == 0 else "bouncy-talk"
        motion = "pan-right" if shot_index % 2 == 0 else "pan-left"
        framing_rule = (
            "beat-cut-whip-pan" if anim_preset == "whip-pan" else "dialogue-hold"
        )
        if sfx == "vine-boom":
            sfx = "whoosh"
            vector_effect = "speed-lines"

    move_spec = build_sealed_move_spec(
        framing_rule=framing_rule,
        camera_angle=camera_angle,
        anim_preset=anim_preset,
        motion=motion,
    )

    return (
        {
            "beatRole": beat_role,
            "pacingTier": pacing_tier,
            "framingRule": framing_rule,
            "cameraAngle": camera_angle,
            "animPreset": anim_preset,
            "motion": motion,
            "sfx": sfx,
            "vectorEffect": vector_effect,
            "moveSpec": move_spec,
        },
        dutch_count,
    )


def classify_pacing(avg_shot_sec: float) -> str:
    if avg_shot_sec < 1.5:
        return "hyper-kinetic (<1.5s/shot)"
    if avg_shot_sec <= 2.8:
        return "viral-shorts (1.5s-2.8s/shot)"
    if avg_shot_sec <= 4.5:
        return "story-driven (2.8s-4.5s/shot)"
    return "slow-narrative (>4.5s/shot)"


def build_blueprint(args: argparse.Namespace) -> tuple[Path, dict[str, Any]]:
    deps = detect_dependencies()
    is_url = bool(URL_RE.match(args.target.strip()))

    if is_url and not deps["yt_dlp_available"]:
        raise RuntimeError(
            "yt-dlp is not installed in Python or on PATH. "
            "Install via `pip install yt-dlp` (or pass a local .mp4 file path)."
        )

    if not is_url and not deps["ffmpeg_available"]:
        raise RuntimeError(
            "FFmpeg and ffprobe are required on PATH to analyze local video files. "
            "Install via `winget install Gyan.FFmpeg` (Windows) or `sudo apt-get install ffmpeg` (Linux)."
        )

    ref_slug = (
        extract_youtube_id_hint(args.target)
        if is_url
        else slugify(Path(args.target).stem, "local_ref")
    )
    work_dir = Path(args.work_dir).resolve() if args.work_dir else (DEFAULT_WORK_ROOT / ref_slug)
    frames_dir = (
        Path(args.frames_dir).resolve()
        if args.frames_dir
        else (work_dir / "keyframes")
    )
    out_json_path = (
        Path(args.out).resolve()
        if args.out
        else (work_dir / "blueprint.json")
    )
    storyboard_path = work_dir / "storyboard.jpg"

    work_dir.mkdir(parents=True, exist_ok=True)
    if frames_dir.exists():
        shutil.rmtree(frames_dir)
    frames_dir.mkdir(parents=True, exist_ok=True)

    downloaded_temp_video: Path | None = None
    video_path: Path | None = None

    if is_url:
        skip_media = not deps["ffmpeg_available"]
        if skip_media:
            print(
                "[ref-analyzer] WARNING: ffmpeg/ffprobe not found on PATH; "
                "falling back to yt-dlp metadata + subtitle pacing blueprint."
            )
        else:
            print(f"[ref-analyzer] Downloading reference URL via yt-dlp -> {work_dir} ...")
        video_path, source_meta, sub_path = download_reference_video(
            args.target.strip(),
            work_dir,
            deps,
            skip_video_download=skip_media,
        )
        downloaded_temp_video = video_path
    else:
        video_path = Path(args.target).resolve()
        if not video_path.is_file():
            raise FileNotFoundError(f"Reference video file not found: {video_path}")
        source_meta = {
            "id": ref_slug,
            "title": video_path.name,
            "localPath": str(video_path),
        }
        sibling_vtt = video_path.with_suffix(".vtt")
        sibling_srt = video_path.with_suffix(".srt")
        sub_path = (
            sibling_vtt
            if sibling_vtt.is_file()
            else (sibling_srt if sibling_srt.is_file() else None)
        )

    try:
        subtitle_cues = parse_subtitles(sub_path)
        audio_profile: dict[str, Any] | None = None

        if video_path is not None and deps["ffmpeg_available"]:
            probe = probe_video_metadata(video_path, deps["ffprobe"])
            duration_sec = float(probe["durationSec"])

            print(
                f"[ref-analyzer] Probed {probe['width']}x{probe['height']} @ {probe['fps']}fps "
                f"({duration_sec:.2f}s). Detecting cuts (threshold={args.scene_threshold})..."
            )
            cut_timestamps, cut_mode = detect_scene_cuts(
                video_path=video_path,
                ffmpeg_bin=deps["ffmpeg"],
                scene_threshold=args.scene_threshold,
                min_shot_sec=args.min_shot_sec,
                duration_sec=duration_sec,
            )
            if probe.get("hasAudio"):
                audio_profile = probe_audio_dynamics(
                    video_path=video_path,
                    ffmpeg_bin=deps["ffmpeg"],
                    duration_sec=duration_sec,
                )
        else:
            fallback_dur = float(
                source_meta.get("durationSec")
                or (subtitle_cues[-1]["endSec"] if subtitle_cues else 30.0)
            )
            duration_sec = round(max(1.0, fallback_dur), 3)
            w = int(source_meta.get("width") or 1080)
            h = int(source_meta.get("height") or 1920)
            probe = {
                "durationSec": duration_sec,
                "width": w,
                "height": h,
                "fps": float(source_meta.get("fps") or 30.0),
                "isVertical9x16": bool(h >= w),
                "videoCodec": None,
                "pixelFormat": None,
                "hasAudio": None,
                "audioCodec": None,
                "audioSampleRate": None,
            }
            cut_timestamps = derive_cuts_from_transcript(
                subtitle_cues, duration_sec, args.min_shot_sec
            )
            cut_mode = "subtitle-cue-fallback"

        boundaries = [0.0, *cut_timestamps, duration_sec]
        total_shots = len(boundaries) - 1
        keyframe_stride = max(1, (total_shots + args.max_keyframes - 1) // args.max_keyframes)

        shots: list[dict[str, Any]] = []
        remake_scenes: list[dict[str, Any]] = []
        prev_preset: str | None = None
        dutch_count = 0

        print(
            f"[ref-analyzer] Found {len(cut_timestamps)} cuts -> {total_shots} shots "
            f"({cut_mode}). Extracting sample keyframes..."
        )

        for idx in range(total_shots):
            start_sec = round(boundaries[idx], 3)
            end_sec = round(boundaries[idx + 1], 3)
            shot_dur = round(max(0.04, end_sec - start_sec), 3)
            dur_frames_30 = max(1, round(shot_dur * FPS_TARGET))

            # Sample frame slightly after cut transition settles (0.18s-0.25s in)
            sample_offset = min(0.24, shot_dur * 0.35)
            sample_sec = round(start_sec + sample_offset, 3)

            keyframe_rel: str | None = None
            if (
                video_path is not None
                and deps["ffmpeg_available"]
                and (idx % keyframe_stride == 0 or idx == 0 or idx == total_shots - 1)
            ):
                kf_name = f"shot_{idx + 1:02d}_{sample_sec:06.2f}s.jpg"
                kf_path = frames_dir / kf_name
                if extract_shot_keyframe(
                    video_path, deps["ffmpeg"], sample_sec, kf_path
                ):
                    try:
                        keyframe_rel = str(
                            kf_path.relative_to(out_json_path.parent)
                        ).replace("\\", "/")
                    except ValueError:
                        keyframe_rel = str(kf_path).replace("\\", "/")

            director, dutch_count = recommend_shot_director_preset(
                shot_index=idx,
                total_shots=total_shots,
                start_sec=start_sec,
                duration_sec=shot_dur,
                total_duration_sec=duration_sec,
                prev_preset=prev_preset,
                dutch_count=dutch_count,
            )
            prev_preset = director["animPreset"]

            transcript_text = match_transcript_for_window(
                subtitle_cues, start_sec, end_sec
            )

            shots.append(
                {
                    "shotNumber": idx + 1,
                    "startSec": start_sec,
                    "endSec": end_sec,
                    "durationSec": shot_dur,
                    "durationFrames30fps": dur_frames_30,
                    "sampleKeyframeSec": sample_sec,
                    "keyframeFile": keyframe_rel,
                    "beatRole": director["beatRole"],
                    "pacingTier": director["pacingTier"],
                    "framingRule": director["framingRule"],
                    "transcriptSnippet": transcript_text or None,
                    "suggestedRemotion25D": {
                        "cameraAngle": director["cameraAngle"],
                        "animPreset": director["animPreset"],
                        "motion": director["motion"],
                        "sfx": director["sfx"],
                        "vectorEffect": director["vectorEffect"],
                        "moveSpec": director["moveSpec"],
                    },
                }
            )

            remake_scenes.append(
                {
                    "sceneNumber": idx + 1,
                    "imageFile": f"{idx + 1:02d}.png",
                    "animateInFlow": director["beatRole"]
                    in {"hook", "climax-turn"},
                    "targetDurationSec": shot_dur,
                    "targetFrames30fps": dur_frames_30,
                    "framingRule": director["framingRule"],
                    "cameraAngle": director["cameraAngle"],
                    "animPreset": director["animPreset"],
                    "vectorEffect": director["vectorEffect"],
                    "motion": director["motion"],
                    "sfx": director["sfx"],
                    "referenceTranscript": transcript_text or "",
                }
            )

        storyboard_rel: str | None = None
        if (
            not args.no_storyboard
            and video_path is not None
            and deps["ffmpeg_available"]
            and build_contact_sheet_storyboard(
                frames_dir, deps["ffmpeg"], storyboard_path
            )
        ):
            try:
                storyboard_rel = str(
                    storyboard_path.relative_to(out_json_path.parent)
                ).replace("\\", "/")
            except ValueError:
                storyboard_rel = str(storyboard_path).replace("\\", "/")

        shot_durations = [s["durationSec"] for s in shots] or [duration_sec]
        avg_shot = round(sum(shot_durations) / len(shot_durations), 3)
        median_shot = round(statistics.median(shot_durations), 3)
        cuts_per_min = round((len(cut_timestamps) / max(0.1, duration_sec)) * 60.0, 2)
        hook_first_3s_shots = sum(1 for s in shots if s["startSec"] < 3.0)

        source_clean = {k: v for k, v in source_meta.items() if k != "chapters"}

        blueprint: dict[str, Any] = {
            "schemaVersion": "1.1",
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "source": {
                **source_clean,
                **probe,
            },
            "cutDetection": {
                "mode": cut_mode,
                "sceneThreshold": args.scene_threshold,
                "minShotSec": args.min_shot_sec,
                "cutTimestampsSec": cut_timestamps,
            },
            "pacingSummary": {
                "totalShots": total_shots,
                "totalCuts": len(cut_timestamps),
                "totalDurationSec": duration_sec,
                "totalFrames30fps": round(duration_sec * FPS_TARGET),
                "cutsPerMinute": cuts_per_min,
                "avgShotDurationSec": avg_shot,
                "medianShotDurationSec": median_shot,
                "fastestShotSec": round(min(shot_durations), 3),
                "slowestShotSec": round(max(shot_durations), 3),
                "hookFirst3SecShots": hook_first_3s_shots,
                "dutchTiltBeatsUsed": dutch_count,
                "pacingProfile": classify_pacing(avg_shot),
            },
            "audioProfile": audio_profile,
            "keyframesDir": str(frames_dir).replace("\\", "/"),
            "storyboardFile": storyboard_rel,
            "shots": shots,
            "remakeEpisodeBlueprint": {
                "fps": FPS_TARGET,
                "resolution": "1080x1920",
                "transitionFrames": 6,
                "scenes": remake_scenes,
            },
        }

        out_json_path.parent.mkdir(parents=True, exist_ok=True)
        out_json_path.write_text(
            json.dumps(blueprint, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        return out_json_path, blueprint
    finally:
        if (
            downloaded_temp_video is not None
            and downloaded_temp_video.is_file()
            and not args.keep_video
        ):
            try:
                downloaded_temp_video.unlink()
            except OSError:
                pass


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Extract sample keyframes, contact-sheet storyboard, exact cut timestamps, "
            "and a Story-One-USA 2.5D pacing/camera-beat JSON blueprint from a YouTube URL or local MP4."
        )
    )
    parser.add_argument(
        "target",
        nargs="?",
        default="",
        help="Reference YouTube/Shorts URL or path to a local video file (.mp4/.webm/.mkv).",
    )
    parser.add_argument(
        "--out",
        default="",
        help="Output JSON blueprint path (default: .build/ref-analysis/<id>/blueprint.json).",
    )
    parser.add_argument(
        "--frames-dir",
        default="",
        help="Directory for extracted sample keyframes (default: .build/ref-analysis/<id>/keyframes).",
    )
    parser.add_argument(
        "--work-dir",
        default="",
        help="Scratch directory for downloads (default: .build/ref-analysis/<id>).",
    )
    parser.add_argument(
        "--scene-threshold",
        type=float,
        default=0.32,
        help="FFmpeg scene-cut detection threshold in [0.05..0.95] (default: 0.32).",
    )
    parser.add_argument(
        "--min-shot-sec",
        type=float,
        default=0.28,
        help="Minimum shot duration in seconds to ignore single-frame flashes (default: 0.28).",
    )
    parser.add_argument(
        "--max-keyframes",
        type=int,
        default=36,
        help="Maximum sample keyframes to save (default: 36).",
    )
    parser.add_argument(
        "--no-storyboard",
        action="store_true",
        help="Skip building the combined storyboard.jpg contact sheet.",
    )
    parser.add_argument(
        "--keep-video",
        action="store_true",
        help="Keep downloaded temporary source video in work-dir after extracting keyframes.",
    )
    parser.add_argument(
        "--check-deps",
        action="store_true",
        help="Print JSON availability check for yt-dlp, ffmpeg, and ffprobe and exit.",
    )
    return parser


def main() -> int:
    parser = build_arg_parser()
    args = parser.parse_args()

    if args.check_deps:
        print(json.dumps(detect_dependencies(), indent=2))
        return 0

    if not args.target.strip():
        parser.print_help()
        return 1

    if not (0.05 <= args.scene_threshold <= 0.95):
        print(
            "[ref-analyzer] ERROR: --scene-threshold must be between 0.05 and 0.95.",
            file=sys.stderr,
        )
        return 2

    try:
        out_path, blueprint = build_blueprint(args)
    except Exception as exc:
        print(f"[ref-analyzer] ERROR: {exc}", file=sys.stderr)
        return 2

    summary = blueprint["pacingSummary"]
    print(
        f"[ref-analyzer] Done! {summary['totalShots']} shots "
        f"(avg {summary['avgShotDurationSec']}s/shot, {summary['cutsPerMinute']} cuts/min, "
        f"{summary['pacingProfile']})"
    )
    print(f"[ref-analyzer] Blueprint JSON: {out_path}")
    print(f"[ref-analyzer] Sample Keyframes: {blueprint['keyframesDir']}")
    if blueprint.get("storyboardFile"):
        print(f"[ref-analyzer] Storyboard Grid: {blueprint['storyboardFile']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
