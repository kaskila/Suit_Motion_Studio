import { z } from 'zod';

/** What the `analyze` step extracts from the store's photo (prompt: suit_analysis). */
export const SuitSpec = z.object({
  garment: z.string(),
  colour: z.string(),
  shade: z.string(),
  pattern: z.string(),
  fabric: z.string(),
  lapel: z.object({ style: z.string(), width: z.string() }),
  buttons: z.object({
    count: z.number().int().min(0).max(12),
    breasted: z.string(),
    colour: z.string().optional(),
  }),
  pockets: z.string(),
  vents: z.string(),
  fit: z.string(),
  trousers: z.string(),
  extras: z.array(z.string()).default([]),
  personVisible: z.boolean(),
  summary: z.string(),
});
export type SuitSpec = z.output<typeof SuitSpec>;

const score = z.number().min(0).max(10);

/** The judge's answer (prompt: image_judge). The total is not asked for: code computes it. */
export const JudgeAnswer = z.object({
  colour: score,
  pattern: score,
  lapel: score,
  buttons: score,
  fit: score,
  defects: score,
  mismatches: z.array(z.string()).default([]),
  correction: z.string().default(''),
});
export type JudgeAnswer = z.output<typeof JudgeAnswer>;

/** The display names the V5 caption prompt uses, mapped to the database enum. */
export const PLATFORM_NAMES = {
  Facebook: 'facebook',
  Instagram: 'instagram',
  TikTok: 'tiktok',
  LinkedIn: 'linkedin',
  'YouTube Shorts': 'youtube_shorts',
} as const;

export const CaptionsAnswer = z.object({
  captions: z
    .array(
      z.object({
        platform: z.enum(
          Object.keys(PLATFORM_NAMES) as [keyof typeof PLATFORM_NAMES, ...(keyof typeof PLATFORM_NAMES)[]],
        ),
        caption: z.string().trim().min(1),
      }),
    )
    .length(5)
    .refine((list) => new Set(list.map((c) => c.platform)).size === 5, 'each platform exactly once'),
});
export type CaptionsAnswer = z.output<typeof CaptionsAnswer>;
