import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadContent, parseFrontMatter } from '../plugins/content.ts';
import { siteSchema, validateContent, fmt } from '../src/content-schema.ts';

const contentDir = fileURLToPath(new URL('../../../content', import.meta.url));

describe('content system', () => {
  it('loads and validates the real content/ folder', () => {
    const { pages, paletteNotes, warnings } = loadContent(contentDir);
    expect(warnings).toEqual([]);
    expect(pages.map((p) => p.slug)).toEqual(['about', 'how-it-works', 'faq', 'privacy']);
    expect(pages[0]!.html).toContain('<h1');
    expect(Object.keys(paletteNotes)).toContain('okabe-ito');
  });

  it('reports missing keys as errors', () => {
    const { errors } = validateContent({ title: 'x' }, siteSchema);
    expect(errors).toContain('tagline: missing');
    expect(errors.some((e) => e.startsWith('dropzone'))).toBe(true);
  });

  it('reports empty strings and bad link lists', () => {
    const { errors } = validateContent({ a: '', l: [{ label: 1 }] }, { a: 'string', l: 'links' });
    expect(errors).toEqual(['a: is empty', 'l[0]: expected {"label": "...", "href": "..."}']);
  });

  it('parses front-matter', () => {
    const { data, body } = parseFrontMatter('---\ntitle: "Hi"\norder: 2\n---\n# Body');
    expect(data).toEqual({ title: 'Hi', order: '2' });
    expect(body).toBe('# Body');
  });

  it('formats placeholders', () => {
    expect(fmt('{a} and {b} ({c})', { a: 1, b: 'x' })).toBe('1 and x ({c})');
  });
});
