import { captions } from './captions';
import { imageJudge, imageJudgeDefectsOnly } from './image-judge';
import { imagePrompt } from './image-prompt';
import { suitAnalysis } from './suit-analysis';
import { videoExtension } from './video-extension';
import { videoSegment1 } from './video-segment-1';

export { imageJudgeDefectsOnly };
export { promptVariables, renderPrompt } from './render';

export const PROMPT_KEYS = [
  'suit_analysis',
  'image_prompt',
  'image_judge',
  'video_segment_1',
  'video_extension',
  'captions',
] as const;

export type PromptKey = (typeof PROMPT_KEYS)[number];

/** Version 1 of every prompt, copied into PromptVersion by `seedPrompts`. */
export const PROMPT_SEEDS: { key: PromptKey; body: string; notes: string }[] = [
  { key: 'suit_analysis', body: suitAnalysis, notes: 'seed: new in the platform' },
  { key: 'image_prompt', body: imagePrompt, notes: 'seed: from V5 Generate Image Prompt, with variables' },
  { key: 'image_judge', body: imageJudge, notes: 'seed: new in the platform' },
  { key: 'video_segment_1', body: videoSegment1, notes: 'seed: from V5 Generate Vedo Prompt' },
  { key: 'video_extension', body: videoExtension, notes: 'seed: from V5 Video Extension Manager2' },
  { key: 'captions', body: captions, notes: 'seed: from V5 Caption Manager' },
];

/** Values used when a job does not set the option. They match what V5 had fixed in its prompt. */
export const PERSON_DEFAULTS = {
  skin_tone: 'moderate dark brown',
  age_band: '25 to 35 years old',
  build: 'medium',
} as const;
