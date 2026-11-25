import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProcManager } from '../src/lib/procs.js';
import { killPort, probeLocalPort } from '../../core/src/procs/kill.js';

async function workspace() {
  return mkdtemp(path.join(tmpdir(), 'tamnora-procs-'));
}

/** Espera a que `fn` devuelva true (hasta ~8 s). */
async function waitFor(fn, timeoutMs = 8000) {
  const hasta = Date.now() + timeoutMs;
  while (Date.now() < hasta) {
    if (await fn()) return true;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

const waitForPort = (port) => waitFor(async () => (await probeLocalPort(port)).listening);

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
    if (proc) await procs.stop(proc.id);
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
    assert.equal((await procs.stop(proc.id)).ok, true);
  }
});

test('no deja arrancar dos veces el mismo puerto ni el mismo comando', async () => {
  const cwd = await workspace();
  const procs = createProcManager({ allow: ['node'] });
  const args = ['-e', 'setTimeout(() => {}, 5000)'];
  const first = procs.start({ cwd, command: process.execPath, args, port: 49771 });
  try {
    assert.throws(
      () => procs.start({ cwd, command: process.execPath, args, port: 49771 }),
      /Ya hay un proceso corriendo en el puerto 49771/
    );
    // Otro comando en el mismo puerto tampoco: el puerto es el recurso escaso.
    assert.throws(
      () => procs.start({ cwd, command: process.execPath, args: ['-e', 'setTimeout(() => {}, 9000)'], port: 49771 }),
      /Ya hay un proceso corriendo en el puerto 49771/
    );
    // Sin puerto declarado, el duplicado exacto se rechaza igual.
    const single = procs.start({ cwd, command: process.execPath, args: ['-e', 'setTimeout(() => {}, 4000)'] });
    assert.throws(
      () => procs.start({ cwd, command: process.execPath, args: ['-e', 'setTimeout(() => {}, 4000)'] }),
      /ya está corriendo/
    );
    await procs.stop(single.id);

    // Al detenerlo, el puerto vuelve a estar libre para arrancar de nuevo.
    await procs.stop(first.id);
    const again = procs.start({ cwd, command: process.execPath, args, port: 49771 });
    await procs.stop(again.id);
  } finally {
    await procs.stop(first.id);
    procs.close();
  }
});

test('remove saca de la lista solo los procesos detenidos', async () => {
  const cwd = await workspace();
  const procs = createProcManager({ allow: ['node'] });
  const proc = procs.start({ cwd, command: process.execPath, args: ['-e', 'setTimeout(() => {}, 5000)'] });
  try {
    assert.throws(() => procs.remove(proc.id), /sigue corriendo/);
    await procs.stop(proc.id);
    assert.equal(procs.remove(proc.id), true);
    assert.deepEqual(procs.list(), []);
    assert.equal(procs.remove(proc.id), false, 'quitar dos veces no rompe');
  } finally {
    procs.close();
  }
});

test('detener libera el puerto aunque el dev server lo abra desde un nieto desacoplado', async () => {
  const cwd = await workspace();
  // Reproduce npm start -> watcher -> hijo `detached` (nodemon/tsx watch): el
  // nieto real no cuelga del arbol del padre, asi que matar el arbol no alcanza.
  await writeFile(
    path.join(cwd, 'server.js'),
    [
      "const port = Number(process.argv[2]);",
      "require('node:http').createServer(function (q, r) { r.end('ok'); }).listen(port, '127.0.0.1');",
      'setInterval(function(){}, 1000);',
    ].join('\n')
  );
  await writeFile(
    path.join(cwd, 'launch.js'),
    [
      "const { spawn } = require('node:child_process');",
      "const child = spawn(process.execPath, ['server.js', process.argv[2]], { detached: true, stdio: 'ignore' });",
      'child.unref();',
      'setInterval(function(){}, 1000);',
    ].join('\n')
  );

  const port = 49733;
  const procs = createProcManager({ allow: ['node'] });
  const proc = procs.start({ cwd, command: process.execPath, args: ['launch.js', String(port)], port });
  try {
    const abrio = await waitForPort(port);
    assert.equal(abrio, true, 'el nieto desacoplado tiene que estar escuchando');

    const result = await procs.stop(proc.id);
    assert.equal(result.ok, true);
    assert.equal(result.port, port);

    const libre = await waitFor(async () => !(await probeLocalPort(port)).listening);
    assert.equal(libre, true, 'el puerto tiene que quedar libre al detener');
  } finally {
    procs.close();
    await killPort(port).catch(() => null);
  }
});
