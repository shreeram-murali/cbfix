/** Public API of @cbfix/core. Pure TypeScript: no DOM, no Node, no runtime dependencies. */
export const VERSION = '0.1.0';

export * from './notice.ts';
export * from './color/types.ts';
export * from './color/srgb.ts';
export * from './color/oklab.ts';
export * from './color/lab.ts';
export * from './color/ciede2000.ts';
export * from './color/parse.ts';
export { NAMED_COLORS } from './color/named.ts';

export * from './simulate/index.ts';
export { machadoMatrix } from './simulate/machado.ts';

export * from './palettes/categorical.ts';
export * from './palettes/colormaps.ts';

export * from './check/index.ts';

export * from './extract/svg.ts';
export * from './recolor/svg.ts';
export * from './assign/index.ts';
export * from './snippets/index.ts';
export * from './io/dpi.ts';
export * from './extract/raster.ts';
export * from './recolor/raster.ts';
export * from './classify/index.ts';
export * from './colormap/index.ts';
export * from './photo/index.ts';
export * from './pipeline/raster.ts';
export type { PdfObject, PdfDict, PdfStream, PdfRef, PdfName, PdfString } from './pdf/objects.ts';
export * from './pdf/document.ts';
export * from './pdf/content.ts';
export * from './pdf/fix.ts';
