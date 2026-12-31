import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffState, pollDelayMs, localState, summarizeArgs, humanSize } from '../public/reconcile.js';

const pane = (over = {}) => ({ working: false, attached: false, ...over });
const ask = (over = {}) => ({ askId: 'a1', sessionId: 's1', name: 'bash', args: {}, requestedAt: 1, ...over });

test('engancha una sesion abierta que esta trabajando sin stream propio', () => {
  const diff = diffState({ panes: [{ id: 's1', working: false, attached: false }], asks: [] }, {
    sessions: [{ id: 's1', running: true, awaiting: 0 }],
    permissions: [],
  });
  assert.deepEqual(diff.toAttach, ['s1']);
});

test('engancha aunque no haya run si hay un permiso pendiente', () => {
  // El permiso no se reconstruye desde los mensajes: vive en /api/state.
  const diff = diffState({ panes: [{ id: 's1', working: false, attached: false }], asks: [] }, {
    sessions: [{ id: 's1', running: false, awaiting: 1 }],
    permissions: [ask()],
  });
  assert.deepEqual(diff.toAttach, ['s1']);
});

test('desengancha una sesion que figuraba activa y ya no', () => {
  const diff = diffState({ panes: [{ id: 's1', working: true, attached: true }], asks: [] }, {
    sessions: [{ id: 's1', running: false, awaiting: 0 }],
    permissions: [],
  });
  assert.deepEqual(diff.toDetach, ['s1']);
});

test('no toca una sesion que ya esta enganchada', () => {
  const diff = diffState({ panes: [{ id: 's1', working: true, attached: true }], asks: [] }, {
    sessions: [{ id: 's1', running: true, awaiting: 0 }],
    permissions: [],
  });
  assert.deepEqual(diff.toAttach, []);
  assert.deepEqual(diff.toDetach, []);
});

test('detecta permisos nuevos y resueltos', () => {
  const diff = diffState({ panes: [], asks: ['a1', 'a2'] }, {
    sessions: [],
    permissions: [ask({ askId: 'a1' }), ask({ askId: 'a3' })],
  });
  assert.deepEqual(diff.newAsks.map((a) => a.askId), ['a3']);
  assert.deepEqual(diff.resolvedAsks, ['a2']);
});

test('un permiso repetido no vuelve a notificarse', () => {
  const state = { panes: [], asks: [] };
  const remote = { sessions: [], permissions: [ask()] };
  const first = diffState(state, remote);
  assert.equal(first.newAsks.length, 1);
  const second = diffState({ panes: [], asks: ['a1'] }, remote);
  assert.equal(second.newAsks.length, 0);
});

test('noPropone ninguna accion cuando nada cambio', () => {
  // Esto importa: un re-render por nada borra la tarjeta de permiso.
  const local = { panes: [{ id: 's1', working: true, attached: true }], asks: ['a1'] };
  const remote = { sessions: [{ id: 's1', running: true, awaiting: 1 }], permissions: [ask()] };
  const diff = diffState(local, remote);
  assert.deepEqual(diff.toAttach, []);
  assert.deepEqual(diff.toDetach, []);
  assert.deepEqual(diff.gone, []);
  assert.deepEqual(diff.newAsks, []);
  assert.deepEqual(diff.resolvedAsks, []);
});

test('avisa las sesiones que el server ya no conoce', () => {
  const diff = diffState({ panes: [{ id: 'borrada', working: false, attached: false }], asks: [] }, {
    sessions: [{ id: 's1', running: false, awaiting: 0 }],
    permissions: [],
  });
  assert.deepEqual(diff.gone, ['borrada']);
});

test('ignora las sesiones que el usuario no tiene abiertas', () => {
  const diff = diffState({ panes: [], asks: [] }, {
    sessions: [{ id: 's1', running: true, awaiting: 0 }],
    permissions: [],
  });
  assert.deepEqual(diff.toAttach, []);
  assert.deepEqual(diff.remoteActive, ['s1']);
});

test('la cadencia se apura cuando algo espera tu decision', () => {
  const idle = { sessions: [{ running: false, awaiting: 0 }], permissions: [] };
  const running = { sessions: [{ running: true, awaiting: 0 }], permissions: [] };
  const waiting = { sessions: [{ running: false, awaiting: 1 }], permissions: [ask()] };
  assert.equal(pollDelayMs(idle), 25000);
  assert.equal(pollDelayMs(running), 10000);
  assert.equal(pollDelayMs(waiting), 5000);
});

test('localState aplana los Map del cliente', () => {
  const flat = localState({ panes: new Map([['s1', pane({ working: true, attached: true })]]), asks: new Set(['a1']) });
  assert.deepEqual(flat, { panes: [{ id: 's1', working: true, attached: true }], asks: ['a1'] });
});

test('tolera un remoto vacio o corrupto sin romper', () => {
  const diff = diffState({ panes: [{ id: 's1', working: false, attached: false }], asks: [] }, {});
  assert.deepEqual(diff.toAttach, []);
  assert.deepEqual(diff.pending, []);
});

test('el resumen de un permiso muestra el comando, no el JSON', () => {
  const command = 'powershell -NoProfile -Command "Get-ChildItem -Recurse"';
  assert.equal(summarizeArgs('bash', { command }), command);
});

test('el resumen de write muestra ruta y tamano, no el archivo entero', () => {
  // Esto era medio archivo en pantalla con los \n escapados a la vista.
  const summary = summarizeArgs('write', { path: 'AGENTS.md', content: 'x'.repeat(1840) });
  assert.equal(summary, 'AGENTS.md · 1.8 kB');
  assert.ok(!summary.includes('\\n'));
  assert.ok(summary.length < 60);
});

test('el resumen de read y fetch_url muestra la ruta y la url', () => {
  assert.equal(summarizeArgs('read', { path: 'src/app.js' }), 'src/app.js');
  assert.equal(summarizeArgs('fetch_url', { url: 'https://x.dev/a' }), 'https://x.dev/a');
});

test('el resumen de task usa la descripcion', () => {
  assert.equal(summarizeArgs('task', { description: 'auditar el repo', prompt: 'busca TODOs' }), 'auditar el repo');
});

test('una tool desconocida cae a JSON en una sola linea', () => {
  const summary = summarizeArgs('git_diff', { path: 'a.js', staged: false, note: 'uno\ndos' });
  assert.ok(!summary.includes('\\n'), 'no debe mostrar saltos escapados');
  assert.match(summary, /git_diff|a\.js/);
});

test('sin argumentos el resumen queda vacio', () => {
  assert.equal(summarizeArgs('git_status', {}), '');
  assert.equal(summarizeArgs('git_status', null), '');
});

test('humanSize usa la unidad que corresponde', () => {
  assert.equal(humanSize('hola'), '4 B');
  assert.equal(humanSize('x'.repeat(2048)), '2.0 kB');
  assert.equal(humanSize('x'.repeat(3 * 1024 * 1024)), '3.0 MB');
});

test('el diff trae los trabajos en segundo plano para pintar la barra', () => {
  const jobs = [{ id: 'j1', sessionId: 's1', title: 'revisar', status: 'running' }];
  const diff = diffState(
    { panes: [{ id: 's1', working: false, attached: false }], asks: [] },
    { sessions: [{ id: 's1', running: false, awaiting: 0 }], permissions: [], jobs }
  );
  assert.deepEqual(diff.jobs, jobs);
  // Un server viejo (sin `jobs`) no rompe la consola.
  const viejo = diffState(
    { panes: [], asks: [] },
    { sessions: [], permissions: [] }
  );
  assert.deepEqual(viejo.jobs, []);
});