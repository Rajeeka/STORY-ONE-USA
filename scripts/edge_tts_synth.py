#!/usr/bin/env python3
"""
Story One USA — Edge-TTS Millisecond WordBoundary Synthesizer
=============================================================
Streams narration audio + exact millisecond `WordBoundary` events from
`edge_tts.Communicate` in a single request (explicitly requesting
`boundary="WordBoundary"` on edge-tts >= 7.0 where the CLI default changed
to `SentenceBoundary`), outputting:
  1. MP3 audio (`--write-media`)
  2. Millisecond word-timing JSON (`--write-words-json`)
  3. Grouped 3-4 word SRT subtitles (`--write-subtitles`)
"""

from __future__ import annotations

import argparse
import asyncio
import inspect
import json
import re
import sys
from pathlib import Path
from typing import Any


def format_srt_timestamp(ms: float) -> str:
    clamped = max(0, int(round(ms)))
    hours = clamped // 3_600_000
    rem = clamped % 3_600_000
    minutes = rem // 60_000
    rem %= 60_000
    seconds = rem // 1_000
    millis = rem % 1_000
    return f"{hours:02d}:{minutes:02d}:{seconds:02d},{millis:03d}"


def build_srt_from_words(words: list[dict[str, Any]]) -> str:
    """Group word boundaries into punchy 3-4 word SRT cues."""
    if not words:
        return ""

    cues: list[tuple[float, float, str]] = []
    group: list[dict[str, Any]] = []

    def flush() -> None:
        if not group:
            return
        start_ms = float(group[0]["startMs"])
        end_ms = max(start_ms + 120.0, float(group[-1]["endMs"]))
        text = " ".join(str(w["word"]).strip() for w in group if str(w["word"]).strip())
        if text:
            cues.append((start_ms, end_ms, text))
        group.clear()

    for idx, item in enumerate(words):
        word_text = str(item.get("word") or "").strip()
        if not word_text:
            continue
        candidate_len = (
            sum(len(str(w["word"])) for w in group)
            + len(group)
            + len(word_text)
        )
        if group and (len(group) >= 4 or candidate_len > 28):
            flush()
        group.append(item)
        if (
            re.search(r"[.?!,:;—]$", word_text)
            and len(group) >= 2
            and (len(words) - 1 - idx) >= 2
        ):
            flush()
    flush()

    blocks: list[str] = []
    for cue_idx, (start_ms, end_ms, text) in enumerate(cues, start=1):
        blocks.append(
            f"{cue_idx}\n"
            f"{format_srt_timestamp(start_ms)} --> {format_srt_timestamp(end_ms)}\n"
            f"{text}"
        )
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def interpolate_words_from_sentences(
    sentences: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Fallback if a neural voice emits SentenceBoundary chunks instead of WordBoundary."""
    words_out: list[dict[str, Any]] = []
    for sent in sentences:
        raw_text = str(sent.get("text") or "").strip()
        tokens = [tok for tok in re.split(r"\s+", raw_text) if tok]
        if not tokens:
            continue
        start_ms = float(sent["startMs"])
        span_ms = max(80.0, float(sent["endMs"]) - start_ms)
        weights = [
            max(2, len(re.sub(r"[^a-zA-Z0-9]", "", tok)))
            + (2.0 if re.search(r"[.?!,:;—]$", tok) else 0.0)
            for tok in tokens
        ]
        total_w = sum(weights) or 1.0
        cursor_ms = start_ms
        for tok, w in zip(tokens, weights):
            dur_ms = span_ms * (w / total_w)
            end_ms = cursor_ms + dur_ms
            words_out.append(
                {
                    "word": tok,
                    "startMs": round(cursor_ms, 2),
                    "endMs": round(end_ms, 2),
                    "durationMs": round(dur_ms, 2),
                }
            )
            cursor_ms = end_ms
    return words_out


async def synthesize(args: argparse.Namespace) -> None:
    import edge_tts  # type: ignore[import-not-found]

    comm_kwargs: dict[str, Any] = {}
    if args.rate:
        comm_kwargs["rate"] = args.rate
    if args.pitch:
        comm_kwargs["pitch"] = args.pitch

    init_params = inspect.signature(edge_tts.Communicate.__init__).parameters
    if "boundary" in init_params:
        comm_kwargs["boundary"] = "WordBoundary"

    communicate = edge_tts.Communicate(args.text, args.voice, **comm_kwargs)

    audio_chunks: list[bytes] = []
    word_boundaries: list[dict[str, Any]] = []
    sentence_boundaries: list[dict[str, Any]] = []

    async for chunk in communicate.stream():
        chunk_type = chunk.get("type")
        if chunk_type == "audio":
            data = chunk.get("data")
            if data:
                audio_chunks.append(data)
        elif chunk_type in ("WordBoundary", "SentenceBoundary"):
            # edge-tts offset & duration are in 100-nanosecond ticks (10,000 ticks = 1 ms)
            offset_ticks = int(chunk.get("offset") or 0)
            duration_ticks = int(chunk.get("duration") or 0)
            token_text = str(chunk.get("text") or "").strip()
            if not token_text:
                continue
            start_ms = round(offset_ticks / 10_000.0, 2)
            duration_ms = round(max(20.0, duration_ticks / 10_000.0), 2)
            end_ms = round(start_ms + duration_ms, 2)
            entry = {
                "word": token_text,
                "startMs": start_ms,
                "endMs": end_ms,
                "durationMs": duration_ms,
            }
            if chunk_type == "WordBoundary":
                word_boundaries.append(entry)
            else:
                sentence_boundaries.append(entry)

    audio_bytes = b"".join(audio_chunks)
    if not audio_bytes:
        raise RuntimeError("edge_tts returned 0 audio bytes.")

    media_path = Path(args.write_media)
    media_path.parent.mkdir(parents=True, exist_ok=True)
    media_path.write_bytes(audio_bytes)

    boundary_source = "WordBoundary"
    resolved_words = word_boundaries
    if not resolved_words and sentence_boundaries:
        boundary_source = "SentenceBoundary-interpolated"
        resolved_words = interpolate_words_from_sentences(sentence_boundaries)

    if args.write_words_json:
        words_json_path = Path(args.write_words_json)
        words_json_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "voice": args.voice,
            "boundarySource": boundary_source,
            "wordCount": len(resolved_words),
            "firstWordStartMs": resolved_words[0]["startMs"] if resolved_words else 0.0,
            "lastWordEndMs": resolved_words[-1]["endMs"] if resolved_words else 0.0,
            "words": resolved_words,
        }
        words_json_path.write_text(
            json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

    if args.write_subtitles:
        srt_path = Path(args.write_subtitles)
        srt_path.parent.mkdir(parents=True, exist_ok=True)
        srt_path.write_text(build_srt_from_words(resolved_words), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Synthesize edge-tts audio with exact millisecond WordBoundary JSON."
    )
    parser.add_argument("--voice", required=True)
    parser.add_argument("--text", required=True)
    parser.add_argument("--write-media", required=True)
    parser.add_argument("--write-subtitles", default="")
    parser.add_argument("--write-words-json", default="")
    parser.add_argument("--rate", default="")
    parser.add_argument("--pitch", default="")
    args = parser.parse_args()

    try:
        asyncio.run(synthesize(args))
    except Exception as exc:
        print(f"[edge_tts_synth] ERROR: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
