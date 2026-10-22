/**
 * Categorical (qualitative) palettes designed to stay distinguishable with colour-vision deficiency.
 * Hex values checked against the original sources cited on each entry.
 */

export interface CategoricalPalette {
  id: string;
  name: string;
  colors: readonly string[];
  /** Largest number of colours the author recommends using together. */
  maxRecommended: number;
  source: string;
  url: string;
}

export const PALETTES: readonly CategoricalPalette[] = [
  {
    id: 'okabe-ito',
    name: 'Okabe–Ito',
    // Okabe & Ito (2008), "Color Universal Design", Table "Color-blind-friendly palette":
    // orange, sky blue, bluish green, yellow, blue, vermillion, reddish purple, black.
    colors: ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#000000'],
    maxRecommended: 8,
    source: 'M. Okabe & K. Ito (2008), Color Universal Design (CUD)',
    url: 'https://jfly.uni-koeln.de/color/',
  },
  {
    id: 'tol-bright',
    name: 'Paul Tol bright',
    // Tol (2021), SRON/EPS/TN/09-002 issue 3.2, Fig. 1 "bright": blue, red, green, yellow, cyan, purple, grey.
    colors: ['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB'],
    maxRecommended: 7,
    source: 'P. Tol (2021), Colour Schemes, SRON/EPS/TN/09-002',
    url: 'https://personal.sron.nl/~pault/',
  },
  {
    id: 'tol-vibrant',
    name: 'Paul Tol vibrant',
    // Tol (2021), Fig. 2 "vibrant": orange, blue, cyan, magenta, red, teal, grey.
    colors: ['#EE7733', '#0077BB', '#33BBEE', '#EE3377', '#CC3311', '#009988', '#BBBBBB'],
    maxRecommended: 7,
    source: 'P. Tol (2021), Colour Schemes, SRON/EPS/TN/09-002',
    url: 'https://personal.sron.nl/~pault/',
  },
  {
    id: 'tol-muted',
    name: 'Paul Tol muted',
    // Tol (2021), Fig. 3 "muted": rose, indigo, sand, green, cyan, wine, teal, olive, purple.
    colors: [
      '#CC6677',
      '#332288',
      '#DDCC77',
      '#117733',
      '#88CCEE',
      '#882255',
      '#44AA99',
      '#999933',
      '#AA4499',
    ],
    maxRecommended: 9,
    source: 'P. Tol (2021), Colour Schemes, SRON/EPS/TN/09-002',
    url: 'https://personal.sron.nl/~pault/',
  },
  {
    id: 'tol-high-contrast',
    name: 'Paul Tol high-contrast',
    // Tol (2021), Fig. 4 "high-contrast": blue, yellow, red. Also distinct in greyscale.
    colors: ['#004488', '#DDAA33', '#BB5566'],
    maxRecommended: 3,
    source: 'P. Tol (2021), Colour Schemes, SRON/EPS/TN/09-002',
    url: 'https://personal.sron.nl/~pault/',
  },
];

export const DEFAULT_PALETTE = 'okabe-ito';

export function getPalette(id: string): CategoricalPalette {
  const p = PALETTES.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown palette "${id}". Available: ${PALETTES.map((x) => x.id).join(', ')}`);
  return p;
}
