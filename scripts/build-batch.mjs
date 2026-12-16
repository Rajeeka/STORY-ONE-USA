import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bundle} from '@remotion/bundler';
import {ensureBrowser, renderMedia, selectComposition} from '@remotion/renderer';

/**
 * @typedef {'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'pan-up' | 'subtle-shake'} MotionType
 * @typedef {'bouncy-talk' | 'impact-slam' | 'panic-shake' | 'whip-pan' | 'dramatic-zoom'} AnimPresetType
 * @typedef {'sweat-drops' | 'anger-vein' | 'shock-marks' | 'speed-lines' | 'money-burst' | 'heart-break' | 'none'} VectorEffectType
 * @typedef {'hybrid-video' | 'static-image' | 'procedural-stickman'} SceneRenderMode
 * @typedef {{ text: string; startFrame: number; endFrame: number }} CaptionCue
 * @typedef {{ cmd: string; prefixArgs: string[] }} TtsRunner
 * @typedef {{ id: string; dir: string }} EpisodeFolder
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EPISODES_DIR = path.join(ROOT_DIR, 'episodes');
const ASSETS_BGM_DIR = path.join(ROOT_DIR, 'assets', 'bgm');
const ASSETS_SFX_DIR = path.join(ROOT_DIR, 'assets', 'sfx');
const BUILD_DIR = path.join(ROOT_DIR, '.build');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const OUT_DIR = path.join(ROOT_DIR, 'out');

const FPS = 30;
const WIDTH = 1080;
const HEIGHT = 1920;
const DEFAULT_VOICE = 'en-US-AndrewNeural';
const DEFAULT_BGM_VOLUME = 0.12;
const DEFAULT_TRANSITION_FRAMES = 6; // 0.20s fast 6-frame whip-pan cut at 30fps
const LEAD_IN_FRAMES = 4; // 0.13s lead-in before narration starts
const PAUSE_AFTER_FRAMES = 8; // 0.27s tight viral Shorts pause after scene narration
const OUTRO_TAIL_FRAMES = 16; // 0.53s smooth end hold/fade-out

const TTS_POLITE_DELAY_MS = 800;
const EDGE_TTS_MAX_ATTEMPTS = 5;
const EDGE_TTS_BACKOFF_MS = [2000, 4000, 7000, 11000];
const FEMALE_US_NEURAL_VOICES = [
  'en-US-AvaNeural',
  'en-US-JennyNeural',
  'en-US-AriaNeural',
  'en-US-EmmaNeural',
];
const MALE_US_NEURAL_VOICES = [
  'en-US-AndrewNeural',
  'en-US-BrianNeural',
  'en-US-ChristopherNeural',
  'en-US-GuyNeural',
];
const MALE_GTTS_PITCH_FILTER = 'asetrate=24000*0.86,aresample=24000,atempo=1.16';

let hasIssuedTtsRequest = false;

/** @type {Set<string>} */
const VALID_MOTIONS = new Set([
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
  'pan-up',
  'subtle-shake',
]);

/** @type {Set<string>} */
const VALID_ANIM_PRESETS = new Set([
  'bouncy-talk',
  'impact-slam',
  'panic-shake',
  'whip-pan',
  'dramatic-zoom',
]);

/** @type {Set<string>} */
const VALID_VECTOR_EFFECTS = new Set([
  'sweat-drops',
  'anger-vein',
  'shock-marks',
  'speed-lines',
  'money-burst',
  'heart-break',
  'none',
]);

/** @type {MotionType[]} */
const FALLBACK_MOTION_CYCLE = ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'];

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} dirPath
 */
function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, {recursive: true});
}

/**
 * @param {string} filePath
 * @returns {boolean}
 */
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
    console.log(
      `[audio] Generating procedural fallback ${recipe.label} via FFmpeg lavfi...`
    );
    execFileSync('ffmpeg', [...recipe.args, recipe.target], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
}

/**
 * Detect working edge-tts command (`edge-tts` CLI or `python3 -m edge_tts`).
 * @returns {TtsRunner | null}
 */
function resolveEdgeTtsRunner() {
  /** @type {TtsRunner[]} */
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

  return null;
}

/**
 * Detect working gtts-cli command (`gtts-cli` or `python3 -m gtts.cli`).
 * @returns {TtsRunner | null}
 */
function resolveGttsRunner() {
  /** @type {TtsRunner[]} */
  const candidates = [
    {cmd: 'gtts-cli', prefixArgs: []},
    {cmd: 'python3', prefixArgs: ['-m', 'gtts.cli']},
    {cmd: 'python', prefixArgs: ['-m', 'gtts.cli']},
  ];

  for (const candidate of candidates) {
    try {
      execFileSync(candidate.cmd, [...candidate.prefixArgs, '--help'], {
        stdio: 'pipe',
      });
      return candidate;
    } catch {
      // Try next candidate
    }
  }

  return null;
}

/**
 * Sanitize narration text for CLI TTS invocation (collapse whitespace, strip
 * control chars, and avoid leading hyphens being parsed as CLI flags).
 * @param {string} rawText
 * @returns {string}
 */
function sanitizeTtsText(rawText) {
  return rawText
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^-+\s*/, '');
}

/**
 * Detect whether the requested voice/episode narrator is female or male.
 * @param {string} requestedVoice
 * @param {string} [narratorGender]
 * @returns {'female' | 'male'}
 */
function detectVoiceGender(requestedVoice, narratorGender = '') {
  const normalizedGender = String(narratorGender || '')
    .trim()
    .toLowerCase();
  if (normalizedGender === 'female') {
    return 'female';
  }
  if (normalizedGender === 'male') {
    return 'male';
  }
  if (/(Ava|Jenny|Aria|Emma|Michelle|Ana)/i.test(requestedVoice)) {
    return 'female';
  }
  return 'male';
}

/**
 * Normalize a requested voice identifier (supporting shorthand names like "Ava" or "Andrew")
 * and guarantee gender alignment when `narratorGender` overrides a template voice.
 * @param {string} rawVoice
 * @param {'female' | 'male'} gender
 * @returns {string[]}
 */
function buildGenderVoiceRotation(rawVoice, gender) {
  /** @type {Record<string, string>} */
  const shorthandMap = {
    ava: 'en-US-AvaNeural',
    jenny: 'en-US-JennyNeural',
    aria: 'en-US-AriaNeural',
    emma: 'en-US-EmmaNeural',
    andrew: 'en-US-AndrewNeural',
    brian: 'en-US-BrianNeural',
    christopher: 'en-US-ChristopherNeural',
    guy: 'en-US-GuyNeural',
  };

  const trimmed = String(rawVoice || '').trim();
  const mapped = shorthandMap[trimmed.toLowerCase()] || trimmed;
  const genderPool =
    gender === 'female' ? FEMALE_US_NEURAL_VOICES : MALE_US_NEURAL_VOICES;

  const isKnownFemale = /(Ava|Jenny|Aria|Emma|Michelle|Ana)/i.test(mapped);
  const isKnownMale =
    /(Andrew|Brian|Christopher|Guy|Davis|Eric|Roger|Steffan)/i.test(mapped);

  const hasGenderConflict =
    !mapped ||
    (gender === 'female' && isKnownMale) ||
    (gender === 'male' && isKnownFemale);

  const primaryVoice = hasGenderConflict ? genderPool[0] : mapped;
  return [
    primaryVoice,
    ...genderPool.filter((candidate) => candidate !== primaryVoice),
  ];
}

/**
 * Generate per-scene narration MP3 and SRT subtitles via edge-tts with:
 * - Polite 800ms pacing between consecutive scene TTS requests
 * - 5 retries with exponential backoff (2000ms, 4000ms, 7000ms, 11000ms)
 * - Gender-aware US Neural voice rotation across retries
 * - Automatic gtts-cli fallback (with male FFmpeg pitch-lowering filter for male voices)
 * @param {{
 *   runner: TtsRunner | null;
 *   gttsRunner: TtsRunner | null;
 *   voice: string;
 *   narratorGender?: string;
 *   rate: string;
 *   pitch: string;
 *   text: string;
 *   mp3Path: string;
 *   srtPath: string;
 * }} opts
 */
async function synthesizeSceneSpeech({
  runner,
  gttsRunner,
  voice,
  narratorGender = '',
  rate,
  pitch,
  text,
  mp3Path,
  srtPath,
}) {
  // Polite 800ms delay between consecutive scene TTS requests to prevent IP rate-limiting
  if (hasIssuedTtsRequest) {
    await sleep(TTS_POLITE_DELAY_MS);
  }
  hasIssuedTtsRequest = true;

  const cleanText = sanitizeTtsText(text);
  if (!cleanText) {
    throw new Error('Cannot synthesize empty TTS text.');
  }

  const gender = detectVoiceGender(voice || '', narratorGender);
  const voiceRotation = buildGenderVoiceRotation(voice || '', gender);
  const requestedVoice = voiceRotation[0];

  /** @type {any} */
  let lastEdgeError = null;

  if (runner) {
    for (let attempt = 1; attempt <= EDGE_TTS_MAX_ATTEMPTS; attempt++) {
      const attemptVoice =
        voiceRotation[(attempt - 1) % voiceRotation.length] || requestedVoice;

      // Remove any partial 0-byte artifacts left by a dropped 1006 WebSocket
      fs.rmSync(mp3Path, {force: true});
      fs.rmSync(srtPath, {force: true});

      const args = [
        ...runner.prefixArgs,
        `--voice=${attemptVoice}`,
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

      try {
        execFileSync(runner.cmd, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (fileExistsNonEmpty(mp3Path)) {
          if (attempt > 1) {
            console.log(
              `    [tts] Recovered on edge-tts attempt ${attempt}/${EDGE_TTS_MAX_ATTEMPTS} using ${gender} voice "${attemptVoice}".`
            );
          }
          return;
        }
        throw new Error(
          'edge-tts exited cleanly but produced an empty MP3 file.'
        );
      } catch (err) {
        lastEdgeError = err;
        const errDetail =
          /** @type {any} */ (err)?.stderr?.toString()?.trim() ||
          /** @type {any} */ (err)?.message ||
          String(err);

        if (attempt < EDGE_TTS_MAX_ATTEMPTS) {
          const delayMs =
            EDGE_TTS_BACKOFF_MS[
              Math.min(attempt - 1, EDGE_TTS_BACKOFF_MS.length - 1)
            ];
          const nextVoice =
            voiceRotation[attempt % voiceRotation.length] || requestedVoice;
          console.warn(
            `    [tts] edge-tts attempt ${attempt}/${EDGE_TTS_MAX_ATTEMPTS} (${attemptVoice}) failed (${errDetail.slice(
              0,
              140
            )}). Retrying in ${delayMs}ms with ${gender} backup "${nextVoice}"...`
          );
          await sleep(delayMs);
        } else {
          console.warn(
            `    [tts] All ${EDGE_TTS_MAX_ATTEMPTS} edge-tts attempts exhausted (${errDetail.slice(
              0,
              160
            )}). Falling back to gtts-cli (${gender})...`
          );
        }
      }
    }
  } else {
    console.warn(
      `    [tts] edge-tts binary unavailable; using gtts-cli fallback (${gender}) directly...`
    );
  }

  // Automatic fallback: Python gtts-cli (`gtts-cli "<sanitized text>" --lang en --tld com --output <outPath>`)
  const activeGtts = gttsRunner ?? resolveGttsRunner();
  if (!activeGtts) {
    throw new Error(
      `All edge-tts attempts failed and gtts-cli is not installed (install with: pip install --upgrade edge-tts gTTS). Last edge-tts error: ${
        lastEdgeError?.stderr?.toString() ||
        lastEdgeError?.message ||
        String(lastEdgeError)
      }`
    );
  }

  fs.rmSync(mp3Path, {force: true});
  fs.rmSync(srtPath, {force: true});

  const gttsOutputPath =
    gender === 'male' ? `${mp3Path}.gtts-raw.mp3` : mp3Path;
  fs.rmSync(gttsOutputPath, {force: true});

  execFileSync(
    activeGtts.cmd,
    [
      ...activeGtts.prefixArgs,
      cleanText,
      '--lang',
      'en',
      '--tld',
      'com',
      '--output',
      gttsOutputPath,
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  if (!fileExistsNonEmpty(gttsOutputPath)) {
    throw new Error('gtts-cli fallback exited without producing a valid MP3.');
  }

  if (gender === 'male') {
    try {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          gttsOutputPath,
          '-af',
          MALE_GTTS_PITCH_FILTER,
          '-b:a',
          '128k',
          mp3Path,
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
    } finally {
      fs.rmSync(gttsOutputPath, {force: true});
    }

    if (!fileExistsNonEmpty(mp3Path)) {
      throw new Error(
        'FFmpeg male pitch-shift filter failed to produce a valid MP3 from gtts-cli output.'
      );
    }
    console.log(
      '    [tts] Generated male scene narration via gtts-cli + FFmpeg pitch-lower filter.'
    );
    return;
  }

  console.log(
    '    [tts] Generated female scene narration via standard gtts-cli fallback.'
  );
}

/**
 * Inspect exact media (MP3 or MP4) duration in seconds using ffprobe.
 * @param {string} mediaPath
 * @returns {number}
 */
function probeMediaDurationSeconds(mediaPath) {
  const raw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      mediaPath,
    ],
    {encoding: 'utf8'}
  ).trim();

  const durationSec = Number.parseFloat(raw);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(
      `Invalid duration returned by ffprobe for ${mediaPath}: "${raw}"`
    );
  }
  return durationSec;
}

/**
 * Split text into punchy 3-to-4-word Shorts caption chunks.
 * @param {string} text
 * @param {number} [maxWords]
 * @param {number} [maxChars]
 * @returns {string[]}
 */
function splitTextIntoPhrases(text, maxWords = 4, maxChars = 28) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) {
    return [];
  }

  /** @type {string[]} */
  const phrases = [];
  /** @type {string[]} */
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
    if (endsClause && current.length >= 2 && remainingWords >= 2) {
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
 * @param {string} rawContent
 * @returns {Array<{ startSec: number; endSec: number; text: string }>}
 */
function parseSubtitleEntries(rawContent) {
  if (!rawContent || !rawContent.trim()) {
    return [];
  }

  /** @type {Array<{ startSec: number; endSec: number; text: string }>} */
  const entries = [];
  const blocks = rawContent
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const timeRegex =
    /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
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
 * Build frame-accurate Shorts caption cues (3-4 word chunks) with proportional fallback.
 * @param {{
 *   captionText: string;
 *   hasCustomCaptionOverride: boolean;
 *   srtContent: string;
 *   narrationStartFrame: number;
 *   narrationDurationFrames: number;
 * }} opts
 * @returns {CaptionCue[]}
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

  /** @type {Array<{ startSec: number; endSec: number; text: string }>} */
  const rawCues = [];

  if (parsedEntries.length > 0) {
    const totalWords = parsedEntries.reduce(
      (sum, e) => sum + e.text.split(/\s+/).filter(Boolean).length,
      0
    );
    const avgWordsPerEntry = totalWords / parsedEntries.length;

    if (avgWordsPerEntry <= 2.6) {
      /** @type {string[]} */
      let groupWords = [];
      let groupStartSec = 0;
      let groupEndSec = 0;

      const flushGroup = () => {
        if (groupWords.length > 0) {
          rawCues.push({
            startSec: groupStartSec,
            endSec: Math.max(groupEndSec, groupStartSec + 0.16),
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
          (groupWords.length >= 4 || candidateLen > 28)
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
        if (endsClause && groupWords.length >= 2 && remaining >= 2) {
          flushGroup();
        }
      }
      flushGroup();
    } else {
      for (const entry of parsedEntries) {
        const subPhrases = splitTextIntoPhrases(entry.text, 4, 28);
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

  if (rawCues.length === 0) {
    const phrases = splitTextIntoPhrases(cleanCaption, 4, 28);
    const totalChars = phrases.reduce((s, p) => s + p.length, 0) || 1;
    let cursorFrame = narrationStartFrame;

    return phrases.map((phrase, idx) => {
      const remainingPhrases = phrases.length - idx;
      const sliceFrames =
        remainingPhrases === 1
          ? narrationStartFrame + narrationDurationFrames - cursorFrame
          : Math.max(
              6,
              Math.round(narrationDurationFrames * (phrase.length / totalChars))
            );
      const startFrame = cursorFrame;
      const endFrame = Math.min(maxSceneEndFrame, startFrame + sliceFrames);
      cursorFrame = endFrame;
      return {
        text: phrase,
        startFrame,
        endFrame: Math.max(startFrame + 4, endFrame),
      };
    });
  }

  const frameCues = rawCues.map((cue) => {
    const startFrame =
      narrationStartFrame + Math.max(0, Math.round(cue.startSec * FPS));
    const endFrame = Math.min(
      maxSceneEndFrame,
      Math.max(
        startFrame + 5,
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
 * Scan `episodes/*` and return folders containing `episode.json` AND
 * (`01.png` OR `01.mp4` OR `visualStyle === "stickman"`).
 * @returns {EpisodeFolder[]}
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
    .sort((a, b) =>
      a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'})
    );

  /** @type {EpisodeFolder[]} */
  const ready = [];
  for (const folderName of entries) {
    if (filterSet && !filterSet.has(folderName)) {
      continue;
    }

    const epDir = path.join(EPISODES_DIR, folderName);
    const jsonPath = path.join(epDir, 'episode.json');
    const hasJson = fs.existsSync(jsonPath);
    const epFilesLower = new Set(
      fs
        .readdirSync(epDir, {withFileTypes: true})
        .filter((d) => d.isFile())
        .map((d) => d.name.toLowerCase())
    );
    const hasFirstPng =
      epFilesLower.has('01.png') || epFilesLower.has('1.png');
    const hasFirstMp4 =
      epFilesLower.has('01.mp4') || epFilesLower.has('1.mp4');

    let isStickmanStyle = false;
    if (hasJson) {
      try {
        const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        isStickmanStyle =
          typeof parsed?.visualStyle === 'string' &&
          parsed.visualStyle.trim().toLowerCase() === 'stickman';
      } catch {
        isStickmanStyle = false;
      }
    }

    if (hasJson && (hasFirstPng || hasFirstMp4 || isStickmanStyle)) {
      ready.push({id: folderName, dir: epDir});
    } else {
      console.log(
        `[scan] Skipping episodes/${folderName} (requires episode.json AND 01.png/01.mp4 or visualStyle: "stickman")`
      );
    }
  }

  return ready;
}

/**
 * Copy all `.png` and `.mp4` files from an episode directory into `public/episodes/<id>/`
 * so Remotion can load every image and animated clip cleanly via `staticFile()`.
 * @param {string} epDir
 * @param {string} stageEpDir
 */
function stageAllEpisodeMediaFiles(epDir, stageEpDir) {
  ensureDir(stageEpDir);
  for (const entry of fs.readdirSync(epDir, {withFileTypes: true})) {
    if (!entry.isFile()) {
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.png') || lower.endsWith('.mp4')) {
      fs.copyFileSync(
        path.join(epDir, entry.name),
        path.join(stageEpDir, entry.name)
      );
    }
  }
}

/**
 * Check for BOTH `<NN>.mp4` and `<NN>.png` for a scene, returning relative `public/` paths,
 * or falling back cleanly to `renderMode: "procedural-stickman"` when `visualStyle === "stickman"`
 * and external image/video files are absent.
 * @param {string} epDir
 * @param {string} stageEpDir
 * @param {string} episodeId
 * @param {Record<string, any>} scene
 * @param {number} sceneIndex
 * @param {string} [visualStyle]
 * @returns {{
 *   imageFile: string | undefined;
 *   videoFile: string | undefined;
 *   videoDurationFrames: number | undefined;
 *   renderMode: SceneRenderMode;
 * }}
 */
function resolveSceneHybridAssets(
  epDir,
  stageEpDir,
  episodeId,
  scene,
  sceneIndex,
  visualStyle = ''
) {
  const sceneNum =
    typeof scene.sceneNumber === 'number' && scene.sceneNumber > 0
      ? Math.round(scene.sceneNumber)
      : sceneIndex + 1;
  const padded = String(sceneIndex + 1).padStart(2, '0');
  const paddedSceneNum = String(sceneNum).padStart(2, '0');

  /** @type {Map<string, string>} */
  const epFileMap = new Map();
  for (const entry of fs.readdirSync(epDir, {withFileTypes: true})) {
    if (entry.isFile()) {
      epFileMap.set(entry.name.toLowerCase(), entry.name);
    }
  }

  /**
   * @param {string} candidate
   * @returns {string | null}
   */
  const resolveExistingEpFile = (candidate) => {
    const directPath = path.join(epDir, candidate);
    if (fileExistsNonEmpty(directPath)) {
      return path.basename(directPath);
    }
    const baseLower = path.basename(candidate).toLowerCase();
    const matchedName = epFileMap.get(baseLower);
    if (matchedName && fileExistsNonEmpty(path.join(epDir, matchedName))) {
      return matchedName;
    }
    return null;
  };

  /** @type {string[]} */
  const videoCandidates = [];
  if (typeof scene.videoFile === 'string' && scene.videoFile.trim()) {
    videoCandidates.push(scene.videoFile.trim());
  }
  if (typeof scene.video === 'string' && scene.video.trim()) {
    videoCandidates.push(scene.video.trim());
  }
  videoCandidates.push(
    `${padded}.mp4`,
    `${paddedSceneNum}.mp4`,
    `${sceneIndex + 1}.mp4`,
    `${sceneNum}.mp4`
  );

  /** @type {string | undefined} */
  let videoFile;
  /** @type {number | undefined} */
  let videoDurationFrames;

  for (const candidate of videoCandidates) {
    const matchedFileName = resolveExistingEpFile(candidate);
    if (matchedFileName) {
      const fullPath = path.join(epDir, matchedFileName);
      const destPath = path.join(stageEpDir, matchedFileName);
      if (!fs.existsSync(destPath)) {
        fs.copyFileSync(fullPath, destPath);
      }
      videoFile = `episodes/${episodeId}/${matchedFileName}`;
      try {
        const videoSec = probeMediaDurationSeconds(fullPath);
        videoDurationFrames = Math.max(1, Math.floor(videoSec * FPS));
      } catch {
        videoDurationFrames = undefined;
      }
      break;
    }
  }

  /** @type {string[]} */
  const imageCandidates = [];
  if (typeof scene.imageFile === 'string' && scene.imageFile.trim()) {
    imageCandidates.push(scene.imageFile.trim());
  }
  if (typeof scene.image === 'string' && scene.image.trim()) {
    imageCandidates.push(scene.image.trim());
  }
  imageCandidates.push(
    `${padded}.png`,
    `${paddedSceneNum}.png`,
    `${sceneIndex + 1}.png`,
    `${sceneNum}.png`
  );

  /** @type {string | undefined} */
  let imageFile;
  for (const candidate of imageCandidates) {
    const matchedFileName = resolveExistingEpFile(candidate);
    if (matchedFileName) {
      const fullPath = path.join(epDir, matchedFileName);
      const destPath = path.join(stageEpDir, matchedFileName);
      if (!fs.existsSync(destPath)) {
        fs.copyFileSync(fullPath, destPath);
      }
      imageFile = `episodes/${episodeId}/${matchedFileName}`;
      break;
    }
  }

  if (!videoFile && !imageFile) {
    const isStickman =
      String(visualStyle || '')
        .trim()
        .toLowerCase() === 'stickman';
    if (isStickman) {
      return {
        imageFile: undefined,
        videoFile: undefined,
        videoDurationFrames: undefined,
        renderMode: 'procedural-stickman',
      };
    }
    throw new Error(
      `Missing visual asset for scene #${
        sceneIndex + 1
      } in ${epDir} (expected ${padded}.mp4 or ${padded}.png)`
    );
  }

  /** @type {SceneRenderMode} */
  const renderMode = videoFile ? 'hybrid-video' : 'static-image';
  return {imageFile, videoFile, videoDurationFrames, renderMode};
}

/**
 * Resolve scene SFX relative path (`sfx/<name>.mp3`) and normalized SFX key (`<name>`).
 * @param {Record<string, any>} scene
 * @param {number} sceneIndex
 * @param {Set<string>} availableSfxFiles
 * @returns {{ sfx: string | null; sfxPath: string | null }}
 */
function resolveSceneSfx(scene, sceneIndex, availableSfxFiles) {
  const rawSfx = scene.sfx;

  if (
    rawSfx === false ||
    rawSfx === null ||
    (typeof rawSfx === 'string' &&
      /^(none|off|silent|false|null)$/i.test(rawSfx.trim()))
  ) {
    return {sfx: null, sfxPath: null};
  }

  if (typeof rawSfx === 'string' && rawSfx.trim()) {
    const cleaned = rawSfx.trim();
    const withExt = cleaned.toLowerCase().endsWith('.mp3')
      ? cleaned
      : `${cleaned}.mp3`;
    const normalizedKey = withExt.replace(/\.mp3$/i, '').toLowerCase();

    if (availableSfxFiles.has(withExt)) {
      return {sfx: normalizedKey, sfxPath: `sfx/${withExt}`};
    }
    console.warn(
      `[sfx] "${withExt}" not found in assets/sfx/, falling back to sfx/whoosh.mp3`
    );
    return availableSfxFiles.has('whoosh.mp3')
      ? {sfx: 'whoosh', sfxPath: 'sfx/whoosh.mp3'}
      : {sfx: null, sfxPath: null};
  }

  // Default subtle whoosh on scene transitions (sceneIndex > 0) when sfx is omitted
  if (sceneIndex > 0 && availableSfxFiles.has('whoosh.mp3')) {
    return {sfx: 'whoosh', sfxPath: 'sfx/whoosh.mp3'};
  }

  return {sfx: null, sfxPath: null};
}

/**
 * @param {string} srcDir
 * @param {string} destDir
 * @returns {Set<string>}
 */
function copyDirectoryFiles(srcDir, destDir) {
  ensureDir(destDir);
  /** @type {Set<string>} */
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

/**
 * @param {{
 *   episode: EpisodeFolder;
 *   ttsRunner: TtsRunner | null;
 *   gttsRunner: TtsRunner | null;
 *   availableBgmFiles: Set<string>;
 *   availableSfxFiles: Set<string>;
 * }} opts
 */
async function prepareEpisode({
  episode,
  ttsRunner,
  gttsRunner,
  availableBgmFiles,
  availableSfxFiles,
}) {
  const jsonPath = path.join(episode.dir, 'episode.json');
  const rawJson = fs.readFileSync(jsonPath, 'utf8');
  /** @type {Record<string, any>} */
  const config = JSON.parse(rawJson);

  if (!Array.isArray(config.scenes) || config.scenes.length === 0) {
    throw new Error(`${jsonPath} must contain a non-empty "scenes" array.`);
  }

  const episodeVisualStyle =
    typeof config.visualStyle === 'string' ? config.visualStyle.trim() : '';
  const episodeCharacterAnchor =
    typeof config.characterAnchor === 'string'
      ? config.characterAnchor.trim()
      : '';
  const episodeSecondaryCharacterAnchor =
    typeof config.secondaryCharacterAnchor === 'string'
      ? config.secondaryCharacterAnchor.trim()
      : '';

  const episodeNarratorGender =
    typeof config.narratorGender === 'string'
      ? config.narratorGender.trim()
      : '';
  const episodeGender = detectVoiceGender(
    typeof config.voice === 'string' ? config.voice : '',
    episodeNarratorGender
  );
  const resolvedEpisodeGender = episodeNarratorGender || episodeGender;
  const voice = buildGenderVoiceRotation(
    typeof config.voice === 'string' ? config.voice : '',
    episodeGender
  )[0];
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

  /** @type {string | null} */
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

  const stageEpDir = path.join(PUBLIC_DIR, 'episodes', episode.id);
  stageAllEpisodeMediaFiles(episode.dir, stageEpDir);

  console.log(
    `\n[episode:${episode.id}] Preparing ${config.scenes.length} scenes (style: ${
      episodeVisualStyle || 'editorial-2d'
    }, voice: ${voice})...`
  );

  const preparedScenes = [];
  let timelineCursorFrame = 0;
  /** @type {AnimPresetType | null} */
  let previousAnimPreset = null;

  for (let i = 0; i < config.scenes.length; i++) {
    /** @type {Record<string, any>} */
    const scene = config.scenes[i] || {};
    const paddedIdx = String(i + 1).padStart(2, '0');

    const sceneVisualStyle =
      typeof scene.visualStyle === 'string' && scene.visualStyle.trim()
        ? scene.visualStyle.trim()
        : episodeVisualStyle;
    const sceneNarratorGender =
      typeof scene.narratorGender === 'string' && scene.narratorGender.trim()
        ? scene.narratorGender.trim()
        : resolvedEpisodeGender;
    const sceneCharacterAnchor =
      typeof scene.characterAnchor === 'string' && scene.characterAnchor.trim()
        ? scene.characterAnchor.trim()
        : episodeCharacterAnchor;
    const sceneSecondaryCharacterAnchor =
      typeof scene.secondaryCharacterAnchor === 'string' &&
      scene.secondaryCharacterAnchor.trim()
        ? scene.secondaryCharacterAnchor.trim()
        : episodeSecondaryCharacterAnchor;
    const flowImagePrompt =
      typeof scene.flowImagePrompt === 'string'
        ? scene.flowImagePrompt.trim()
        : '';

    // 1. Resolve & stage <NN>.mp4 / <NN>.png into Remotion public/ (or procedural-stickman mode)
    const {imageFile, videoFile, videoDurationFrames, renderMode} =
      resolveSceneHybridAssets(
        episode.dir,
        stageEpDir,
        episode.id,
        scene,
        i,
        sceneVisualStyle
      );
    const imagePath = imageFile ?? '';

    // 2. Narration TTS + exact ffprobe duration
    const rawNarration = scene.text ?? scene.narration ?? scene.script ?? '';
    const narrationText = String(rawNarration).replace(/\s+/g, ' ').trim();

    /** @type {string | null} */
    let narrationPath = null;
    let narrationDurationFrames = 0;
    let srtContent = '';

    if (narrationText.length > 0) {
      const mp3Name = `narration_${paddedIdx}.mp3`;
      const srtName = `narration_${paddedIdx}.srt`;
      const stagedMp3Path = path.join(stageEpDir, mp3Name);
      const stagedSrtPath = path.join(BUILD_DIR, `${episode.id}_${srtName}`);

      await synthesizeSceneSpeech({
        runner: ttsRunner,
        gttsRunner,
        voice:
          typeof scene.voice === 'string' && scene.voice.trim()
            ? scene.voice.trim()
            : voice,
        narratorGender: sceneNarratorGender,
        rate:
          typeof scene.rate === 'string' && scene.rate.trim()
            ? scene.rate.trim()
            : rate,
        pitch:
          typeof scene.pitch === 'string' && scene.pitch.trim()
            ? scene.pitch.trim()
            : pitch,
        text: narrationText,
        mp3Path: stagedMp3Path,
        srtPath: stagedSrtPath,
      });

      const exactSeconds = probeMediaDurationSeconds(stagedMp3Path);
      narrationDurationFrames = Math.max(1, Math.ceil(exactSeconds * FPS));
      narrationPath = `episodes/${episode.id}/${mp3Name}`;

      if (fs.existsSync(stagedSrtPath)) {
        srtContent = fs.readFileSync(stagedSrtPath, 'utf8');
      }

      const assetTag =
        renderMode === 'procedural-stickman'
          ? 'STICKMAN'
          : videoFile
          ? 'VIDEO'
          : 'IMG';
      const motionLabel =
        (typeof scene.animPreset === 'string' && scene.animPreset.trim()) ||
        scene.motion ||
        'auto';
      console.log(
        `  - Scene ${paddedIdx} [${assetTag}]: ${exactSeconds.toFixed(
          2
        )}s -> ${narrationDurationFrames} frames (${motionLabel})`
      );
    } else {
      const silentSec =
        typeof scene.durationSec === 'number' && scene.durationSec > 0
          ? scene.durationSec
          : 2.5;
      narrationDurationFrames = Math.round(silentSec * FPS);
      console.log(
        `  - Scene ${paddedIdx}: (silent) ${silentSec.toFixed(
          2
        )}s -> ${narrationDurationFrames} frames`
      );
    }

    // 3. Motion, Shot-Director animPreset, VectorEffect, SFX & exact 30fps timeline positions
    const rawMotion =
      typeof scene.motion === 'string' ? scene.motion.trim().toLowerCase() : '';
    const rawAnimPreset =
      typeof scene.animPreset === 'string'
        ? scene.animPreset.trim().toLowerCase()
        : '';

    /** @type {MotionType} */
    const motion = VALID_MOTIONS.has(rawMotion)
      ? /** @type {MotionType} */ (rawMotion)
      : FALLBACK_MOTION_CYCLE[i % FALLBACK_MOTION_CYCLE.length];

    /** @type {AnimPresetType} */
    let animPreset;
    if (VALID_ANIM_PRESETS.has(rawAnimPreset)) {
      animPreset = /** @type {AnimPresetType} */ (rawAnimPreset);
    } else if (VALID_ANIM_PRESETS.has(rawMotion)) {
      animPreset = /** @type {AnimPresetType} */ (rawMotion);
    } else {
      // Map legacy motion + SFX onto fast viral Shot-Director presets (eliminating slow slideshow zooms)
      const explicitSfxKey =
        typeof scene.sfx === 'string'
          ? scene.sfx
              .replace(/^sfx\//i, '')
              .replace(/\.mp3$/i, '')
              .trim()
              .toLowerCase()
          : '';
      if (i === 0 || explicitSfxKey.includes('vine-boom')) {
        animPreset = 'impact-slam';
      } else if (
        rawMotion === 'pan-left' ||
        rawMotion === 'pan-right' ||
        rawMotion === 'pan-up' ||
        explicitSfxKey.includes('whoosh')
      ) {
        animPreset = 'whip-pan';
      } else if (
        explicitSfxKey.includes('clock-tick') ||
        rawMotion === 'subtle-shake'
      ) {
        animPreset = 'panic-shake';
      } else if (
        explicitSfxKey.includes('cash') ||
        rawMotion === 'zoom-in'
      ) {
        animPreset = 'dramatic-zoom';
      } else {
        animPreset = 'bouncy-talk';
      }

      if (
        previousAnimPreset &&
        animPreset === previousAnimPreset &&
        (animPreset === 'dramatic-zoom' || animPreset === 'impact-slam')
      ) {
        animPreset = i % 2 === 0 ? 'whip-pan' : 'bouncy-talk';
      }
    }
    previousAnimPreset = animPreset;

    const rawVectorEffect =
      typeof scene.vectorEffect === 'string'
        ? scene.vectorEffect.trim().toLowerCase()
        : '';
    const explicitSceneSfx =
      typeof scene.sfx === 'string'
        ? scene.sfx
            .replace(/^sfx\//i, '')
            .replace(/\.mp3$/i, '')
            .trim()
            .toLowerCase()
        : '';

    /** @type {VectorEffectType} */
    let vectorEffect = 'none';
    if (VALID_VECTOR_EFFECTS.has(rawVectorEffect)) {
      vectorEffect = /** @type {VectorEffectType} */ (rawVectorEffect);
    } else if (
      explicitSceneSfx.includes('vine-boom') ||
      explicitSceneSfx === 'boom' ||
      explicitSceneSfx.includes('shock')
    ) {
      vectorEffect = 'shock-marks';
    } else if (
      explicitSceneSfx.includes('whoosh') ||
      explicitSceneSfx.includes('swoosh')
    ) {
      vectorEffect = 'speed-lines';
    } else if (
      explicitSceneSfx.includes('cash') ||
      explicitSceneSfx.includes('coin')
    ) {
      vectorEffect = 'money-burst';
    } else if (
      explicitSceneSfx.includes('clock-tick') ||
      explicitSceneSfx.includes('sweat') ||
      explicitSceneSfx === 'pop'
    ) {
      vectorEffect = 'sweat-drops';
    } else if (
      explicitSceneSfx.includes('anger') ||
      explicitSceneSfx.includes('angry')
    ) {
      vectorEffect = 'anger-vein';
    } else if (
      explicitSceneSfx.includes('heart') ||
      explicitSceneSfx.includes('break') ||
      explicitSceneSfx.includes('sad')
    ) {
      vectorEffect = 'heart-break';
    }

    const {sfx, sfxPath} = resolveSceneSfx(scene, i, availableSfxFiles);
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
      renderMode,
      visualStyle: sceneVisualStyle,
      narratorGender: sceneNarratorGender,
      characterAnchor: sceneCharacterAnchor,
      secondaryCharacterAnchor: sceneSecondaryCharacterAnchor,
      flowImagePrompt,
      imageFile,
      imagePath,
      videoFile,
      videoDurationFrames,
      narration: captionText || narrationText,
      narrationPath,
      sfx,
      sfxPath,
      sfxVolume,
      motion,
      animPreset,
      vectorEffect,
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
    visualStyle: episodeVisualStyle,
    narratorGender: resolvedEpisodeGender,
    characterAnchor: episodeCharacterAnchor,
    secondaryCharacterAnchor: episodeSecondaryCharacterAnchor,
    fps: FPS,
    width: WIDTH,
    height: HEIGHT,
    totalDurationFrames,
    bgmPath,
    bgmVolume,
    scenes: preparedScenes,
  };
}

/**
 * @param {number} frames
 * @returns {string}
 */
function formatDuration(frames) {
  const totalSec = Math.round(frames / FPS);
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

async function main() {
  console.log('=== Story One USA - Hybrid 2D Animation Video Builder ===');

  // 1. Ensure procedural fallback SFX & BGM exist
  ensureFallbackAudioAssets();

  // 2. Discover ready episodes (episode.json + 01.png/01.mp4 or visualStyle === "stickman")
  const readyEpisodes = discoverReadyEpisodes();
  if (readyEpisodes.length === 0) {
    console.log(
      '\n[done] No ready episodes found (each ready folder needs episode.json AND 01.png/01.mp4, or visualStyle: "stickman").'
    );
    return;
  }

  console.log(
    `\n[scan] Found ${readyEpisodes.length} ready episode(s): ${readyEpisodes
      .map((e) => e.id)
      .join(', ')}`
  );

  const ttsRunner = resolveEdgeTtsRunner();
  const gttsRunner = resolveGttsRunner();
  if (!ttsRunner && !gttsRunner) {
    throw new Error(
      'Neither edge-tts nor gtts-cli is installed. Install with: pip install --upgrade edge-tts gTTS'
    );
  }

  // 3. Prepare clean Remotion public/ folder for staticFile()
  fs.rmSync(BUILD_DIR, {recursive: true, force: true});
  fs.rmSync(PUBLIC_DIR, {recursive: true, force: true});
  ensureDir(BUILD_DIR);
  ensureDir(PUBLIC_DIR);
  ensureDir(OUT_DIR);

  const availableBgmFiles = copyDirectoryFiles(
    ASSETS_BGM_DIR,
    path.join(PUBLIC_DIR, 'bgm')
  );
  const availableSfxFiles = copyDirectoryFiles(
    ASSETS_SFX_DIR,
    path.join(PUBLIC_DIR, 'sfx')
  );

  const preparedPayloads = [];
  for (const episode of readyEpisodes) {
    const props = await prepareEpisode({
      episode,
      ttsRunner,
      gttsRunner,
      availableBgmFiles,
      availableSfxFiles,
    });
    preparedPayloads.push(props);
  }

  // 4. Ensure Headless Chrome & bundle Remotion project once with public/ assets
  console.log('\n[remotion] Ensuring Chrome Headless Shell is ready...');
  await ensureBrowser();

  console.log('[remotion] Bundling Remotion composition...');
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT_DIR, 'src', 'index.ts'),
    publicDir: PUBLIC_DIR,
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

    const inputProps = /** @type {Record<string, unknown>} */ (episodeProps);

    const composition = await selectComposition({
      serveUrl,
      id: 'EpisodeVideo',
      inputProps,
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
      inputProps,
      outputLocation,
      onProgress: ({progress}) => {
        const decile = Math.floor(progress * 10);
        if (decile > lastLoggedDecile) {
          lastLoggedDecile = decile;
          console.log(
            `  [render:${episodeProps.episodeId}] ${Math.round(
              progress * 100
            )}%`
          );
        }
      },
    });

    const sizeMb = (
      fs.statSync(outputLocation).size /
      (1024 * 1024)
    ).toFixed(2);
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
