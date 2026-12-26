/**
 * Renders the website's background art: misty, forested ridges in black and white. Everything is
 * drawn from seeded noise, so the result is original, reproducible and free of licence questions.
 * It is strictly neutral grey so it cannot bias how visitors judge the colours in their figures.
 *
 *   npm run background   → apps/web/src/assets/ridges-{light,dark}.webp
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const W = 2400;
const H = 1500;
const outDir = fileURLToPath(new URL('../apps/web/src/assets/', import.meta.url));

/** Small seeded PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function hash(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** 2-D value noise in 0–1. */
function noise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(0, 1, x - xi);
  const v = smooth(0, 1, y - yi);
  return lerp(
    lerp(hash(xi, yi, seed), hash(xi + 1, yi, seed), u),
    lerp(hash(xi, yi + 1, seed), hash(xi + 1, yi + 1, seed), u),
    v,
  );
}

/** Fractal noise in roughly 0–1. */
function fbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * 2 ** o, y * 2 ** o, seed + o);
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

const img = new Float32Array(W * H);

// Sky: bright overcast with faint, stretched cloud.
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const cloud = fbm(x / 900, y / 260, 11, 5) - 0.5;
    img[y * W + x] = lerp(0.8, 0.95, smooth(0, H * 0.5, y)) + cloud * 0.16;
  }
}

interface Ridge {
  seed: number;
  /** Mean height of the crest, amplitude and horizontal scale, in pixels. */
  base: number;
  amp: number;
  scale: number;
  /** Tone of unfogged slope (0 black – 1 white), and how far below the crest mist takes over. */
  tone: number;
  mist: number;
  /** Rise towards the left (negative: right) edge, so the slopes interlock into a valley. */
  tilt: number;
  /** Tree height in pixels; 0 for bare, distant mountains. */
  tree: number;
}

const ridges: Ridge[] = [
  { seed: 21, base: 590, amp: 620, scale: 900, tone: 0.77, mist: 420, tilt: -60, tree: 0 },
  { seed: 35, base: 730, amp: 520, scale: 760, tone: 0.67, mist: 380, tilt: 150, tree: 0 },
  { seed: 47, base: 860, amp: 380, scale: 800, tone: 0.55, mist: 330, tilt: -260, tree: 15 },
  { seed: 58, base: 1010, amp: 340, scale: 820, tone: 0.42, mist: 320, tilt: 330, tree: 30 },
  { seed: 69, base: 1190, amp: 300, scale: 900, tone: 0.29, mist: 330, tilt: -360, tree: 60 },
  { seed: 83, base: 1420, amp: 240, scale: 1000, tone: 0.15, mist: 520, tilt: 300, tree: 125 },
];
const FOG = 0.91;

/** Mist density at a point `below` pixels under a ridge crest. */
function mistAt(r: Ridge, x: number, y: number, below: number): number {
  const wisps = fbm(x / 420, y / 130, r.seed + 500, 5) - 0.5;
  return smooth(0.1, 1, below / r.mist + wisps * 1.1) * 0.97;
}

function drawTree(
  fog: Float32Array,
  cx: number,
  foot: number,
  height: number,
  tone: number,
  rand: () => number,
) {
  const top = foot - height;
  const spread = height * (0.15 + rand() * 0.07);
  const tiers = 9 + rand() * 6;
  const lean = (rand() - 0.5) * height * 0.04;
  const seed = Math.floor(rand() * 1e6);
  for (let y = Math.max(0, Math.ceil(top)); y < Math.min(H, foot); y++) {
    const t = (y - top) / height;
    // Each tier of branches flares outwards, then tucks back in; left and right differ.
    const mid = cx + lean * (1 - t);
    const reach = spread * 1.6;
    for (let x = Math.max(0, Math.floor(mid - reach)); x <= Math.min(W - 1, mid + reach); x++) {
      const side = x < mid ? 0 : 1;
      const phase = t * tiers + side * 0.45 + noise(t * 7, side, seed) * 1.2;
      const flare = 0.5 + 0.5 * (phase - Math.floor(phase));
      const ragged = 0.6 + 0.75 * noise(t * tiers * 2.3, side * 9, seed + 3);
      const half = Math.max(0.55, spread * t ** 0.85 * flare * ragged);
      const dist = Math.abs(x - mid);
      let cover = clamp(half - dist + 0.5);
      if (cover <= 0) continue;
      // Needles: gaps towards the branch tips, deeper shadow by the trunk.
      const needle = noise(x / 2.1, y / 1.6, seed + 7);
      cover *= clamp(1.35 - (dist / half) * needle * 1.1);
      // Sky light catches the crown and the outer branches; the skirt falls into shadow.
      const lit = (needle - 0.5) * 0.1 + (dist / half) * 0.05 + (0.45 - t) * 0.13;
      const i = y * W + x;
      img[i] = lerp(img[i]!, lerp(Math.max(0, tone + lit), FOG, fog[i]!), cover);
    }
  }
}

for (const r of ridges) {
  const rand = rng(r.seed);
  const crest = new Float32Array(W);
  const fog = new Float32Array(W * H);
  for (let x = 0; x < W; x++) {
    // Ridged noise gives peaks and saddles rather than round hills.
    const n = fbm(x / r.scale, 3.7, r.seed, r.tree ? 5 : 8);
    const peak = 1 - Math.abs(2 * n - 1);
    crest[x] = r.base - r.amp * (0.5 * n + 0.7 * peak - 0.75) - r.tilt * (0.5 - x / W) * 1.6;
  }
  for (let x = 0; x < W; x++) {
    // Trees stand above the crest, so the mist field starts a tree's height higher.
    for (let y = Math.max(0, Math.floor(crest[x]! - r.tree * 1.5)); y < H; y++) {
      const below = y - crest[x]!;
      const i = y * W + x;
      fog[i] = mistAt(r, x, y, below);
      if (below < -1) continue;
      // Relief: light a noise heightfield from the upper left.
      const relief = (dx: number) => fbm((x + dx + below * 0.35) / 150, (y + dx) / 210, r.seed + 90, 6);
      const tone = r.tone + (relief(7) - relief(-7)) * (r.tree ? 0.15 : 0.55);
      img[i] = lerp(img[i]!, lerp(tone, FOG, fog[i]!), clamp(below + 0.5));
    }
  }
  if (!r.tree) continue;
  // Forest: trees over the whole slope, drawn from the crest down so nearer ones overlap.
  const trees: { x: number; below: number }[] = [];
  const count = Math.round((W * r.mist * 1.1) / (r.tree * r.tree * 0.07));
  for (let k = 0; k < count; k++) {
    const x = rand() * W;
    const clearing = noise(x / (r.tree * 7), 1, r.seed + 40);
    if (rand() > 0.35 + clearing) continue;
    trees.push({ x, below: rand() ** 1.15 * r.mist * 1.1 });
  }
  for (let x = 0; x < W; x += r.tree * (0.1 + rand() * 0.3)) trees.push({ x, below: rand() * 4 });
  trees.sort((a, b) => a.below - b.below);
  for (const t of trees) {
    const foot = crest[Math.floor(t.x)]! + t.below + r.tree * 0.15;
    const height = r.tree * (0.5 + rand() ** 1.6 * 0.85);
    drawTree(fog, t.x, foot, height, r.tone + (rand() - 0.5) * 0.09, rand);
  }
}

/** Tone-map the scene to [black, white] with a little film grain, and save it. */
async function save(name: string, black: number, white: number, gamma: number) {
  const out = Buffer.alloc(W * H);
  const grain = rng(7);
  for (let i = 0; i < out.length; i++) {
    const g = (grain() + grain() - 1) * 0.012;
    out[i] = Math.round(255 * clamp(lerp(black, white, clamp(img[i]!) ** gamma) + g));
  }
  const info = await sharp(out, { raw: { width: W, height: H, channels: 1 } })
    .webp({ quality: 84, effort: 6 })
    .toFile(outDir + name);
  console.log(`${name}: ${Math.round(info.size / 1024)} kB`);
}

mkdirSync(outDir, { recursive: true });
await save('ridges-light.webp', 0.12, 1, 0.9);
await save('ridges-dark.webp', 0.025, 0.36, 1.5);
