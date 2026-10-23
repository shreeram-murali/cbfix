/**
 * Accessibility audit of the built site with axe-core (WCAG 2.1 A/AA rules), run in the local
 * Chrome via puppeteer-core. Checks the tool (after loading the example figure) in light and dark
 * themes, every content page, and a phone-width layout (no horizontal scroll).
 *
 *   npm run build -w @cbfix/web && npm run a11y
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Page } from 'puppeteer-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CHROME =
  process.env.CHROME_PATH ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync);
if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH');

const PORT = 4180;
const BASE = `http://localhost:${PORT}/colorblind-cnv/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: resolve(root, 'apps/web'),
  stdio: 'pipe',
});
await new Promise<void>((res, rej) => {
  const timer = setTimeout(() => rej(new Error('vite preview did not start')), 20000);
  server.stdout.on('data', (d: Buffer) => {
    if (d.toString().includes(String(PORT))) {
      clearTimeout(timer);
      res();
    }
  });
});

interface AxeViolation {
  id: string;
  impact: string;
  help: string;
  nodes: { target: string[] }[];
}

async function audit(page: Page, name: string): Promise<number> {
  await page.evaluate(axeSource);
  const violations = (await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: { run: (ctx: Document, opts: object) => Promise<{ violations: unknown[] }> };
      }
    ).axe;
    const r = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return r.violations;
  })) as AxeViolation[];
  console.log(`${violations.length ? 'FAIL' : 'OK  '} ${name}: ${violations.length} violation(s)`);
  for (const v of violations) {
    console.log(`     [${v.impact}] ${v.id}: ${v.help}`);
    for (const n of v.nodes.slice(0, 3)) console.log(`        ${n.target.join(' ')}`);
  }
  return violations.length;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: process.env.CI ? ['--no-sandbox'] : [],
});
let total = 0;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  total += await audit(page, 'tool (empty)');
  // Load the example figure through the UI.
  const buttons = await page.$$('.dropzone button');
  await buttons[buttons.length - 1]!.click();
  await page.waitForFunction(() => /Done/.test(document.querySelector('.status')?.textContent ?? ''), {
    timeout: 60000,
  });
  for (const theme of ['light', 'dark'] as const) {
    await page.select('#theme-select', theme);
    total += await audit(page, `tool with results (${theme})`);
  }
  // The PDF view (page navigation, per-page reports).
  const fileInput = await page.$('input[type=file]');
  await page.evaluate(() => (document.querySelector('.status')!.textContent = ''));
  await fileInput!.uploadFile(resolve(root, 'fixtures/pdf/paper.pdf'));
  await page.waitForFunction(() => /Done/.test(document.querySelector('.status')?.textContent ?? ''), {
    timeout: 60000,
  });
  total += await audit(page, 'tool with a PDF (dark)');

  // Keyboard: Tab from the top reaches the skip link first.
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => document.activeElement?.className);
  console.log(`${first === 'skip-link' ? 'OK  ' : 'FAIL'} first Tab stop: ${first}`);
  if (first !== 'skip-link') total++;

  const slugs = await page.$$eval('nav a', (as) =>
    as.map((a) => a.getAttribute('href')).filter((h) => h !== '#/'),
  );
  for (const slug of slugs) {
    await page.goto(`${BASE}${slug}`, { waitUntil: 'networkidle0' });
    total += await audit(page, `page ${slug}`);
  }

  // Phone width: no horizontal page scroll.
  const phone = await browser.newPage();
  await phone.setViewport({ width: 375, height: 800, deviceScaleFactor: 2 });
  await phone.goto(BASE, { waitUntil: 'networkidle0' });
  const pb = await phone.$$('.dropzone button');
  await pb[pb.length - 1]!.click();
  await phone.waitForFunction(() => /Done/.test(document.querySelector('.status')?.textContent ?? ''), {
    timeout: 60000,
  });
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(`${overflow <= 0 ? 'OK  ' : 'FAIL'} phone layout: horizontal overflow ${overflow}px`);
  if (overflow > 0) total++;
  await phone.screenshot({ path: resolve(root, 'fixtures/out/web-phone.png'), fullPage: true });
} finally {
  await browser.close();
  server.kill();
}
process.exitCode = total ? 1 : 0;
