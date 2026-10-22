import { Command, Option } from 'commander';
import {
  VERSION,
  DEFAULT_THRESHOLDS,
  PALETTES,
  SNIPPET_LANGS,
  getPalette,
  snippet,
  type SnippetLang,
} from '@cbfix/core';
import { simulateCommand } from './commands/simulate.ts';
import { palettesCommand } from './commands/palettes.ts';
import { checkCommand } from './commands/check.ts';
import { fixCommand, collectMap } from './commands/fix.ts';

const program = new Command();

program
  .name('cbfix')
  .description('Check and fix scientific figures for colour-vision deficiency (protan, deutan, tritan).')
  .version(VERSION)
  .showHelpAfterError();

const greyOption = () =>
  new Option('--grey <mode>', 'greyscale: advisory (report only) or strict (can fail)')
    .choices(['advisory', 'strict'])
    .default('advisory');

program
  .command('check')
  .summary('report colours that become hard to tell apart')
  .description(
    'Why: find out whether colour-blind readers can tell your series apart.\n' +
      'Exits with code 1 if any figure fails, so you can use it in a Makefile, CI or a pre-commit hook.',
  )
  .argument('<inputs...>', 'figures (.svg, .png, .jpg, .tif, .webp); globs allowed')
  .option('--json', 'print the report as JSON')
  .option('--warn <deltaE>', 'ΔE00 below this is a warning', String(DEFAULT_THRESHOLDS.warn))
  .option('--fail <deltaE>', 'ΔE00 below this is a failure', String(DEFAULT_THRESHOLDS.fail))
  .option('--background <colour>', 'background colour, or "auto"', 'auto')
  .addOption(greyOption())
  .option('-s, --severity <0-1>', 'CVD severity used for checking', '1')
  .addHelpText(
    'after',
    '\nExamples:\n  $ cbfix check figure.svg\n  $ cbfix check figures/*.png --json > report.json\n  $ cbfix check fig.svg --grey strict      # also fail on greyscale problems',
  )
  .action(checkCommand);

program
  .command('fix')
  .summary('recolour a figure so it works for all common colour-vision deficiencies')
  .description(
    'Why: get a manuscript-ready figure that works for protan, deutan and tritan readers at once,\n' +
      'without re-running your plotting code. SVG is edited losslessly (only colour values change).',
  )
  .argument('<inputs...>', 'figures (.svg, .png, .jpg, .tif, .webp); globs allowed')
  .option('-o, --output <file>', 'output file (single input only)')
  .option('--outdir <dir>', 'write outputs to this folder (default: next to the input)')
  .option('--in-place', 'overwrite the input file')
  .option(
    '-p, --palette <id>',
    `palette: ${PALETTES.map((p) => p.id).join(', ')} (default: okabe-ito, or larger if needed)`,
  )
  .option(
    '--colormap <id>',
    'replacement for continuous colormaps (viridis, cividis, magma, inferno, sunset)',
  )
  .addOption(
    new Option('--mode <mode>', 'figure type')
      .choices(['auto', 'categorical', 'continuous', 'daltonize', 'swap-rg'])
      .default('auto'),
  )
  .option('--map <pairs>', 'force a replacement, e.g. "#1f77b4=#0072B2" (repeatable)', collectMap, [])
  .option('--preserve <colours>', 'comma-separated colours to keep unchanged (neutrals are always kept)')
  .addOption(
    new Option('--strategy <s>', 'how to match colours')
      .choices(['similar', 'frequency', 'order'])
      .default('similar'),
  )
  .option('--report <file>', 'write a JSON report (mapping, before/after check)')
  .option('--snippet <lang>', `print plotting code: ${SNIPPET_LANGS.map((l) => l.id).join(', ')}`)
  .option('--background <colour>', 'background colour, or "auto"', 'auto')
  .addOption(greyOption())
  .option('--warn <deltaE>', 'ΔE00 warning threshold for the re-check', String(DEFAULT_THRESHOLDS.warn))
  .option('--fail <deltaE>', 'ΔE00 failure threshold for the re-check', String(DEFAULT_THRESHOLDS.fail))
  .option('-s, --severity <0-1>', 'CVD severity used for checking', '1')
  .option('-f, --force', 'overwrite an existing output file')
  .addHelpText(
    'after',
    '\nExamples:\n  $ cbfix fix figure.svg                         # writes figure_cbsafe.svg\n' +
      '  $ cbfix fix fig.png --palette tol-bright --snippet matplotlib\n' +
      '  $ cbfix fix fig.svg --map "#1f77b4=#0072B2" --report fix.json\n' +
      '  $ cbfix fix figures/*.png --outdir fixed/',
  )
  .action(fixCommand);

program
  .command('simulate')
  .summary('show how a figure looks with colour-vision deficiency')
  .description(
    'Why: see your figure the way ~1 in 12 men see it, before a reviewer tells you.\n' +
      'Writes a simulated copy (or, with --type all, a contact sheet of every view).',
  )
  .argument('<input>', 'figure: .svg, .png, .jpg, .tif or .webp')
  .option('-t, --type <type>', 'protan | deutan | tritan | grey | all', 'all')
  .option('-s, --severity <0-1>', 'severity of the deficiency (1 = dichromacy)', '1')
  .option('-o, --output <file>', 'output file (default: <name>_<type>.<ext>)')
  .option('--density <dpi>', 'DPI used to rasterise SVG input', '150')
  .addHelpText(
    'after',
    '\nExamples:\n  $ cbfix simulate figure.png                 # contact sheet of all views\n  $ cbfix simulate figure.svg --type deutan -o deutan.png',
  )
  .action(simulateCommand);

program
  .command('palettes')
  .summary('list the colour-blind-safe palettes and colormaps')
  .description('Why: pick a palette for your plotting code, or for `cbfix fix --palette`.')
  .option('--json', 'print as JSON')
  .action(palettesCommand);

program
  .command('snippet')
  .summary('print plotting code that uses a colour-blind-safe palette')
  .description('Why: fix the colours at the source, so every future figure is accessible.')
  .option('-p, --palette <id>', 'palette id', 'okabe-ito')
  .option('--colormap <id>', 'also set a continuous colormap (e.g. viridis)')
  .addOption(
    new Option('-l, --lang <lang>', 'language').choices(SNIPPET_LANGS.map((l) => l.id)).default('matplotlib'),
  )
  .addHelpText(
    'after',
    '\nExamples:\n  $ cbfix snippet --lang ggplot2\n  $ cbfix snippet --palette tol-muted --lang matlab',
  )
  .action((opts: { palette: string; lang: SnippetLang; colormap?: string }) => {
    const p = getPalette(opts.palette);
    process.stdout.write(
      snippet(opts.lang, { colors: [...p.colors], paletteName: p.name, colormap: opts.colormap }),
    );
  });

program.parseAsync().catch((err: unknown) => {
  console.error(`cbfix: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
