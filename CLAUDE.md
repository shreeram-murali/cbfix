# cbfix — conventions

Tool name `cbfix`; GitHub repo `cbfix` (renamed 2026-12-26), local folder `colorblind-cnv`. Full spec and phase list: `PLAN.md`.

## Commands (all deps are local; never install globally)

- `npm install` — install everything (Node version in `.nvmrc`)
- `npm test` / `npm run test:watch` — Vitest (all workspaces)
- `npm run typecheck` · `npm run lint` · `npm run format`
- `npm run dev` — web app at http://localhost:5173/cbfix/
- `npm run cbfix -- <args>` — run the CLI from source (tsx)
- `npm run build` — CLI bundle (`packages/cli/dist/cbfix.js`) + web (`apps/web/dist`)
- `npm run fixtures` · `npm run colormaps` · `npm run calibrate` — regenerate fixtures, colormap LUTs, palette calibration
- `npm run background` — re-render the site's background art (`apps/web/src/assets/ridges-*.webp`)
- `npm run smoke:web [-- files…] [--dev]` — browser end-to-end test with local Chrome (puppeteer-core; build first unless --dev)
- `npm run a11y` — axe-core WCAG audit of the built site, light/dark, all pages, phone width
- Debug scripts go in `scripts/.scratch/` (git-ignored; can import sharp and core)

## Repo map

- `packages/core/src` — pure TS, **no DOM/Node APIs, no runtime deps** (tsconfig `lib: ES2022`, `types: []`; tests use `tsconfig.test.json`). Exported from `src/index.ts` as source (no build step); CLI bundles it via tsup.
  - pipeline: `extract/` → `classify/` + `colormap/` → `assign/` → `recolor/`; `pipeline/raster.ts` is the shared analyse → plan → apply for rasters; `photo/` daltonize/swap-rg
  - `pdf/`: `objects.ts` (lexer/serializer), `document.ts` (xref/objstm reader, incremental-update writer, injected `PdfCodec`), `content.ts` (colour operators), `fix.ts` (analyse → plan → apply). Codecs: `packages/cli/src/pdf-codec.ts` (zlib+sharp), `apps/web/src/pdf-codec.ts` (CompressionStream+createImageBitmap). Web previews: `apps/web/src/pdfjs.ts` + `pdf-flow.ts` (lazy)
  - user-facing messages are `Notice {code, params, message}`; the web renders `code` via `content/site.json` (a test enforces coverage)
- `packages/cli/src` — commander + sharp.
- `apps/web` — Vite + vanilla TS; heavy work in `src/worker.ts`; content via `plugins/content.ts`.
- `content/` — all website text. New UI string ⇒ add to `apps/web/src/content-schema.ts` **and** `content/site.json` (missing keys fail the build).
- `scripts/` — build-time generators (tsx). `fixtures/` — generated test figures; `fixtures/real/` is git-ignored.

## Conventions

- TypeScript strict + `noUncheckedIndexedAccess`; import local files with `.ts` extensions.
- Colours in core: `RGB = [r, g, b]` with 0–255 floats; images are `{ width, height, data: Uint8ClampedArray }` RGBA.
- Core functions small and pure; docstrings cite the paper/source of each algorithm.
- Ask before adding runtime deps to core; mention any dep added elsewhere.
- Deviations from PLAN.md: propose and wait, don't silently change.
