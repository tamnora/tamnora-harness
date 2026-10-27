#!/usr/bin/env node
// node:sqlite sigue siendo "experimental" en Node 22, que avisa aunque ande. El
// aviso no le aporta nada al usuario, asi que se filtra aca (lo que no sea un
// warning de Node se imprime igual).
process.on('warning', (warning) => {
  if (warning.name !== 'ExperimentalWarning') console.warn(warning.stack ?? warning);
});
const { serveCommand } = await import('../src/cli.js');

serveCommand(process.argv.slice(2))
  .then((code) => {
    process.exitCode = typeof code === 'number' ? code : 0;
  })
  .catch((err) => {
    console.error(err?.stack ?? String(err));
    process.exitCode = 1;
  });
