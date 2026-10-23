# cbfix

**Check and fix scientific figures for colour-blind readers**, from the command line.

```sh
npx cbfix check figure.svg          # which colours clash, and for whom (exit code 1 on failure)
npx cbfix fix figure.png            # writes figure_cbsafe.png, same size and DPI
npx cbfix fix paper.pdf             # recolours every figure in a paper; text and layout untouched
npx cbfix simulate figure.png       # contact sheet: protanopia, deuteranopia, tritanopia, greyscale
npx cbfix palettes                  # colour-blind-safe palettes and colour scales
npx cbfix snippet --lang ggplot2    # plotting code that uses a safe palette
```

- **SVG** (matplotlib, ggplot2/svglite, Inkscape, …): only colour values change; every other byte is untouched.
- **PNG, JPEG, TIFF, WebP**: antialiased edges are rebuilt smoothly with the new colours; DPI and alpha are kept.
- **Heatmaps** using jet, rainbow, turbo, hsv, RdYlGn or Spectral are remapped to viridis (or Tol "sunset" for
  diverging data), colorbar included.
- **Photos and microscopy** are detected and left alone, or transformed on request (`--mode daltonize`,
  `--mode swap-rg` for red/green fluorescence overlays).

The fixed figure is designed to work for protanopes, deuteranopes and tritanopes at once, using the Okabe–Ito
palette by default. After fixing, cbfix checks the result again and tells you if any problem remains.

Use it in a Makefile or CI for your paper: `cbfix check figures/*.svg` exits with code 1 if any figure fails.

There is also a web version that runs entirely in your browser. See the project repository for details, the
methods (Machado et al. 2009 simulation, CIEDE2000 checks) and how to cite.

MIT licence.
