/**
 * Browser smoke test for the web app, using the locally installed Google Chrome via puppeteer-core
 * (no browser download). Builds nothing: run `npm run build -w @cbfix/web` first.
 *
 *   npm run smoke:web [-- fixture1 fixture2 ...]
 *
 * For each fixture it loads the page, uploads the file, waits for results, saves a full-page
 * screenshot to fixtures/out/web-<name>.png, and fails on console errors or on any request to
 * another origin (the site must make no external requests).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const CHROME =
  process.env.CHROME_PATH ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync);
if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH');

const fixtures = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['fixtures/svg/line-matplotlib.svg', 'fixtures/png/bar-matplotlib-300dpi.png'];
const PORT = 4179;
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

const downloadDir = resolve(root, 'fixtures/out/web-downloads');
rmSync(downloadDir, { recursive: true, force: true });
mkdirSync(downloadDir, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] });
let failures = 0;
mkdirSync(resolve(root, 'fixtures/out'), { recursive: true });

try {
  for (const fixture of fixtures) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1400, height: 1000 });
    const errors: string[] = [];
    const external: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (r) => {
      const url = r.url();
      if (
        !url.startsWith(`http://localhost:${PORT}`) &&
        !url.startsWith('blob:') &&
        !url.startsWith('data:')
      ) {
        external.push(url);
      }
    });
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    const input = await page.waitForSelector('input[type=file]');
    await input!.uploadFile(resolve(root, fixture));
    await page.waitForFunction(
      () => document.querySelector('.status')?.textContent?.match(/Done|wrong|Couldn|Sorry/),
      {
        timeout: 60000,
      },
    );
    let statusText = await page.$eval('.status', (el) => el.textContent);

    // Interact: override the first detected colour with the last palette option, wait for the re-fix.
    const select = await page.$('.colour-row select');
    if (select && /Done/.test(statusText ?? '')) {
      const value = await select.evaluate((el) => {
        const opts = [...(el as HTMLSelectElement).options].filter((o) => o.value.startsWith('#'));
        return opts[opts.length - 1]!.value;
      });
      await page.evaluate(() => (document.querySelector('.status')!.textContent = ''));
      await select.select(value);
      await page.waitForFunction(
        () => /Done|wrong/.test(document.querySelector('.status')?.textContent ?? ''),
        {
          timeout: 60000,
        },
      );
      const shown = await page.$eval('.colour-row .meta code', (el) => el.textContent);
      if (!shown?.endsWith(value)) errors.push(`override not applied: expected → ${value}, got "${shown}"`);
      statusText = await page.$eval('.status', (el) => el.textContent);
    }

    // Download the fixed figure.
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
    const before = new Set(readdirSync(downloadDir));
    await page.click('.downloads button');
    const start = Date.now();
    let downloaded: string | undefined;
    while (Date.now() - start < 30000 && !downloaded) {
      await new Promise((r) => setTimeout(r, 200));
      downloaded = readdirSync(downloadDir).find((f) => !before.has(f) && !f.endsWith('.crdownload'));
    }
    if (!downloaded) errors.push('download did not complete');
    else
      console.log(`     downloaded ${downloaded} (${statSync(resolve(downloadDir, downloaded)).size} bytes)`);
    const shot = resolve(root, `fixtures/out/web-${basename(fixture).replace(/\.\w+$/, '')}.png`);
    await page.screenshot({ path: shot as `${string}.png`, fullPage: true });
    const ok = /Done/.test(statusText ?? '') && !errors.length && !external.length;
    if (!ok) failures++;
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${fixture}: status="${statusText}" → ${shot}`);
    for (const e of errors) console.log(`     console error: ${e}`);
    for (const u of external) console.log(`     EXTERNAL REQUEST: ${u}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.kill();
}
process.exitCode = failures ? 1 : 0;
