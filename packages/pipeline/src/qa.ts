/**
 * Fidelity scoring (docs/02-pipeline.md, docs/decisions/0010). The judge gives
 * 0–10 per aspect; the weighted total (0–100) and pass or fail are computed here.
 */
import { QA_THRESHOLDS, QA_WEIGHTS, type QaAspect } from '@sms/config';
import type { JudgeAnswer } from './schemas';

export type Aspects = Record<QaAspect, number>;

export function aspectsOf(a: JudgeAnswer): Aspects {
  return {
    colour: a.colour,
    pattern: a.pattern,
    lapel: a.lapel,
    buttons: a.buttons,
    fit: a.fit,
    defects: a.defects,
  };
}

/** score = Σ(aspect × weight) × 10, rounded to a whole number. */
export function fidelityScore(a: Aspects): number {
  let sum = 0;
  for (const [aspect, weight] of Object.entries(QA_WEIGHTS) as [QaAspect, number][]) {
    sum += a[aspect] * weight;
  }
  return Math.round(sum * 10);
}

export type ImageVerdict = { score: number; pass: boolean };

/** Image passes with score ≥ 80 and colour ≥ 7. */
export function judgeImage(a: Aspects): ImageVerdict {
  const score = fidelityScore(a);
  const t = QA_THRESHOLDS.image;
  return { score, pass: score >= t.minScore && a.colour >= t.minColour };
}

/** Direct image (the store's photo becomes the first frame): only visual defects are checked. */
export function judgeDirectImage(a: Aspects): ImageVerdict {
  return { score: a.defects * 10, pass: a.defects >= 7 };
}

export type VideoVerdict = { pass: boolean; minScore: number; frameScores: number[] };

/** Video passes if every frame has colour ≥ 7 and the lowest frame score is ≥ 70. */
export function judgeVideo(frames: Aspects[]): VideoVerdict {
  const t = QA_THRESHOLDS.video;
  const frameScores = frames.map(fidelityScore);
  const minScore = frameScores.length ? Math.min(...frameScores) : 0;
  const pass =
    frames.length > 0 && minScore >= t.minFrameScore && frames.every((f) => f.colour >= t.minColour);
  return { pass, minScore, frameScores };
}
