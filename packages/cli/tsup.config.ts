import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { cbfix: 'src/index.ts' },
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  clean: true,
  // Bundle @cbfix/core into the CLI so only `cbfix` needs publishing; keep real deps external.
  noExternal: ['@cbfix/core'],
  external: ['sharp', 'commander'],
  banner: { js: '#!/usr/bin/env node' },
});
