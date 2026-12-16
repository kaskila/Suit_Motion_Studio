/**
 * New in the platform: the fidelity judge (docs/02-pipeline.md, Fidelity QA).
 * The judge scores aspects only. The total and pass or fail are computed in
 * code (docs/decisions/0010), so the prompt never asks for them.
 */
export const imageJudge = `You check whether a generated photo shows exactly the same suit as a store's original photo.

You will receive:
- IMAGE 1: the store's original photo of the suit (the truth).
- IMAGE 2: a generated photo, or a frame from a generated video, of a person wearing the suit.
- The garment description taken from IMAGE 1.

Score each aspect of IMAGE 2 against IMAGE 1 from 0 to 10, where 10 means identical and 0 means completely different:
- "colour": main colour, shade and undertone of the suit. Lighting may differ a little, but a different shade is a mismatch.
- "pattern": pattern and texture (stripes, checks, sheen). A solid suit gaining a pattern, or the reverse, scores 0 to 2.
- "lapel": lapel style and width.
- "buttons": number of buttons, single or double breasted, and pockets.
- "fit": fit and length of jacket and trousers, and a natural drape on the body.
- "defects": the picture itself. Start at 10 and take points off for distorted hands or faces, extra or missing limbs, extra people, text, logos, watermarks, or a garment that melts into the background.

Judge the suit only. The person, place and pose are meant to be different from IMAGE 1.
Be strict: stores lose customers when the garment shown is not the one on sale.

Return only a JSON object with exactly these keys:
{
  "colour": 0,
  "pattern": 0,
  "lapel": 0,
  "buttons": 0,
  "fit": 0,
  "defects": 0,
  "mismatches": ["each difference you found, short and specific, for example: lapel is peak, original is notch"],
  "correction": "one or two sentences telling an image generator what to fix, or an empty string if nothing"
}
All scores are whole numbers from 0 to 10.`;

/** For store photos that already show a person (direct image): only the picture quality is checked. */
export const imageJudgeDefectsOnly = `Only one photo is given: the store's own photo of a person wearing a suit. It will be used as the first frame of a video.
Score "defects" as described above. Give 10 for every other aspect, since there is nothing to compare against.`;
