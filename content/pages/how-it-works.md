---
title: How it works
order: 2
---

# How it works

## Simulating colour-vision deficiency

cbfix uses the model of **Machado, Oliveira & Fernandes (2009)**. Each type of CVD is a 3×3 matrix applied
to the linear-light RGB values of every pixel. The model covers a range of severities; the default shows the
strongest form (dichromacy: protanopia, deuteranopia, tritanopia).

The tritanopia simulation is **less well validated** than the other two: the original paper's data focuses
on red–green deficiencies. Treat the tritan view as a good guide rather than ground truth.

The greyscale view uses relative luminance, roughly what a black-and-white printer or photocopier produces.

## Checking

cbfix finds the colours your figure uses. In an SVG it reads them from the file. In a raster image it clusters
the pixels and ignores neutral greys (axes, text, background) and the blended pixels at antialiased edges.

For every pair of colours and every view, it measures how different they look using **CIEDE2000 (ΔE)**, a
standard formula for perceived colour difference. Roughly: ΔE below about 2 is barely noticeable side by side;
very small values mean two series in your legend look the same.

- **Fail**: a pair is nearly identical for protanopes, deuteranopes or tritanopes.
- **Warning**: a pair is distinguishable but close.
- **Greyscale** findings are *advice only*. Good categorical palettes are not designed to survive greyscale
  printing; if that matters, add markers, line styles or direct labels.

It also checks each colour against the background, since a pale yellow line on white is hard for everyone to see.

## Fixing

cbfix replaces each colour with one from a palette designed for colour-blind readers (by default
**Okabe–Ito**). It picks the palette colours that stay furthest apart for all three CVD types, then matches them
to your originals so blue stays bluish and red becomes vermillion. You can override any choice.

After fixing, it runs the check again on the result and tells you if any problem remains.

For **raster images**, an edge pixel that is part line colour and part background is rebuilt from the
*new* line colour in the same proportion, so edges stay smooth.

For **colour scales** (heatmaps), cbfix recognises common scales such as *jet*, *rainbow* and *turbo* and maps each
pixel's position on the scale to the same position on *viridis* (or a diverging scale for diverging data).

## Whole papers (PDF)

You can load a complete paper as a PDF. cbfix finds the figures inside it and recolours them in place:

- **Vector figures** stay vector: only the colour values inside the PDF change.
- **Embedded images** (for example a heatmap exported as an image) are recoloured like a PNG, and colour scales are
  remapped together with their colorbars.
- **The same original colour gets the same new colour everywhere in the paper**, so series stay consistent between
  figures.
- **Text is left alone**, including coloured hyperlinks.

The original file is kept exactly as it was and the changes are appended to it, so fonts, layout and links are
unchanged. Password-protected PDFs can't be edited.

## Limits

cbfix tells you when it can't do a good job, rather than quietly producing something bad:

- **Photos and microscopy** can't be "fixed" by swapping a few colours. cbfix offers two transformations
  (daltonizing, and red → magenta for fluorescence overlays), but recolouring at the source is better.
- **Many colours.** Palettes have 7–9 safe colours. Beyond that, no palette works for everyone; use markers,
  line styles, direct labels or split the figure.
- **Colour isn't always the only problem.** Thin lines, tiny markers and low contrast hurt everyone.
- **Thin lines in low-resolution JPEG images** lose their true colours to compression, so cbfix may not recognise
  them as a chart. Vector figures and PNG images don't have this problem.
- **Unknown colour scales.** If a heatmap uses a scale cbfix doesn't recognise, it says so and leaves it alone.

The best fix is to change the colours in your plotting code. cbfix generates ready-to-paste code for
matplotlib, seaborn, ggplot2, MATLAB, Plotly and Julia.
