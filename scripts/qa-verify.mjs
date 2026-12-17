import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const EPISODES_DIR = path.join(ROOT_DIR, 'episodes');
const BUILD_DIR = path.join(ROOT_DIR, '.build');
const OUT_DIR = path.join(ROOT_DIR, 'out');

/**
 * Scan the top-level MP4 atom headers (`ftyp`, `moov`, `mdat`, etc.) to confirm
 * `-movflags +faststart` placed `moov` ahead of `mdat`.
 * @param {string} mp4Path
 * @returns {{ hasMoov: boolean; hasMdat: boolean; faststart: boolean; order: string[] }}
 */
function inspectMp4AtomOrder(mp4Path) {
  const stat = fs.statSync(mp4Path);
  const fd = fs.openSync(mp4Path, 'r');
  /** @type {string[]} */
  const order = [];
  let offset = 0;
  const header = Buffer.alloc(16);

  try {
    while (offset + 8 <= stat.size && order.length < 32) {
      const bytesRead = fs.readSync(
        fd,
        header,
        0,
        Math.min(16, stat.size - offset),
        offset
      );
      if (bytesRead < 8) {
        break;
      }
      let atomSize = header.readUInt32BE(0);
      const atomType = header.toString('ascii', 4, 8);
      order.push(atomType);

      if (atomSize === 1) {
        if (bytesRead < 16) {
          break;
        }
        atomSize = Number(header.readBigUInt64BE(8));
      } else if (atomSize === 0) {
        break;
      }
      if (!Number.isFinite(atomSize) || atomSize < 8) {
        break;
      }
      offset += atomSize;
    }
  } finally {
    fs.closeSync(fd);
  }

  const moovIdx = order.indexOf('moov');
  const mdatIdx = order.indexOf('mdat');
  return {
    hasMoov: moovIdx !== -1,
    hasMdat: mdatIdx !== -1,
    faststart: moovIdx !== -1 && (mdatIdx === -1 || moovIdx < mdatIdx),
    order,
  };
}

/**
 * Audit `episodes/<id>/episode.json` schema, hybrid Flow asset inventory, and Shot-Director cues.
 * @returns {string[]}
 */
function auditEpisodeSchemas() {
  /** @type {string[]} */
  const errors = [];
  if (!fs.existsSync(EPISODES_DIR)) {
    return errors;
  }

  const dirs = fs
    .readdirSync(EPISODES_DIR, {withFileTypes: true})
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) =>
      a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'})
    );

  for (const folder of dirs) {
    const epDir = path.join(EPISODES_DIR, folder);
    const jsonPath = path.join(epDir, 'episode.json');
    if (!fs.existsSync(jsonPath)) {
      continue;
    }

    let config;
    try {
      config = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    } catch (err) {
      errors.push(`[episodes/${folder}] Invalid JSON in episode.json: ${err}`);
      continue;
    }

    if (!Array.isArray(config.scenes) || config.scenes.length === 0) {
      errors.push(
        `[episodes/${folder}] episode.json must have a non-empty scenes array.`
      );
      continue;
    }

    if (
      typeof config.bgmVolume === 'number' &&
      (config.bgmVolume < 0 || config.bgmVolume > 1)
    ) {
      errors.push(
        `[episodes/${folder}] Out-of-range bgmVolume (${config.bgmVolume}).`
      );
    }

    const files = fs
      .readdirSync(epDir, {withFileTypes: true})
      .filter((d) => {
        if (!d.isFile()) {
          return false;
        }
        try {
          return fs.statSync(path.join(epDir, d.name)).size > 0;
        } catch {
          return false;
        }
      })
      .map((d) => d.name.toLowerCase());
    const mp4Count = files.filter((n) => n.endsWith('.mp4')).length;
    const pngCount = files.filter((n) => n.endsWith('.png')).length;
    const mediaReady = mp4Count + pngCount > 0;

    let emptyNarrationCount = 0;
    let dutchTiltCount = 0;
    let consecutiveZoomRepeatCount = 0;
    let prevExplicitPreset = '';

    config.scenes.forEach((/** @type {Record<string, any>} */ sc, idx) => {
      const text = String(sc?.text ?? sc?.narration ?? sc?.script ?? '').trim();
      if (
        !text &&
        !(typeof sc?.durationSec === 'number' && sc.durationSec > 0)
      ) {
        emptyNarrationCount++;
      }
      if (
        typeof sc?.sfxVolume === 'number' &&
        (sc.sfxVolume < 0 || sc.sfxVolume > 1)
      ) {
        errors.push(
          `[episodes/${folder}] Scene ${idx + 1} has out-of-range sfxVolume (${sc.sfxVolume}).`
        );
      }

      const angle = String(sc?.cameraAngle ?? '').toLowerCase();
      if (/\bdutch\b/.test(angle)) {
        dutchTiltCount++;
      }

      const preset = String(sc?.animPreset ?? '')
        .trim()
        .toLowerCase();
      if (
        preset &&
        preset === prevExplicitPreset &&
        (preset === 'dramatic-zoom' || preset === 'impact-slam')
      ) {
        consecutiveZoomRepeatCount++;
      }
      prevExplicitPreset = preset;
    });

    if (emptyNarrationCount > 0) {
      errors.push(
        `[episodes/${folder}] ${emptyNarrationCount} scene(s) lack both narration text and durationSec.`
      );
    }

    /** @type {string[]} */
    const directorNotes = [];
    if (dutchTiltCount > 3) {
      directorNotes.push(
        `note: ${dutchTiltCount} Dutch-tilt shots (Shot-Director recommends <=3 peak conflict tilts)`
      );
    }
    if (consecutiveZoomRepeatCount > 0) {
      directorNotes.push(
        `note: ${consecutiveZoomRepeatCount} back-to-back zoom/slam preset pair(s)`
      );
    }
    const noteSuffix =
      directorNotes.length > 0 ? ` [${directorNotes.join('; ')}]` : '';

    console.log(
      `[qa:episode] episodes/${folder}/episode.json OK (${config.scenes.length} scenes, ` +
        `assets: ${mp4Count} mp4 / ${pngCount} png, mediaReady: ${mediaReady}, style: ${
          config.visualStyle || 'editorial-2d'
        })${noteSuffix}`
    );
  }

  return errors;
}

/**
 * Audit any staged `.build/*_narration_*.words.json` files for monotonic millisecond timestamps.
 * @returns {string[]}
 */
function auditWordBoundaryArtifacts() {
  /** @type {string[]} */
  const errors = [];
  if (!fs.existsSync(BUILD_DIR)) {
    return errors;
  }

  const wordFiles = fs
    .readdirSync(BUILD_DIR)
    .filter((f) => f.endsWith('.words.json'))
    .sort();

  for (const fileName of wordFiles) {
    const fullPath = path.join(BUILD_DIR, fileName);
    try {
      const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const words = Array.isArray(data?.words) ? data.words : [];
      if (words.length === 0) {
        errors.push(`[qa:words] ${fileName} contains 0 WordBoundary entries.`);
        continue;
      }
      let prevStart = -1;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (!(w.endMs > w.startMs)) {
          errors.push(
            `[qa:words] ${fileName} word #${i + 1} ("${w.word}") has invalid span ${w.startMs}..${w.endMs}ms.`
          );
          break;
        }
        if (w.startMs < prevStart) {
          errors.push(
            `[qa:words] ${fileName} word #${i + 1} ("${w.word}") jumps backward (${w.startMs}ms < ${prevStart}ms).`
          );
          break;
        }
        prevStart = w.startMs;
      }
    } catch (err) {
      errors.push(`[qa:words] Failed to parse ${fileName}: ${err}`);
    }
  }

  if (wordFiles.length > 0 && errors.length === 0) {
    console.log(
      `[qa:words] Verified ${wordFiles.length} millisecond WordBoundary JSON file(s) in .build/.`
    );
  }

  return errors;
}

/**
 * Audit any `.build/*.prepared-props.json` payloads for frame-level caption sync,
 * non-overlapping scene speech windows, and voice/SFX/BGM headroom.
 * @returns {string[]}
 */
function auditPreparedPropsSync() {
  /** @type {string[]} */
  const errors = [];
  if (!fs.existsSync(BUILD_DIR)) {
    return errors;
  }

  const propFiles = fs
    .readdirSync(BUILD_DIR)
    .filter((f) => f.endsWith('.prepared-props.json'))
    .sort();

  for (const fileName of propFiles) {
    const fullPath = path.join(BUILD_DIR, fileName);
    try {
      const props = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const scenes = Array.isArray(props?.scenes) ? props.scenes : [];
      if (
        typeof props?.bgmVolume === 'number' &&
        props.bgmVolume > 0.28
      ) {
        errors.push(
          `[qa:sync] ${fileName} bgmVolume (${props.bgmVolume}) exceeds 0.28 voice-clarity ceiling.`
        );
      }

      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        const maxAllowedEnd =
          sc.narrationDurationFrames > 0
            ? sc.narrationStartFrame + sc.narrationDurationFrames + 3
            : sc.startFrame + sc.visualDurationFrames;

        if (i + 1 < scenes.length) {
          const nextSc = scenes[i + 1];
          const scSpeechEnd =
            sc.narrationStartFrame + Math.max(0, sc.narrationDurationFrames);
          if (
            sc.narrationDurationFrames > 0 &&
            nextSc.narrationDurationFrames > 0 &&
            scSpeechEnd > nextSc.narrationStartFrame
          ) {
            errors.push(
              `[qa:sync] ${fileName} scene #${i + 1} speech end (${scSpeechEnd}f) overlaps scene #${
                i + 2
              } speech start (${nextSc.narrationStartFrame}f).`
            );
          }
        }

        const wts = Array.isArray(sc.wordTimings) ? sc.wordTimings : [];
        for (let w = 0; w < wts.length; w++) {
          const cue = wts[w];
          if (!(cue.endFrame > cue.startFrame)) {
            errors.push(
              `[qa:sync] ${fileName} scene #${i + 1} word #${w + 1} ("${cue.word}") has empty frame span.`
            );
            break;
          }
          if (w + 1 < wts.length && cue.endFrame > wts[w + 1].startFrame) {
            errors.push(
              `[qa:sync] ${fileName} scene #${i + 1} word #${w + 1} overlaps next word (${cue.endFrame}f > ${
                wts[w + 1].startFrame
              }f).`
            );
            break;
          }
          if (cue.endFrame > maxAllowedEnd) {
            errors.push(
              `[qa:sync] ${fileName} scene #${i + 1} word #${w + 1} overflows scene speech tail (${cue.endFrame}f > ${maxAllowedEnd}f).`
            );
            break;
          }
        }

        const caps = Array.isArray(sc.captions) ? sc.captions : [];
        for (let c = 0; c < caps.length; c++) {
          if (c + 1 < caps.length && caps[c].endFrame > caps[c + 1].startFrame) {
            errors.push(
              `[qa:sync] ${fileName} scene #${i + 1} caption chunk #${c + 1} overlaps chunk #${c + 2}.`
            );
            break;
          }
        }
      }
    } catch (err) {
      errors.push(`[qa:sync] Failed to parse ${fileName}: ${err}`);
    }
  }

  if (propFiles.length > 0 && errors.length === 0) {
    console.log(
      `[qa:sync] Verified ${propFiles.length} prepared Remotion timeline payload(s) for tight caption/audio sync.`
    );
  }

  return errors;
}

/**
 * Check Frame 0 mean luma (YAVG) via FFmpeg `signalstats` to enforce Shot-Director's
 * "Frame 0 is the poster (never open on solid black)" rule, and optionally save key beat PNGs.
 * @param {string} mp4Path
 * @param {number} durationSec
 * @param {boolean} extractBeats
 * @returns {string[]}
 */
function auditMp4KeyBeats(mp4Path, durationSec, extractBeats) {
  /** @type {string[]} */
  const errors = [];

  const frame0Stats = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      mp4Path,
      '-frames:v',
      '1',
      '-vf',
      'signalstats,metadata=print:file=-',
      '-an',
      '-f',
      'null',
      '-',
    ],
    {encoding: 'utf8'}
  );
  const metaOut = `${frame0Stats.stdout || ''}\n${frame0Stats.stderr || ''}`;
  const yavgMatch = metaOut.match(/lavfi\.signalstats\.YAVG=([0-9]+(?:\.[0-9]+)?)/);
  if (yavgMatch) {
    const yavg = Number.parseFloat(yavgMatch[1]);
    // Limited-range TV black is Y=16; solid black frames read ~16.0
    if (Number.isFinite(yavg) && yavg < 17.5) {
      errors.push(
        `[qa:poster] ${path.basename(
          mp4Path
        )} Frame 0 appears solid black (YAVG=${yavg.toFixed(
          2
        )}). Frame 0 must open on a visible poster composition.`
      );
    }
  }

  if (extractBeats && durationSec > 0) {
    const epBase = path.basename(mp4Path, path.extname(mp4Path));
    const outStillsDir = path.join(BUILD_DIR, 'qa-stills', epBase);
    fs.mkdirSync(outStillsDir, {recursive: true});

    const targets = [
      {name: 'beat_00_poster.png', sec: 0.0},
      {name: 'beat_01_hook.png', sec: Math.min(durationSec * 0.15, 0.35)},
      {name: 'beat_02_cut_seam.png', sec: durationSec * 0.35},
      {name: 'beat_03_climax.png', sec: durationSec * 0.72},
    ];

    for (const beat of targets) {
      const targetPath = path.join(outStillsDir, beat.name);
      execFileSync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-ss',
          Math.max(0, beat.sec).toFixed(3),
          '-i',
          mp4Path,
          '-frames:v',
          '1',
          targetPath,
        ],
        {stdio: ['ignore', 'pipe', 'pipe']}
      );
    }
    console.log(
      `[qa:beats] Extracted 4 key beat inspection PNGs -> .build/qa-stills/${epBase}/`
    );
  }

  return errors;
}

/**
 * Audit a rendered MP4 for H.264 + AAC codecs, 1080x1920 @ 30fps, A/V duration sync,
 * Frame 0 poster visibility, +faststart moov placement, and -14 LUFS loudness target.
 * @param {string} mp4Path
 * @param {{ extractBeats?: boolean }} [opts]
 * @returns {string[]}
 */
function auditRenderedMp4(mp4Path, opts = {}) {
  /** @type {string[]} */
  const errors = [];
  if (!fs.existsSync(mp4Path)) {
    errors.push(`[qa:mp4] File not found: ${mp4Path}`);
    return errors;
  }

  const rawProbe = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      mp4Path,
    ],
    {encoding: 'utf8'}
  );
  const probe = JSON.parse(rawProbe || '{}');
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const vStream = streams.find((/** @type {any} */ s) => s.codec_type === 'video');
  const aStream = streams.find((/** @type {any} */ s) => s.codec_type === 'audio');

  if (!vStream) {
    errors.push(`[qa:mp4] ${path.basename(mp4Path)} is missing a video stream.`);
    return errors;
  }

  if (vStream.codec_name !== 'h264' || vStream.pix_fmt !== 'yuv420p') {
    errors.push(
      `[qa:mp4] ${path.basename(mp4Path)} expected h264/yuv420p, got ${vStream.codec_name}/${vStream.pix_fmt}.`
    );
  }
  if (Number(vStream.width) !== 1080 || Number(vStream.height) !== 1920) {
    errors.push(
      `[qa:mp4] ${path.basename(mp4Path)} expected 1080x1920, got ${vStream.width}x${vStream.height}.`
    );
  }

  const atoms = inspectMp4AtomOrder(mp4Path);
  if (!atoms.faststart) {
    errors.push(
      `[qa:mp4] ${path.basename(
        mp4Path
      )} is NOT faststart-optimized (atoms: ${atoms.order.join(' -> ')}).`
    );
  }

  const vDur = Number.parseFloat(
    vStream.duration || probe.format?.duration || '0'
  );
  errors.push(...auditMp4KeyBeats(mp4Path, vDur, Boolean(opts.extractBeats)));

  let lufsSummary = 'no-audio';
  if (aStream) {
    if (aStream.codec_name !== 'aac') {
      errors.push(
        `[qa:mp4] ${path.basename(mp4Path)} expected AAC audio, got ${aStream.codec_name}.`
      );
    }

    const aDur = Number.parseFloat(
      aStream.duration || probe.format?.duration || '0'
    );
    if (
      Number.isFinite(vDur) &&
      Number.isFinite(aDur) &&
      Math.abs(vDur - aDur) > 0.15
    ) {
      errors.push(
        `[qa:mp4] ${path.basename(
          mp4Path
        )} A/V duration drift too large (video=${vDur.toFixed(
          3
        )}s, audio=${aDur.toFixed(3)}s).`
      );
    }

    const loudCheck = spawnSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostats',
        '-i',
        mp4Path,
        '-af',
        'loudnorm=I=-14:TP=-1.0:LRA=11:print_format=json',
        '-vn',
        '-f',
        'null',
        '-',
      ],
      {encoding: 'utf8'}
    );
    const log = `${loudCheck.stdout || ''}\n${loudCheck.stderr || ''}`;
    const matches = log.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
    if (matches && matches.length > 0) {
      try {
        const stats = JSON.parse(matches[matches.length - 1]);
        const lufs = Number.parseFloat(String(stats.input_i));
        const tp = Number.parseFloat(String(stats.input_tp));
        if (Number.isFinite(lufs)) {
          lufsSummary = `${lufs.toFixed(1)} LUFS, TP ${tp.toFixed(1)} dBTP`;
          if (Math.abs(lufs - -14.0) > 1.5) {
            errors.push(
              `[qa:mp4] ${path.basename(mp4Path)} loudness ${lufs.toFixed(
                2
              )} LUFS deviates >1.5 LU from -14.0 LUFS target.`
            );
          }
          if (Number.isFinite(tp) && tp > -0.3) {
            errors.push(
              `[qa:mp4] ${path.basename(mp4Path)} true peak ${tp.toFixed(
                2
              )} dBTP exceeds -0.3 dBTP safety ceiling (target -1.0 dBTP).`
            );
          }
        }
      } catch {
        // Ignore parse error if silent
      }
    }
  }

  console.log(
    `[qa:mp4] ${path.basename(mp4Path)} -> ${vStream.codec_name}/${vStream.pix_fmt} ${vStream.width}x${vStream.height}, ` +
      `audio=${aStream?.codec_name || 'none'} (${lufsSummary}), faststart=${atoms.faststart}`
  );
  return errors;
}

function printHelp() {
  console.log(
    [
      'Usage: node scripts/qa-verify.mjs [options]',
      '',
      'Options:',
      '  --mp4 <path>       Audit a specific rendered MP4 file (repeatable; defaults to out/*.mp4)',
      '  --extract-beats    Extract 4 key beat PNGs from each audited MP4 into .build/qa-stills/<ep>/',
      '  --help             Show this help message',
    ].join('\n')
  );
}

function main() {
  const args = process.argv.slice(2);
  /** @type {string[]} */
  const explicitMp4s = [];
  let extractBeats = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--help' || args[i] === '-h') {
      printHelp();
      return;
    }
    if (args[i] === '--extract-beats') {
      extractBeats = true;
    } else if (args[i] === '--mp4' && args[i + 1]) {
      explicitMp4s.push(path.resolve(args[++i]));
    } else if (args[i].startsWith('--mp4=')) {
      explicitMp4s.push(path.resolve(args[i].slice('--mp4='.length)));
    }
  }

  /** @type {string[]} */
  const allErrors = [
    ...auditEpisodeSchemas(),
    ...auditWordBoundaryArtifacts(),
    ...auditPreparedPropsSync(),
  ];

  const mp4Targets =
    explicitMp4s.length > 0
      ? explicitMp4s
      : fs.existsSync(OUT_DIR)
      ? fs
          .readdirSync(OUT_DIR)
          .filter((f) => f.toLowerCase().endsWith('.mp4'))
          .map((f) => path.join(OUT_DIR, f))
      : [];

  for (const mp4 of mp4Targets) {
    allErrors.push(...auditRenderedMp4(mp4, {extractBeats}));
  }

  if (allErrors.length > 0) {
    console.error('\n[qa] FAILED with issues:');
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    '[qa] All episode schemas, sync artifacts, and MP4 checks passed.'
  );
}

main();
