/**
 * Shape of content/site.json. This file is the single source of truth: the build validates
 * site.json against it (missing keys are a build error) and the TypeScript type used by the UI
 * is derived from it, so a key can't be used in code without existing in the JSON.
 *
 * To add a UI string: add the key here, then add it to content/site.json.
 */

type Field = 'string' | 'links';
export interface SchemaNode {
  readonly [key: string]: Field | SchemaNode;
}

export interface Link {
  label: string;
  href: string;
}

export type Infer<S> = {
  -readonly [K in keyof S]: S[K] extends 'string' ? string : S[K] extends 'links' ? Link[] : Infer<S[K]>;
};

export const siteSchema = {
  title: 'string',
  tagline: 'string',
  metaDescription: 'string',
  skipToContent: 'string',
  nav: {
    tool: 'string',
    label: 'string',
  },
  theme: {
    label: 'string',
    system: 'string',
    light: 'string',
    dark: 'string',
  },
  privacyNotice: 'string',
  dropzone: {
    heading: 'string',
    prompt: 'string',
    button: 'string',
    pasteHint: 'string',
    formats: 'string',
    loading: 'string',
    tryExample: 'string',
  },
  errors: {
    unsupportedType: 'string',
    decodeFailed: 'string',
    workerFailed: 'string',
    noImageInClipboard: 'string',
    largeImage: 'string',
  },
  colours: {
    heading: 'string',
    intro: 'string',
    none: 'string',
    share: 'string',
    uses: 'string',
    replacement: 'string',
    keep: 'string',
    keepLabel: 'string',
    custom: 'string',
    preserved: 'string',
    neutralsHeading: 'string',
    suggested: 'string',
    automatic: 'string',
    override: 'string',
    resetOverrides: 'string',
  },
  controls: {
    heading: 'string',
    palette: 'string',
    paletteAuto: 'string',
    strategy: 'string',
    strategySimilar: 'string',
    strategyFrequency: 'string',
    strategyOrder: 'string',
    mode: 'string',
    modeAuto: 'string',
    modeCategorical: 'string',
    modeContinuous: 'string',
    modeDaltonize: 'string',
    modeSwapRg: 'string',
    colormap: 'string',
    greyStrict: 'string',
    severity: 'string',
  },
  grid: {
    heading: 'string',
    original: 'string',
    fixed: 'string',
    normal: 'string',
    protan: 'string',
    deutan: 'string',
    tritan: 'string',
    grey: 'string',
    enlarge: 'string',
    close: 'string',
    tritanNote: 'string',
    sliderLabel: 'string',
    compare: 'string',
    compareView: 'string',
  },
  report: {
    heading: 'string',
    original: 'string',
    fixed: 'string',
    pass: 'string',
    warn: 'string',
    fail: 'string',
    noProblems: 'string',
    pairMessage: 'string',
    nearlyIdentical: 'string',
    hardToTell: 'string',
    backgroundFail: 'string',
    backgroundWarn: 'string',
    contrastMessage: 'string',
    greyPair: 'string',
    colourName: 'string',
    listAnd: 'string',
    notesHeading: 'string',
    colormapTitle: 'string',
    colormapOk: 'string',
    colormapConfusable: 'string',
    colormapLightness: 'string',
    photoModeNote: 'string',
    greyHeading: 'string',
    greyAdvice: 'string',
    detected: 'string',
    kindCategorical: 'string',
    kindContinuous: 'string',
    kindPhotographic: 'string',
    kindMixed: 'string',
  },
  downloads: {
    heading: 'string',
    figure: 'string',
    contactSheet: 'string',
    report: 'string',
    snippets: 'string',
    copy: 'string',
    copied: 'string',
    lossyWarning: 'string',
  },
  notices: {
    paletteUpgraded: 'string',
    tooManyColours: 'string',
    lowContrastUsed: 'string',
    stillFails: 'string',
    embeddedImages: 'string',
    currentColor: 'string',
    figurePhotographic: 'string',
    figureMixed: 'string',
    unexplainedPixels: 'string',
    notRecoloured: 'string',
    colormapUnknown: 'string',
    colormapNotFound: 'string',
    colormapWeakMatch: 'string',
    colormapAlreadySafe: 'string',
    colormapDetected: 'string',
    colormapCyclic: 'string',
    daltonizeLimits: 'string',
    swapRgLimits: 'string',
    pdfRepaired: 'string',
    pdfShadings: 'string',
    pdfUnsupportedColours: 'string',
    pdfInlineImages: 'string',
    pdfImagesSkipped: 'string',
    pdfTextColours: 'string',
    pdfPerPage: 'string',
    pdfPhotosKept: 'string',
  },
  status: {
    analysing: 'string',
    fixing: 'string',
    ready: 'string',
  },
  views: {
    normal: 'string',
    protan: 'string',
    deutan: 'string',
    tritan: 'string',
    grey: 'string',
  },
  pdf: {
    pageOf: 'string',
    choosePage: 'string',
    prev: 'string',
    next: 'string',
    rendering: 'string',
    pageVerdict: 'string',
    pagesHeading: 'string',
    scopeDocument: 'string',
    scopePage: 'string',
    changed: 'string',
    noColours: 'string',
    colourScale: 'string',
    download: 'string',
    encrypted: 'string',
    failed: 'string',
    coloursIntro: 'string',
  },
  pageBack: 'string',
  footer: {
    text: 'string',
    links: 'links',
  },
} as const satisfies SchemaNode;

export type SiteContent = Infer<typeof siteSchema>;

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

/** Validate parsed JSON against a schema. Missing or mistyped keys are errors; extra keys are warnings. */
export function validateContent(value: unknown, schema: SchemaNode, path = ''): ValidationResult {
  const result: ValidationResult = { errors: [], warnings: [] };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    result.errors.push(`${path || '(root)'}: expected an object`);
    return result;
  }
  const obj = value as Record<string, unknown>;
  for (const [key, spec] of Object.entries(schema)) {
    const p = path ? `${path}.${key}` : key;
    const v = obj[key];
    if (v === undefined) {
      result.errors.push(`${p}: missing`);
    } else if (spec === 'string') {
      if (typeof v !== 'string') result.errors.push(`${p}: expected a string`);
      else if (v.trim() === '') result.errors.push(`${p}: is empty`);
    } else if (spec === 'links') {
      if (!Array.isArray(v)) result.errors.push(`${p}: expected a list of {label, href}`);
      else
        v.forEach((item, i) => {
          const ok =
            typeof item === 'object' &&
            item !== null &&
            typeof (item as Link).label === 'string' &&
            typeof (item as Link).href === 'string';
          if (!ok) result.errors.push(`${p}[${i}]: expected {"label": "...", "href": "..."}`);
        });
    } else {
      const sub = validateContent(v, spec, p);
      result.errors.push(...sub.errors);
      result.warnings.push(...sub.warnings);
    }
  }
  for (const key of Object.keys(obj)) {
    if (!(key in schema)) result.warnings.push(`${path ? `${path}.` : ''}${key}: not used by the site`);
  }
  return result;
}

/** Fill `{name}` placeholders in a content string. Unknown placeholders are left as-is. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}
