import { Command } from 'commander';
import { VERSION } from '@cbfix/core';

const program = new Command();
program
  .name('cbfix')
  .description('Check and fix scientific figures for colour-vision deficiency.')
  .version(VERSION);
program.parse();
