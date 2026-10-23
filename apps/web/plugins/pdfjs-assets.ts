/**
 * Serve pdf.js's data files (character maps, standard fonts, ICC profiles, wasm decoders) from the
 * site itself, so rendering a PDF never fetches anything from another origin. They are only
 * requested when a PDF needs them.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const DIRS = ['cmaps', 'standard_fonts', 'iccs', 'wasm'];
const require = createRequire(import.meta.url);

function pdfjsRoot(): string {
  return dirname(require.resolve('pdfjs-dist/package.json'));
}

const MIME: Record<string, string> = {
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.icc': 'application/octet-stream',
};

export function pdfjsAssetsPlugin(): Plugin {
  let base = '/';
  return {
    name: 'cbfix-pdfjs-assets',
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const prefix = `${base}pdfjs/`;
        if (!req.url?.startsWith(prefix)) return next();
        const rel = decodeURIComponent(req.url.slice(prefix.length).split('?')[0]!);
        const [dir] = rel.split('/');
        const file = join(pdfjsRoot(), rel);
        if (!DIRS.includes(dir!) || rel.includes('..') || !existsSync(file) || !statSync(file).isFile())
          return next();
        const ext = file.slice(file.lastIndexOf('.'));
        res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const dir of DIRS) {
        const full = join(pdfjsRoot(), dir);
        if (!existsSync(full)) continue;
        for (const f of readdirSync(full)) {
          const path = join(full, f);
          if (!statSync(path).isFile()) continue;
          this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${f}`, source: readFileSync(path) });
        }
      }
    },
  };
}
