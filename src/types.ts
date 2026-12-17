export type MotionType =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'subtle-shake';

export type AnimPresetType =
  | 'bouncy-talk'
  | 'impact-slam'
  | 'panic-shake'
  | 'whip-pan'
  | 'dramatic-zoom';

export type VectorEffectType =
  | 'sweat-drops'
  | 'anger-vein'
  | 'shock-marks'
  | 'speed-lines'
  | 'money-burst'
  | 'heart-break'
  | 'none';

export type SceneRenderMode =
  | 'hybrid-video'
  | 'static-image'
  | 'procedural-stickman';

export interface CaptionCue {
  text: string;
  startFrame: number;
  endFrame: number;
}

export interface WordTimingCue {
  word: string;
  startMs: number;
  endMs: number;
  startFrame: number;
  endFrame: number;
}

export interface PreparedScene {
  id: string;
  index: number;
  renderMode?: SceneRenderMode;
  visualStyle?: string;
  narratorGender?: string;
  characterAnchor?: string;
  secondaryCharacterAnchor?: string;
  cameraAngle?: string;
  flowImagePrompt?: string;
  imageFile?: string;
  imagePath: string;
  videoFile?: string;
  videoDurationFrames?: number;
  narration: string;
  narrationPath: string | null;
  sfx: string | null;
  sfxPath: string | null;
  sfxVolume: number;
  motion: MotionType;
  animPreset?: AnimPresetType;
  vectorEffect?: VectorEffectType;
  startFrame: number;
  visualDurationFrames: number;
  fadeInFrames: number;
  narrationStartFrame: number;
  narrationDurationFrames: number;
  captions: CaptionCue[];
  wordTimings?: WordTimingCue[];
}

export interface EpisodeInputProps {
  episodeId: string;
  title?: string;
  visualStyle?: string;
  narratorGender?: string;
  characterAnchor?: string;
  secondaryCharacterAnchor?: string;
  fps: number;
  width: number;
  height: number;
  totalDurationFrames: number;
  bgmPath: string | null;
  bgmVolume: number;
  scenes: PreparedScene[];
}

export const DEFAULT_EPISODE_PROPS: EpisodeInputProps = {
  episodeId: 'preview',
  title: 'Story One USA Preview',
  fps: 30,
  width: 1080,
  height: 1920,
  totalDurationFrames: 90,
  bgmPath: null,
  bgmVolume: 0.12,
  scenes: [],
};
