import {getStaticFiles} from 'remotion';
import type {
  AnimPresetType,
  EpisodeInputProps,
  MotionType,
  PreparedScene,
} from '../types';

export type ResolvedFlowAsset =
  | {kind: 'video'; srcPath: string; isExternalUrl: boolean}
  | {kind: 'image'; srcPath: string; isExternalUrl: boolean}
  | {kind: 'procedural-fallback'};

const VALID_ANIM_PRESETS = new Set<AnimPresetType>([
  'bouncy-talk',
  'impact-slam',
  'panic-shake',
  'whip-pan',
  'dramatic-zoom',
]);

function normalizeSlash(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

function isExternalOrDataUrl(value: string): boolean {
  return /^(https?:\/\/|data:|blob:)/i.test(value.trim());
}

/**
 * Safely inspects Remotion's public/ manifest when running inside the browser
 * or headless renderer without triggering server/player warnings.
 */
function getAvailablePublicFileMap(): Map<string, string> | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    remotion_isPlayer?: boolean;
    remotion_staticFiles?: Array<{name: string}>;
  };
  if (win.remotion_isPlayer) {
    return null;
  }

  const files = Array.isArray(win.remotion_staticFiles)
    ? win.remotion_staticFiles
    : getStaticFiles();

  if (!Array.isArray(files) || files.length === 0) {
    return null;
  }

  const map = new Map<string, string>();
  for (const file of files) {
    if (file && typeof file.name === 'string') {
      const clean = normalizeSlash(file.name);
      if (clean) {
        map.set(clean.toLowerCase(), clean);
      }
    }
  }
  return map.size > 0 ? map : null;
}

/**
 * Prioritizes user Flow `.mp4` and `.png` scene assets (`01.mp4`–`18.mp4`, `01.png`–`18.png`)
 * over procedural stickman fallback.
 *
 * Priority order:
 *   1. User Flow `.mp4` video (`OffthreadVideo`)
 *   2. User Flow `.png` image (`Img`)
 *   3. Procedural fallback (`StickmanRig`) ONLY when neither `.mp4` nor `.png` exists
 */
export function resolveSceneFlowAsset(
  scene: PreparedScene,
  episodeId?: string
): ResolvedFlowAsset {
  const sceneNum = (typeof scene.index === 'number' ? scene.index : 0) + 1;
  const padded = String(sceneNum).padStart(2, '0');
  const cleanEpId = (episodeId || '').trim();
  const publicMap = getAvailablePublicFileMap();

  const rawVideo = (scene.videoFile || '').trim();
  const rawImageCandidates = [scene.imageFile, scene.imagePath]
    .map((v) => (v || '').trim())
    .filter(Boolean);

  // If imageFile/imagePath accidentally points to an .mp4, treat it as a video candidate
  const videoFromImageField = rawImageCandidates.find((c) =>
    /\.mp4$/i.test(c)
  );
  const effectiveRawVideo = rawVideo || videoFromImageField || '';

  if (effectiveRawVideo && isExternalOrDataUrl(effectiveRawVideo)) {
    return {kind: 'video', srcPath: effectiveRawVideo, isExternalUrl: true};
  }

  // Build prioritized .mp4 candidates (01.mp4 - 18.mp4)
  const videoCandidates: string[] = [];
  const pushUnique = (list: string[], value: string) => {
    const clean = normalizeSlash(value);
    if (clean && !list.includes(clean)) {
      list.push(clean);
    }
  };

  const toEpisodeScopedPath = (rawPath: string): string => {
    const clean = normalizeSlash(rawPath);
    if (!clean || clean.includes('/') || !cleanEpId) {
      return clean;
    }
    return `episodes/${cleanEpId}/${clean}`;
  };

  if (effectiveRawVideo) {
    pushUnique(videoCandidates, effectiveRawVideo);
    const base = effectiveRawVideo.split('/').pop() || '';
    if (cleanEpId && base) {
      pushUnique(videoCandidates, `episodes/${cleanEpId}/${base}`);
    }
  }
  if (cleanEpId) {
    pushUnique(videoCandidates, `episodes/${cleanEpId}/${padded}.mp4`);
    pushUnique(videoCandidates, `episodes/${cleanEpId}/${sceneNum}.mp4`);
  }
  pushUnique(videoCandidates, `${padded}.mp4`);
  pushUnique(videoCandidates, `${sceneNum}.mp4`);

  if (publicMap) {
    for (const candidate of videoCandidates) {
      const matched = publicMap.get(candidate.toLowerCase());
      if (matched) {
        return {kind: 'video', srcPath: matched, isExternalUrl: false};
      }
    }
  }

  // Trust build-batch verified videoFile paths (`renderMode: 'hybrid-video'` or staged `episodes/<ep>/...`)
  // even if window.remotion_staticFiles is unpopulated or out-of-sync in headless renderers.
  const hasVerifiedStagedVideo =
    Boolean(effectiveRawVideo) &&
    (scene.renderMode === 'hybrid-video' ||
      /^episodes\//i.test(normalizeSlash(effectiveRawVideo)) ||
      !publicMap);
  if (hasVerifiedStagedVideo && scene.renderMode !== 'procedural-stickman') {
    return {
      kind: 'video',
      srcPath: toEpisodeScopedPath(effectiveRawVideo),
      isExternalUrl: false,
    };
  }

  // Next, check external image URLs if provided
  for (const rawImg of rawImageCandidates) {
    if (!/\.mp4$/i.test(rawImg) && isExternalOrDataUrl(rawImg)) {
      return {kind: 'image', srcPath: rawImg, isExternalUrl: true};
    }
  }

  // Build prioritized Flow image candidates (01.png - 18.png + .jpg/.jpeg/.webp)
  const imageCandidates: string[] = [];
  for (const rawImg of rawImageCandidates) {
    if (/\.mp4$/i.test(rawImg)) {
      continue;
    }
    pushUnique(imageCandidates, rawImg);
    const base = rawImg.split('/').pop() || '';
    if (cleanEpId && base) {
      pushUnique(imageCandidates, `episodes/${cleanEpId}/${base}`);
    }
  }
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
    if (cleanEpId) {
      pushUnique(imageCandidates, `episodes/${cleanEpId}/${padded}.${ext}`);
      pushUnique(imageCandidates, `episodes/${cleanEpId}/${sceneNum}.${ext}`);
    }
    pushUnique(imageCandidates, `${padded}.${ext}`);
    pushUnique(imageCandidates, `${sceneNum}.${ext}`);
  }

  if (publicMap) {
    for (const candidate of imageCandidates) {
      const matched = publicMap.get(candidate.toLowerCase());
      if (matched) {
        return {kind: 'image', srcPath: matched, isExternalUrl: false};
      }
    }
  }

  const firstLocalImg = rawImageCandidates.find((c) => !/\.mp4$/i.test(c));
  const hasVerifiedStagedImage =
    Boolean(firstLocalImg) &&
    (scene.renderMode === 'static-image' ||
      scene.renderMode === 'hybrid-video' ||
      /^episodes\//i.test(normalizeSlash(firstLocalImg!)) ||
      !publicMap);
  if (
    firstLocalImg &&
    hasVerifiedStagedImage &&
    scene.renderMode !== 'procedural-stickman'
  ) {
    return {
      kind: 'image',
      srcPath: toEpisodeScopedPath(firstLocalImg),
      isExternalUrl: false,
    };
  }

  // Final guard when running inside Studio/Browser with a public/ manifest:
  // If ANY Flow .png/.mp4 asset exists for this episode, reuse it rather than dropping to StickmanRig.
  if (publicMap && cleanEpId) {
    const epPrefix = `episodes/${cleanEpId.toLowerCase()}/`;
    const epFlowImages: string[] = [];
    const epFlowVideos: string[] = [];
    for (const [lowerKey, actualPath] of publicMap.entries()) {
      if (!lowerKey.startsWith(epPrefix)) {
        continue;
      }
      if (/\.(png|jpe?g|webp)$/i.test(lowerKey)) {
        epFlowImages.push(actualPath);
      } else if (/\.mp4$/i.test(lowerKey)) {
        epFlowVideos.push(actualPath);
      }
    }
    if (epFlowImages.length > 0) {
      epFlowImages.sort();
      return {
        kind: 'image',
        srcPath:
          epFlowImages[Math.min(sceneNum - 1, epFlowImages.length - 1)],
        isExternalUrl: false,
      };
    }
    if (epFlowVideos.length > 0) {
      epFlowVideos.sort();
      return {
        kind: 'video',
        srcPath:
          epFlowVideos[Math.min(sceneNum - 1, epFlowVideos.length - 1)],
        isExternalUrl: false,
      };
    }
  }

  return {kind: 'procedural-fallback'};
}

/**
 * Shot-Director viral preset resolver:
 * Maps every scene (including legacy `motion` values) onto one of the 5 energetic
 * kinetic camera presets so slow slideshow zooms never occur.
 */
export function resolveShotDirectorPreset({
  animPreset,
  motion,
  sfx,
  cameraAngle,
  sceneIndex = 0,
  previousPreset,
}: {
  animPreset?: AnimPresetType | string | null;
  motion?: MotionType | string | null;
  sfx?: string | null;
  cameraAngle?: string | null;
  sceneIndex?: number;
  previousPreset?: AnimPresetType | null;
}): AnimPresetType {
  if (typeof animPreset === 'string') {
    const cleaned = animPreset.trim().toLowerCase() as AnimPresetType;
    if (VALID_ANIM_PRESETS.has(cleaned)) {
      return cleaned;
    }
  }

  if (typeof motion === 'string') {
    const cleanedMotion = motion.trim().toLowerCase() as AnimPresetType;
    if (VALID_ANIM_PRESETS.has(cleanedMotion)) {
      return cleanedMotion;
    }
  }

  const normalizedMotion = String(motion || '')
    .trim()
    .toLowerCase();
  const normalizedSfx = String(sfx || '')
    .replace(/^sfx\//i, '')
    .replace(/\.mp3$/i, '')
    .trim()
    .toLowerCase();
  const normalizedAngle = String(cameraAngle || '')
    .trim()
    .toLowerCase();

  let candidate: AnimPresetType;

  if (
    sceneIndex === 0 ||
    normalizedSfx.includes('vine-boom') ||
    /\b(whip|crash)[\s-]*zoom\b/.test(normalizedAngle)
  ) {
    candidate = 'impact-slam';
  } else if (
    normalizedMotion === 'pan-left' ||
    normalizedMotion === 'pan-right' ||
    normalizedMotion === 'pan-up' ||
    normalizedSfx.includes('whoosh') ||
    /\bwhip[\s-]*pan\b/.test(normalizedAngle)
  ) {
    candidate = 'whip-pan';
  } else if (
    normalizedSfx.includes('clock-tick') ||
    normalizedMotion === 'subtle-shake'
  ) {
    candidate = 'panic-shake';
  } else if (
    normalizedSfx.includes('cash') ||
    normalizedMotion === 'zoom-in' ||
    /\b(dutch|macro|extreme\s+close|ecu|push[\s-]*in|pull[\s-]*out)\b/.test(
      normalizedAngle
    )
  ) {
    candidate = 'dramatic-zoom';
  } else {
    candidate = 'bouncy-talk';
  }

  // Shot-Director anti-monotony guard for auto-mapped legacy motions:
  // prevent repetitive zooms across consecutive scenes.
  if (
    previousPreset &&
    candidate === previousPreset &&
    (candidate === 'dramatic-zoom' || candidate === 'impact-slam')
  ) {
    candidate = sceneIndex % 2 === 0 ? 'whip-pan' : 'bouncy-talk';
  }

  return candidate;
}

/**
 * Normalizes EpisodeInputProps at composition entry (`Root.tsx`) so scene asset
 * modes and viral Shot-Director camera presets are always consistent.
 */
export function normalizeEpisodeInputProps(
  raw: EpisodeInputProps
): EpisodeInputProps {
  const scenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  let prevPreset: AnimPresetType | null = null;

  // Detect if ANY Flow .png/.mp4 asset is wired across the episode so no individual
  // scene can ever fall back to the legacy SVG stickman puppet just because visualStyle === "stickman".
  const firstEpisodeImage =
    scenes
      .map((s) => (s.imagePath || s.imageFile || '').trim())
      .find((v) => Boolean(v) && !/\.mp4$/i.test(v)) || '';
  const firstEpisodeVideo =
    scenes
      .map((s) => (s.videoFile || '').trim())
      .find(Boolean) || '';
  const episodeHasAnyFlowMedia = Boolean(
    firstEpisodeImage || firstEpisodeVideo
  );

  let nearestPriorImage = firstEpisodeImage;
  let nearestPriorVideo = firstEpisodeVideo;

  const normalizedScenes = scenes.map((scene, idx) => {
    const resolvedPreset = resolveShotDirectorPreset({
      animPreset: scene.animPreset,
      motion: scene.motion,
      sfx: scene.sfx ?? scene.sfxPath,
      cameraAngle: scene.cameraAngle,
      sceneIndex: typeof scene.index === 'number' ? scene.index : idx,
      previousPreset: prevPreset,
    });
    prevPreset = resolvedPreset;

    let effectiveVideo = (scene.videoFile || '').trim();
    let effectiveImage = (scene.imagePath || scene.imageFile || '').trim();
    if (/\.mp4$/i.test(effectiveImage) && !effectiveVideo) {
      effectiveVideo = effectiveImage;
      effectiveImage = '';
    }

    if (effectiveImage) {
      nearestPriorImage = effectiveImage;
    }
    if (effectiveVideo) {
      nearestPriorVideo = effectiveVideo;
    }

    if (!effectiveVideo && !effectiveImage && episodeHasAnyFlowMedia) {
      if (nearestPriorImage) {
        effectiveImage = nearestPriorImage;
      } else if (nearestPriorVideo) {
        effectiveVideo = nearestPriorVideo;
      }
    }

    const hasVideo = Boolean(effectiveVideo);
    const hasImage = Boolean(effectiveImage);
    const inferredMode = hasVideo
      ? 'hybrid-video'
      : hasImage
      ? 'static-image'
      : scene.renderMode ?? 'procedural-stickman';

    return {
      ...scene,
      index: typeof scene.index === 'number' ? scene.index : idx,
      videoFile: effectiveVideo || scene.videoFile,
      imageFile: effectiveImage || scene.imageFile,
      imagePath: effectiveImage || scene.imagePath,
      renderMode: inferredMode,
      animPreset: resolvedPreset,
    };
  });

  return {
    ...raw,
    width: raw.width || 1080,
    height: raw.height || 1920,
    fps: raw.fps || 30,
    scenes: normalizedScenes,
  };
}
