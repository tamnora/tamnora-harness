// Servidor estático: armado del comando por runtime y elección del puerto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUNTIME_LABELS,
  STATIC_PORT,
  STATIC_PORT_FALLBACK,
  resolveStaticPort,
  staticServerSpec,
} from '../src/lib/staticServer.js';

test('cada runtime arma su comando con la carpeta y el puerto', () => {
  const dir = '/tmp/site';
  const node = staticServerSpec('node', dir, 8123);
  assert.equal(node.command, process.execPath);
  assert.equal(node.args[1], dir);
  assert.equal(node.args[2], '8123');
  assert.equal(node.cwd, dir);
  assert.equal(node.port, 8123);

  assert.deepEqual(staticServerSpec('python', dir, 8123), {
    command: 'python',
    args: ['-m', 'http.server', '--bind', '127.0.0.1', '8123'],
    cwd: dir,
    port: 8123,
  });
  assert.deepEqual(staticServerSpec('python3', dir, 8123), {
    command: 'python3',
    args: ['-m', 'http.server', '--bind', '127.0.0.1', '8123'],
    cwd: dir,
    port: 8123,
  });
  assert.deepEqual(staticServerSpec('php', dir, 8123), {
    command: 'php',
    args: ['-S', '127.0.0.1:8123', '-t', '.'],
    cwd: dir,
    port: 8123,
  });
  assert.equal(RUNTIME_LABELS.php, 'PHP');
  assert.throws(() => staticServerSpec('ruby', dir, 8123), /Runtime no soportado/);
});

test('resolveStaticPort respeta el puerto pedido o cae a 8000 y 8080', async () => {
  assert.equal(await resolveStaticPort({ requested: 3022, probe: async () => ({ listening: false }) }), 3022);

  const libre8000 = async () => ({ listening: false });
  assert.equal(await resolveStaticPort({ requested: 0, probe: libre8000 }), STATIC_PORT);

  const ocupado = async (port) => ({ listening: port === STATIC_PORT });
  assert.equal(await resolveStaticPort({ requested: 0, probe: ocupado }), STATIC_PORT_FALLBACK);

  const todoOcupado = async () => ({ listening: true });
  await assert.rejects(resolveStaticPort({ requested: 0, probe: todoOcupado }), (error) => {
    assert.equal(error.status, 409);
    assert.match(error.message, /8000 y 8080/);
    return true;
  });

  // Si el probe falla no se puede saber: se asume libre y el arranque decide.
  const roto = async () => {
    throw new Error('sin red');
  };
  assert.equal(await resolveStaticPort({ requested: 0, probe: roto }), STATIC_PORT);
});
