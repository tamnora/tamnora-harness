#!/usr/bin/env node
import { runCli } from '../src/cli.js';

runCli(process.argv.slice(2))
  .then((code) => {
    process.exitCode = typeof code === 'number' ? code : 0;
  })
  .catch((err) => {
    console.error(err?.stack ?? String(err));
    process.exitCode = 1;
  });
