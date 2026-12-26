# cbfix: colour-vision-deficiency (CVD) checker and fixer for scientific figures

> **How to use this file:** put it in the root of an empty git repo and tell Claude Code:
> *"Read PLAN.md. Set up Phase 0, then work through the phases in order. Stop at the end of each phase so I can review."*
> The working name is `cbfix`. To rename it, search-and-replace the name before starting.
>
> **Naming (decided):** the tool, CLI command, npm package, site title and `CITATION.cff` title are **`cbfix`** (confirmed free on npm, 2026-10-22). The GitHub repository was renamed from `colorblind-cnv` to **`cbfix`** on 2026-12-26 (the local folder keeps the old name); the repository name appears only in the repo URL, the Pages URL (`https://<user>.github.io/cbfix/`), and `CITATION.cff`'s `repository-code`. Workspace packages: `@cbfix/core` (private for now) and `cbfix` (the CLI). Default branch: `main`.

---

## 1. What we're building

This is a tool for academics that takes a figure, such as a matplotlib/ggplot/MATLAB plot, a heatmap, or a microscopy overlay, and does three things:

1. **Simulate**: shows how the figure looks with protanopia, deuteranopia, tritanopia, and in greyscale.
2. **Check**: reports which colours in the figure become hard to tell apart, and for whom.
3. **Fix**: produces a new figure with colours remapped so it works for *all* common CVD types at once, ready to put in a manuscript.

It ships as two front-ends on one shared core:

- **A CLI** (Node.js, installable with `npm i -g cbfix` or runnable via `npx cbfix`).
- **A static web app** hosted on GitHub Pages. All processing happens in the browser, with no server, no uploads, and no analytics. Privacy is a feature: people can safely use it with unpublished figures.

### Guiding principles
- **One output for everyone.** The fixed figure must work for protan, deutan, and tritan viewers at once. CVD type is a *simulation/preview* option, not a fix target.
- **Lossless where possible.** For SVG, change only colour values and leave every other byte of the file untouched. For raster images, preserve dimensions, DPI metadata, and alpha.
- **Honest about limits.** When the tool can't do a good job, it says so instead of silently producing something bad. Examples: photos, figures with many colours, or colour that isn't the only problem.
- **Lightweight.** The web app should load fast, with a small bundle, no framework unless justified, and lazy-loading for heavy parts.
- **All user-facing website text is editable without touching code** (see §6).

---

## 2. Tech stack and repo layout

- **Language:** TypeScript (strict mode) everywhere.
- **Monorepo:** npm workspaces (no need for pnpm/turbo).
- **Core:** `packages/core` is pure TypeScript with **zero runtime dependencies** where reasonable and **no DOM or Node APIs**. It operates on:
  - raster images as `{ width, height, data: Uint8ClampedArray /* RGBA */ }`
  - SVG as a plain string
- **CLI:** `packages/cli`, using `commander` for argument parsing and `sharp` for raster I/O (PNG, JPEG, TIFF, WebP; it preserves metadata/DPI).
- **Web:** `apps/web`, using Vite + vanilla TypeScript. No React unless the UI truly needs it; if a framework becomes necessary, prefer Preact. Heavy processing runs in a **Web Worker** so the UI never freezes.
- **Tests:** Vitest. **Lint/format:** ESLint + Prettier.
- **Deploy:** a GitHub Actions workflow builds `apps/web` and deploys it to GitHub Pages on every push to `main`. Set the Vite `base` to `/cbfix/`.

```
/
├── PLAN.md                  ← this file
├── CLAUDE.md                ← short conventions file you (Claude Code) maintain
├── README.md
├── LICENSE                  ← MIT
├── CITATION.cff             ← so academics can cite the tool
├── content/                 ← ALL editable website text (see §6)
├── packages/
│   ├── core/src/
│   │   ├── color/           ← conversions, OKLab, CIELAB, CIEDE2000
│   │   ├── simulate/        ← CVD simulation
│   │   ├── palettes/        ← categorical palettes + continuous colormaps
│   │   ├── extract/         ← find the colours a figure uses
│   │   ├── check/           ← pairwise distinguishability report
│   │   ├── assign/          ← map source colours → safe colours
│   │   ├── recolor/         ← raster + SVG recolouring
│   │   ├── colormap/        ← detect & remap continuous colormaps
│   │   ├── snippets/        ← generate matplotlib/ggplot2/MATLAB/etc. code
│   │   └── index.ts         ← public API
│   └── cli/src/
├── apps/web/
├── fixtures/                ← test figures (see §8)
└── .github/workflows/       ← test on PR, deploy Pages on main
```

---

## 3. Core algorithms (packages/core)

### 3.1 Colour math
- sRGB ↔ linear RGB (proper piecewise gamma, not a 2.2 approximation).
- Linear RGB ↔ OKLab/OKLCh (used for clustering and interpolation).
- sRGB ↔ CIELAB (D65), and **CIEDE2000** ΔE for "can people tell these apart" judgements.
- Parse CSS colours: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()` (comma and space syntax, percentages), `hsl()/hsla()`, all 148 CSS named colours, `none`, `currentColor`, `transparent`.
- Unit-test the conversions against published reference values. For CIEDE2000, use the Sharma et al. (2005) test dataset.

### 3.2 CVD simulation
- Implement **Machado, Oliveira & Fernandes (2009)** for protan, deutan, and tritan, with severity 0–1, interpolating their published matrices at 0.1 steps. The matrices are applied in *linear* RGB.
- Greyscale is based on relative luminance.
- Add a note in the code and on the website that Machado tritan is less validated than protan/deutan. Optionally add Brettel/Viénot as an alternative method later.
- API: `simulate(image, type, severity = 1)` and `simulateColor(rgb, type, severity)`.

### 3.3 Palettes
Ship these categorical palettes as data, with names, source citations, and max recommended size. Check the hex values against the original sources and cite them in comments.
- **Okabe–Ito** (default): `#E69F00 #56B4E9 #009E73 #F0E442 #0072B2 #D55E00 #CC79A7 #000000`
- **Paul Tol bright:** `#4477AA #EE6677 #228833 #CCBB44 #66CCEE #AA3377 #BBBBBB`
- **Paul Tol vibrant:** `#EE7733 #0077BB #33BBEE #EE3377 #CC3311 #009988 #BBBBBB`
- **Paul Tol muted:** `#CC6677 #332288 #DDCC77 #117733 #88CCEE #882255 #44AA99 #999933 #AA4499`
- **Paul Tol high-contrast:** `#004488 #DDAA33 #BB5566`

Continuous colormaps are stored as 256-entry lookup tables:
- Targets (safe): `viridis`, `cividis`, `magma`, `inferno`, and a CVD-safe diverging map (Tol "sunset" or "BuRd").
- Sources to detect (unsafe): `jet`, `rainbow`, `hsv`, `turbo`, `RdYlGn`, `Spectral`, `RdBu`, plus MATLAB's old default `jet`.
- Where possible, get LUTs from `d3-scale-chromatic` at build time via a script. Define `jet`/`hsv` analytically. Commit the generated JSON so core has no runtime dependency.

### 3.4 Colour extraction
**From SVG:** tokenize every colour occurrence and record where each one appears: presentation attributes (`fill`, `stroke`, `stop-color`, `flood-color`, `lighting-color`, `color`), `style="..."` attributes, and `<style>` blocks. Return the unique colours with usage counts and roles (fill/stroke/text/gradient).

**From raster:**
1. Optionally downsample for speed, keeping ≤ ~500k pixels for analysis.
2. Classify "neutral" pixels (low OKLCh chroma: background, axes, text) and exclude them from the palette by default.
3. Cluster chromatic pixels in OKLab using k-means++ with automatic k, chosen by merging clusters closer than a ΔE threshold and dropping clusters under a minimum pixel share.
4. **Antialiasing handling:** a pixel lying close to the line segment between a cluster centre and a neutral (e.g. white) is a *blend*, not a new colour. Do not create clusters for these.
5. Decide whether the figure is **categorical** (a few distinct clusters), **continuous** (pixels lie along a 1-D curve in colour space, see 3.7), **photographic** (neither), or a mix. Report this with a confidence value.

### 3.5 Check (the distinguishability report)
- For every pair of extracted colours and every view (normal, protan, deutan, tritan, greyscale), compute CIEDE2000 between the simulated colours.
- Flag pairs below a threshold. Starting defaults: ΔE < 10 is a warning, < 5 is a failure, both configurable. **These are provisional:** the final defaults are set from the palette calibration in Phase 1 (see below).
- **View roles.** Normal, protan, deutan and tritan are **graded** views: they can produce failures and decide the overall verdict and the CLI exit code. Greyscale is an **advisory** view: its findings are reported at "info" level and never fail, because categorical palettes (Okabe–Ito included) are not designed to be greyscale-distinct. `--grey strict` makes greyscale graded too (e.g. for papers printed in black and white). When greyscale flags a pair, the message suggests a remedy: *"These differ only in hue; for print, add markers or line styles."*
- **Threshold calibration (Phase 1).** A script computes, for every shipped palette, the minimum pairwise CIEDE2000 under protan, deutan and tritan simulation, and commits the results as a table (e.g. `docs/palette-calibration.md`). Default thresholds are then chosen from this data under the rule: **Okabe–Ito must pass protan and deutan with no warnings.** Tritan may get a looser threshold if the data requires it, consistent with Machado tritan being less validated. Present the table and proposed defaults for review before locking them in.
- Output a structured report. The CLI formats it as text or JSON; the web app renders it visually. Example message: *"Colours 2 (#2ca02c) and 4 (#d62728) are nearly identical for deuteranopes (ΔE 3.1)."*
- Also check each colour against the background colour, since low-contrast lines are a problem for everyone.

### 3.6 Assignment (source → safe colour)
- Pick a palette with at least as many colours as the source has. If none fits, warn and suggest adding markers or line styles, or splitting the figure.
- **Candidate filtering.** Before choosing, build the candidate set from the palette:
  - When neutrals are preserved (the default), drop palette entries that are themselves neutral by the extractor's chroma test (e.g. Tol's `#BBBBBB`), since they would read as axes/background. The palette's effective size drops accordingly; report it.
  - Rank remaining entries by contrast against the detected background. Entries that fail the background check (e.g. Okabe–Ito yellow `#F0E442` on white) go to the back of the list and are used only when needed. If one must be used, the report says so, with extra emphasis when the source colour is used for lines/markers rather than area fills.
- **Subset selection.** If the figure needs *n* colours and the candidate set has more, first choose the *n*-subset that maximises the minimum pairwise ΔE across the graded views (exhaustive search is fine for palette sizes ≤ 9; respect the background ranking as a tiebreaker/penalty). Weak palette pairs then only appear when a figure genuinely needs most of the palette. The assignment strategy below then runs on that subset.
- Default strategy **"similar"**: use the Hungarian algorithm to minimise total OKLCh hue/lightness distance, so the original blue stays bluish and red becomes vermillion. Other strategies: **"frequency"** (most-used colour gets palette slot 1) and **"order"**.
- User overrides always win: `--map "#1f77b4=#0072B2"`.
- A preserve list (default: black, white, and neutrals) is never recoloured.
- After assignment, **run the check again on the result** and report it. If the fixed version still fails, say so. This re-check runs on the **assigned colours directly** (the mapping's targets plus preserved colours), not on colours re-extracted from the output, so extraction/clustering errors can't cause false failures. Separately, end-to-end tests re-extract from fixed fixtures to verify the recolouring step itself.

### 3.7 Recolouring
**SVG:** replace colour tokens in place in the original string, keeping the original notation style where sensible (hex stays hex). Nothing else in the file may change. Write a test that asserts this by diffing the output with colour tokens masked. Preserve alpha and `fill-opacity`.

**Raster, categorical:** for each pixel, find the best explanation as a blend `α·clusterA + (1−α)·clusterB` among nearby anchors (clusters + neutrals). Then rebuild the pixel with the *mapped* anchors and the same α. This keeps antialiased edges smooth. Pixels that no anchor explains within a tolerance are left unchanged. Report the fraction of such pixels; if it's large, the figure is probably photographic.

**Raster, continuous colormap:**
1. For each candidate source colormap, project chromatic pixels onto the nearest point of the LUT curve in OKLab, and measure the fraction of pixels within a small distance.
2. If the best candidate explains more than ~90% of chromatic pixels, it's detected. Map each pixel's position `t` to the target colormap at `t`. Use diverging targets for diverging sources.
3. Otherwise, report "unknown colormap". A later stretch goal lets the user select the colorbar region in the web UI to define the source map.

**Photographic / microscopy** (Phase 5): two modes.
- `daltonize`: the Fidaner/Viénot error-redistribution method.
- `swap-rg`: red→magenta, green stays green. This is common advice for fluorescence overlays.

### 3.8 Code snippets
Given the final colour mapping, generate paste-ready code: matplotlib (`cycler` / `rcParams`), seaborn, ggplot2 (`scale_colour_manual`), MATLAB (`colororder`), Plotly, and Julia (Makie/Plots). This encourages fixing the figure at the source, which is the better long-term fix.

---

## 4. CLI (packages/cli)

```
cbfix check    <inputs...>  [--json] [--warn 10] [--fail 5] [--background auto|#fff]
cbfix fix      <inputs...>  [-o out | --outdir dir] [--palette okabe-ito]
                            [--colormap viridis] [--mode auto|categorical|continuous|daltonize|swap-rg]
                            [--map "#src=#dst" ...] [--preserve "#000,#fff"] [--strategy similar|frequency|order]
                            [--report report.json] [--snippet matplotlib|ggplot2|matlab|...]
cbfix simulate <input>      [--type protan|deutan|tritan|grey|all] [--severity 1] [-o out]
cbfix palettes              # list palettes with swatches (truecolor terminal) and sizes
cbfix snippet  --palette okabe-ito --lang matplotlib
```

- Accepted inputs: `.svg`, `.png`, `.jpg/.jpeg`, `.tif/.tiff`, `.webp`. The default output name is `<name>_cbsafe.<ext>`, and the tool never overwrites the input unless `--in-place` is given.
- `--type all` writes a single contact sheet (a labelled grid of all simulations).
- `check` exits with code 1 if any pair fails in a graded view, so people can use it in Makefiles, CI, or pre-commit hooks for paper repos. Greyscale findings never affect the exit code unless `--grey strict` is given (`--grey advisory|strict`, default `advisory`; also accepted by `fix`).
- Batch processing: accept multiple files/globs and print a summary table.
- Preserve DPI (`sharp().withMetadata()`) and warn when writing JPEG (lossy).
- Include `--help` examples. Each subcommand has a short "why you'd use this" line.

---

## 5. Web app (apps/web)

### Layout (single page)
1. **Header:** title and tagline from `content/`, plus links to About / How it works / Privacy / FAQ.
2. **Drop zone:** drag-and-drop, file picker, and **paste from clipboard** (Ctrl/Cmd+V). Show a clear notice that the file stays in your browser.
3. **After loading:**
   - A **detected colours panel** listing each swatch with its pixel share. Each swatch has an arrow to its replacement, which can be changed with a picker (palette colours first, custom hex second). There's also a toggle to exclude a colour from recolouring.
   - Controls for palette, strategy, mode, and colormap target.
   - A **comparison grid** with rows *Original / Fixed* and columns *Normal / Protan / Deutan / Tritan / Greyscale*. Click any cell to enlarge it; a before/after slider is nice to have.
   - A **check report**, shown for both original and fixed: a readable list of problem pairs with swatches, plus an overall pass/warn/fail badge based on the graded views only. Greyscale findings appear in a separate, visually muted "For greyscale printing" section, never as a failure (unless the user switches greyscale to strict).
   - **Downloads:** the fixed figure (same format as input, `_cbsafe` suffix, DPI preserved; for PNG, write the `pHYs` chunk manually since canvas drops it), the simulation contact sheet, the JSON report, and code snippets with a copy button.
4. **Footer:** from `content/`.

### Requirements
- All processing runs in a Web Worker using `packages/core`. Show progress for large images.
- Handle big figures (e.g. 6000×4000 at 600 dpi) without crashing: warn, and process in tiles if necessary.
- **The site itself must be accessible.** The UI must never rely on colour alone. Include keyboard navigation, proper labels, visible focus, WCAG AA contrast, and light/dark mode. (It would be embarrassing otherwise.)
- Keep the initial JS bundle small, around 150 kB gzipped or less as a guideline. Lazy-load anything heavy, such as a PDF renderer if added later.
- No cookies, no analytics, no external requests at runtime. Self-host any fonts or use system fonts.

---

## 6. Editable content (important)

**No user-facing website text is hardcoded in TypeScript or HTML templates.** Everything comes from `content/`:

```
content/
├── site.json          ← title, tagline, button labels, UI strings, error messages, footer, links
├── pages/
│   ├── about.md
│   ├── how-it-works.md    ← explain simulation, checking, fixing, limitations
│   ├── faq.md
│   └── privacy.md
└── palettes.md        ← human descriptions/credits shown next to each palette
```

- Markdown is rendered at **build time** (e.g. via a small Vite plugin or `import ?raw` + a lightweight markdown library) so there's no runtime cost. Front-matter (`title`, `order`, `navLabel`) controls navigation.
- Missing keys in `site.json` should cause a **build error**, not a silent blank. Generate a TypeScript type from the JSON or validate it with a schema.
- The README gets a section called **"Editing the website text"** explaining that anyone can edit these files directly on github.com, and the site redeploys automatically.
- Write sensible first drafts of all these pages. Keep the tone friendly and aimed at researchers, and cite Okabe & Ito, Paul Tol, and Machado et al.

---

## 7. Phases

Work through these in order. At the end of each phase: all tests pass, lint is clean, README is updated, commit with a clear message, then **stop and summarise what was done and what I should check.**

- **Phase 0 – Scaffolding.** Set up the monorepo, TypeScript strict mode, Vitest, ESLint/Prettier, and CI running tests on PRs. Add the Pages deploy workflow with a placeholder page, the `content/` system wired up end-to-end, `CLAUDE.md` with conventions, LICENSE, and CITATION.cff.
- **Phase 1 – Colour math + simulation.** Implement §3.1, §3.2, and the palettes data. Run the **threshold calibration** (§3.5): commit the per-palette minimum-ΔE table and propose default thresholds for my approval. CLI: `simulate`, `palettes`. Web: upload an image and show the simulation grid.
- **Phase 2 – SVG pipeline.** Implement SVG extraction, check, assignment, and lossless recolouring. CLI: `check` and `fix` for SVG. Web: detected colours panel, overrides, and download. Add snippets (§3.8).
- **Phase 3 – Raster categorical.** Implement neutral detection, clustering, antialias-aware recolouring, and DPI preservation. Extend CLI and web to PNG/JPEG/TIFF.
- **Phase 4 – Continuous colormaps.** Implement detection and remapping per §3.7, plus the auto mode classifier.
- **Phase 5 – Photos/microscopy.** Implement `daltonize` and `swap-rg` modes, with clear warnings about what these can and can't do.
- **Phase 6 – Polish.** Batch processing, contact sheets, before/after slider, big-image tiling, bundle size audit, and an accessibility audit of the site (axe or Lighthouse). Publish the CLI to npm (dry-run first; I'll do the real publish).
- **PDF input — done (2026-10-23).** Decisions: output is a recoloured PDF written as an incremental update (original bytes kept); one colour mapping for the whole paper, falling back to per-page mapping when the paper has more colours than a palette can separate; available in the CLI and the web app. Own zero-dependency PDF reader/writer in core (`packages/core/src/pdf/`); pdf.js (lazy-loaded, web only) renders page previews. Vector colour operators (rg/RG, g/G, k/K, sc/scn in ICC-based RGB) are rewritten; colours used only for text are kept; RGB, indexed and JPEG images go through the raster pipeline and are stored as Flate.
- **Stretch goals (only if I ask):** EPS via instructions to convert, colorbar-region selection in the web UI, and a Python wrapper (`pip install cbfix` calling the Node CLI or a WASM build).

---

## 8. Testing and fixtures

- Unit tests for all colour math, including reference values and round-trips.
- Generate synthetic fixtures with a TypeScript script (`scripts/make-fixtures.ts`) so no Python is required:
  - SVG line plot and bar chart using the matplotlib default `tab10` colours, written in both matplotlib-style (`style="fill: #1f77b4"`) and ggplot/svglite-style (attributes) markup.
  - PNG versions with antialiasing at 72 and 300 dpi.
  - A `jet` heatmap PNG with a colorbar.
  - A red/green "fluorescence overlay" PNG.
- Snapshot tests: fixture → fixed output → the check report must pass.
- A test that SVG recolouring changes nothing but colour tokens.
- Leave a `fixtures/real/` folder (git-ignored contents except a README) where I can drop real figures from my papers for manual testing.

---

## 9. Conventions for you (Claude Code)

- Ask before adding any runtime dependency to `packages/core`. For other packages, prefer small, well-maintained libraries and mention each one you add.
- Keep functions small and pure in core, and write docstrings that cite the paper or source for each algorithm.
- Don't claim things work without running them. Run the tests and the CLI on fixtures, and look at the output images when you can.
- When a design decision in this plan turns out to be wrong or impractical, say so, propose an alternative, and wait for my go-ahead instead of quietly deviating.
- Keep `CLAUDE.md` short and current: build/test commands, repo map, and key conventions.