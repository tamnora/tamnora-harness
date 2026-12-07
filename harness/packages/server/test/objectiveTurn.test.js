import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../core/src/index.js';
import {
  objectiveForSession,
  objectiveReply,
  objectiveView,
  saveObjectiveReport,
} from '../src/lib/objectiveTurn.js';

const OBJETIVO = {
  goal: 'que los tests pasen',
  criteria: [{ label: 'tests', run: 'pnpm test', expect: { exitCode: 0 } }],
};

test('objectiveForSession solo devuelve el objetivo en modo autonomo', () => {
  const sesion = (mode, objective) => ({ meta: { mode, objective } });

  assert.ok(objectiveForSession(sesion('autonomo', OBJETIVO)), 'en Autonomo corre');
  // Fuera de Autonomo se ignora: volver a Build no arrastra una verificacion
  // invisible.
  assert.equal(objectiveForSession(sesion('agent', OBJETIVO)), null);
  assert.equal(objectiveForSession(sesion('plan', OBJETIVO)), null);
  // Sin objetivo guardado no hay nada que verificar.
  assert.equal(objectiveForSession(sesion('autonomo', null)), null);
  // Un objetivo invalido no rompe: se descarta.
  assert.equal(objectiveForSession(sesion('autonomo', { goal: '', criteria: [] })), null);
  assert.equal(objectiveForSession(null), null);
});

test('objectiveForSession acepta el modo efectivo del turno', () => {
  const sesion = { meta: { mode: 'agent', objective: OBJETIVO } };
  // El modo que manda es el del turno, no el guardado en la sesion.
  assert.ok(objectiveForSession(sesion, 'autonomo'));
  assert.equal(objectiveForSession({ meta: { mode: 'autonomo', objective: OBJETIVO } }, 'agent'), null);
});

test('objectiveView resume el resultado y objectiveReply lo pega a la respuesta', () => {
  const outcome = { attempts: 2, stopReason: 'objective_met', results: [{ id: 'c1', ok: true }], report: 'INFORME' };

  const view = objectiveView(OBJETIVO, outcome);
  assert.equal(view.goal, 'que los tests pasen');
  assert.equal(view.attempts, 2);
  assert.equal(view.met, true);
  assert.equal(view.results.length, 1);

  // Rendirse no es cumplir.
  assert.equal(objectiveView(OBJETIVO, { ...outcome, stopReason: 'gave_up' }).met, false);
  // Sin objetivo o sin outcome no hay tarjeta.
  assert.equal(objectiveView(null, outcome), null);
  assert.equal(objectiveView(OBJETIVO, null), null);

  assert.equal(objectiveReply('listo', 'INFORME'), 'listo\n\nINFORME');
  assert.equal(objectiveReply('listo', ''), 'listo');
  assert.equal(objectiveReply('', 'INFORME'), 'INFORME');
});

test('saveObjectiveReport guarda el mensaje que la consola dibuja como tarjeta', () => {
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 'obj', provider: 'p', model: 'm' });
  const view = objectiveView(OBJETIVO, { attempts: 1, stopReason: 'objective_met', results: [] });

  saveObjectiveReport(store, sessionId, view, 'telegram');

  const [message] = store.getMessages(sessionId);
  assert.equal(message.role, 'assistant');
  assert.equal(message.name, 'objective');
  assert.equal(message.mode, 'objective');
  assert.equal(message.channel, 'telegram');
  assert.deepEqual(JSON.parse(message.content), view);

  // Sin view no guarda nada (canal sin objetivo).
  saveObjectiveReport(store, sessionId, null, 'telegram');
  assert.equal(store.getMessages(sessionId).length, 1);

  store.close();
});
