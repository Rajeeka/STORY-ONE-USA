import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {AnimPresetType, VectorEffectType} from '../types';

export type StickmanActionPose =
  | 'talking-explain'
  | 'panic-flail'
  | 'facepalm'
  | 'angry-point'
  | 'walking-rush'
  | 'shock-freeze';

export type StickmanMouthShape =
  | 'closed'
  | 'half-open'
  | 'wide-O'
  | 'grin'
  | 'panic-scream';

export type StickmanBrowStyle = 'normal' | 'angry' | 'worried' | 'shock';

export type StickmanBackgroundTheme =
  | 'kitchen'
  | 'office'
  | 'living-room'
  | 'store'
  | 'street'
  | 'bedroom';

export type StickmanPropType = 'none' | 'phone' | 'coffee' | 'paper';

export interface StickmanRigProps {
  narration?: string;
  flowImagePrompt?: string;
  narratorGender?: string;
  characterAnchor?: string;
  secondaryCharacterAnchor?: string;
  animPreset?: AnimPresetType | string;
  vectorEffect?: VectorEffectType | string;
  sfx?: string | null;
  sceneIndex?: number;
  /** Local frame within the scene where spoken narration begins */
  speakingStartFrame?: number;
  /** Duration in frames of spoken narration within the scene */
  speakingDurationFrames?: number;
}

interface CharacterTraits {
  gender: 'male' | 'female';
  accentColor: string;
  hairColor: string;
  hasGlasses: boolean;
  prop: StickmanPropType;
}

interface JointAngles {
  hipOffsetX: number;
  hipOffsetY: number;
  pelvisDeg: number;
  spineDeg: number;
  headDeg: number;
  backShoulderDeg: number;
  backElbowDeg: number;
  backHandDeg: number;
  frontShoulderDeg: number;
  frontElbowDeg: number;
  frontHandDeg: number;
  leftThighDeg: number;
  leftKneeDeg: number;
  leftFootDeg: number;
  rightThighDeg: number;
  rightKneeDeg: number;
  rightFootDeg: number;
  frontHandMode: 'relaxed' | 'point' | 'splay' | 'palm';
  backHandMode: 'relaxed' | 'point' | 'splay' | 'palm';
  brow: StickmanBrowStyle;
  pupilScale: number;
  eyeOpenBoost: number;
}

// Stage geometry strictly inside 1080x1920 YouTube Shorts safe zones:
// - Floor at y = 1228 keeps feet & shadows well above captions (bottom: 452px => y ~ 1340..1468)
//   and clear of the bottom 22% Shorts UI (y > 1497).
// - Horizontal range [130..865] keeps characters clear of the right-side icon rail (x > 916).
const FLOOR_Y = 1228;

/**
 * Infers one of 6 clean minimalist pastel comic room/outdoor backgrounds
 * from `flowImagePrompt` and `narration` keywords.
 */
export function resolveStickmanBackground(
  flowImagePrompt = '',
  narration = '',
  sceneIndex = 0
): StickmanBackgroundTheme {
  const combined = `${flowImagePrompt} ${narration}`.toLowerCase();

  if (
    /\b(kitchen|fridge|refrigerator|stove|oven|cook|dinner|breakfast|sink|dish|cake|dining|banquet|plate)\b/.test(
      combined
    )
  ) {
    return 'kitchen';
  }
  if (
    /\b(office|desk|cubicle|laptop|computer|monitor|boss|manager|meeting|corporate|work|server|lawyer|contract)\b/.test(
      combined
    )
  ) {
    return 'office';
  }
  if (
    /\b(store|shop|counter|cashier|grocery|mall|register|checkout|customer|cafe|coffee shop|restaurant|bar)\b/.test(
      combined
    )
  ) {
    return 'store';
  }
  if (
    /\b(bedroom|bed|pillow|sleep|asleep|woke|wake|mattress|closet|nightstand|hotel|penthouse)\b/.test(
      combined
    )
  ) {
    return 'bedroom';
  }
  if (
    /\b(street|sidewalk|outside|outdoor|road|car|park|yard|backyard|fence|lawn|hedge|walked out|double doors|sky)\b/.test(
      combined
    )
  ) {
    return 'street';
  }
  if (
    /\b(living room|couch|sofa|tv|television|rug|lounge|house|home|hall|reception|ballroom|party)\b/.test(
      combined
    )
  ) {
    return 'living-room';
  }

  const cycle: StickmanBackgroundTheme[] = [
    'living-room',
    'office',
    'kitchen',
    'street',
  ];
  return cycle[sceneIndex % cycle.length];
}

/**
 * Resolves the articulated Stickman action pose from `animPreset`, `vectorEffect`,
 * `narration`, and `flowImagePrompt` keywords.
 */
export function resolveStickmanActionPose({
  animPreset = '',
  vectorEffect = '',
  narration = '',
  flowImagePrompt = '',
}: {
  animPreset?: string;
  vectorEffect?: string;
  narration?: string;
  flowImagePrompt?: string;
}): StickmanActionPose {
  const preset = animPreset.trim().toLowerCase();
  const effect = vectorEffect.trim().toLowerCase();
  const text = `${narration} ${flowImagePrompt}`.toLowerCase();

  if (
    preset === 'facepalm' ||
    /\b(facepalm|forehead|embarrass|cringe|regret|ashamed|hiding her face|burying her|idiotic|sigh)\b/.test(
      text
    )
  ) {
    return 'facepalm';
  }

  if (
    effect === 'anger-vein' ||
    /\b(angry|furious|furiously|point|pointing|yell|shout|accuse|demand|spite|crossed a massive line|glare|clenched|war)\b/.test(
      text
    )
  ) {
    return 'angry-point';
  }

  if (
    preset === 'panic-shake' ||
    /\b(panic|flail|scream|shriek|terror|chaos|trembling|horribly wrong|crashed|avalanche|disaster|run for)\b/.test(
      text
    )
  ) {
    return 'panic-flail';
  }

  if (
    preset === 'impact-slam' ||
    effect === 'shock-marks' ||
    /\b(shock|shocked|gasp|gasped|froze|frozen|paralyzed|disbelief|jaw drop|stunned|plot twist|crash!|what\?!)\b/.test(
      text
    )
  ) {
    return 'shock-freeze';
  }

  if (
    preset === 'whip-pan' ||
    effect === 'speed-lines' ||
    /\b(walk|walking|rush|rushed|hurry|stormed|marched|stepping|aisle|chased|ran|sprinted)\b/.test(
      text
    )
  ) {
    return 'walking-rush';
  }

  return 'talking-explain';
}

/**
 * Parses character gender, hair/tie colors, glasses, and held prop from anchor + scene text.
 */
function parseCharacterTraits(
  anchorText: string,
  fallbackGender: string,
  sceneContextText: string,
  isSecondary: boolean
): CharacterTraits {
  const anchorLower = anchorText.toLowerCase();
  const genderHint = fallbackGender.trim().toLowerCase();

  let gender: 'male' | 'female' = 'male';
  if (!isSecondary && (genderHint === 'female' || genderHint === 'male')) {
    gender = genderHint;
  } else if (
    /\b(woman|female|girl|wife|bride|mother|mom|sister|aunt|lady|karen|grandma| waitress|she|her)\b/.test(
      anchorLower
    )
  ) {
    gender = 'female';
  } else if (
    /\b(man|male|guy|husband|groom|father|dad|brother|boss|uncle|neighbor|boy|he|his)\b/.test(
      anchorLower
    )
  ) {
    gender = 'male';
  } else if (genderHint === 'female') {
    gender = isSecondary ? 'male' : 'female';
  }

  let accentColor = isSecondary
    ? gender === 'female'
      ? '#9B5DE5'
      : '#2563EB'
    : gender === 'female'
    ? '#FF4D6D'
    : '#E63946';

  if (/\b(navy|blue)\b/.test(anchorLower)) {
    accentColor = '#2563EB';
  } else if (/\b(green|emerald)\b/.test(anchorLower)) {
    accentColor = '#10B981';
  } else if (/\b(purple|violet)\b/.test(anchorLower)) {
    accentColor = '#8B5CF6';
  } else if (/\b(yellow|gold)\b/.test(anchorLower)) {
    accentColor = '#F59E0B';
  }

  let hairColor = '#1F242D';
  if (/\b(red hair|red shoulder|ginger|auburn)\b/.test(anchorLower)) {
    hairColor = '#D9480F';
  } else if (/\b(blonde|golden hair)\b/.test(anchorLower)) {
    hairColor = '#EAB308';
  } else if (/\b(brown hair|brunette)\b/.test(anchorLower)) {
    hairColor = '#5C3A21';
  } else if (/\b(gray|grey|elderly|silver)\b/.test(anchorLower)) {
    hairColor = '#94A3B8';
  }

  const hasGlasses = /\b(glasses|spectacles|eyeglasses|frames)\b/.test(
    anchorLower
  );

  const propSource = `${anchorLower} ${isSecondary ? '' : sceneContextText.toLowerCase()}`;
  let prop: StickmanPropType = 'none';
  if (/\b(phone|smartphone|texting|screen|app|called)\b/.test(propSource)) {
    prop = 'phone';
  } else if (
    /\b(coffee|iced coffee|cold brew|latte|mug|cup|tea|champagne|wine|glass)\b/.test(
      propSource
    )
  ) {
    prop = 'coffee';
  } else if (
    /\b(paper|papers|contract|annulment|document|file|bill|receipt|clipboard|lawyer)\b/.test(
      propSource
    )
  ) {
    prop = 'paper';
  }

  return {
    gender,
    accentColor,
    hairColor,
    hasGlasses,
    prop,
  };
}

/**
 * Determines whether a second stickman should appear on the opposite side of the stage.
 */
function shouldRenderSecondaryStickman(
  secondaryCharacterAnchor = '',
  narration = '',
  flowImagePrompt = ''
): {show: boolean; inferredAnchor: string} {
  if (secondaryCharacterAnchor && secondaryCharacterAnchor.trim().length > 0) {
    return {show: true, inferredAnchor: secondaryCharacterAnchor.trim()};
  }

  const combined = `${narration} ${flowImagePrompt}`;
  const roleMatch = combined.match(
    /\b(my boss|my manager|my wife|my husband|my mother|my mom|my dad|my neighbor|the cashier|the waiter|the officer|karen|my coworker|my friend|groom|bride)\b/i
  );

  if (
    roleMatch ||
    /\b(he said|she said|asked me|yelled at me|stared at me|told me|argued)\b/i.test(
      combined
    )
  ) {
    return {
      show: true,
      inferredAnchor: roleMatch ? roleMatch[0] : 'listener',
    };
  }

  return {show: false, inferredAnchor: ''};
}

/**
 * Computes dynamic syllable-driven lip-sync mouth shape (`closed`, `half-open`,
 * `wide-O`, `grin`, `panic-scream`) synced to the scene's spoken narration cadence.
 */
function computeLipSyncMouth({
  frame,
  narration,
  pose,
  isSpeaking,
  isSecondary,
}: {
  frame: number;
  narration: string;
  pose: StickmanActionPose;
  isSpeaking: boolean;
  isSecondary: boolean;
}): StickmanMouthShape {
  const lower = narration.toLowerCase();
  const hasHappyTone =
    /\b(smile|grin|laugh|victory|triumphant|fabulous|toast|chuckled|cackling| legend)\b/.test(
      lower
    );

  if (pose === 'panic-flail') {
    return frame % 8 < 6 ? 'panic-scream' : 'wide-O';
  }

  if (pose === 'shock-freeze') {
    return frame < 24 ? 'wide-O' : isSpeaking ? 'half-open' : 'wide-O';
  }

  if (isSecondary) {
    if (pose === 'angry-point') {
      return 'wide-O';
    }
    return hasHappyTone ? 'grin' : 'closed';
  }

  if (!isSpeaking || !narration.trim()) {
    return hasHappyTone ? 'grin' : 'closed';
  }

  const words = narration.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return 'closed';
  }

  // Approximate ~4 frames per syllable cadence with deterministic word vowel shaping
  const syllableTick = Math.floor(frame / 3.8);
  const word = words[syllableTick % words.length] || '';
  const beatPhase = frame % 7;

  // Brief natural consonant closure between syllables
  if (beatPhase === 0 || /^[mbp]/i.test(word) && beatPhase === 1) {
    return hasHappyTone ? 'grin' : 'closed';
  }

  if (/[?!]/.test(word) || /[aou]/i.test(word) && beatPhase >= 2 && beatPhase <= 4) {
    return 'wide-O';
  }

  if (hasHappyTone && beatPhase === 6) {
    return 'grin';
  }

  return 'half-open';
}

/**
 * Computes forward-kinematics joint angles (Shoulder->Elbow->Hand, Hip->Knee->Foot,
 * Spine, Head, Eyebrows) for each of the 6 Stickman poses + secondary listener pose.
 */
function computePoseJoints({
  pose,
  frame,
  fps,
  facing,
  isSecondary,
}: {
  pose: StickmanActionPose;
  frame: number;
  fps: number;
  facing: 1 | -1;
  isSecondary: boolean;
}): JointAngles {
  // Base neutral standing rig (0 deg points straight down +Y for limbs, -Y for spine)
  const joints: JointAngles = {
    hipOffsetX: 0,
    hipOffsetY: 0,
    pelvisDeg: 0,
    spineDeg: 0,
    headDeg: 0,
    backShoulderDeg: -16 * facing,
    backElbowDeg: -18 * facing,
    backHandDeg: 0,
    frontShoulderDeg: 18 * facing,
    frontElbowDeg: -22 * facing,
    frontHandDeg: 0,
    leftThighDeg: -7,
    leftKneeDeg: 4,
    leftFootDeg: 3,
    rightThighDeg: 8,
    rightKneeDeg: 3,
    rightFootDeg: -3,
    frontHandMode: 'relaxed',
    backHandMode: 'relaxed',
    brow: 'normal',
    pupilScale: 1,
    eyeOpenBoost: 1,
  };

  if (isSecondary) {
    // Secondary listener reacts dynamically to the primary character's energy
    const breath = Math.sin(frame / 9 + 1.4);
    joints.hipOffsetY = Math.abs(breath) * 3;
    joints.spineDeg = breath * 1.5;
    joints.headDeg = Math.sin(frame / 12 + 0.8) * 3.2;

    if (pose === 'angry-point' || pose === 'panic-flail' || pose === 'shock-freeze') {
      const recoil = spring({
        frame: Math.max(0, frame - 4),
        fps,
        config: {damping: 10, stiffness: 220, mass: 0.6},
      });
      // Defensive hands raised + leaning away in surprise
      joints.spineDeg = -9 * facing * recoil;
      joints.headDeg = -6 * facing * recoil;
      joints.frontShoulderDeg = -72 * facing * recoil;
      joints.frontElbowDeg = -64 * facing * recoil;
      joints.backShoulderDeg = -54 * facing * recoil;
      joints.backElbowDeg = -58 * facing * recoil;
      joints.frontHandMode = 'splay';
      joints.backHandMode = 'splay';
      joints.brow = pose === 'angry-point' ? 'worried' : 'shock';
      joints.pupilScale = 0.78;
      joints.eyeOpenBoost = 1.16;
    } else {
      // Attentive folded/relaxed listening stance with subtle nods
      joints.frontShoulderDeg = 22 * facing + breath * 4;
      joints.frontElbowDeg = -55 * facing;
      joints.backShoulderDeg = -14 * facing;
      joints.backElbowDeg = -28 * facing;
      joints.brow = pose === 'facepalm' ? 'worried' : 'normal';
    }
    return joints;
  }

  switch (pose) {
    case 'talking-explain': {
      const gestureA = Math.sin(frame / 5.2);
      const gestureB = Math.cos(frame / 7.4);
      const kneeBounce = Math.abs(Math.sin(frame / 4.5));

      joints.hipOffsetX = Math.sin(frame / 15) * 8;
      joints.hipOffsetY = kneeBounce * 8;
      joints.pelvisDeg = Math.sin(frame / 15) * 2;
      joints.spineDeg = facing * 3 + gestureB * 2.4;
      joints.headDeg = Math.sin(frame / 6.5) * 4.5;

      // Expressive conversational hand gestures
      joints.frontShoulderDeg = (-52 + gestureA * 22) * facing;
      joints.frontElbowDeg = (-62 + gestureB * 18) * facing;
      joints.frontHandDeg = gestureA * 14 * facing;
      joints.frontHandMode = 'palm';

      joints.backShoulderDeg = (-24 - gestureB * 16) * facing;
      joints.backElbowDeg = (-48 + gestureA * 14) * facing;
      joints.backHandMode = 'relaxed';

      joints.leftThighDeg = -8 - kneeBounce * 4;
      joints.leftKneeDeg = 5 + kneeBounce * 8;
      joints.rightThighDeg = 9 - kneeBounce * 3;
      joints.rightKneeDeg = 4 + kneeBounce * 7;
      joints.brow = 'normal';
      break;
    }

    case 'panic-flail': {
      const flailA = Math.sin(frame * 0.85);
      const flailB = Math.cos(frame * 0.92);
      const tremor = Math.sin(frame * 1.65);

      joints.hipOffsetX = tremor * 6;
      joints.hipOffsetY = Math.abs(Math.sin(frame * 0.75)) * -18;
      joints.spineDeg = flailA * 7;
      joints.headDeg = flailB * 9;

      // Arms waving wildly overhead
      joints.frontShoulderDeg = -152 * facing + flailA * 28;
      joints.frontElbowDeg = -26 * facing + flailB * 24;
      joints.frontHandMode = 'splay';

      joints.backShoulderDeg = 148 * facing + flailB * 30;
      joints.backElbowDeg = 24 * facing + flailA * 24;
      joints.backHandMode = 'splay';

      // Trembling bent knees
      joints.leftThighDeg = -18 + tremor * 8;
      joints.leftKneeDeg = 26 - tremor * 10;
      joints.rightThighDeg = 18 - tremor * 8;
      joints.rightKneeDeg = -24 + tremor * 10;

      joints.brow = 'shock';
      joints.pupilScale = 0.65;
      joints.eyeOpenBoost = 1.25;
      break;
    }

    case 'facepalm': {
      const slapSpring = spring({
        frame,
        fps,
        config: {damping: 11, stiffness: 210, mass: 0.6},
      });
      const sighShake = frame > 14 ? Math.sin((frame - 14) / 4.5) * 2.5 : 0;

      joints.hipOffsetY = slapSpring * 6;
      joints.spineDeg = interpolate(slapSpring, [0, 1], [0, 8 * facing]);
      joints.headDeg =
        interpolate(slapSpring, [0, 1], [0, 16 * facing]) + sighShake;

      // Front arm lifts and bends elbow sharply so palm lands squarely on forehead
      joints.frontShoulderDeg = interpolate(
        slapSpring,
        [0, 1],
        [15 * facing, -124 * facing]
      );
      joints.frontElbowDeg = interpolate(
        slapSpring,
        [0, 1],
        [-20 * facing, -112 * facing]
      );
      joints.frontHandDeg = -12 * facing;
      joints.frontHandMode = 'palm';

      // Other arm droops at side / hip
      joints.backShoulderDeg = 14 * facing;
      joints.backElbowDeg = -22 * facing;

      joints.leftThighDeg = -6;
      joints.leftKneeDeg = 8;
      joints.rightThighDeg = 8;
      joints.rightKneeDeg = 6;
      joints.brow = 'worried';
      joints.eyeOpenBoost = 0.35;
      break;
    }

    case 'angry-point': {
      const pointSpring = spring({
        frame,
        fps,
        config: {damping: 9, stiffness: 280, mass: 0.5},
      });
      const jab = Math.sin(frame * 0.55);

      // Leaning aggressively forward with jabbing pointing arm
      joints.hipOffsetX = jab * 4 * facing;
      joints.hipOffsetY = Math.abs(jab) * 4;
      joints.spineDeg = (13 * pointSpring + jab * 2.2) * facing;
      joints.headDeg = (-4 + jab * 2.5) * facing;

      joints.frontShoulderDeg = (-86 * pointSpring + jab * 7) * facing;
      joints.frontElbowDeg = (-8 + jab * 5) * facing;
      joints.frontHandDeg = 4 * facing;
      joints.frontHandMode = 'point';

      // Back hand planted firmly on hip
      joints.backShoulderDeg = 38 * facing;
      joints.backElbowDeg = -105 * facing;
      joints.backHandMode = 'relaxed';

      // Wide assertive stance
      joints.leftThighDeg = -16 * facing;
      joints.leftKneeDeg = 12 * facing;
      joints.rightThighDeg = 15 * facing;
      joints.rightKneeDeg = 4 * facing;

      joints.brow = 'angry';
      joints.pupilScale = 0.88;
      break;
    }

    case 'walking-rush': {
      const cycle = frame * 0.34;
      const swing = Math.sin(cycle);
      const counter = Math.cos(cycle);

      joints.hipOffsetY = -Math.abs(swing) * 16;
      joints.hipOffsetX = Math.sin(cycle * 0.5) * 10 * facing;
      joints.spineDeg = 10 * facing + Math.abs(swing) * 2.5 * facing;
      joints.headDeg = -4 * facing + counter * 3;

      // Opposing arm swing cycle
      joints.frontShoulderDeg = (-20 + swing * 48) * facing;
      joints.frontElbowDeg = (-38 - Math.max(0, -swing) * 28) * facing;
      joints.backShoulderDeg = (-20 - swing * 48) * facing;
      joints.backElbowDeg = (-38 - Math.max(0, swing) * 28) * facing;

      // Striding legs with realistic trailing-knee bend
      joints.leftThighDeg = swing * 36 * facing;
      joints.leftKneeDeg = Math.max(0, -swing * facing) * 38 * facing;
      joints.leftFootDeg = -swing * 12 * facing;

      joints.rightThighDeg = -swing * 36 * facing;
      joints.rightKneeDeg = Math.max(0, swing * facing) * 38 * facing;
      joints.rightFootDeg = swing * 12 * facing;

      joints.brow = 'normal';
      break;
    }

    case 'shock-freeze': {
      // Sudden spring jump upward on frames 0..16, settling into frozen wide stance
      const jumpUp = spring({
        frame,
        fps,
        config: {damping: 8, stiffness: 320, mass: 0.45},
      });
      const landDown =
        frame > 7
          ? spring({
              frame: frame - 7,
              fps,
              config: {damping: 11, stiffness: 230, mass: 0.6},
            })
          : 0;
      const airEnvelope = Math.max(0, jumpUp - landDown);
      const afterTremor = frame > 14 ? Math.sin(frame * 1.9) * 1.8 : 0;

      joints.hipOffsetY = -airEnvelope * 66;
      joints.hipOffsetX = afterTremor;
      joints.spineDeg = -5 * facing;
      joints.headDeg = -3 * facing + afterTremor * 0.8;

      // Arms splayed sharply outward
      joints.frontShoulderDeg = (-64 - airEnvelope * 26) * facing;
      joints.frontElbowDeg = (-22 - airEnvelope * 14) * facing;
      joints.frontHandMode = 'splay';

      joints.backShoulderDeg = (58 + airEnvelope * 26) * facing;
      joints.backElbowDeg = (20 + airEnvelope * 14) * facing;
      joints.backHandMode = 'splay';

      // Legs splayed out during jump
      joints.leftThighDeg = -18 - airEnvelope * 12;
      joints.leftKneeDeg = 10 + airEnvelope * 14;
      joints.rightThighDeg = 18 + airEnvelope * 12;
      joints.rightKneeDeg = -8 - airEnvelope * 14;

      joints.brow = 'shock';
      joints.pupilScale = 0.6;
      joints.eyeOpenBoost = 1.28;
      break;
    }
  }

  return joints;
}

/**
 * Renders one of 6 clean minimalist pastel comic backgrounds behind the puppets.
 */
const PastelComicBackground: React.FC<{
  theme: StickmanBackgroundTheme;
  frame: number;
}> = ({theme, frame}) => {
  const wallColors: Record<
    StickmanBackgroundTheme,
    {wall: string; floor: string; trim: string}
  > = {
    kitchen: {wall: '#FFF8E8', floor: '#EADBC8', trim: '#D5C3AA'},
    office: {wall: '#EDF3FA', floor: '#DCE4EE', trim: '#C3D0E0'},
    'living-room': {wall: '#FDF1E7', floor: '#E8D5C4', trim: '#D4B9A3'},
    store: {wall: '#EEF8F3', floor: '#DCEBE3', trim: '#BFD8CB'},
    street: {wall: '#E2F3FD', floor: '#DCDFE6', trim: '#BFC5D2'},
    bedroom: {wall: '#F3EEFA', floor: '#E2D9F0', trim: '#C9BBE0'},
  };

  const palette = wallColors[theme];
  const cloudDrift = (frame * 0.45) % 240;

  return (
    <g>
      {/* Wall / Sky Backdrop */}
      <rect x="0" y="0" width="1080" height={FLOOR_Y} fill={palette.wall} />

      {/* Floor Plane & Baseboard */}
      <rect
        x="0"
        y={FLOOR_Y}
        width="1080"
        height={1920 - FLOOR_Y}
        fill={palette.floor}
      />
      <rect
        x="0"
        y={FLOOR_Y - 16}
        width="1080"
        height="16"
        fill={palette.trim}
        stroke="#2B2D42"
        strokeWidth="4"
      />

      {theme === 'kitchen' && (
        <g opacity="0.86" stroke="#2B2D42" strokeWidth="4.5" strokeLinejoin="round">
          {/* Pastel Mint Refrigerator */}
          <rect x="92" y="590" width="195" height="622" rx="18" fill="#D8F3DC" />
          <line x1="92" y1="820" x2="287" y2="820" />
          <line x1="255" y1="680" x2="255" y2="785" strokeWidth="7" strokeLinecap="round" />
          <line x1="255" y1="865" x2="255" y2="1010" strokeWidth="7" strokeLinecap="round" />

          {/* Kitchen Counter & Backsplash */}
          <rect x="335" y="900" width="590" height="312" fill="#F6E2C8" />
          <rect x="325" y="878" width="610" height="28" rx="6" fill="#D4A373" />
          <line x1="530" y1="906" x2="530" y2="1212" />
          <line x1="730" y1="906" x2="730" y2="1212" />

          {/* Hanging Warm Pendant Lamp */}
          <line x1="540" y1="0" x2="540" y2="230" strokeWidth="5" />
          <path d="M 470 285 Q 540 210 610 285 Z" fill="#FFE082" />
        </g>
      )}

      {theme === 'office' && (
        <g opacity="0.86" stroke="#2B2D42" strokeWidth="4.5" strokeLinejoin="round">
          {/* Sunlit Office Window */}
          <rect x="120" y="290" width="250" height="340" rx="10" fill="#D8EEFE" />
          <line x1="245" y1="290" x2="245" y2="630" />
          <line x1="120" y1="460" x2="370" y2="460" />

          {/* Framed Bar Chart Board */}
          <rect x="615" y="320" width="265" height="190" rx="10" fill="#FFFFFF" />
          <rect x="655" y="430" width="34" height="52" fill="#93C5FD" />
          <rect x="715" y="395" width="34" height="87" fill="#6EE7B7" />
          <rect x="775" y="365" width="34" height="117" fill="#FDBA74" />

          {/* Minimalist Office Desk & Monitor */}
          <rect x="250" y="950" width="580" height="26" rx="6" fill="#D4A373" />
          <rect x="290" y="976" width="26" height="236" fill="#BC8A5F" />
          <rect x="764" y="976" width="26" height="236" fill="#BC8A5F" />
          <rect x="595" y="805" width="155" height="110" rx="10" fill="#CBD5E1" />
          <rect x="658" y="915" width="30" height="35" fill="#94A3B8" />
        </g>
      )}

      {theme === 'living-room' && (
        <g opacity="0.86" stroke="#2B2D42" strokeWidth="4.5" strokeLinejoin="round">
          {/* Framed Wall Art */}
          <rect x="395" y="295" width="290" height="195" rx="10" fill="#FFFDF9" />
          <path d="M 425 455 L 495 375 L 555 430 L 605 390 L 655 455 Z" fill="#FDE68A" />
          <circle cx="605" cy="348" r="20" fill="#FCA5A5" />

          {/* Floor Lamp */}
          <line x1="185" y1="680" x2="185" y2="1212" strokeWidth="6" />
          <polygon points="135,680 235,680 212,595 158,595" fill="#FFE599" />

          {/* Pastel Rounded Couch */}
          <rect x="260" y="920" width="560" height="190" rx="38" fill="#A8DADC" />
          <rect x="225" y="985" width="630" height="195" rx="28" fill="#8ECAE6" />
          <rect x="275" y="1180" width="22" height="32" fill="#6D4C3D" />
          <rect x="783" y="1180" width="22" height="32" fill="#6D4C3D" />
        </g>
      )}

      {theme === 'store' && (
        <g opacity="0.86" stroke="#2B2D42" strokeWidth="4.5" strokeLinejoin="round">
          {/* Striped Store Awning */}
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <rect
              key={idx}
              x={60 + idx * 160}
              y="140"
              width="160"
              height="95"
              rx="14"
              fill={idx % 2 === 0 ? '#FFCAD4' : '#FFFFFF'}
            />
          ))}

          {/* Display Shelves */}
          <rect x="120" y="470" width="320" height="18" rx="5" fill="#D4A373" />
          <rect x="155" y="405" width="52" height="65" rx="6" fill="#FDE68A" />
          <rect x="230" y="395" width="60" height="75" rx="6" fill="#BFDBFE" />
          <rect x="315" y="415" width="55" height="55" rx="6" fill="#FBCFE8" />

          {/* Store Checkout Counter & Register */}
          <rect x="220" y="945" width="640" height="267" rx="8" fill="#F3D5B5" />
          <rect x="650" y="835" width="130" height="110" rx="10" fill="#CBD5E1" />
          <rect x="672" y="855" width="86" height="44" rx="5" fill="#E0F2FE" />
        </g>
      )}

      {theme === 'street' && (
        <g opacity="0.88" stroke="#2B2D42" strokeWidth="4.5" strokeLinejoin="round">
          {/* Drifting Comic Clouds */}
          <g transform={`translate(${cloudDrift.toFixed(1)}, 0)`}>
            <path
              d="M 130 300 Q 130 255 175 255 Q 195 220 245 235 Q 290 225 305 268 Q 340 272 335 305 Z"
              fill="#FFFFFF"
            />
            <path
              d="M 610 385 Q 610 348 648 348 Q 668 318 710 330 Q 748 325 760 360 Q 788 365 784 392 Z"
              fill="#FFFFFF"
            />
          </g>

          {/* Backyard / Sidewalk Wooden Fence & Pastel Foliage */}
          <circle cx="170" cy="870" r="115" fill="#B7E4C7" />
          <circle cx="885" cy="885" r="105" fill="#B7E4C7" />
          {Array.from({length: 9}).map((_, idx) => (
            <rect
              key={idx}
              x={84 + idx * 104}
              y="885"
              width="86"
              height="327"
              rx="12"
              fill="#F3D5B5"
            />
          ))}
          <rect x="70" y="965" width="940" height="22" fill="#E6CCB2" />
        </g>
      )}

      {theme === 'bedroom' && (
        <g opacity="0.86" stroke="#2B2D42" strokeWidth="4.5" strokeLinejoin="round">
          {/* Curtained Window */}
          <rect x="625" y="295" width="235" height="320" rx="10" fill="#E0E7FF" />
          <line x1="742" y1="295" x2="742" y2="615" />
          <line x1="625" y1="455" x2="860" y2="455" />

          {/* Bed Headboard, Pillow & Pastel Quilt */}
          <rect x="115" y="855" width="46" height="357" rx="10" fill="#C4B5FD" />
          <rect x="161" y="965" width="135" height="58" rx="22" fill="#FFFFFF" />
          <rect x="155" y="1015" width="490" height="165" rx="20" fill="#DDD6FE" />
          <rect x="620" y="1180" width="24" height="32" fill="#7C3AED" />
        </g>
      )}

      {/* Subtle Bottom Floor Vignette so White/Yellow Shorts Captions Pop Cleanly */}
      <rect
        x="0"
        y={FLOOR_Y + 40}
        width="1080"
        height={1920 - FLOOR_Y - 40}
        fill="rgba(14, 18, 28, 0.16)"
      />
    </g>
  );
};

/**
 * Renders the expressive cartoon hand + optional held prop at the end of a forearm.
 */
const StickmanHandAndProp: React.FC<{
  mode: 'relaxed' | 'point' | 'splay' | 'palm';
  prop: StickmanPropType;
  facing: 1 | -1;
}> = ({mode, prop, facing}) => {
  return (
    <g>
      {mode === 'point' ? (
        <g transform={`scale(${facing}, 1)`}>
          <circle
            cx="0"
            cy="10"
            r="14"
            fill="#FFFFFF"
            stroke="#111111"
            strokeWidth="7.5"
          />
          {/* Extended Pointing Finger */}
          <rect
            x="-5"
            y="14"
            width="13"
            height="34"
            rx="6.5"
            fill="#FFFFFF"
            stroke="#111111"
            strokeWidth="7"
          />
        </g>
      ) : mode === 'splay' ? (
        <g>
          <circle
            cx="0"
            cy="10"
            r="14"
            fill="#FFFFFF"
            stroke="#111111"
            strokeWidth="7.5"
          />
          {[-26, -8, 10, 26].map((deg, idx) => (
            <line
              key={idx}
              x1="0"
              y1="14"
              x2={Math.sin((deg * Math.PI) / 180) * 24}
              y2={14 + Math.cos((deg * Math.PI) / 180) * 24}
              stroke="#111111"
              strokeWidth="7"
              strokeLinecap="round"
            />
          ))}
        </g>
      ) : mode === 'palm' ? (
        <ellipse
          cx="0"
          cy="14"
          rx="15"
          ry="19"
          fill="#FFFFFF"
          stroke="#111111"
          strokeWidth="7.5"
        />
      ) : (
        <circle
          cx="0"
          cy="11"
          r="14"
          fill="#FFFFFF"
          stroke="#111111"
          strokeWidth="7.5"
        />
      )}

      {/* Optional Held Prop */}
      {prop === 'phone' && (
        <g transform={`translate(${12 * facing}, 16) rotate(${-18 * facing})`}>
          <rect
            x="-18"
            y="-30"
            width="36"
            height="62"
            rx="7"
            fill="#1E293B"
            stroke="#111111"
            strokeWidth="5"
          />
          <rect x="-13" y="-23" width="26" height="46" rx="3" fill="#38BDF8" />
        </g>
      )}

      {prop === 'coffee' && (
        <g transform={`translate(${14 * facing}, 14)`}>
          <polygon
            points="-18,-22 18,-22 13,26 -13,26"
            fill="#FFFDF7"
            stroke="#111111"
            strokeWidth="5"
            strokeLinejoin="round"
          />
          <polygon
            points="-16,-6 16,-6 14,12 -14,12"
            fill="#D4A373"
            stroke="#111111"
            strokeWidth="4"
          />
          <rect
            x="-21"
            y="-29"
            width="42"
            height="9"
            rx="4"
            fill="#E2E8F0"
            stroke="#111111"
            strokeWidth="4.5"
          />
        </g>
      )}

      {prop === 'paper' && (
        <g transform={`translate(${16 * facing}, 18) rotate(${10 * facing})`}>
          <rect
            x="-24"
            y="-32"
            width="48"
            height="64"
            rx="4"
            fill="#FFFFFF"
            stroke="#111111"
            strokeWidth="5"
          />
          <line x1="-14" y1="-16" x2="14" y2="-16" stroke="#64748B" strokeWidth="4" />
          <line x1="-14" y1="-3" x2="14" y2="-3" stroke="#64748B" strokeWidth="4" />
          <line x1="-14" y1="10" x2="8" y2="10" stroke="#64748B" strokeWidth="4" />
        </g>
      )}
    </g>
  );
};

/**
 * Renders the animated Lip-Sync Mouth (`closed`, `half-open`, `wide-O`, `grin`, `panic-scream`).
 */
const StickmanMouth: React.FC<{
  shape: StickmanMouthShape;
  facing: 1 | -1;
}> = ({shape, facing}) => {
  const cx = 10 * facing;
  const cy = 34;

  switch (shape) {
    case 'closed':
      return (
        <path
          d={`M ${cx - 18} ${cy} Q ${cx} ${cy + 7} ${cx + 18} ${cy - 2}`}
          fill="none"
          stroke="#111111"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
      );

    case 'grin':
      return (
        <g transform={`translate(${cx}, ${cy - 4})`}>
          <path
            d="M -26 -2 Q 0 28 26 -2 Z"
            fill="#FFFFFF"
            stroke="#111111"
            strokeWidth="6"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'half-open':
      return (
        <g transform={`translate(${cx}, ${cy - 2})`}>
          <path
            d="M -22 -5 L 22 -5 C 22 18, -22 18, -22 -5 Z"
            fill="#2B0912"
            stroke="#111111"
            strokeWidth="6"
            strokeLinejoin="round"
          />
          {/* Tongue Accent */}
          <ellipse cx="0" cy="9" rx="11" ry="5.5" fill="#FF5D8F" />
          {/* Upper Teeth Strip */}
          <path d="M -18 -4 L 18 -4 L 16 2 L -16 2 Z" fill="#FFFFFF" />
        </g>
      );

    case 'wide-O':
      return (
        <g transform={`translate(${cx}, ${cy + 2})`}>
          <ellipse
            cx="0"
            cy="0"
            rx="16"
            ry="21"
            fill="#2B0912"
            stroke="#111111"
            strokeWidth="6.5"
          />
          <ellipse cx="0" cy="11" rx="9.5" ry="6" fill="#FF5D8F" />
        </g>
      );

    case 'panic-scream':
      return (
        <g transform={`translate(${cx}, ${cy + 2})`}>
          <path
            d="M -24 -10 C -24 -24, 24 -24, 24 -10 C 28 8, 22 24, 0 24 C -22 24, -28 8, -24 -10 Z"
            fill="#2B0912"
            stroke="#111111"
            strokeWidth="6.5"
          />
          <path d="M -18 -14 L 18 -14 L 15 -6 L -15 -6 Z" fill="#FFFFFF" />
          <ellipse cx="0" cy="14" rx="13" ry="7.5" fill="#FF5D8F" />
        </g>
      );
  }
};

/**
 * Modular Articulated Stickman Puppet Skeleton
 * Joint hierarchy:
 *   Root Hip -> Left/Right Thigh -> Knee/Shin -> Foot
 *   Root Hip -> Spine -> Back Arm (Shoulder->Elbow->Hand) + Head & Face Rig + Front Arm (Shoulder->Elbow->Hand)
 */
const ArticulatedStickmanPuppet: React.FC<{
  x: number;
  groundY: number;
  scale: number;
  facing: 1 | -1;
  frame: number;
  blinkSeed: number;
  traits: CharacterTraits;
  joints: JointAngles;
  mouth: StickmanMouthShape;
  pose: StickmanActionPose;
}> = ({
  x,
  groundY,
  scale,
  facing,
  frame,
  blinkSeed,
  traits,
  joints,
  mouth,
  pose,
}) => {
  const thighLen = 112;
  const shinLen = 108;
  const torsoLen = 198;
  const upperArmLen = 96;
  const forearmLen = 88;
  const headRadius = 86;

  // Standing hip height above groundY (thighLen + shinLen + shoe thickness)
  const baseHipY = groundY - (thighLen + shinLen + 10) * scale;
  const hipX = x + joints.hipOffsetX * scale;
  const hipY = baseHipY + joints.hipOffsetY * scale;

  // Automatic eye blink every ~70 frames
  const blinkTick = (frame + blinkSeed) % 70;
  const rawBlinkScaleY =
    blinkTick >= 64
      ? interpolate(blinkTick, [64, 66.5, 69], [1, 0.08, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 1;
  const eyeScaleY = Math.max(0.08, rawBlinkScaleY * joints.eyeOpenBoost);

  // Stow hand prop during wild two-handed poses so hands stay clean
  const showPropOnBackHand =
    traits.prop !== 'none' &&
    pose !== 'panic-flail' &&
    pose !== 'shock-freeze' &&
    pose !== 'walking-rush';

  // Ground shadow shrinks subtly when character jumps upward
  const jumpHeight = Math.max(0, -joints.hipOffsetY);
  const shadowRx = Math.max(46, 92 - jumpHeight * 0.45) * scale;

  const leftEyeX = -14 + 10 * facing;
  const rightEyeX = 28 + 10 * facing;
  const eyeY = -10;

  return (
    <g>
      {/* Soft Ground Contact Shadow */}
      <ellipse
        cx={hipX.toFixed(1)}
        cy={(groundY + 4).toFixed(1)}
        rx={shadowRx.toFixed(1)}
        ry={(15 * scale).toFixed(1)}
        fill="rgba(15, 23, 42, 0.18)"
      />

      {/* Root Articulated Hip Pivot */}
      <g
        transform={`translate(${hipX.toFixed(1)}, ${hipY.toFixed(
          1
        )}) scale(${scale.toFixed(3)}) rotate(${joints.pelvisDeg.toFixed(2)})`}
      >
        {/* 1. Back Leg (Hip -> Knee -> Foot) */}
        <g transform={`translate(${-13 * facing}, 0) rotate(${joints.leftThighDeg.toFixed(2)})`}>
          <line
            x1="0"
            y1="0"
            x2="0"
            y2={thighLen}
            stroke="#111111"
            strokeWidth="15"
            strokeLinecap="round"
          />
          <g transform={`translate(0, ${thighLen}) rotate(${joints.leftKneeDeg.toFixed(2)})`}>
            <line
              x1="0"
              y1="0"
              x2="0"
              y2={shinLen}
              stroke="#111111"
              strokeWidth="14"
              strokeLinecap="round"
            />
            <g transform={`translate(0, ${shinLen}) rotate(${joints.leftFootDeg.toFixed(2)})`}>
              <ellipse
                cx={14 * facing}
                cy="4"
                rx="24"
                ry="11"
                fill="#FFFFFF"
                stroke="#111111"
                strokeWidth="7.5"
              />
            </g>
          </g>
        </g>

        {/* 2. Front Leg (Hip -> Knee -> Foot) */}
        <g transform={`translate(${13 * facing}, 0) rotate(${joints.rightThighDeg.toFixed(2)})`}>
          <line
            x1="0"
            y1="0"
            x2="0"
            y2={thighLen}
            stroke="#111111"
            strokeWidth="15"
            strokeLinecap="round"
          />
          <g transform={`translate(0, ${thighLen}) rotate(${joints.rightKneeDeg.toFixed(2)})`}>
            <line
              x1="0"
              y1="0"
              x2="0"
              y2={shinLen}
              stroke="#111111"
              strokeWidth="14"
              strokeLinecap="round"
            />
            <g transform={`translate(0, ${shinLen}) rotate(${joints.rightFootDeg.toFixed(2)})`}>
              <ellipse
                cx={15 * facing}
                cy="4"
                rx="25"
                ry="11.5"
                fill="#FFFFFF"
                stroke="#111111"
                strokeWidth="7.5"
              />
            </g>
          </g>
        </g>

        {/* 3. Spine / Torso Group */}
        <g transform={`rotate(${joints.spineDeg.toFixed(2)})`}>
          {/* 3a. Back Arm (Shoulder -> Elbow -> Hand) */}
          <g
            transform={`translate(${-10 * facing}, ${-torsoLen + 24}) rotate(${joints.backShoulderDeg.toFixed(
              2
            )})`}
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2={upperArmLen}
              stroke="#111111"
              strokeWidth="14"
              strokeLinecap="round"
            />
            <g
              transform={`translate(0, ${upperArmLen}) rotate(${joints.backElbowDeg.toFixed(
                2
              )})`}
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2={forearmLen}
                stroke="#111111"
                strokeWidth="13.5"
                strokeLinecap="round"
              />
              <g
                transform={`translate(0, ${forearmLen}) rotate(${joints.backHandDeg.toFixed(
                  2
                )})`}
              >
                <StickmanHandAndProp
                  mode={joints.backHandMode}
                  prop={showPropOnBackHand ? traits.prop : 'none'}
                  facing={facing}
                />
              </g>
            </g>
          </g>

          {/* 3b. Bold Ink Spine & Gender Necktie/Collar Accessory */}
          <line
            x1="0"
            y1="0"
            x2="0"
            y2={-torsoLen}
            stroke="#111111"
            strokeWidth="16"
            strokeLinecap="round"
          />

          {traits.gender === 'male' ? (
            /* Crisp Vector Necktie Accessory */
            <g
              transform={`translate(${5 * facing}, ${-torsoLen + 16}) rotate(${(
                -joints.spineDeg * 0.35 +
                Math.sin(frame / 8) * 2.5
              ).toFixed(2)})`}
            >
              <polygon
                points="-10,0 10,0 6,16 -6,16"
                fill={traits.accentColor}
                stroke="#111111"
                strokeWidth="4.5"
                strokeLinejoin="round"
              />
              <polygon
                points="-6,16 6,16 13,76 0,94 -13,76"
                fill={traits.accentColor}
                stroke="#111111"
                strokeWidth="4.5"
                strokeLinejoin="round"
              />
            </g>
          ) : (
            /* Female Pastel Collar / Bow Accent at Neckline */
            <g transform={`translate(${4 * facing}, ${-torsoLen + 22})`}>
              <path
                d="M -18 -6 Q -6 8 0 0 Q 6 8 18 -6 Q 12 14 0 6 Q -12 14 -18 -6 Z"
                fill={traits.accentColor}
                stroke="#111111"
                strokeWidth="4"
                strokeLinejoin="round"
              />
            </g>
          )}

          {/* 3c. Head & Face Rig */}
          <g
            transform={`translate(0, ${-torsoLen - headRadius + 6}) rotate(${joints.headDeg.toFixed(
              2
            )})`}
          >
            {/* Female Back Ponytail & Bow */}
            {traits.gender === 'female' && (
              <g
                transform={`translate(${-74 * facing}, -22) rotate(${(
                  Math.sin(frame / 6.5) *
                  5 *
                  facing
                ).toFixed(2)})`}
              >
                <path
                  d={`M 0 0 C ${-38 * facing} -18, ${-62 * facing} 26, ${
                    -36 * facing
                  } 74 C ${-14 * facing} 54, ${-12 * facing} 26, 4 12 Z`}
                  fill={traits.hairColor}
                  stroke="#111111"
                  strokeWidth="7"
                  strokeLinejoin="round"
                />
                {/* Hair Bow */}
                <circle
                  cx={4 * facing}
                  cy="2"
                  r="13"
                  fill={traits.accentColor}
                  stroke="#111111"
                  strokeWidth="5"
                />
              </g>
            )}

            {/* White Circular Stickman Head with Bold Black Ink Outline */}
            <circle
              cx="0"
              cy="0"
              r={headRadius}
              fill="#FFFFFF"
              stroke="#111111"
              strokeWidth="12"
            />

            {/* Subtle Rosy Comic Cheek Tint */}
            <ellipse
              cx={leftEyeX - 10 * facing}
              cy="15"
              rx="12"
              ry="7"
              fill="#FDA4AF"
              opacity="0.45"
            />
            <ellipse
              cx={rightEyeX + 8 * facing}
              cy="15"
              rx="12"
              ry="7"
              fill="#FDA4AF"
              opacity="0.45"
            />

            {/* Hair Accents on Crown */}
            {traits.gender === 'male' ? (
              /* 3 Crisp Spiky Hair Lines */
              <g stroke={traits.hairColor} strokeWidth="9" strokeLinecap="round">
                <line
                  x1={-22 * facing}
                  y1={-headRadius + 4}
                  x2={-34 * facing}
                  y2={-headRadius - 28}
                />
                <line
                  x1={-2 * facing}
                  y1={-headRadius + 2}
                  x2={-4 * facing}
                  y2={-headRadius - 36}
                />
                <line
                  x1={18 * facing}
                  y1={-headRadius + 5}
                  x2={24 * facing}
                  y2={-headRadius - 26}
                />
              </g>
            ) : (
              /* Female Swept Front Hair Bangs */
              <path
                d={`M ${-66 * facing} -48 Q ${-10 * facing} -98 ${
                  64 * facing
                } -46 Q ${18 * facing} -62 ${-26 * facing} -48 Z`}
                fill={traits.hairColor}
                stroke="#111111"
                strokeWidth="7"
                strokeLinejoin="round"
              />
            )}

            {/* Automatic Blinking Eyes */}
            {[leftEyeX, rightEyeX].map((ex, idx) => (
              <g
                key={idx}
                transform={`translate(${ex}, ${eyeY}) scale(1, ${eyeScaleY.toFixed(
                  3
                )})`}
              >
                <ellipse
                  cx="0"
                  cy="0"
                  rx={10.5 * joints.pupilScale}
                  ry={13.5 * joints.pupilScale}
                  fill="#111111"
                />
                <circle
                  cx={3 * facing}
                  cy="-4"
                  r={3.2 * joints.pupilScale}
                  fill="#FFFFFF"
                />
              </g>
            ))}

            {/* Optional Character Eyeglasses */}
            {traits.hasGlasses && (
              <g fill="none" stroke="#1E293B" strokeWidth="5">
                <circle cx={leftEyeX} cy={eyeY} r="20" />
                <circle cx={rightEyeX} cy={eyeY} r="20" />
                <line
                  x1={leftEyeX + 20}
                  y1={eyeY}
                  x2={rightEyeX - 20}
                  y2={eyeY}
                />
              </g>
            )}

            {/* Expressive Eyebrows (normal, angry V-brow, worried tilt, wide-eyed shock) */}
            {joints.brow === 'angry' && (
              <g stroke="#111111" strokeWidth="7.5" strokeLinecap="round">
                <line
                  x1={leftEyeX - 16}
                  y1={eyeY - 28}
                  x2={leftEyeX + 14}
                  y2={eyeY - 16}
                />
                <line
                  x1={rightEyeX - 14}
                  y1={eyeY - 16}
                  x2={rightEyeX + 16}
                  y2={eyeY - 28}
                />
              </g>
            )}
            {joints.brow === 'worried' && (
              <g stroke="#111111" strokeWidth="7" strokeLinecap="round">
                <line
                  x1={leftEyeX - 15}
                  y1={eyeY - 17}
                  x2={leftEyeX + 13}
                  y2={eyeY - 28}
                />
                <line
                  x1={rightEyeX - 13}
                  y1={eyeY - 28}
                  x2={rightEyeX + 15}
                  y2={eyeY - 17}
                />
              </g>
            )}
            {joints.brow === 'shock' && (
              <g
                fill="none"
                stroke="#111111"
                strokeWidth="7"
                strokeLinecap="round"
              >
                <path
                  d={`M ${leftEyeX - 16} ${eyeY - 30} Q ${leftEyeX} ${
                    eyeY - 44
                  } ${leftEyeX + 16} ${eyeY - 30}`}
                />
                <path
                  d={`M ${rightEyeX - 16} ${eyeY - 30} Q ${rightEyeX} ${
                    eyeY - 44
                  } ${rightEyeX + 16} ${eyeY - 30}`}
                />
              </g>
            )}
            {joints.brow === 'normal' && (
              <g
                fill="none"
                stroke="#111111"
                strokeWidth="6.5"
                strokeLinecap="round"
              >
                <path
                  d={`M ${leftEyeX - 14} ${eyeY - 22} Q ${leftEyeX} ${
                    eyeY - 30
                  } ${leftEyeX + 14} ${eyeY - 22}`}
                />
                <path
                  d={`M ${rightEyeX - 14} ${eyeY - 22} Q ${rightEyeX} ${
                    eyeY - 30
                  } ${rightEyeX + 14} ${eyeY - 22}`}
                />
              </g>
            )}

            {/* Dynamic Lip-Sync Mouth */}
            <StickmanMouth shape={mouth} facing={facing} />
          </g>

          {/* 3d. Front Arm (rendered above Head so Facepalm & Pointing read cleanly in front!) */}
          <g
            transform={`translate(${12 * facing}, ${-torsoLen + 24}) rotate(${joints.frontShoulderDeg.toFixed(
              2
            )})`}
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2={upperArmLen}
              stroke="#111111"
              strokeWidth="14.5"
              strokeLinecap="round"
            />
            <g
              transform={`translate(0, ${upperArmLen}) rotate(${joints.frontElbowDeg.toFixed(
                2
              )})`}
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2={forearmLen}
                stroke="#111111"
                strokeWidth="14"
                strokeLinecap="round"
              />
              <g
                transform={`translate(0, ${forearmLen}) rotate(${joints.frontHandDeg.toFixed(
                  2
                )})`}
              >
                <StickmanHandAndProp
                  mode={joints.frontHandMode}
                  prop="none"
                  facing={facing}
                />
              </g>
            </g>
          </g>
        </g>
      </g>
    </g>
  );
};

export const StickmanRig: React.FC<StickmanRigProps> = ({
  narration = '',
  flowImagePrompt = '',
  narratorGender = '',
  characterAnchor = '',
  secondaryCharacterAnchor = '',
  animPreset = '',
  vectorEffect = '',
  sceneIndex = 0,
  speakingStartFrame = 0,
  speakingDurationFrames,
}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();

  const backgroundTheme = resolveStickmanBackground(
    flowImagePrompt,
    narration,
    sceneIndex
  );

  const primaryPose = resolveStickmanActionPose({
    animPreset: String(animPreset || ''),
    vectorEffect: String(vectorEffect || ''),
    narration,
    flowImagePrompt,
  });

  const secondaryCheck = shouldRenderSecondaryStickman(
    secondaryCharacterAnchor,
    narration,
    flowImagePrompt
  );

  const primaryTraits = parseCharacterTraits(
    characterAnchor,
    narratorGender,
    `${narration} ${flowImagePrompt}`,
    false
  );

  const secondaryTraits = parseCharacterTraits(
    secondaryCheck.inferredAnchor,
    narratorGender,
    '',
    true
  );

  const isSpeaking =
    typeof speakingDurationFrames === 'number' && speakingDurationFrames > 0
      ? frame >= speakingStartFrame &&
        frame < speakingStartFrame + speakingDurationFrames
      : narration.trim().length > 0;

  const primaryJoints = computePoseJoints({
    pose: primaryPose,
    frame,
    fps,
    facing: 1,
    isSecondary: false,
  });

  const primaryMouth = computeLipSyncMouth({
    frame,
    narration,
    pose: primaryPose,
    isSpeaking,
    isSecondary: false,
  });

  const secondaryJoints = computePoseJoints({
    pose: primaryPose,
    frame,
    fps,
    facing: -1,
    isSecondary: true,
  });

  const secondaryMouth = computeLipSyncMouth({
    frame,
    narration,
    pose: primaryPose,
    isSpeaking,
    isSecondary: true,
  });

  // Safe-zone horizontal coordinates:
  // Single character sits at x=485; dual characters sit at x=300 and x=685 (clear of right icon rail x>916).
  const primaryX = secondaryCheck.show ? 300 : 485;
  const primaryScale = secondaryCheck.show ? 0.92 : 1.0;

  return (
    <AbsoluteFill style={{backgroundColor: '#FAF3E8', overflow: 'hidden'}}>
      <svg
        width="1080"
        height="1920"
        viewBox="0 0 1080 1920"
        style={{width: '100%', height: '100%'}}
      >
        {/* 1. Minimalist Pastel Comic Background */}
        <PastelComicBackground theme={backgroundTheme} frame={frame} />

        {/* 2. Optional Reacting/Listening Secondary Stickman */}
        {secondaryCheck.show && (
          <ArticulatedStickmanPuppet
            x={685}
            groundY={FLOOR_Y}
            scale={0.9}
            facing={-1}
            frame={frame}
            blinkSeed={sceneIndex * 19 + 33}
            traits={secondaryTraits}
            joints={secondaryJoints}
            mouth={secondaryMouth}
            pose="talking-explain"
          />
        )}

        {/* 3. Primary Articulated Stickman Puppet */}
        <ArticulatedStickmanPuppet
          x={primaryX}
          groundY={FLOOR_Y}
          scale={primaryScale}
          facing={1}
          frame={frame}
          blinkSeed={sceneIndex * 23 + 11}
          traits={primaryTraits}
          joints={primaryJoints}
          mouth={primaryMouth}
          pose={primaryPose}
        />
      </svg>
    </AbsoluteFill>
  );
};
