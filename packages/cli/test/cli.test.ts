import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tsx = join(root, 'node_modules/.bin/tsx');
const cli = join(root, 'packages/cli/src/index.ts');
const fixture = (p: string) => join(root, 'fixtures', p);

function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(tsx, [cli, ...args], { env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => {
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
}

describe('cbfix CLI (end to end)', () => {
  it('check exits 1 on a failing figure and prints the problem', async () => {
    const r = await run(['check', fixture('svg/line-matplotlib.svg')]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('FAIL');
    expect(r.stdout).toContain('nearly identical for deuteranopes');
  });

  it('check --json prints a parseable report', async () => {
    const r = await run(['check', '--json', fixture('png/bar-matplotlib-72dpi.png')]);
    const json = JSON.parse(r.stdout);
    expect(json.verdict).toBe('fail');
    expect(json.report.colors).toHaveLength(5);
  });

  it('fix writes a passing SVG and a JSON report; the output then passes check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cbfix-cli-'));
    const report = join(dir, 'r.json');
    const r = await run(['fix', fixture('svg/bar-matplotlib.svg'), '--outdir', dir, '--report', report]);
    expect(r.code).toBe(0);
    const out = join(dir, 'bar-matplotlib_cbsafe.svg');
    expect(existsSync(out)).toBe(true);
    expect(JSON.parse(readFileSync(report, 'utf8')).after.verdict).toBe('pass');
    expect((await run(['check', out])).code).toBe(0);
  });

  it('fix on PNG keeps size and DPI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cbfix-cli-'));
    const r = await run(['fix', fixture('png/line-matplotlib-300dpi.png'), '--outdir', dir]);
    expect(r.code).toBe(0);
    const md = await sharp(join(dir, 'line-matplotlib-300dpi_cbsafe.png')).metadata();
    expect([md.width, md.height, md.density, md.hasAlpha]).toEqual([1920, 1440, 300, false]);
  });

  it('refuses to overwrite the input without --in-place', async () => {
    const r = await run(['fix', fixture('svg/line-svglite.svg'), '-o', fixture('svg/line-svglite.svg')]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('refusing to overwrite');
  });

  it('applies --map overrides', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cbfix-cli-'));
    const r = await run([
      'fix',
      fixture('svg/line-svglite.svg'),
      '--outdir',
      dir,
      '--map',
      '#1f77b4=#332288',
    ]);
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, 'line-svglite_cbsafe.svg'), 'utf8')).toContain("stroke='#332288'");
  });
});

describe('cbfix CLI with PDF', () => {
  it('check reports per page and exits 1; fix writes a passing PDF', async () => {
    const c = await run(['check', fixture('pdf/paper.pdf')]);
    expect(c.code).toBe(1);
    expect(c.stdout).toContain('Page 1: FAIL');
    const dir = mkdtempSync(join(tmpdir(), 'cbfix-cli-'));
    const f = await run(['fix', fixture('pdf/paper-objstm.pdf'), '--outdir', dir]);
    expect(f.code).toBe(0);
    expect(f.stdout).toContain('one mapping for the whole paper');
    expect(f.stdout).toContain('jet → viridis');
    const out = join(dir, 'paper-objstm_cbsafe.pdf');
    expect((await run(['check', out])).code).toBe(0);
    expect(readFileSync(out).subarray(0, 8).toString()).toBe('%PDF-1.5');
  });

  it('simulate explains that PDFs need the web app', async () => {
    const r = await run(['simulate', fixture('pdf/paper.pdf')]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('web app');
  });
});
