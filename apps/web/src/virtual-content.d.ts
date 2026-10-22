/* eslint-disable @typescript-eslint/consistent-type-imports -- ambient modules can't use relative `import type` */
declare module 'virtual:cbfix-content' {
  export const site: import('./content-schema.ts').SiteContent;
  export const pages: { slug: string; title: string; navLabel: string; order: number; html: string }[];
  export const paletteNotes: Record<string, string>;
}
