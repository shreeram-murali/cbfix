import { Command } from 'commander';
import { VERSION } from '@cbfix/core';
import { simulateCommand } from './commands/simulate.ts';
import { palettesCommand } from './commands/palettes.ts';

const program = new Command();

program
  .name('cbfix')
  .description('Check and fix scientific figures for colour-vision deficiency (protan, deutan, tritan).')
  .version(VERSION)
  .showHelpAfterError();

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

program.parseAsync().catch((err: unknown) => {
  console.error(`cbfix: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
