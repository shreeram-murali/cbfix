import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { contentPlugin } from './plugins/content.ts';

const contentDir = fileURLToPath(new URL('../../content', import.meta.url));

export default defineConfig({
  // GitHub Pages serves the site from https://<user>.github.io/colorblind-cnv/
  base: '/colorblind-cnv/',
  plugins: [contentPlugin(contentDir)],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // Keep track of bundle size; the guideline is ~150 kB gzipped for the initial load.
    reportCompressedSize: true,
  },
  server: { port: 5173 },
});
