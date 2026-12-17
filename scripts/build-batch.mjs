import {execFileSync, spawnSync} from 'node:child_process';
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
 * @typedef {{ word: string; startMs: number; endMs: number; startFrame: number; endFrame: number }} WordTimingCue
 * @typedef {{ word: string; startMs: number; endMs: number; durationMs?: number }} RawWordBoundary
 * @typedef {{ boundarySource: string; firstWordStartMs: number; lastWordEndMs: number; words: RawWordBoundary[] }} WordBoundaryPayload
 * @typedef {{ cmd: string; prefixArgs: string[] }} TtsRunner
 * @typedef {{ id: string; dir: string }} EpisodeFolder
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const EDGE_TTS_SYNTH_SCRIPT = path.join(__dirname, 'edge_tts_synth.py');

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
const DEFAULT_EXPLICIT_SFX_VOLUME = 0.38; // Clean -8.4 dB headroom below 1.0x voice narration
const DEFAULT_TRANSITION_SFX_VOLUME = 0.24; // Subtle -12.4 dB transition whoosh under speech
const TARGET_INTEGRATED_LUFS = -14;
const TARGET_TRUE_PEAK_DB = -1.0;
const TARGET_LRA_LU = 11;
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
 * Detect Python interpreter with `edge_tts` installed so `scripts/edge_tts_synth.py`
 * can stream exact millisecond `WordBoundary` JSON timestamps alongside MP3 audio.
 * @returns {TtsRunner | null}
 */
function resolveEdgeTtsPythonRunner() {
  if (!fs.existsSync(EDGE_TTS_SYNTH_SCRIPT)) {
    return null;
  }

  /** @type {TtsRunner[]} */
  const candidates = [
    {cmd: 'python3', prefixArgs: []},
    {cmd: 'python', prefixArgs: []},
    {cmd: 'py', prefixArgs: ['-3.12']},
    {cmd: 'py', prefixArgs: ['-3']},
  ];

  for (const candidate of candidates) {
    try {
      execFileSync(
        candidate.cmd,
        [...candidate.prefixArgs, '-c', 'import edge_tts'],
        {stdio: 'pipe'}
      );
      return candidate;
    } catch {
      // Try next candidate
    }
  }

  return null;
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
    {cmd: 'py', prefixArgs: ['-3.12', '-m', 'edge_tts']},
    {cmd: 'py', prefixArgs: ['-3', '-m', 'edge_tts']},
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
    {cmd: 'py', prefixArgs: ['-3.12', '-m', 'gtts.cli']},
    {cmd: 'py', prefixArgs: ['-3', '-m', 'gtts.cli']},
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
 * Generate per-scene narration MP3, millisecond WordBoundary JSON, and SRT subtitles via edge-tts with:
 * - Exact millisecond `WordBoundary` extraction via `scripts/edge_tts_synth.py` (when Python `edge_tts` is present)
 * - Polite 800ms pacing between consecutive scene TTS requests
 * - 5 retries with exponential backoff (2000ms, 4000ms, 7000ms, 11000ms)
 * - Gender-aware US Neural voice rotation across retries
 * - Automatic gtts-cli fallback (with male FFmpeg pitch-lowering filter for male voices)
 * @param {{
 *   pyEdgeRunner: TtsRunner | null;
 *   runner: TtsRunner | null;
 *   gttsRunner: TtsRunner | null;
 *   voice: string;
 *   narratorGender?: string;
 *   rate: string;
 *   pitch: string;
 *   text: string;
 *   mp3Path: string;
 *   srtPath: string;
 *   wordsJsonPath: string;
 * }} opts
 */
async function synthesizeSceneSpeech({
  pyEdgeRunner,
  runner,
  gttsRunner,
  voice,
  narratorGender = '',
  rate,
  pitch,
  text,
  mp3Path,
  srtPath,
  wordsJsonPath,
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

  if (pyEdgeRunner || runner) {
    for (let attempt = 1; attempt <= EDGE_TTS_MAX_ATTEMPTS; attempt++) {
      const attemptVoice =
        voiceRotation[(attempt - 1) % voiceRotation.length] || requestedVoice;

      // Remove any partial 0-byte artifacts left by a dropped 1006 WebSocket
      fs.rmSync(mp3Path, {force: true});
      fs.rmSync(srtPath, {force: true});
      fs.rmSync(wordsJsonPath, {force: true});

      const activeRunner = pyEdgeRunner ?? runner;
      if (!activeRunner) {
        break;
      }

      const args = pyEdgeRunner
        ? [
            ...pyEdgeRunner.prefixArgs,
            EDGE_TTS_SYNTH_SCRIPT,
            `--voice=${attemptVoice}`,
            `--text=${cleanText}`,
            `--write-media=${mp3Path}`,
            `--write-subtitles=${srtPath}`,
            `--write-words-json=${wordsJsonPath}`,
          ]
        : [
            ...activeRunner.prefixArgs,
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
        execFileSync(activeRunner.cmd, args, {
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
  fs.rmSync(wordsJsonPath, {force: true});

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
 * Parse millisecond `WordBoundary` JSON generated by `scripts/edge_tts_synth.py`.
 * @param {string} rawContent
 * @returns {WordBoundaryPayload | null}
 */
function parseWordBoundaryJson(rawContent) {
  if (!rawContent || !rawContent.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawContent);
    if (!parsed || !Array.isArray(parsed.words) || parsed.words.length === 0) {
      return null;
    }
    /** @type {RawWordBoundary[]} */
    const words = parsed.words
      .filter(
        (/** @type {any} */ w) =>
          w &&
          typeof w.word === 'string' &&
          w.word.trim().length > 0 &&
          Number.isFinite(Number(w.startMs)) &&
          Number.isFinite(Number(w.endMs))
      )
      .map((/** @type {any} */ w) => ({
        word: String(w.word).trim(),
        startMs: Math.max(0, Number(w.startMs)),
        endMs: Math.max(Number(w.startMs) + 20, Number(w.endMs)),
        durationMs: Number.isFinite(Number(w.durationMs))
          ? Number(w.durationMs)
          : Math.max(20, Number(w.endMs) - Number(w.startMs)),
      }));
    if (words.length === 0) {
      return null;
    }
    const firstWordStartMs = Number.isFinite(Number(parsed.firstWordStartMs))
      ? Number(parsed.firstWordStartMs)
      : words[0].startMs;
    const lastWordEndMs = Number.isFinite(Number(parsed.lastWordEndMs))
      ? Number(parsed.lastWordEndMs)
      : words[words.length - 1].endMs;
    return {
      boundarySource:
        typeof parsed.boundarySource === 'string'
          ? parsed.boundarySource
          : 'WordBoundary',
      firstWordStartMs,
      lastWordEndMs,
      words,
    };
  } catch {
    return null;
  }
}

/**
 * Align display caption tokens (preserving punctuation, numbers, and hyphens)
 * onto exact millisecond `WordBoundary` timestamps so every word pop lands on
 * its exact spoken syllable at 30fps.
 * @param {{
 *   captionText: string;
 *   hasCustomCaptionOverride: boolean;
 *   wordBoundaryData: WordBoundaryPayload | null;
 *   narrationStartFrame: number;
 *   narrationDurationFrames: number;
 * }} opts
 * @returns {WordTimingCue[]}
 */
function buildSceneWordTimings({
  captionText,
  hasCustomCaptionOverride,
  wordBoundaryData,
  narrationStartFrame,
  narrationDurationFrames,
}) {
  const cleanCaption = captionText.replace(/\s+/g, ' ').trim();
  if (
    !cleanCaption ||
    narrationDurationFrames <= 0 ||
    !wordBoundaryData ||
    wordBoundaryData.words.length === 0
  ) {
    return [];
  }

  const displayWords = cleanCaption.split(' ').filter(Boolean);
  if (displayWords.length === 0) {
    return [];
  }

  const rawWords = wordBoundaryData.words;
  const maxSceneDurationMs = (narrationDurationFrames / FPS) * 1000;
  const maxSceneEndFrame = narrationStartFrame + narrationDurationFrames + 2;

  /** @param {string} s */
  const stem = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const dispStems = displayWords.map(stem);
  const rawStems = rawWords.map((w) => stem(w.word));

  if (hasCustomCaptionOverride) {
    const rawStemBag = new Set(rawStems.filter(Boolean));
    const nonEmptyDisp = dispStems.filter(Boolean);
    const matchedCount = nonEmptyDisp.filter((st) => rawStemBag.has(st)).length;
    if (
      nonEmptyDisp.length === 0 ||
      matchedCount / nonEmptyDisp.length < 0.6
    ) {
      return [];
    }
  }

  /** @type {number[]} */
  const anchorStartMap = new Array(displayWords.length).fill(-1);
  /** @type {number[]} */
  const anchorEndMap = new Array(displayWords.length).fill(-1);
  let rCursor = 0;

  for (let dIdx = 0; dIdx < displayWords.length; dIdx++) {
    const target = dispStems[dIdx];
    if (!target) {
      continue;
    }
    const maxLookahead = Math.min(rawStems.length - 1, rCursor + 6);
    for (let k = rCursor; k <= maxLookahead; k++) {
      if (!rawStems[k]) {
        continue;
      }
      // Guard against jumping past an identical short word intended for the current slot
      if (
        k > rCursor &&
        dIdx + 1 < displayWords.length &&
        dispStems[dIdx + 1] === rawStems[rCursor]
      ) {
        continue;
      }

      if (rawStems[k] === target) {
        anchorStartMap[dIdx] = k;
        anchorEndMap[dIdx] = k;
        rCursor = k + 1;
        break;
      }

      // Match hyphenated, possessive, or compound display tokens split across 2-3 WordBoundary events
      // (e.g. "dead-center" -> "dead" + "center", "Greg's" -> "Greg" + "s")
      let compound = rawStems[k];
      let matchedCompoundEnd = -1;
      const maxSpanEnd = Math.min(rawStems.length - 1, k + 2);
      for (let m = k + 1; m <= maxSpanEnd; m++) {
        compound += rawStems[m];
        if (compound === target) {
          matchedCompoundEnd = m;
          break;
        }
        if (compound.length > target.length) {
          break;
        }
      }
      if (matchedCompoundEnd !== -1) {
        anchorStartMap[dIdx] = k;
        anchorEndMap[dIdx] = matchedCompoundEnd;
        rCursor = matchedCompoundEnd + 1;
        break;
      }
    }
  }

  /** @type {Array<{ startMs: number; endMs: number }>} */
  const resolvedSpans = new Array(displayWords.length);

  for (let dIdx = 0; dIdx < displayWords.length; dIdx++) {
    const anchoredRawStart = anchorStartMap[dIdx];
    if (anchoredRawStart !== -1) {
      let endRaw = Math.max(anchoredRawStart, anchorEndMap[dIdx]);
      const nextAnchored =
        dIdx + 1 < displayWords.length
          ? anchorStartMap[dIdx + 1]
          : rawWords.length;
      if (nextAnchored > endRaw + 1) {
        const joinedRaw = rawStems
          .slice(anchoredRawStart, nextAnchored)
          .join('');
        if (joinedRaw === dispStems[dIdx] || dIdx === displayWords.length - 1) {
          endRaw = nextAnchored - 1;
        }
      }
      resolvedSpans[dIdx] = {
        startMs: rawWords[anchoredRawStart].startMs,
        endMs: rawWords[endRaw].endMs,
      };
    }
  }

  // Fill any unanchored display word spans (numbers like "2014" -> "twenty fourteen", symbols)
  let dIdx = 0;
  while (dIdx < displayWords.length) {
    if (resolvedSpans[dIdx]) {
      dIdx++;
      continue;
    }
    const gapStart = dIdx;
    while (dIdx < displayWords.length && !resolvedSpans[dIdx]) {
      dIdx++;
    }
    const gapEnd = dIdx - 1;

    const prevRawIdx = gapStart > 0 ? anchorEndMap[gapStart - 1] : -1;
    const nextRawIdx =
      gapEnd + 1 < displayWords.length
        ? anchorStartMap[gapEnd + 1]
        : rawWords.length;

    let spanStartMs;
    let spanEndMs;

    if (prevRawIdx + 1 <= nextRawIdx - 1 && prevRawIdx + 1 < rawWords.length) {
      spanStartMs = rawWords[prevRawIdx + 1].startMs;
      spanEndMs =
        rawWords[Math.min(rawWords.length - 1, nextRawIdx - 1)].endMs;
    } else {
      const leftEndMs =
        gapStart > 0 && resolvedSpans[gapStart - 1]
          ? resolvedSpans[gapStart - 1].endMs
          : 0;
      const rightStartMs =
        gapEnd + 1 < displayWords.length && resolvedSpans[gapEnd + 1]
          ? resolvedSpans[gapEnd + 1].startMs
          : Math.max(leftEndMs + 120, wordBoundaryData.lastWordEndMs || maxSceneDurationMs);
      spanStartMs = leftEndMs;
      spanEndMs = Math.max(spanStartMs + (gapEnd - gapStart + 1) * 60, rightStartMs);
    }

    const sliceWords = displayWords.slice(gapStart, gapEnd + 1);
    const weights = sliceWords.map(
      (w) => Math.max(2, stem(w).length) + (/[.?!,:;—]$/.test(w) ? 1.5 : 0)
    );
    const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
    const totalSpanMs = Math.max(40 * sliceWords.length, spanEndMs - spanStartMs);

    let cursorMs = spanStartMs;
    for (let g = 0; g < sliceWords.length; g++) {
      const partMs = totalSpanMs * (weights[g] / totalWeight);
      resolvedSpans[gapStart + g] = {
        startMs: cursorMs,
        endMs: cursorMs + partMs,
      };
      cursorMs += partMs;
    }
  }

  /** @type {WordTimingCue[]} */
  const cues = displayWords.map((word, idx) => {
    const span = resolvedSpans[idx] || {startMs: 0, endMs: 100};
    const startFrame = Math.min(
      maxSceneEndFrame - 1,
      narrationStartFrame + Math.max(0, Math.round((span.startMs / 1000) * FPS))
    );
    const endFrame = Math.min(
      maxSceneEndFrame,
      Math.max(
        startFrame + 1,
        narrationStartFrame + Math.ceil((span.endMs / 1000) * FPS)
      )
    );
    return {
      word,
      startMs: Number(span.startMs.toFixed(2)),
      endMs: Number(span.endMs.toFixed(2)),
      startFrame,
      endFrame,
    };
  });

  // Enforce strictly monotonic non-overlapping frame windows
  for (let i = 0; i < cues.length - 1; i++) {
    if (cues[i + 1].startFrame <= cues[i].startFrame) {
      cues[i + 1].startFrame = Math.min(
        maxSceneEndFrame - 1,
        cues[i].startFrame + 1
      );
    }
    if (cues[i].endFrame > cues[i + 1].startFrame) {
      cues[i].endFrame = cues[i + 1].startFrame;
    }
    cues[i].endFrame = Math.max(cues[i].startFrame + 1, cues[i].endFrame);
    cues[i + 1].endFrame = Math.max(
      cues[i + 1].startFrame + 1,
      cues[i + 1].endFrame
    );
  }

  return cues;
}

/**
 * Group per-word `WordTimingCue[]` into 3-to-4-word `CaptionCue[]` chunks.
 * @param {WordTimingCue[]} wordTimings
 * @param {number} maxSceneEndFrame
 * @returns {CaptionCue[]}
 */
function buildCaptionsFromWordTimings(wordTimings, maxSceneEndFrame) {
  if (!wordTimings || wordTimings.length === 0) {
    return [];
  }
  /** @type {CaptionCue[]} */
  const cues = [];
  let idx = 0;
  while (idx < wordTimings.length) {
    const remaining = wordTimings.length - idx;
    let take = 4;
    if (remaining <= 4) {
      take = remaining;
    } else if (remaining === 5 || remaining === 6) {
      take = 3;
    } else {
      const third = wordTimings[idx + 2]?.word ?? '';
      const chars =
        wordTimings[idx].word.length +
        wordTimings[idx + 1].word.length +
        third.length +
        (wordTimings[idx + 3]?.word.length ?? 0) +
        3;
      if (/[.?!,:;—]$/.test(third) || chars > 24) {
        take = 3;
      }
    }
    const slice = wordTimings.slice(idx, idx + take);
    idx += take;
    const startFrame = slice[0].startFrame;
    const nextStart =
      idx < wordTimings.length ? wordTimings[idx].startFrame : maxSceneEndFrame;
    const endFrame = Math.min(
      nextStart,
      Math.max(startFrame + 2, slice[slice.length - 1].endFrame + 2)
    );
    cues.push({
      text: slice.map((w) => w.word).join(' '),
      startFrame,
      endFrame,
    });
  }
  return cues;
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
 * actual non-empty Flow scene media files (`*.png` or `*.mp4`, e.g. `01.png` or `01.mp4`).
 * Never treat `visualStyle: "stickman"` alone as render-ready without media files.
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
    const hasJson = fileExistsNonEmpty(jsonPath);

    const nonEmptyMediaFiles = fs
      .readdirSync(epDir, {withFileTypes: true})
      .filter((d) => {
        if (!d.isFile()) {
          return false;
        }
        const lower = d.name.toLowerCase();
        return (
          (lower.endsWith('.png') || lower.endsWith('.mp4')) &&
          fileExistsNonEmpty(path.join(epDir, d.name))
        );
      })
      .map((d) => d.name.toLowerCase());

    const epMediaSet = new Set(nonEmptyMediaFiles);
    const hasFirstPng =
      epMediaSet.has('01.png') || epMediaSet.has('1.png');
    const hasFirstMp4 =
      epMediaSet.has('01.mp4') || epMediaSet.has('1.mp4');
    const hasSceneMedia =
      hasFirstPng || hasFirstMp4 || nonEmptyMediaFiles.length > 0;

    if (hasJson && hasSceneMedia) {
      ready.push({id: folderName, dir: epDir});
    } else {
      const reason = !hasJson
        ? 'missing episode.json'
        : 'no non-empty scene media files (*.png or *.mp4) found';
      console.log(`[scan] Skipping episodes/${folderName} (${reason})`);
    }
  }

  return ready;
}

/**
 * Copy all Flow scene image and video files from an episode directory into `public/episodes/<id>/`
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
    if (
      (lower.endsWith('.png') ||
        lower.endsWith('.mp4') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp')) &&
      fileExistsNonEmpty(path.join(epDir, entry.name))
    ) {
      fs.copyFileSync(
        path.join(epDir, entry.name),
        path.join(stageEpDir, entry.name)
      );
    }
  }
}

/**
 * Resolve `<NN>.mp4` and `<NN>.png` Flow assets for a scene, returning relative `public/` paths.
 * Whenever Flow media exists in `epDir`, never fall back to the legacy SVG stickman puppet—even if
 * `visualStyle === "stickman"` or an individual scene number lacks a dedicated file.
 * @param {string} epDir
 * @param {string} stageEpDir
 * @param {string} episodeId
 * @param {Record<string, any>} scene
 * @param {number} sceneIndex
 * @param {string} [_visualStyle]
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
  _visualStyle = ''
) {
  const sceneNum =
    typeof scene.sceneNumber === 'number' && scene.sceneNumber > 0
      ? Math.round(scene.sceneNumber)
      : sceneIndex + 1;
  const padded = String(sceneIndex + 1).padStart(2, '0');
  const paddedSceneNum = String(sceneNum).padStart(2, '0');

  /** @type {Map<string, string>} */
  const epFileMap = new Map();
  /** @type {string[]} */
  const allFlowImages = [];
  /** @type {string[]} */
  const allFlowVideos = [];

  const sortedEntries = fs
    .readdirSync(epDir, {withFileTypes: true})
    .filter((e) => e.isFile() && fileExistsNonEmpty(path.join(epDir, e.name)))
    .map((e) => e.name)
    .sort((a, b) =>
      a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'})
    );

  for (const name of sortedEntries) {
    const lower = name.toLowerCase();
    epFileMap.set(lower, name);
    if (lower.endsWith('.mp4')) {
      allFlowVideos.push(name);
    } else if (
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.webp')
    ) {
      allFlowImages.push(name);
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

  /**
   * @param {string} matchedFileName
   * @returns {{ relPath: string; durationFrames: number | undefined }}
   */
  const stageAndProbeVideo = (matchedFileName) => {
    const fullPath = path.join(epDir, matchedFileName);
    const destPath = path.join(stageEpDir, matchedFileName);
    if (!fs.existsSync(destPath)) {
      fs.copyFileSync(fullPath, destPath);
    }
    /** @type {number | undefined} */
    let durationFrames;
    try {
      const videoSec = probeMediaDurationSeconds(fullPath);
      durationFrames = Math.max(1, Math.floor(videoSec * FPS));
    } catch {
      durationFrames = undefined;
    }
    return {
      relPath: `episodes/${episodeId}/${matchedFileName}`,
      durationFrames,
    };
  };

  /**
   * @param {string} matchedFileName
   * @returns {string}
   */
  const stageImage = (matchedFileName) => {
    const fullPath = path.join(epDir, matchedFileName);
    const destPath = path.join(stageEpDir, matchedFileName);
    if (!fs.existsSync(destPath)) {
      fs.copyFileSync(fullPath, destPath);
    }
    return `episodes/${episodeId}/${matchedFileName}`;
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
    `${sceneNum}.mp4`,
    `scene_${padded}.mp4`,
    `scene-${padded}.mp4`
  );

  /** @type {string | undefined} */
  let videoFile;
  /** @type {number | undefined} */
  let videoDurationFrames;

  for (const candidate of videoCandidates) {
    const matchedFileName = resolveExistingEpFile(candidate);
    if (matchedFileName) {
      const staged = stageAndProbeVideo(matchedFileName);
      videoFile = staged.relPath;
      videoDurationFrames = staged.durationFrames;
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
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
    imageCandidates.push(
      `${padded}.${ext}`,
      `${paddedSceneNum}.${ext}`,
      `${sceneIndex + 1}.${ext}`,
      `${sceneNum}.${ext}`,
      `scene_${padded}.${ext}`,
      `scene-${padded}.${ext}`
    );
  }

  /** @type {string | undefined} */
  let imageFile;
  for (const candidate of imageCandidates) {
    const matchedFileName = resolveExistingEpFile(candidate);
    if (matchedFileName) {
      imageFile = stageImage(matchedFileName);
      break;
    }
  }

  if (!videoFile && !imageFile) {
    // Never fall back to the legacy procedural SVG stickman puppet when Flow assets exist in epDir.
    // Reuse the nearest Flow image (or Flow video clip) so the 2.5D Flow camera engine always drives playback.
    if (allFlowImages.length > 0) {
      const fallbackImg =
        allFlowImages[Math.min(sceneIndex, allFlowImages.length - 1)];
      console.warn(
        `  [media] Scene #${
          sceneIndex + 1
        } missing dedicated ${padded}.png/.mp4 in episodes/${episodeId}; reusing Flow image "${fallbackImg}" (legacy SVG stickman disabled).`
      );
      imageFile = stageImage(fallbackImg);
    } else if (allFlowVideos.length > 0) {
      const fallbackVid =
        allFlowVideos[Math.min(sceneIndex, allFlowVideos.length - 1)];
      console.warn(
        `  [media] Scene #${
          sceneIndex + 1
        } missing dedicated ${padded}.png/.mp4 in episodes/${episodeId}; reusing Flow clip "${fallbackVid}" (legacy SVG stickman disabled).`
      );
      const staged = stageAndProbeVideo(fallbackVid);
      videoFile = staged.relPath;
      videoDurationFrames = staged.durationFrames;
    } else {
      throw new Error(
        `Missing Flow scene media assets in ${epDir} (expected ${padded}.mp4 or ${padded}.png). Skipping legacy SVG stickman fallback.`
      );
    }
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
 *   pyEdgeRunner: TtsRunner | null;
 *   ttsRunner: TtsRunner | null;
 *   gttsRunner: TtsRunner | null;
 *   availableBgmFiles: Set<string>;
 *   availableSfxFiles: Set<string>;
 * }} opts
 */
async function prepareEpisode({
  episode,
  pyEdgeRunner,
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
    const cameraAngle =
      typeof scene.cameraAngle === 'string' ? scene.cameraAngle.trim() : '';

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

    // 2. Narration TTS + exact ffprobe duration + millisecond WordBoundary JSON
    const rawNarration = scene.text ?? scene.narration ?? scene.script ?? '';
    const narrationText = String(rawNarration).replace(/\s+/g, ' ').trim();

    /** @type {string | null} */
    let narrationPath = null;
    let narrationDurationFrames = 0;
    let srtContent = '';
    /** @type {WordBoundaryPayload | null} */
    let wordBoundaryData = null;

    if (narrationText.length > 0) {
      const mp3Name = `narration_${paddedIdx}.mp3`;
      const srtName = `narration_${paddedIdx}.srt`;
      const wordsJsonName = `narration_${paddedIdx}.words.json`;
      const stagedMp3Path = path.join(stageEpDir, mp3Name);
      const stagedSrtPath = path.join(BUILD_DIR, `${episode.id}_${srtName}`);
      const stagedWordsJsonPath = path.join(
        BUILD_DIR,
        `${episode.id}_${wordsJsonName}`
      );

      await synthesizeSceneSpeech({
        pyEdgeRunner,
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
        wordsJsonPath: stagedWordsJsonPath,
      });

      const exactSeconds = probeMediaDurationSeconds(stagedMp3Path);
      narrationDurationFrames = Math.max(1, Math.ceil(exactSeconds * FPS));
      narrationPath = `episodes/${episode.id}/${mp3Name}`;

      if (fs.existsSync(stagedSrtPath)) {
        srtContent = fs.readFileSync(stagedSrtPath, 'utf8');
      }
      if (fs.existsSync(stagedWordsJsonPath)) {
        wordBoundaryData = parseWordBoundaryJson(
          fs.readFileSync(stagedWordsJsonPath, 'utf8')
        );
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
      const syncTag = wordBoundaryData
        ? `, sync: ${wordBoundaryData.boundarySource} (${wordBoundaryData.words.length}w)`
        : '';
      console.log(
        `  - Scene ${paddedIdx} [${assetTag}]: ${exactSeconds.toFixed(
          2
        )}s -> ${narrationDurationFrames} frames (${motionLabel}${syncTag})`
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
      const normalizedAngle = cameraAngle.toLowerCase();
      if (
        i === 0 ||
        explicitSfxKey.includes('vine-boom') ||
        /\b(whip|crash)[\s-]*zoom\b/.test(normalizedAngle)
      ) {
        animPreset = 'impact-slam';
      } else if (
        rawMotion === 'pan-left' ||
        rawMotion === 'pan-right' ||
        rawMotion === 'pan-up' ||
        explicitSfxKey.includes('whoosh') ||
        /\bwhip[\s-]*pan\b/.test(normalizedAngle)
      ) {
        animPreset = 'whip-pan';
      } else if (
        explicitSfxKey.includes('clock-tick') ||
        rawMotion === 'subtle-shake'
      ) {
        animPreset = 'panic-shake';
      } else if (
        explicitSfxKey.includes('cash') ||
        rawMotion === 'zoom-in' ||
        /\b(dutch|macro|extreme\s+close|ecu|push[\s-]*in|pull[\s-]*out)\b/.test(
          normalizedAngle
        )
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
    const defaultSfxVol =
      typeof scene.sfx === 'string'
        ? DEFAULT_EXPLICIT_SFX_VOLUME
        : DEFAULT_TRANSITION_SFX_VOLUME;
    const sfxVolume =
      typeof scene.sfxVolume === 'number' && scene.sfxVolume >= 0
        ? scene.sfxVolume
        : defaultSfxVol;

    const startFrame = timelineCursorFrame;
    const narrationStartFrame = startFrame + LEAD_IN_FRAMES;
    // Deduct genuine trailing MP3 encoder silence reported by millisecond WordBoundary JSON
    // (guarded so anomalous missing trailing boundaries >900ms early never trim speech).
    const narrationTotalMs = (narrationDurationFrames / FPS) * 1000;
    const builtInTrailingSilenceFrames =
      wordBoundaryData &&
      wordBoundaryData.lastWordEndMs > 0 &&
      wordBoundaryData.lastWordEndMs >= narrationTotalMs - 900
        ? Math.max(
            0,
            narrationDurationFrames -
              Math.ceil(((wordBoundaryData.lastWordEndMs + 90) / 1000) * FPS)
          )
        : 0;
    const effectivePauseAfterFrames = Math.max(
      2,
      PAUSE_AFTER_FRAMES - builtInTrailingSilenceFrames
    );
    const sceneStrideFrames = Math.max(
      45,
      LEAD_IN_FRAMES + narrationDurationFrames + effectivePauseAfterFrames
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

    const wordTimings =
      narrationPath && captionText
        ? buildSceneWordTimings({
            captionText,
            hasCustomCaptionOverride,
            wordBoundaryData,
            narrationStartFrame,
            narrationDurationFrames,
          })
        : [];

    const maxSceneCaptionEndFrame =
      narrationStartFrame + narrationDurationFrames + 2;
    const captions =
      narrationPath && captionText
        ? wordTimings.length > 0
          ? buildCaptionsFromWordTimings(wordTimings, maxSceneCaptionEndFrame)
          : buildSceneCaptions({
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
      cameraAngle: cameraAngle || undefined,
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
      wordTimings,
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
 * Broadcast-master a rendered Remotion MP4 via FFmpeg:
 * - Preserves `H.264` (`yuv420p`) video via lossless stream-copy (`-c:v copy`) when already compliant
 * - Two-pass linear EBU R128 loudness normalization to `-14.0 LUFS` (`-1.0 dBTP`, `LRA 11`)
 * - Encodes clean `AAC` stereo audio (`192k`, `48000 Hz`)
 * - Moves `moov` atom to head of file (`-movflags +faststart`) for instant Shorts/Telegram streaming
 * @param {{
 *   rawMp4Path: string;
 *   finalMp4Path: string;
 *   episodeId: string;
 * }} opts
 */
function masterFinalMp4({rawMp4Path, finalMp4Path, episodeId}) {
  const probeRaw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      rawMp4Path,
    ],
    {encoding: 'utf8'}
  );
  /** @type {{ streams?: Array<Record<string, any>> }} */
  const parsedProbe = JSON.parse(probeRaw || '{}');
  const streams = Array.isArray(parsedProbe.streams) ? parsedProbe.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const canStreamCopyVideo =
    videoStream?.codec_name === 'h264' && videoStream?.pix_fmt === 'yuv420p';
  const videoCodecArgs = canStreamCopyVideo
    ? ['-c:v', 'copy']
    : ['-c:v', 'libx264', '-crf', '23', '-preset', 'fast', '-pix_fmt', 'yuv420p'];

  fs.rmSync(finalMp4Path, {force: true});

  if (!audioStream) {
    execFileSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-y',
        '-i',
        rawMp4Path,
        '-map',
        '0:v:0',
        ...videoCodecArgs,
        '-movflags',
        '+faststart',
        finalMp4Path,
      ],
      {stdio: ['ignore', 'pipe', 'pipe']}
    );
    return;
  }

  // Pass 1: Measure exact integrated LUFS, true peak, LRA, and threshold
  const measureFilter = `loudnorm=I=${TARGET_INTEGRATED_LUFS}:TP=${TARGET_TRUE_PEAK_DB}:LRA=${TARGET_LRA_LU}:print_format=json`;
  const pass1 = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      rawMp4Path,
      '-af',
      measureFilter,
      '-vn',
      '-f',
      'null',
      '-',
    ],
    {encoding: 'utf8'}
  );

  const combinedLog = `${pass1.stdout || ''}\n${pass1.stderr || ''}`;
  const jsonMatches = combinedLog.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
  /** @type {Record<string, any> | null} */
  let measured = null;
  if (jsonMatches && jsonMatches.length > 0) {
    try {
      measured = JSON.parse(jsonMatches[jsonMatches.length - 1]);
    } catch {
      measured = null;
    }
  }

  const inputLufs = measured ? Number.parseFloat(String(measured.input_i)) : NaN;
  const inputTp = measured ? Number.parseFloat(String(measured.input_tp)) : NaN;
  const inputLra = measured ? Number.parseFloat(String(measured.input_lra)) : NaN;
  const inputThresh = measured
    ? Number.parseFloat(String(measured.input_thresh))
    : NaN;
  const targetOffset = measured
    ? Number.parseFloat(String(measured.target_offset))
    : NaN;

  const hasValidTwoPassMeasurement =
    Number.isFinite(inputLufs) &&
    Number.isFinite(inputTp) &&
    Number.isFinite(inputLra) &&
    Number.isFinite(inputThresh) &&
    Number.isFinite(targetOffset);

  const loudnormFilter = hasValidTwoPassMeasurement
    ? [
        `loudnorm=I=${TARGET_INTEGRATED_LUFS}`,
        `TP=${TARGET_TRUE_PEAK_DB}`,
        `LRA=${TARGET_LRA_LU}`,
        `measured_I=${inputLufs.toFixed(2)}`,
        `measured_TP=${inputTp.toFixed(2)}`,
        `measured_LRA=${inputLra.toFixed(2)}`,
        `measured_thresh=${inputThresh.toFixed(2)}`,
        `offset=${targetOffset.toFixed(2)}`,
        'linear=true',
      ].join(':')
    : `loudnorm=I=${TARGET_INTEGRATED_LUFS}:TP=${TARGET_TRUE_PEAK_DB}:LRA=${TARGET_LRA_LU}`;
  // loudnorm upsamples internally to 192kHz for true-peak detection; resample explicitly back to 48kHz
  const audioFilter = `${loudnormFilter},aresample=48000`;

  console.log(
    `  [master:${episodeId}] Normalizing audio (${
      hasValidTwoPassMeasurement
        ? `${inputLufs.toFixed(1)} LUFS -> ${TARGET_INTEGRATED_LUFS}.0 LUFS two-pass`
        : `${TARGET_INTEGRATED_LUFS}.0 LUFS single-pass`
    }, AAC 192k 48kHz, H.264 +faststart)...`
  );

  // Pass 2: Stream-copy H.264 video + apply -14 LUFS loudness normalization + AAC + +faststart
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-y',
      '-i',
      rawMp4Path,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      ...videoCodecArgs,
      '-af',
      audioFilter,
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      finalMp4Path,
    ],
    {stdio: ['ignore', 'pipe', 'pipe']}
  );

  if (!fileExistsNonEmpty(finalMp4Path)) {
    throw new Error(
      `FFmpeg broadcast mastering pass failed to produce ${finalMp4Path}`
    );
  }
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

  // 1. Discover ready episodes first (strictly requires episode.json + actual *.png/*.mp4 scene media)
  const readyEpisodes = discoverReadyEpisodes();
  if (readyEpisodes.length === 0) {
    console.log(
      '\n[done] No media-ready episodes found (each folder requires episode.json AND scene media files such as 01.png or 01.mp4). Exiting cleanly without rendering.'
    );
    return;
  }

  // 2. Ensure procedural fallback SFX & BGM exist only when at least one episode will render
  ensureFallbackAudioAssets();

  console.log(
    `\n[scan] Found ${readyEpisodes.length} ready episode(s): ${readyEpisodes
      .map((e) => e.id)
      .join(', ')}`
  );

  const pyEdgeRunner = resolveEdgeTtsPythonRunner();
  const ttsRunner = resolveEdgeTtsRunner();
  const gttsRunner = resolveGttsRunner();
  if (!pyEdgeRunner && !ttsRunner && !gttsRunner) {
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
      pyEdgeRunner,
      ttsRunner,
      gttsRunner,
      availableBgmFiles,
      availableSfxFiles,
    });
    fs.writeFileSync(
      path.join(BUILD_DIR, `${props.episodeId}.prepared-props.json`),
      `${JSON.stringify(props, null, 2)}\n`,
      'utf8'
    );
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

  // 5. Render each episode at 1080x1920 (9:16) 30fps using H.264 (-crf 23 -preset fast),
  //    then broadcast-master via FFmpeg (-14 LUFS, AAC 192k 48kHz, -movflags +faststart)
  for (const episodeProps of preparedPayloads) {
    const rawRenderLocation = path.join(
      BUILD_DIR,
      `${episodeProps.episodeId}.remotion-raw.mp4`
    );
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
      audioBitrate: '192k',
      inputProps,
      outputLocation: rawRenderLocation,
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

    try {
      masterFinalMp4({
        rawMp4Path: rawRenderLocation,
        finalMp4Path: outputLocation,
        episodeId: episodeProps.episodeId,
      });
    } finally {
      fs.rmSync(rawRenderLocation, {force: true});
    }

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
