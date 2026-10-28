import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProcManager } from '../src/lib/procs.js';

async function workspace() {
  return mkdtemp(path.join(tmpdir(), 'tamnora-procs-'));
}

test('procs rechaza binarios fuera de la allowlist y args invalidos', async () => {
  const cwd = await workspace();
  const procs = createProcManager({ allow: ['node'] });
  assert.throws(() => procs.start({ cwd, command: 'calc' }), /no permitido/);
  assert.throws(() => procs.start({ cwd, command: 'node', args: 'x' }), /lista de strings/);
  assert.throws(() => procs.start({ cwd, command: 'node', args: ['a\0b'] }), /Argumento inválido/);
  assert.throws(
    () => procs.start({ cwd, command: 'node', args: Array.from({ length: 33 }, () => 'x') }),
    /Demasiados argumentos/
  );
});

test('en Windows los args no admiten metacaracteres del shell', { skip: process.platform !== 'win32' }, async () => {
  const cwd = await workspace();
  const procs = createProcManager({ allow: ['npm', 'node'] });
  for (const arg of ['x & calc', 'x | calc', 'x > out.txt', 'x %PATH%', 'x^y', 'x"y']) {
    assert.throws(() => procs.start({ cwd, command: 'npm', args: ['run', arg] }), /Argumento no permitido/);
  }
});

test('un comando bare con args no dispara el warning DEP0190 de Node', { skip: process.platform !== 'win32' }, async () => {
  const cwd = await workspace();
  const procs = createProcManager({ allow: ['node'] });
  const warnings = [];
  const onWarn = (warning) => warnings.push(warning);
  process.on('warning', onWarn);
  let proc;
  try {
    proc = procs.start({ cwd, command: 'node', args: ['-e', 'process.exit(0)'] });
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    process.removeListener('warning', onWarn);
    if (proc) procs.stop(proc.id);
  }
  assert.deepEqual(warnings.filter((w) => w.code === 'DEP0190'), []);
});

test('procs arranca y detiene un proceso permitido', async () => {
  const cwd = await workspace();
  const procs = createProcManager({ allow: ['node'] });
  const proc = procs.start({ cwd, command: process.execPath, args: ['-e', 'setTimeout(() => {}, 5000)'] });
  try {
    assert.ok(proc.id);
    assert.equal(proc.running, true);
    assert.equal(procs.list().length, 1);
  } finally {
    assert.equal(procs.stop(proc.id), true);
  }
});
