import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';

const json = { 'Content-Type': 'application/json' };

/**
 * Backoff en cero, con la misma cantidad de reintentos que los defaults
 * (`[0, 5000]` / `[2000, 5000]`): sin esto los dos tests se llevaban 70 s
 * esperando entre intentos y reintentos de verificacion.
 */
const FRENOS = {
  permissions: { write: 'allow', bash: 'allow' },
  objective: { attemptBackoffMs: [0, 0], verifyBackoffMs: [0, 0] },
};

function parseEvents(text) {
  const events = [];
  for (const frame of text.split('\n\n')) {
    const type = frame.match(/^event: (.+)$/m)?.[1];
    const data = frame.match(/^data: (.+)$/m)?.[1];
    if (type) events.push({ type, data: data ? JSON.parse(data) : null });
  }
  return events;
}

/**
 * El agente escribe un archivo distinto en cada intento y el criterio siempre falla.
 * Sin los archivos en la huella, el loop cortaría por no-progreso al tercer intento;
 * con ellos, cada intento es progreso y se agotan los intentos pedidos.
 */
test('la huella de no-progreso mira los archivos que tocó cada intento', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-files-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(FRENOS));
  let attempt = 0;
  const provider = {
    id: 'files',
    async streamChat(_config, { messages }) {
      // Ya escribió en este intento: responde sin tools para que se verifique.
      if (messages.some((m) => m.role === 'tool')) return { content: 'listo', reasoning: '', toolCalls: [] };
      attempt += 1;
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: `w${attempt}`,
            type: 'function',
            function: { name: 'write', arguments: JSON.stringify({ path: `intento-${attempt}.txt`, content: 'x' }) },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const created = await (
      await fetch(`${base}/api/sessions`, { method: 'POST', headers: json, body: JSON.stringify({ title: 't', model: 'm', cwd }) })
    ).json();
    const text = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        sessionId: created.session.id,
        model: 'm',
        mode: 'autonomo',
        input: 'dale',
        objective: {
          goal: 'nunca se cumple',
          maxAttempts: 3,
          criteria: [{ run: 'node -e "process.exit(1)"' }],
        },
      }),
    }).then((r) => r.text());

    const done = parseEvents(text).find((e) => e.type === 'done');
    assert.equal(done.data.stopReason, 'gave_up');
    assert.equal(done.data.reason, 'attempts', 'progresó tocando archivos distintos: agota los intentos');
    assert.equal(done.data.objective.attempts, 3);
    assert.equal(done.data.needsHuman, true, 'rendirse es una decisión del usuario');
  } finally {
    await instance.close();
  }
});

test('sin progreso real corta antes y ofrece decidir', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-stuck-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(FRENOS));
  const provider = {
    id: 'stuck',
    async streamChat() {
      return { content: 'creo que está', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const created = await (
      await fetch(`${base}/api/sessions`, { method: 'POST', headers: json, body: JSON.stringify({ title: 't', model: 'm', cwd }) })
    ).json();
    const text = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        sessionId: created.session.id,
        model: 'm',
        mode: 'autonomo',
        input: 'dale',
        objective: { goal: 'imposible', maxAttempts: 6, criteria: [{ run: 'node -e "process.exit(1)"' }] },
      }),
    }).then((r) => r.text());

    const done = parseEvents(text).find((e) => e.type === 'done');
    assert.equal(done.data.reason, 'no_progress');
    assert.equal(done.data.objective.attempts, 3, 'no gasta los seis intentos');
    assert.equal(done.data.needsHuman, true);
  } finally {
    await instance.close();
  }
});
