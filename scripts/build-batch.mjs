import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bundle} from '@remotion/bundler';
import {ensureBrowser, renderMedia, selectComposition} from '@remotion/renderer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EPISODES_DIR = path.join(ROOT_DIR, 'episodes');
const ASSETS_BGM_DIR = path.join(ROOT_DIR, 'assets', 'bgm');
const ASSETS_SFX_DIR = path.join(ROOT_DIR, 'assets', 'sfx');
const BUILD_DIR = path.join(ROOT_DIR, '.build');
const PUBLIC_STAGE_DIR = path.join(BUILD_DIR, 'public');
const OUT_DIR = path.join(ROOT_DIR, 'out');

const FPS = 30;
const WIDTH = 1080;
const HEIGHT = 1920;
const DEFAULT_VOICE = 'en-US-AndrewNeural';
const DEFAULT_BGM_VOLUME = 0.12;
const DEFAULT_TRANSITION_FRAMES = 12; // 0.40s smooth crossfade at 30fps
const LEAD_IN_FRAMES = 4; // 0.13s lead-in before narration starts
const PAUSE_AFTER_FRAMES = 10; // 0.33s natural breathing pause after scene narration
const OUTRO_TAIL_FRAMES = 16; // 0.53s smooth end hold/fade-out

const VALID_MOTIONS = new Set([
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
  'subtle-shake',
]);
const FALLBACK_MOTION_CYCLE = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, {recursive: true});
}

function fileExistsNonEmpty(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Step 1: Procedurally generate missing fallback SFX and BGM using FFmpeg lavfi
 * so CI and fresh clones never fail due to missing audio assets.
 */
function ensureFallbackAudioAssets() {
  ensureDir(ASSETS_BGM_DIR);
  ensureDir(ASSETS_SFX_DIR);

  const recipes = [
    {
      label: 'sfx/whoosh.mp3',
      target: path.join(ASSETS_SFX_DIR, 'whoosh.mp3'),
      args: [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'anoisesrc=color=pink:amplitude=0.65:duration=0.55:sample_rate=44100',
        '-af',
        'highpass=f=140,lowpass=f=1600,afade=t=in:st=0:d=0.18:curve=qsin,afade=t=out:st=0.18:d=0.37:curve=esin',
        '-b:a',
        '128k',
      ],
    },
    {
      label: 'sfx/pop.mp3',
      target: path.join(ASSETS_SFX_DIR, 'pop.mp3'),
      args: [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.75*exp(-22*t)*sin(2*PI*(480*t-950*t*t)):duration=0.18:sample_rate=44100',
        '-af',
        'afade=t=in:st=0:d=0.004,afade=t=out:st=0.12:d=0.06',
        '-b:a',
        '128k',
      ],
    },
    {
      label: 'sfx/cash.mp3',
      target: path.join(ASSETS_SFX_DIR, 'cash.mp3'),
      args: [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.45*exp(-18*t)*(sin(2*PI*1760*t)+0.6*sin(2*PI*2637*t)+0.35*sin(2*PI*3951*t)):duration=0.25:sample_rate=44100',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.55*exp(-5.5*t)*(sin(2*PI*2093*t)+0.7*sin(2*PI*3136*t)+0.45*sin(2*PI*4186*t)+0.25*sin(2*PI*6272*t)):duration=0.75:sample_rate=44100',
        '-filter_complex',
        '[1:a]adelay=90[bell];[0:a][bell]amix=inputs=2:duration=longest:normalize=0,afade=t=out:st=0.58:d=0.25',
        '-b:a',
        '128k',
      ],
    },
    {
      label: 'sfx/vine-boom.mp3',
      target: path.join(ASSETS_SFX_DIR, 'vine-boom.mp3'),
      args: [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.85*exp(-2.6*t)*(sin(2*PI*(36*t-10*exp(-9*t)))+0.45*sin(4*PI*(36*t-10*exp(-9*t)))+0.35*exp(-30*t)*sin(2*PI*135*t)):duration=1.15:sample_rate=44100',
        '-af',
        'lowpass=f=420,afade=t=in:st=0:d=0.005,afade=t=out:st=0.80:d=0.35',
        '-b:a',
        '128k',
      ],
    },
    {
      label: 'sfx/clock-tick.mp3',
      target: path.join(ASSETS_SFX_DIR, 'clock-tick.mp3'),
      args: [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.65*exp(-65*t)*(sin(2*PI*1150*t)+0.5*sin(2*PI*2450*t)):duration=0.15:sample_rate=44100',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.55*exp(-65*t)*(sin(2*PI*880*t)+0.5*sin(2*PI*1850*t)):duration=0.60:sample_rate=44100',
        '-filter_complex',
        '[1:a]adelay=420[tock];[0:a][tock]amix=inputs=2:duration=longest:normalize=0',
        '-b:a',
        '128k',
      ],
    },
    {
      label: 'bgm/bgm.mp3',
      target: path.join(ASSETS_BGM_DIR, 'bgm.mp3'),
      args: [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=exprs=0.22*(0.75+0.25*sin(2*PI*0.125*t))*sin(2*PI*110*t)+0.16*(0.75+0.25*sin(2*PI*0.1875*t))*sin(2*PI*164.81*t)+0.12*(0.8+0.2*sin(2*PI*0.09375*t))*sin(2*PI*196*t)+0.10*(0.7+0.3*sin(2*PI*0.15625*t))*sin(2*PI*261.63*t):duration=32:sample_rate=44100',
        '-f',
        'lavfi',
        '-i',
        'anoisesrc=color=brown:amplitude=0.035:duration=32:sample_rate=44100',
        '-filter_complex',
        '[0:a][1:a]amix=inputs=2:duration=longest:normalize=0,lowpass=f=900,afade=t=in:st=0:d=1.5:curve=qsin,afade=t=out:st=30.5:d=1.5:curve=qsin',
        '-b:a',
        '128k',
      ],
    },
  ];

  for (const recipe of recipes) {
    if (fileExistsNonEmpty(recipe.target)) {
      continue;
    }
    console.log(`[audio] Generating procedural fallback ${recipe.label} via FFmpeg lavfi...`);
    execFileSync('ffmpeg', [...recipe.args, recipe.target], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
}

/**
 * Detect working edge-tts command (`edge-tts` CLI or `python3 -m edge_tts`).
 */
function resolveEdgeTtsRunner() {
  const candidates = [
    {cmd: 'edge-tts', prefixArgs: []},
    {cmd: 'python3', prefixArgs: ['-m', 'edge_tts']},
    {cmd: 'python', prefixArgs: ['-m', 'edge_tts']},
  ];

  for (const candidate of candidates) {
    try {
      execFileSync(candidate.cmd, [...candidate.prefixArgs, '--version'], {
        stdio: 'pipe',
      });
      return candidate;
    } catch {
      // Try next candidate
    }
  }

  throw new Error(
    'Python edge-tts is not installed or not on PATH. Install with: pip install edge-tts'
  );
}

/**
 * Generate per-scene narration MP3 and SRT subtitles via edge-tts with retry resilience.
 */
async function synthesizeSceneSpeech({
  runner,
  voice,
  rate,
  pitch,
  text,
  mp3Path,
  srtPath,
}) {
  const cleanText = text.replace(/\s+/g, ' ').trim();
  const args = [
    ...runner.prefixArgs,
    `--voice=${voice}`,
    `--text=${cleanText}`,
    `--write-media=${mp3Path}`,
    `--write-subtitles=${srtPath}`,
  ];
  if (rate) {
    args.push(`--rate=${rate}`);
  }
  if (pitch) {
    args.push(`--pitch=${pitch}`);
  }

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      execFileSync(runner.cmd, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (fileExistsNonEmpty(mp3Path)) {
        return;
      }
      throw new Error('edge-tts exited cleanly but produced an empty MP3 file.');
    } catch (err) {
      lastError = err;
      if (attempt < 3) {
        const delayMs = attempt * 1500;
        console.warn(
          `[tts] Attempt ${attempt}/3 failed, retrying in ${delayMs}ms...`
        );
        await sleep(delayMs);
      }
    }
  }

  throw new Error(
    `Failed to generate TTS audio after 3 attempts: ${
      lastError?.stderr?.toString() || lastError?.message || String(lastError)
    }`
  );
}

/**
 * Inspect exact audio duration in seconds using ffprobe.
 */
function probeAudioDurationSeconds(audioPath) {
  const raw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ],
    {encoding: 'utf8'}
  ).trim();

  const durationSec = Number.parseFloat(raw);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid duration returned by ffprobe for ${audioPath}: "${raw}"`);
  }
  return durationSec;
}

/**
 * Split long text into punchy 5-8 word YouTube caption phrases (~44 chars max).
 */
function splitTextIntoPhrases(text, maxWords = 7, maxChars = 44) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) {
    return [];
  }

  const phrases = [];
  let current = [];

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidateLen =
      current.join(' ').length + (current.length > 0 ? 1 : 0) + word.length;

    if (
      current.length > 0 &&
      (current.length >= maxWords || candidateLen > maxChars)
    ) {
      phrases.push(current.join(' '));
      current = [word];
      continue;
    }

    current.push(word);

    const endsClause = /[.?!,:;—]$/.test(word);
    const remainingWords = words.length - 1 - i;
    if (endsClause && current.length >= 4 && remainingWords >= 2) {
      phrases.push(current.join(' '));
      current = [];
    }
  }

  if (current.length > 0) {
    phrases.push(current.join(' '));
  }

  return phrases;
}

/**
 * Parse SRT or WebVTT output from edge-tts (`--write-subtitles`).
 */
function parseSubtitleEntries(rawContent) {
  if (!rawContent || !rawContent.trim()) {
    return [];
  }

  const entries = [];
  const blocks = rawContent
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const timeRegex =
    /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((line) => timeRegex.test(line));
    if (timeIdx === -1) {
      continue;
    }

    const match = lines[timeIdx].match(timeRegex);
    if (!match) {
      continue;
    }

    const startSec =
      Number(match[1]) * 3600 +
      Number(match[2]) * 60 +
      Number(match[3]) +
      Number(match[4]) / 1000;
    const endSec =
      Number(match[5]) * 3600 +
      Number(match[6]) * 60 +
      Number(match[7]) +
      Number(match[8]) / 1000;

    const text = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (text && endSec > startSec) {
      entries.push({startSec, endSec, text});
    }
  }

  return entries;
}

/**
 * Build frame-accurate YouTube caption cues from edge-tts subtitles (handling
 * both word-level v7 cues and sentence-level v6 cues) with proportional fallback.
 */
function buildSceneCaptions({
  captionText,
  hasCustomCaptionOverride,
  srtContent,
  narrationStartFrame,
  narrationDurationFrames,
}) {
  const cleanCaption = captionText.replace(/\s+/g, ' ').trim();
  if (!cleanCaption || narrationDurationFrames <= 0) {
    return [];
  }

  const maxSceneEndFrame = narrationStartFrame + narrationDurationFrames + 3;
  const parsedEntries = hasCustomCaptionOverride
    ? []
    : parseSubtitleEntries(srtContent);

  let rawCues = [];

  if (parsedEntries.length > 0) {
    const totalWords = parsedEntries.reduce(
      (sum, e) => sum + e.text.split(/\s+/).filter(Boolean).length,
      0
    );
    const avgWordsPerEntry = totalWords / parsedEntries.length;

    if (avgWordsPerEntry <= 2.6) {
      // Word-boundary SRT cues: group consecutive words into 5-8 word phrases
      let groupWords = [];
      let groupStartSec = 0;
      let groupEndSec = 0;

      const flushGroup = () => {
        if (groupWords.length > 0) {
          rawCues.push({
            startSec: groupStartSec,
            endSec: Math.max(groupEndSec, groupStartSec + 0.2),
            text: groupWords.join(' '),
          });
          groupWords = [];
        }
      };

      for (let i = 0; i < parsedEntries.length; i++) {
        const entry = parsedEntries[i];
        const candidateLen =
          groupWords.join(' ').length +
          (groupWords.length > 0 ? 1 : 0) +
          entry.text.length;

        if (
          groupWords.length > 0 &&
          (groupWords.length >= 7 || candidateLen > 44)
        ) {
          flushGroup();
        }

        if (groupWords.length === 0) {
          groupStartSec = entry.startSec;
        }
        groupWords.push(entry.text);
        groupEndSec = entry.endSec;

        const endsClause = /[.?!,:;—]$/.test(entry.text);
        const remaining = parsedEntries.length - 1 - i;
        if (endsClause && groupWords.length >= 4 && remaining >= 2) {
          flushGroup();
        }
      }
      flushGroup();
    } else {
      // Phrase/sentence SRT cues: sub-split any overly long cues proportionally
      for (const entry of parsedEntries) {
        const subPhrases = splitTextIntoPhrases(entry.text, 7, 44);
        if (subPhrases.length <= 1) {
          rawCues.push(entry);
        } else {
          const totalChars = subPhrases.reduce((s, p) => s + p.length, 0) || 1;
          const spanSec = entry.endSec - entry.startSec;
          let cursorSec = entry.startSec;

          for (const phrase of subPhrases) {
            const sliceSec = spanSec * (phrase.length / totalChars);
            rawCues.push({
              startSec: cursorSec,
              endSec: cursorSec + sliceSec,
              text: phrase,
            });
            cursorSec += sliceSec;
          }
        }
      }
    }
  }

  // Fallback to proportional phrase distribution across narrationDurationFrames
  if (rawCues.length === 0) {
    const phrases = splitTextIntoPhrases(cleanCaption, 7, 44);
    const totalChars = phrases.reduce((s, p) => s + p.length, 0) || 1;
    let cursorFrame = narrationStartFrame;

    return phrases.map((phrase, idx) => {
      const remainingPhrases = phrases.length - idx;
      const sliceFrames =
        remainingPhrases === 1
          ? narrationStartFrame + narrationDurationFrames - cursorFrame
          : Math.max(
              10,
              Math.round(narrationDurationFrames * (phrase.length / totalChars))
            );
      const startFrame = cursorFrame;
      const endFrame = Math.min(maxSceneEndFrame, startFrame + sliceFrames);
      cursorFrame = endFrame;
      return {text: phrase, startFrame, endFrame: Math.max(startFrame + 6, endFrame)};
    });
  }

  // Convert second-based cues to non-overlapping 30fps episode frames
  const frameCues = rawCues.map((cue) => {
    const startFrame =
      narrationStartFrame + Math.max(0, Math.round(cue.startSec * FPS));
    const endFrame = Math.min(
      maxSceneEndFrame,
      Math.max(
        startFrame + 8,
        narrationStartFrame + Math.ceil(cue.endSec * FPS) + 2
      )
    );
    return {
      text: cue.text,
      startFrame,
      endFrame,
    };
  });

  for (let i = 0; i < frameCues.length - 1; i++) {
    if (frameCues[i].endFrame > frameCues[i + 1].startFrame) {
      frameCues[i].endFrame = frameCues[i + 1].startFrame;
    }
  }

  return frameCues.filter((c) => c.endFrame > c.startFrame);
}

/**
 * Scan `episodes/*` and return only folders containing BOTH `episode.json` AND `01.png`.
 */
function discoverReadyEpisodes() {
  if (!fs.existsSync(EPISODES_DIR)) {
    return [];
  }

  const filterRaw = (process.env.EPISODE_FILTER || '').trim();
  const filterSet = filterRaw
    ? new Set(
        filterRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    : null;

  const entries = fs
    .readdirSync(EPISODES_DIR, {withFileTypes: true})
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name)
    .sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'}));

  const ready = [];
  for (const folderName of entries) {
    if (filterSet && !filterSet.has(folderName)) {
      continue;
    }

    const epDir = path.join(EPISODES_DIR, folderName);
    const hasJson = fs.existsSync(path.join(epDir, 'episode.json'));
    const hasFirstPng = fs.existsSync(path.join(epDir, '01.png'));

    if (hasJson && hasFirstPng) {
      ready.push({id: folderName, dir: epDir});
    } else {
      console.log(
        `[scan] Skipping episodes/${folderName} (requires BOTH episode.json and 01.png)`
      );
    }
  }

  return ready;
}

function resolveSceneImageFile(epDir, scene, sceneIndex) {
  const padded = String(sceneIndex + 1).padStart(2, '0');
  const candidates = [];

  if (typeof scene.image === 'string' && scene.image.trim()) {
    candidates.push(scene.image.trim());
  }
  candidates.push(`${padded}.png`, `${sceneIndex + 1}.png`);

  for (const candidate of candidates) {
    const fullPath = path.join(epDir, candidate);
    if (fs.existsSync(fullPath)) {
      return {fileName: path.basename(candidate), fullPath};
    }
  }

  throw new Error(
    `Missing image for scene #${sceneIndex + 1} in ${epDir} (expected ${
      scene.image || `${padded}.png`
    })`
  );
}

function resolveSceneSfx(scene, sceneIndex, availableSfxFiles) {
  const rawSfx = scene.sfx;

  if (
    rawSfx === false ||
    rawSfx === null ||
    (typeof rawSfx === 'string' &&
      /^(none|off|silent|false|null)$/i.test(rawSfx.trim()))
  ) {
    return null;
  }

  if (typeof rawSfx === 'string' && rawSfx.trim()) {
    const cleaned = rawSfx.trim();
    const withExt = cleaned.toLowerCase().endsWith('.mp3')
      ? cleaned
      : `${cleaned}.mp3`;
    if (availableSfxFiles.has(withExt)) {
      return `sfx/${withExt}`;
    }
    console.warn(
      `[sfx] "${withExt}" not found in assets/sfx/, falling back to sfx/whoosh.mp3`
    );
    return availableSfxFiles.has('whoosh.mp3') ? 'sfx/whoosh.mp3' : null;
  }

  // Default subtle whoosh on scene transitions (sceneIndex > 0) when sfx is omitted
  if (sceneIndex > 0 && availableSfxFiles.has('whoosh.mp3')) {
    return 'sfx/whoosh.mp3';
  }

  return null;
}

function copyDirectoryFiles(srcDir, destDir) {
  ensureDir(destDir);
  const files = new Set();
  if (!fs.existsSync(srcDir)) {
    return files;
  }
  for (const entry of fs.readdirSync(srcDir, {withFileTypes: true})) {
    if (!entry.isFile() || entry.name.startsWith('.')) {
      continue;
    }
    fs.copyFileSync(
      path.join(srcDir, entry.name),
      path.join(destDir, entry.name)
    );
    files.add(entry.name);
  }
  return files;
}

async function prepareEpisode({
  episode,
  ttsRunner,
  availableBgmFiles,
  availableSfxFiles,
}) {
  const jsonPath = path.join(episode.dir, 'episode.json');
  const rawJson = fs.readFileSync(jsonPath, 'utf8');
  const config = JSON.parse(rawJson);

  if (!Array.isArray(config.scenes) || config.scenes.length === 0) {
    throw new Error(`${jsonPath} must contain a non-empty "scenes" array.`);
  }

  const voice =
    typeof config.voice === 'string' && config.voice.trim()
      ? config.voice.trim()
      : DEFAULT_VOICE;
  const rate =
    typeof config.rate === 'string' && config.rate.trim()
      ? config.rate.trim()
      : '';
  const pitch =
    typeof config.pitch === 'string' && config.pitch.trim()
      ? config.pitch.trim()
      : '';

  const requestedBgm =
    config.bgm === false || config.bgm === null
      ? null
      : typeof config.bgm === 'string' && config.bgm.trim()
      ? config.bgm.trim()
      : 'bgm.mp3';

  let bgmPath = null;
  if (requestedBgm) {
    const bgmFile = requestedBgm.toLowerCase().endsWith('.mp3')
      ? requestedBgm
      : `${requestedBgm}.mp3`;
    if (availableBgmFiles.has(bgmFile)) {
      bgmPath = `bgm/${bgmFile}`;
    } else if (availableBgmFiles.has('bgm.mp3')) {
      bgmPath = 'bgm/bgm.mp3';
    }
  }

  const bgmVolume =
    typeof config.bgmVolume === 'number' &&
    config.bgmVolume >= 0 &&
    config.bgmVolume <= 1
      ? config.bgmVolume
      : DEFAULT_BGM_VOLUME;

  const transitionFrames =
    typeof config.transitionFrames === 'number' && config.transitionFrames >= 0
      ? Math.round(config.transitionFrames)
      : DEFAULT_TRANSITION_FRAMES;

  const stageEpDir = path.join(PUBLIC_STAGE_DIR, 'episodes', episode.id);
  ensureDir(stageEpDir);

  console.log(
    `\n[episode:${episode.id}] Preparing ${config.scenes.length} scenes (voice: ${voice})...`
  );

  const preparedScenes = [];
  let timelineCursorFrame = 0;

  for (let i = 0; i < config.scenes.length; i++) {
    const scene = config.scenes[i] || {};
    const paddedIdx = String(i + 1).padStart(2, '0');

    // 1. Stage scene PNG/image
    const resolvedImg = resolveSceneImageFile(episode.dir, scene, i);
    const stagedImgName = `img_${paddedIdx}_${resolvedImg.fileName}`;
    fs.copyFileSync(resolvedImg.fullPath, path.join(stageEpDir, stagedImgName));
    const imagePath = `episodes/${episode.id}/${stagedImgName}`;

    // 2. Narration TTS + exact ffprobe duration
    const rawNarration =
      scene.text ?? scene.narration ?? scene.script ?? '';
    const narrationText = String(rawNarration).replace(/\s+/g, ' ').trim();

    let narrationPath = null;
    let narrationDurationFrames = 0;
    let srtContent = '';

    if (narrationText.length > 0) {
      const mp3Name = `narration_${paddedIdx}.mp3`;
      const srtName = `narration_${paddedIdx}.srt`;
      const stagedMp3Path = path.join(stageEpDir, mp3Name);
      const stagedSrtPath = path.join( BUILD_DIR, `${episode.id}_${srtName}` );

      await synthesizeSceneSpeech({
        runner: ttsRunner,
        voice: typeof scene.voice === 'string' && scene.voice.trim() ? scene.voice.trim() : voice,
        rate: typeof scene.rate === 'string' && scene.rate.trim() ? scene.rate.trim() : rate,
        pitch: typeof scene.pitch === 'string' && scene.pitch.trim() ? scene.pitch.trim() : pitch,
        text: narrationText,
        mp3Path: stagedMp3Path,
        srtPath: stagedSrtPath,
      });

      const exactSeconds = probeAudioDurationSeconds(stagedMp3Path);
      narrationDurationFrames = Math.max(1, Math.ceil(exactSeconds * FPS));
      narrationPath = `episodes/${episode.id}/${mp3Name}`;

      if (fs.existsSync(stagedSrtPath)) {
        srtContent = fs.readFileSync(stagedSrtPath, 'utf8');
      }

      console.log(
        `  - Scene ${paddedIdx}: ${exactSeconds.toFixed(2)}s -> ${narrationDurationFrames} frames (${scene.motion || 'auto'})`
      );
    } else {
      const silentSec =
        typeof scene.durationSec === 'number' && scene.durationSec > 0
          ? scene.durationSec
          : 2.5;
      narrationDurationFrames = Math.round(silentSec * FPS);
      console.log(
        `  - Scene ${paddedIdx}: (silent) ${silentSec.toFixed(2)}s -> ${narrationDurationFrames} frames`
      );
    }

    // 3. Motion, SFX & exact 30fps timeline positions
    const rawMotion = typeof scene.motion === 'string' ? scene.motion.trim() : '';
    const motion = VALID_MOTIONS.has(rawMotion)
      ? rawMotion
      : FALLBACK_MOTION_CYCLE[i % FALLBACK_MOTION_CYCLE.length];

    const sfxPath = resolveSceneSfx(scene, i, availableSfxFiles);
    const defaultSfxVol = typeof scene.sfx === 'string' ? 0.48 : 0.35;
    const sfxVolume =
      typeof scene.sfxVolume === 'number' && scene.sfxVolume >= 0
        ? scene.sfxVolume
        : defaultSfxVol;

    const startFrame = timelineCursorFrame;
    const narrationStartFrame = startFrame + LEAD_IN_FRAMES;
    const sceneStrideFrames = Math.max(
      45,
      LEAD_IN_FRAMES + narrationDurationFrames + PAUSE_AFTER_FRAMES
    );

    const isLastScene = i === config.scenes.length - 1;
    const visualDurationFrames = isLastScene
      ? sceneStrideFrames + OUTRO_TAIL_FRAMES
      : sceneStrideFrames + transitionFrames;
    const fadeInFrames = i === 0 ? 0 : transitionFrames;

    const hasCustomCaptionOverride =
      typeof scene.caption === 'string' &&
      scene.caption.trim() !== narrationText;
    const captionText =
      scene.caption === false || scene.caption === null
        ? ''
        : typeof scene.caption === 'string'
        ? scene.caption
        : narrationText;

    const captions =
      narrationPath && captionText
        ? buildSceneCaptions({
            captionText,
            hasCustomCaptionOverride,
            srtContent,
            narrationStartFrame,
            narrationDurationFrames,
          })
        : [];

    preparedScenes.push({
      id: `${episode.id}-scene-${paddedIdx}`,
      index: i,
      imagePath,
      narrationPath,
      sfxPath,
      sfxVolume,
      motion,
      startFrame,
      visualDurationFrames,
      fadeInFrames,
      narrationStartFrame,
      narrationDurationFrames,
      captions,
    });

    timelineCursorFrame += sceneStrideFrames;
  }

  const totalDurationFrames = timelineCursorFrame + OUTRO_TAIL_FRAMES;

  return {
    episodeId: episode.id,
    title: typeof config.title === 'string' ? config.title : episode.id,
    fps: FPS,
    width: WIDTH,
    height: HEIGHT,
    totalDurationFrames,
    bgmPath,
    bgmVolume,
    scenes: preparedScenes,
  };
}

function formatDuration(frames) {
  const totalSec = Math.round(frames / FPS);
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

async function main() {
  console.log('=== Story One USA - Automated 2D Batch Video Builder ===');

  // 1. Ensure procedural fallback SFX & BGM exist
  ensureFallbackAudioAssets();

  // 2. Discover ready episodes (both episode.json and 01.png required)
  const readyEpisodes = discoverReadyEpisodes();
  if (readyEpisodes.length === 0) {
    console.log(
      '\n[done] No ready episodes found (each ready folder needs BOTH episode.json and 01.png).'
    );
    return;
  }

  console.log(
    `\n[scan] Found ${readyEpisodes.length} ready episode(s): ${readyEpisodes
      .map((e) => e.id)
      .join(', ')}`
  );

  const ttsRunner = resolveEdgeTtsRunner();

  // 3. Prepare clean staging directory for Remotion staticFile()
  fs.rmSync(BUILD_DIR, {recursive: true, force: true});
  ensureDir(PUBLIC_STAGE_DIR);
  ensureDir(OUT_DIR);

  const availableBgmFiles = copyDirectoryFiles(
    ASSETS_BGM_DIR,
    path.join(PUBLIC_STAGE_DIR, 'bgm')
  );
  const availableSfxFiles = copyDirectoryFiles(
    ASSETS_SFX_DIR,
    path.join(PUBLIC_STAGE_DIR, 'sfx')
  );

  const preparedPayloads = [];
  for (const episode of readyEpisodes) {
    const props = await prepareEpisode({
      episode,
      ttsRunner,
      availableBgmFiles,
      availableSfxFiles,
    });
    preparedPayloads.push(props);
  }

  // 4. Ensure Headless Chrome & bundle Remotion project once with all staged assets
  console.log('\n[remotion] Ensuring Chrome Headless Shell is ready...');
  await ensureBrowser();

  console.log('[remotion] Bundling Remotion composition...');
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT_DIR, 'src', 'index.ts'),
    publicDir: PUBLIC_STAGE_DIR,
  });

  // 5. Render each episode at 1080x1920 (9:16) 30fps using H.264 (-crf 23 -preset fast)
  for (const episodeProps of preparedPayloads) {
    const outputLocation = path.join(OUT_DIR, `${episodeProps.episodeId}.mp4`);
    console.log(
      `\n[render:${episodeProps.episodeId}] Rendering ${
        episodeProps.totalDurationFrames
      } frames (${formatDuration(
        episodeProps.totalDurationFrames
      )}) -> out/${episodeProps.episodeId}.mp4`
    );

    const composition = await selectComposition({
      serveUrl,
      id: 'EpisodeVideo',
      inputProps: episodeProps,
    });

    let lastLoggedDecile = -1;
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      crf: 23,
      x264Preset: 'fast',
      pixelFormat: 'yuv420p',
      audioBitrate: '160k',
      inputProps: episodeProps,
      outputLocation,
      onProgress: ({progress}) => {
        const decile = Math.floor(progress * 10);
        if (decile > lastLoggedDecile) {
          lastLoggedDecile = decile;
          console.log(
            `  [render:${episodeProps.episodeId}] ${Math.round(progress * 100)}%`
          );
        }
      },
    });

    const sizeMb = (fs.statSync(outputLocation).size / (1024 * 1024)).toFixed(2);
    console.log(
      `[render:${episodeProps.episodeId}] Completed: out/${episodeProps.episodeId}.mp4 (${sizeMb} MB)`
    );
  }

  console.log('\n=== Batch render finished successfully! ===');
}

main().catch((err) => {
  console.error('\n[FATAL] Batch video build failed:', err);
  process.exit(1);
});
