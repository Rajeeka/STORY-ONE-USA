# STORY-ONE-USA — Automated 2D Video Rendering Pipeline

Cloud-only `1080x1920` (9:16 vertical portrait, 30fps) 2D animation video rendering pipeline for YouTube Shorts and Reels, powered by **Remotion**, **Edge TTS**, **FFmpeg**, and **GitHub Actions**, with automatic MP4 delivery straight to **Telegram**.

All heavy rendering runs inside GitHub's `ubuntu-latest` runner so zero local CPU or RAM is consumed.

---

## 1. One-Time GitHub Secrets Setup

In your GitHub repository, navigate to **Settings → Secrets and variables → Actions** and add:

| Secret Name | Description |
| :--- | :--- |
| `TELEGRAM_BOT_TOKEN` | Token from `@BotFather` (e.g. `123456789:ABCdef...`) |
| `TELEGRAM_CHAT_ID` | Your destination Telegram chat/channel ID (e.g. `123456789` or `-100...`) |

---

## 2. Folder Structure

```text
.
├── .github/workflows/render-videos.yml   # Cloud CI renderer + Telegram delivery
├── assets/
│   ├── bgm/                              # Custom bgm.mp3 (auto-generated via FFmpeg lavfi if missing)
│   └── sfx/                              # whoosh, pop, cash, vine-boom, clock-tick (auto-generated if missing)
├── episodes/
│   ├── episode.example.json              # Sample episode schema template
│   ├── ep_1/                             # Drop episode.json + 01.png / 01.mp4, 02.png / 02.mp4, ...
│   ├── ep_2/
│   └── ep_3/
├── scripts/
│   └── build-batch.mjs                   # Fallback audio, Edge TTS, ffprobe timing & Remotion render
└── src/                                  # 1080x1920 9:16 30fps Remotion composition, 2.5D motions & captions
```

---

## 3. Episode Format (`episodes/ep_1/episode.json`)

An episode folder is rendered **only** when it contains `episode.json` and either `01.png` or `01.mp4`. Each scene automatically prefers `<NN>.mp4` (looped via `<OffthreadVideo>`) when present, and falls back to `<NN>.png` with 2.5D Ken Burns camera motion (`1.08x–1.18x`).

```json
{
  "title": "Episode 1",
  "voice": "en-US-AndrewNeural",
  "bgm": "bgm.mp3",
  "bgmVolume": 0.12,
  "scenes": [
    {
      "image": "01.png",
      "text": "Most people think getting ahead requires working eighty hours a week.",
      "motion": "zoom-in",
      "sfx": "vine-boom"
    },
    {
      "image": "02.png",
      "text": "Until one quiet Tuesday morning changed everything in less than ten minutes.",
      "motion": "pan-right",
      "sfx": "clock-tick"
    }
  ]
}
```

### Supported `motion` Values
- `zoom-in` — Smooth 2.5D push-in
- `zoom-out` — Smooth 2.5D pull-back
- `pan-left` — Overscaled horizontal glide right-to-left (no black edges)
- `pan-right` — Overscaled horizontal glide left-to-right (no black edges)
- `subtle-shake` — Gentle handheld camera sway with micro-push

### Supported `sfx` Values
- Built-in procedural fallbacks (or drop your own `.mp3` files into `assets/sfx/`):
  `whoosh`, `pop`, `cash`, `vine-boom`, `clock-tick`
- Set `"sfx": "none"` to disable SFX for a specific scene (when omitted, scene transitions default to a subtle `whoosh`).

---

## 4. Production Workflow

1. **Draft script freely:** Commit and push `episodes/ep_1/episode.json` anytime. Pushing JSON alone **will not** trigger GitHub Actions.
2. **Push scene artwork:** Add `01.png`, `02.png`, … into `episodes/ep_1/` and push to `main`.
3. **Receive finished MP4:** GitHub Actions automatically synthesizes voiceovers, computes exact 30fps timings, renders `out/ep_1.mp4` (`H.264`, `-crf 23 -preset fast`), uploads a 7-day workflow artifact backup, and sends the MP4 directly to your Telegram chat (`sendVideo`, with automatic `sendDocument` fallback if >48 MB).
4. **Manual trigger:** You can also run **Actions → Render 2D Animation Episodes → Run workflow** (optionally specifying a single folder like `ep_1`).
