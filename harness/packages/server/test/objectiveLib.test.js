import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createObjectiveVerifier,
  createAttemptFiles,
  objectiveBackoff,
  readObjective,
} from '../src/lib/objectives.js';
import { fraseFin } from '../src/lib/announcer.js';

test('createAttemptFiles junta solo las escrituras, sin repetir', () => {
  const tracker = createAttemptFiles();
  assert.deepEqual(tracker.files(), []);
  // Lo que no escribe no cuenta.
  assert.equal(tracker.lifecycle({ type: 'tool.before', name: 'read', args: { path: 'a.js' } }), undefined);
  assert.equal(tracker.lifecycle({ type: 'tool.after', name: 'write', args: { path: 'a.js' } }), undefined);
  tracker.lifecycle({ type: 'tool.before', name: 'write', args: { path: 'src/a.js' } });
  tracker.lifecycle({ type: 'tool.before', name: 'edit', args: { path: 'src/b.js' } });
  tracker.lifecycle({ type: 'tool.before', name: 'write', args: { path: 'src/a.js' } });
  tracker.lifecycle({ type: 'tool.before', name: 'write', args: {} });
  assert.deepEqual(tracker.files(), ['src/a.js', 'src/b.js']);
});

test('objectiveBackoff lee los backoffs de la config y deja los defaults si no estan', () => {
  assert.deepEqual(objectiveBackoff({ objective: { attemptBackoffMs: [0, 0], verifyBackoffMs: [0] } }), {
    attemptBackoffMs: [0, 0],
    verifyBackoffMs: [0],
  });
  // Sin la clave, `undefined` y `runObjective` usa los defaults del core.
  assert.deepEqual(objectiveBackoff({}), { attemptBackoffMs: undefined, verifyBackoffMs: undefined });
  assert.deepEqual(objectiveBackoff(undefined), { attemptBackoffMs: undefined, verifyBackoffMs: undefined });
  assert.deepEqual(objectiveBackoff({ objective: { attemptBackoffMs: 0 } }), {
    attemptBackoffMs: undefined,
    verifyBackoffMs: undefined,
  });
});

test('fraseFin dice el resultado del objetivo, no "Listo"', () => {
  assert.equal(fraseFin({ stopReason: 'objective_met' }), 'Objetivo cumplido y verificado.');
  assert.match(fraseFin({ stopReason: 'gave_up' }), /No logre cumplir el objetivo/);
  assert.match(fraseFin({ stopReason: 'end_turn', rounds: 1, toolCalls: 2 }), /Listo/);
});

test('los presupuestos del objetivo se normalizan y se declaran', () => {
  const objective = readObjective({
    goal: 'g',
    maxAttempts: 4,
    maxTokens: 5000,
    maxDurationMs: 120000,
    criteria: [{ run: 'pnpm test' }],
  });
  assert.equal(objective.maxAttempts, 4);
  assert.equal(objective.maxTokens, 5000);
  assert.equal(objective.maxDurationMs, 120000);
  // Sin declararlos quedan en 0 = sin tope.
  const plain = readObjective({ goal: 'g', criteria: [{ run: 'pnpm test' }] });
  assert.equal(plain.maxTokens, 0);
  assert.equal(plain.maxDurationMs, 0);
});

test('el verificador no corre un criterio denegado ni reintenta el permiso', async () => {
  let calls = 0;
  const verify = createObjectiveVerifier({
    root: process.cwd(),
    approve: async () => {
      calls += 1;
      return false;
    },
    permissions: { bash: 'ask' },
  });
  const criterion = { id: 'a', label: 'a', kind: 'run', run: 'node -e "process.exit(0)"', expect: { exitCode: 0 }, timeoutMs: 5000 };
  const denied = await verify({ criteria: [criterion] });
  assert.match(denied[0].error, /permiso denegado/);
  assert.equal(denied[0].retryable, false);
  // El "no" se recuerda: no se vuelve a preguntar en el intento siguiente.
  await verify({ criteria: [criterion] });
  assert.equal(calls, 1);
});
