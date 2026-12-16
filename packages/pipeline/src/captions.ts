/**
 * Captions: the model writes them, code adds the AI label (docs/decisions/0013)
 * and checks the length.
 */
import { AI_LABEL, CAPTION_MAX_CHARS } from '@sms/config';
import type { Platform } from '@sms/db';
import { PLATFORM_NAMES, type CaptionsAnswer } from './schemas';

export function withAiLabel(platform: Platform, text: string): string {
  let out = text.trim();
  const needsLine = (AI_LABEL.linePlatforms as readonly string[]).includes(platform);
  if (needsLine && !out.includes(AI_LABEL.line)) out = `${out}\n\n${AI_LABEL.line}`;
  if (!out.toLowerCase().includes(AI_LABEL.hashtag.toLowerCase())) {
    // Hashtags usually close a caption: add ours to the same line when there is one.
    const lastLine = out.split('\n').pop() ?? '';
    out = /#\w/.test(lastLine) && !needsLine ? `${out} ${AI_LABEL.hashtag}` : `${out}\n${AI_LABEL.hashtag}`;
  }
  return out;
}

/** Turn the model's answer into rows, label each caption, and enforce the length limit. */
export function finishCaptions(answer: CaptionsAnswer): { platform: Platform; text: string }[] {
  return answer.captions.map((c) => {
    const platform = PLATFORM_NAMES[c.platform];
    const label = withAiLabel(platform, '');
    const room = CAPTION_MAX_CHARS - label.length - 2;
    const body = c.caption.trim().length > room ? `${c.caption.trim().slice(0, room - 1)}…` : c.caption;
    return { platform, text: withAiLabel(platform, body) };
  });
}
