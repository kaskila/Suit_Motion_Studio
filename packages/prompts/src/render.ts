/**
 * Fill `{{name}}` placeholders in a prompt template. A placeholder with no
 * value is an error, so a template change can never send `{{skin_tone}}`
 * to a model by accident.
 */
export function renderPrompt(template: string, vars: Record<string, string | number>): string {
  const missing = new Set<string>();
  const out = template.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_m, name: string) => {
    const v = vars[name];
    if (v === undefined || v === null || v === '') {
      missing.add(name);
      return '';
    }
    return String(v);
  });
  if (missing.size > 0) throw new Error(`Prompt variables missing: ${[...missing].join(', ')}`);
  return out;
}

/** The placeholder names a template uses. */
export function promptVariables(template: string): string[] {
  return [...new Set([...template.matchAll(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi)].map((m) => m[1]!))];
}
