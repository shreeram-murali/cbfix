---
title: About cbfix
navLabel: About
order: 1
---

# About cbfix

About one in twelve men and one in two hundred women have some form of colour-vision deficiency (CVD).
For them, the red and green lines in a plot, or the rainbow colour scale on a heatmap, can carry much less
information than you intended, or none at all.

**cbfix** helps you find and fix these problems in figures you've already made:

1. **Simulate.** See your figure as it appears with protanopia, deuteranopia and tritanopia, and in greyscale.
2. **Check.** Get a list of colour pairs that become hard to tell apart, and for whom.
3. **Fix.** Download a recoloured figure that works for *all* common types of CVD at once, ready for your manuscript.

It works on SVG figures (from matplotlib, ggplot2/svglite, Inkscape and others) and on raster images
(PNG, JPEG, TIFF, WebP), and on whole papers as PDF. For SVG and PDF it changes only the colour values and leaves
everything else in the file untouched.

## Who made this, and why

cbfix is written for researchers who want accessible figures without redrawing everything. It is free and
open source under the MIT licence. If it helps your paper, a citation is appreciated — see `CITATION.cff`
in the repository.

## Credits

- Colour palettes by **Masataka Okabe & Kei Ito** (*Color Universal Design*, 2002/2008) and **Paul Tol**
  (*Colour Schemes*, SRON technical note, 2021).
- CVD simulation follows **Machado, Oliveira & Fernandes** (2009), *A Physiologically-based Model for
  Simulation of Color Vision Deficiency*, IEEE TVCG 15(6).
- Colour differences use **CIEDE2000** (Sharma, Wu & Dalal, 2005); clustering uses **OKLab** (Björn Ottosson, 2020).
- Colour scales *viridis*, *magma* and *inferno* by Stéfan van der Walt & Nathaniel Smith; *cividis* by
  Nuñez, Anderton & Renslow (2018).
