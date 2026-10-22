import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../content/site.json', import.meta.url)), 'utf8'),
);
vi.mock('virtual:cbfix-content', () => ({ site, pages: [], paletteNotes: {} }));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('website wording for core notices', () => {
  it('every notice code emitted by core has a content/site.json entry', async () => {
    const { NOTICE_KEYS } = await import('../src/messages.ts');
    const coreSrc = fileURLToPath(new URL('../../../packages/core/src', import.meta.url));
    const codes = new Set<string>();
    for (const file of walk(coreSrc)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/notice\(\s*'([a-z-]+)'/g)) codes.add(m[1]!);
    }
    expect(codes.size).toBeGreaterThan(10);
    const missing = [...codes].filter((c) => !NOTICE_KEYS[c]);
    expect(missing).toEqual([]);
    for (const key of Object.values(NOTICE_KEYS)) expect(site.notices[key]).toBeTruthy();
  });
});
