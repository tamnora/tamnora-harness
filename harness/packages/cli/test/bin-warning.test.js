import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/tamnora.mjs', import.meta.url));

// El bin filtra el ExperimentalWarning de node:sqlite, pero no debe duplicar el
// resto: sin quitar el impresor default de Node, cada warning salia dos veces.
// El probe difiere el warning para que salte con el handler del bin ya instalado.
test('el bin imprime cada warning una sola vez', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-bin-'));
  const probe = path.join(dir, 'probe.cjs');
  await writeFile(probe, `setTimeout(() => process.emitWarning('aviso de prueba', 'CustomWarning'), 100);`);
  const res = spawnSync(process.execPath, ['--require', probe, BIN, '--help'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  const out = `${res.stdout}\n${res.stderr}`;
  const count = out.split('aviso de prueba').length - 1;
  assert.equal(count, 1, `se esperaba 1 impresion del warning, hubo ${count}`);
  assert.equal(res.status, 0);
});
