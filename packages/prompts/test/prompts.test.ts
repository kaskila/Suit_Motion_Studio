import { describe, expect, it } from 'vitest';
import { PERSON_DEFAULTS, PROMPT_KEYS, PROMPT_SEEDS, promptVariables, renderPrompt } from '../src';

describe('prompt seeds', () => {
  it('has one seed per key', () => {
    expect(PROMPT_SEEDS.map((p) => p.key).sort()).toEqual([...PROMPT_KEYS].sort());
  });

  it('contains no n8n expressions', () => {
    for (const p of PROMPT_SEEDS) {
      expect(p.body, p.key).not.toMatch(/\$\(|\$json|\{\{\s*\$/);
    }
  });

  it('only the image prompt has variables, and the defaults fill them', () => {
    for (const p of PROMPT_SEEDS) {
      const vars = promptVariables(p.body);
      if (p.key === 'image_prompt') {
        expect(vars.sort()).toEqual(['age_band', 'build', 'person', 'skin_tone']);
        const out = renderPrompt(p.body, { ...PERSON_DEFAULTS, person: 'woman' });
        expect(out).toContain('A real woman aged 25 to 35 years old');
        expect(out).not.toContain('{{');
      } else {
        expect(vars, p.key).toEqual([]);
      }
    }
  });

  it('the caption prompt leaves the AI label to code', () => {
    const c = PROMPT_SEEDS.find((p) => p.key === 'captions')!.body;
    expect(c).toContain('Do not add #AIgenerated');
  });
});

describe('renderPrompt', () => {
  it('refuses a template with a missing variable', () => {
    expect(() => renderPrompt('Hello {{name}} {{other}}', { name: 'x' })).toThrow(/other/);
  });
});
