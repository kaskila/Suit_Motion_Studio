const dateTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Africa/Lusaka',
});

export function when(d: Date | null | undefined): string {
  return d ? dateTime.format(d) : '—';
}

export function usd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(micros > 0 && micros < 10_000 ? 4 : 2)}`;
}

export function seconds(from: Date | null, to: Date | null): string {
  if (!from || !to) return '—';
  return `${Math.round((to.getTime() - from.getTime()) / 1000)} s`;
}

export const SUIT_TYPES = [
  ['wedding', 'Wedding'],
  ['corporate', 'Corporate'],
  ['casual_blazer', 'Casual blazer'],
  ['custom', 'Custom'],
  ['mixed', 'Mixed'],
] as const;

export const PLATFORM_LABEL: Record<string, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  youtube_shorts: 'YouTube Shorts',
};

export const STEP_LABEL: Record<string, string> = {
  analyze: 'Reading the suit',
  image: 'Making the model photo',
  image_qa: 'Checking the photo',
  parallax: 'Making the 3D photo',
  video_1: 'Filming, first 8 seconds',
  extend: 'Filming, next 8 seconds',
  merge: 'Editing the video',
  video_qa: 'Checking the video',
  captions: 'Writing captions',
  deliver: 'Delivering',
};
