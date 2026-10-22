/**
 * Vite plugin that turns content/ into a virtual module at build time:
 *   import { site, pages, paletteNotes } from 'virtual:cbfix-content';
 *
 * - site.json is validated against src/content-schema.ts; missing keys fail the build.
 * - pages/*.md are rendered to HTML with front-matter (title, order, navLabel).
 * - palettes.md is split on "## <palette-id>" headings into per-palette notes.
 * Markdown is rendered here, so there is no Markdown parser in the shipped bundle.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { marked } from 'marked';
import type { Plugin } from 'vite';
import { siteSchema, validateContent } from '../src/content-schema.ts';

const VIRTUAL_ID = 'virtual:cbfix-content';
const RESOLVED_ID = '\0' + VIRTUAL_ID;

export interface Page {
  slug: string;
  title: string;
  navLabel: string;
  order: number;
  html: string;
}

/** Parse a minimal YAML-style front-matter block (key: value lines). */
export function parseFrontMatter(source: string): { data: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  if (!match) return { data: {}, body: source };
  const data: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (kv) data[kv[1]!] = kv[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return { data, body: source.slice(match[0].length) };
}

export function loadContent(contentDir: string) {
  const sitePath = join(contentDir, 'site.json');
  let site: unknown;
  try {
    site = JSON.parse(readFileSync(sitePath, 'utf8'));
  } catch (e) {
    throw new Error(`content/site.json could not be parsed: ${(e as Error).message}`, { cause: e });
  }
  const { errors, warnings } = validateContent(site, siteSchema);
  if (errors.length) {
    throw new Error(
      `content/site.json is missing or has invalid keys:\n  - ${errors.join('\n  - ')}\n` +
        `Add them to content/site.json (see apps/web/src/content-schema.ts for the full list).`,
    );
  }

  const pagesDir = join(contentDir, 'pages');
  const pages: Page[] = readdirSync(pagesDir)
    .filter((f) => f.endsWith('.md'))
    .map((file) => {
      const { data, body } = parseFrontMatter(readFileSync(join(pagesDir, file), 'utf8'));
      const slug = basename(file, '.md');
      if (!data.title) throw new Error(`content/pages/${file}: front-matter needs a "title"`);
      return {
        slug,
        title: data.title,
        navLabel: data.navLabel || data.title,
        order: Number(data.order ?? 100),
        html: marked.parse(body, { async: false }),
      };
    })
    .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));

  const paletteNotes: Record<string, string> = {};
  const palettesSource = readFileSync(join(contentDir, 'palettes.md'), 'utf8');
  const sections = palettesSource.split(/^##\s+/m).slice(1);
  for (const section of sections) {
    const newline = section.indexOf('\n');
    const id = section.slice(0, newline).trim();
    paletteNotes[id] = marked.parseInline(section.slice(newline + 1).trim(), { async: false });
  }

  return { site, pages, paletteNotes, warnings };
}

export function contentPlugin(contentDir: string): Plugin {
  return {
    name: 'cbfix-content',
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : undefined;
    },
    load(id) {
      if (id !== RESOLVED_ID) return undefined;
      const { site, pages, paletteNotes, warnings } = loadContent(contentDir);
      for (const w of warnings) this.warn(`content/site.json: ${w}`);
      this.addWatchFile(join(contentDir, 'site.json'));
      this.addWatchFile(join(contentDir, 'palettes.md'));
      for (const p of pages) this.addWatchFile(join(contentDir, 'pages', `${p.slug}.md`));
      return [
        `export const site = ${JSON.stringify(site)};`,
        `export const pages = ${JSON.stringify(pages)};`,
        `export const paletteNotes = ${JSON.stringify(paletteNotes)};`,
      ].join('\n');
    },
    handleHotUpdate(ctx) {
      if (ctx.file.startsWith(contentDir)) {
        const mod = ctx.server.moduleGraph.getModuleById(RESOLVED_ID);
        if (mod) ctx.server.moduleGraph.invalidateModule(mod);
        ctx.server.ws.send({ type: 'full-reload' });
        return [];
      }
      return undefined;
    },
    transformIndexHtml(html) {
      const { site } = loadContent(contentDir) as { site: { title: string; metaDescription: string } };
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      return html
        .replace('%CBFIX_TITLE%', esc(site.title))
        .replace('%CBFIX_DESCRIPTION%', esc(site.metaDescription));
    },
  };
}
