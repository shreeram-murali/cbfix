---
title: Frequently asked questions
navLabel: FAQ
order: 3
---

# Frequently asked questions

### Is my figure uploaded anywhere?

No. cbfix runs entirely in your browser. There is no server, no analytics and no cookies. You can disconnect
from the internet after the page has loaded and it will still work. See [Privacy](#/privacy).

### Can I load my whole paper?

Yes. Load the PDF and cbfix recolours every figure in it, using the same new colour for the same series throughout.
Text, fonts and layout don't change. You can step through the pages to compare each one before and after, in every
type of colour vision. It still pays to fix the figures in your plotting code for the final version (see "Fix it at
the source" after loading a file).

### Which file format should I use?

**SVG** if you can: cbfix changes only the colour values and nothing else, so the result is still a crisp vector
figure. From matplotlib use `plt.savefig("fig.svg")`; from R use `ggsave("fig.svg")` (needs the *svglite* package).
PNG is the next best option. JPEG works, but re-saving a JPEG always loses a little quality.

### Will the resolution or DPI change?

No. The fixed figure has the same pixel dimensions, and cbfix keeps the DPI setting so journals see the same
print size.

### Which palette should I pick?

The default, **Okabe–Ito**, is widely used and works well for up to 7 colours plus black. Paul Tol's palettes
are good alternatives; *muted* has 9 colours, *high-contrast* has 3 colours that also work in greyscale.

### Why does my fixed figure fail in greyscale?

Most colour-blind-safe palettes separate colours by hue, and greyscale removes hue. cbfix reports greyscale
problems as advice rather than failures. If your figure will be printed in black and white, add markers or line
styles, or choose the *high-contrast* palette.

### My figure has more than 8 colours. What can I do?

No palette keeps 10+ colours distinguishable for everyone. Consider grouping series, using markers and line
styles as well as colour, labelling lines directly, or splitting the figure into panels.

### Is there a command-line version?

Yes: `npx cbfix check figure.svg` or `npx cbfix fix figure.png`. `cbfix check` exits with an error code if a
figure fails, so you can run it in a Makefile or CI for your paper's repository.

### How do I cite cbfix?

See the `CITATION.cff` file in the repository; GitHub shows a "Cite this repository" button for it.

### Is this project vibecoded?

Yes.
