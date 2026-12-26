# cbfix

**Check and fix scientific figures for colour-blind readers.**

cbfix takes a figure (a matplotlib/ggplot/MATLAB plot, a heatmap, a microscopy overlay) and:

1. **Simulates** how it looks with protanopia, deuteranopia, tritanopia and in greyscale.
2. **Checks** which colours become hard to tell apart, and for whom.
3. **Fixes** it: recolours it with a palette that works for all common colour-vision deficiencies at once.

It comes as a command-line tool and as a web app that runs entirely in your browser (nothing is uploaded).

> Status: under active development. See [PLAN.md](PLAN.md) for the roadmap.

## Command line

```sh
npx cbfix check figure.svg                     # which colours clash, and for whom (exit code 1 on failure)
npx cbfix fix figure.svg                       # writes figure_cbsafe.svg (only colour values change)
npx cbfix fix fig.svg --map "#1f77b4=#0072B2" --snippet matplotlib --report fix.json
npx cbfix snippet --lang ggplot2               # plotting code for a safe palette
npx cbfix simulate figure.png                  # contact sheet: typical vision, protan, deutan, tritan, greyscale
npx cbfix simulate figure.svg --type deutan    # one simulated copy (figure_deutan.png)
npx cbfix palettes                             # list colour-blind-safe palettes and colormaps
```

(Until the package is published, run it from this repo with `npm run cbfix -- <args>`.)

Works on SVG (only colour values change; everything else in the file is untouched) and on PNG, JPEG,
TIFF and WebP (same pixel size and DPI; antialiased edges are rebuilt smoothly with the new colours). Rainbow-style
colour scales on heatmaps (jet, rainbow, turbo, hsv, RdYlGn, Spectral) are recognised and remapped to viridis (or Tol
"sunset" for diverging data) at the same positions, colorbar included. Photos and microscopy images are detected and not
recoloured one-for-one; you can choose `--mode daltonize` or `--mode swap-rg` (red → magenta for fluorescence overlays).

```sh
npx cbfix fix heatmap.png                       # jet → viridis
npx cbfix fix heatmap.png --colormap cividis    # pick the replacement
npx cbfix fix overlay.tif --mode swap-rg        # red/green microscopy overlay
```

### Whole papers (PDF)

```sh
npx cbfix check paper.pdf     # page-by-page report; exit code 1 if any figure fails
npx cbfix fix paper.pdf       # writes paper_cbsafe.pdf
```

cbfix recolours the figures inside a PDF and leaves everything else alone:

- **Vector figures** (matplotlib, ggplot2, TikZ, …): colour instructions are rewritten in place, so figures stay
  vector. RGB, CMYK and ICC-based RGB colours are handled.
- **Embedded images**: charts are recoloured, colour scales (jet → viridis) remapped including separate colorbar
  images, and photos or micrographs left unchanged. Recoloured images are stored losslessly.
- **One mapping for the whole paper**, so a series has the same new colour in every figure. If the paper uses more
  colours than one palette can keep apart, each page gets its own mapping and cbfix says so.
- **Text is untouched**, including coloured hyperlinks and black text.
- The output is an _incremental update_: the original file is kept byte for byte and the changes are appended, so
  fonts, layout, links and metadata are exactly as before. Password-protected PDFs can't be edited.

Simulation follows Machado, Oliveira & Fernandes (2009). The tritanopia model is less well validated than
protanopia/deuteranopia. Default check thresholds were calibrated against the shipped palettes; see
[docs/palette-calibration.md](docs/palette-calibration.md).

## Development

Everything installs into the project's own `node_modules`; nothing is installed globally.

```sh
nvm use            # Node version from .nvmrc (optional; Node ≥ 20.19 works)
npm install
npm test           # unit tests
npm run dev        # web app at http://localhost:5173/cbfix/
npm run cbfix -- --help   # CLI from source
npm run fixtures   # regenerate test figures in fixtures/
npm run smoke:web  # browser smoke test with your local Chrome (after npm run build)
```

See [CLAUDE.md](CLAUDE.md) for the full command list and repo layout.

## Web app

`npm run dev` starts it at http://localhost:5173/cbfix/. Everything runs in a Web Worker in the browser:
no server, no uploads, no analytics, no external requests (enforced by a Content-Security-Policy and checked by the
browser smoke test). The initial download is about 20 kB of JavaScript (gzipped); the processing worker loads with
the first figure, and TIFF support (UTIF.js) only when a TIFF is opened.

The site is checked with axe-core (WCAG 2.1 AA) in light and dark themes and at phone width (`npm run a11y`).

### Deploying to GitHub Pages

The `Deploy site to GitHub Pages` workflow builds and publishes on every push to `main`. Once, in the repository's
**Settings → Pages**, set **Source** to **GitHub Actions**. The site appears at
<https://shreeram-murali.github.io/cbfix/>. If you fork the project, replace `shreeram-murali` in
`content/site.json`, `CITATION.cff` and `packages/cli/package.json` with your own GitHub username.

## Editing the website text

All text on the website lives in the [`content/`](content/) folder, so you can change it without touching code,
including directly on github.com (open a file, click the pencil icon, commit). The site redeploys automatically
when changes reach `main`.

| File                  | What it controls                                      |
| --------------------- | ----------------------------------------------------- |
| `content/site.json`   | Title, tagline, button labels, messages, footer links |
| `content/pages/*.md`  | The About, How it works, FAQ and Privacy pages        |
| `content/palettes.md` | The description shown next to each palette            |

- **Pages** are Markdown with a short header (front-matter): `title`, `navLabel` (text in the menu) and `order`
  (position in the menu). Add a new `.md` file to add a page.
- **`site.json`**: change the text between the quotes. Words in braces like `{name}` are filled in by the app; keep
  them. Every key must stay present: if one is missing or empty the build fails with a message naming it, rather
  than showing a blank on the site.

## Licence and citation

MIT. If cbfix helps your paper, please cite it (see [CITATION.cff](CITATION.cff)).
