import { describe, expect, it } from 'vitest';
import { finishCaptions, withAiLabel } from '../src/captions';
import { FAKE_CAPTIONS } from '../src/fakes';
import { flowFor, nextKind } from '../src/flow';
import { fidelityScore, judgeDirectImage, judgeImage, judgeVideo } from '../src/qa';
import { CaptionsAnswer } from '../src/schemas';
import { checkUpload } from '../src/start';

const all = (n: number) => ({ colour: n, pattern: n, lapel: n, buttons: n, fit: n, defects: n });

describe('QA scoring', () => {
  it('weights add up so all-10 is 100 and all-8 is 80', () => {
    expect(fidelityScore(all(10))).toBe(100);
    expect(fidelityScore(all(8))).toBe(80);
  });

  it('image needs score ≥ 80 and colour ≥ 7', () => {
    expect(judgeImage(all(8)).pass).toBe(true);
    expect(judgeImage({ ...all(10), colour: 6 }).pass).toBe(false); // score 88 but colour too low
    expect(judgeImage({ ...all(8), pattern: 7 }).pass).toBe(false); // score 78
  });

  it('video needs every frame colour ≥ 7 and lowest frame ≥ 70', () => {
    expect(judgeVideo([all(8), all(7), all(9), all(8)]).pass).toBe(true);
    expect(judgeVideo([all(8), all(8), { ...all(8), colour: 6 }, all(8)]).pass).toBe(false);
    expect(judgeVideo([all(8), all(6), all(8), all(8)])).toMatchObject({ pass: false, minScore: 60 });
    expect(judgeVideo([]).pass).toBe(false);
  });

  it('direct image checks defects only', () => {
    expect(judgeDirectImage({ ...all(0), defects: 7 }).pass).toBe(true);
    expect(judgeDirectImage({ ...all(10), defects: 6 }).pass).toBe(false);
  });
});

describe('captions', () => {
  it('adds the AI label once, and the line only on Facebook and LinkedIn', () => {
    const rows = finishCaptions(FAKE_CAPTIONS);
    for (const r of rows) {
      expect(r.text.match(/#AIgenerated/g)).toHaveLength(1);
      expect(r.text.includes('Visual created with AI.')).toBe(
        r.platform === 'facebook' || r.platform === 'linkedin',
      );
    }
    expect(withAiLabel('instagram', 'Nice #Suit #AIGenerated')).toBe('Nice #Suit #AIGenerated');
  });

  it('keeps every caption within the length limit', () => {
    const long = { captions: FAKE_CAPTIONS.captions.map((c) => ({ ...c, caption: 'x'.repeat(5000) })) };
    for (const r of finishCaptions(long)) {
      expect(r.text.length).toBeLessThanOrEqual(2200);
      expect(r.text).toContain('#AIgenerated');
    }
  });

  it('refuses answers without exactly one caption per platform', () => {
    const four = { captions: FAKE_CAPTIONS.captions.slice(0, 4) };
    const dup = { captions: [...FAKE_CAPTIONS.captions.slice(0, 4), FAKE_CAPTIONS.captions[0]] };
    expect(CaptionsAnswer.safeParse(four).success).toBe(false);
    expect(CaptionsAnswer.safeParse(dup).success).toBe(false);
    expect(CaptionsAnswer.safeParse(FAKE_CAPTIONS).success).toBe(true);
  });
});

describe('flow', () => {
  it('lists the steps per job type', () => {
    expect(flowFor({ type: 'photo', directImage: false })).toEqual([
      'analyze',
      'image',
      'image_qa',
      'captions',
      'deliver',
    ]);
    expect(flowFor({ type: 'video', directImage: false })).toHaveLength(9);
    expect(flowFor({ type: 'video', directImage: true })).not.toContain('image');
    expect(nextKind({ type: 'photo', directImage: false }, 'image_qa')).toBe('captions');
    // The 3D photo is an extra after delivery (docs/decisions/0036), in no flow.
    expect(flowFor({ type: 'video', directImage: false })).not.toContain('parallax');
    // A photo job that was on the old parallax step when this changed carries on.
    expect(nextKind({ type: 'photo', directImage: false }, 'parallax')).toBe('captions');
    expect(nextKind({ type: 'video', directImage: false }, 'deliver')).toBeNull();
  });
});

describe('upload checks', () => {
  it('accepts JPEG, PNG and WebP up to 15 MB only', () => {
    expect(() => checkUpload({ bytes: new Uint8Array(10), mime: 'image/png' })).not.toThrow();
    expect(() => checkUpload({ bytes: new Uint8Array(10), mime: 'image/gif' })).toThrow(/JPEG, PNG or WebP/);
    expect(() => checkUpload({ bytes: new Uint8Array(16 * 1024 * 1024), mime: 'image/jpeg' })).toThrow(
      /15 MB/,
    );
  });
});
