import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';
import { createObjectiveVerifier, readObjective } from '../src/lib/objectives.js';
import { buildAttemptMessages, normalizeObjective } from '../../core/src/index.js';

const json = { 'Content-Type': 'application/json' };

/**
 * Config de los tests: permisos para correr los criterios y **backoff en cero**
 * (misma cantidad de reintentos que los defaults, sin las esperas de 2+5 s por
 * criterio que falla y 5 s entre intentos).
 */
const CONFIG_OBJETIVO = {
  permissions: { bash: 'allow' },
  objective: { attemptBackoffMs: [0, 0], verifyBackoffMs: [0, 0] },
};

test('buildAttemptMessages mete el objetivo y, del segundo intento, el informe', () => {
  const objective = normalizeObjective({ goal: 'g', criteria: [{ run: 'pnpm test' }] });
  const first = buildAttemptMessages(objective, { attempt: 1, report: '' });
  assert.equal(first.length, 1);
  assert.equal(first[0].role, 'system');
  assert.match(first[0].content, /## Objetivo: g/);

  const second = buildAttemptMessages(objective, { attempt: 2, report: 'Verificacion: 0/1\n- [falla] x — exit 1' });
  assert.equal(second.length, 2);
  assert.match(second[1].content, /Verificacion del intento anterior/);
  assert.match(second[1].content, /exit 1/);
  assert.equal(readObjective(null), null);
});

test('el verificador respeta allow / deny sin preguntar', async () => {
  const criterion = { id: 'a', label: 'a', kind: 'run', run: 'node -e "process.exit(0)"', expect: { exitCode: 0 }, timeoutMs: 5000 };
  let asked = 0;
  const approve = async () => {
    asked += 1;
    return true;
  };

  const allowed = createObjectiveVerifier({ root: process.cwd(), approve, permissions: { bash: 'allow' } });
  const ok = await allowed({ criteria: [criterion] });
  assert.equal(ok[0].exitCode, 0);
  assert.equal(asked, 0, 'con allow no se pregunta');

  const denied = createObjectiveVerifier({ root: process.cwd(), approve, permissions: { bash: 'deny' } });
  const no = await denied({ criteria: [criterion] });
  assert.match(no[0].error, /permiso denegado/);
  assert.equal(no[0].retryable, false);
  assert.equal(asked, 0, 'con deny no se pregunta');
});

test('el verificador pregunta una vez por comando cuando la politica es ask', async () => {
  const criterion = { id: 'a', label: 'a', kind: 'run', run: 'node -e "process.exit(0)"', expect: { exitCode: 0 }, timeoutMs: 5000 };
  let asked = 0;
  const approve = async () => {
    asked += 1;
    return true;
  };
  const verify = createObjectiveVerifier({ root: process.cwd(), approve, permissions: { bash: 'ask' } });
  await verify({ criteria: [criterion] });
  await verify({ criteria: [criterion] });
  assert.equal(asked, 1, 'la autorizacion se recuerda por comando');
});

/** Corre un turno con objetivo y devuelve los frames SSE parseados. */
async function chatWithObjective(base, body) {
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify(body),
  });
  const text = await response.text();
  const events = [];
  for (const frame of text.split('\n\n')) {
    const type = frame.match(/^event: (.+)$/m)?.[1];
    const data = frame.match(/^data: (.+)$/m)?.[1];
    if (!type) continue;
    events.push({ type, data: data ? JSON.parse(data) : null });
  }
  return events;
}

async function makeSession(base, cwd) {
  const created = await (
    await fetch(`${base}/api/sessions`, { method: 'POST', headers: json, body: JSON.stringify({ title: 't', model: 'm', cwd }) })
  ).json();
  return created.session.id;
}

test('el objetivo verifica y termina cuando el criterio se cumple', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(CONFIG_OBJETIVO));
  const provider = {
    id: 'obj',
    async streamChat() {
      return { content: 'quedo listo', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const sessionId = await makeSession(base, cwd);
    const events = await chatWithObjective(base, {
      sessionId,
      model: 'm',
      mode: 'autonomo',
      input: 'dejá los tests en verde',
      objective: {
        goal: 'los tests pasan',
        criteria: [{ id: 'tests', label: 'los tests pasan', run: 'node -e "process.exit(0)"' }],
      },
    });

    const verify = events.find((e) => e.type === 'verify');
    assert.ok(verify, 'emite el evento verify');
    assert.equal(verify.data.ok, true);
    assert.equal(verify.data.results[0].ok, true);

    const done = events.find((e) => e.type === 'done');
    assert.equal(done.data.stopReason, 'objective_met');
    assert.equal(done.data.objective.met, true);
    assert.equal(done.data.objective.attempts, 1, 'el criterio pasa en el primer intento');
    assert.match(done.data.content, /objetivo cumplido/);
    assert.equal(done.data.continuable, false);
  } finally {
    await instance.close();
  }
});

test('un criterio que falla hace fallar el objetivo y deja el informe', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-fail-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(CONFIG_OBJETIVO));
  const provider = {
    id: 'objfail',
    async streamChat() {
      return { content: 'creo que terminé', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const sessionId = await makeSession(base, cwd);
    const events = await chatWithObjective(base, {
      sessionId,
      model: 'm',
      mode: 'autonomo',
      input: 'arreglá el test',
      objective: { goal: 'el test pasa', maxAttempts: 1, criteria: [{ label: 'el test pasa', run: 'node -e "process.exit(1)"' }] },
    });

    const done = events.find((e) => e.type === 'done');
    assert.equal(done.data.stopReason, 'gave_up');
    assert.equal(done.data.objective.met, false);
    assert.equal(done.data.continuable, true);
    assert.match(done.data.content, /objetivo NO cumplido/);
    assert.match(done.data.content, /exit 1 \(esperaba 0\)/);
    // La prosa del modelo no tapa la verificacion.
    assert.match(done.data.content, /creo que terminé/);

    const objectiveEvents = events.filter((e) => e.type === 'objective');
    assert.ok(objectiveEvents.length >= 2, 'un evento objective por intento');
    assert.equal(objectiveEvents.filter((e) => e.data.phase === 'attempt').length, 1);
  } finally {
    await instance.close();
  }
});

test('el objetivo queda guardado en la sesion', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-meta-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(CONFIG_OBJETIVO));
  const provider = {
    id: 'objmeta',
    async streamChat() {
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const sessionId = await makeSession(base, cwd);
    await chatWithObjective(base, {
      sessionId,
      model: 'm',
      mode: 'autonomo',
      input: 'meta',
      objective: { goal: 'guarda el objetivo', maxAttempts: 1, criteria: [{ run: 'node -e "process.exit(1)"' }] },
    });
    const saved = instance.ctx.store.getSession(sessionId);
    assert.equal(saved.meta.objective.goal, 'guarda el objetivo');
    assert.equal(saved.meta.objective.criteria.length, 1);
  } finally {
    await instance.close();
  }
});

test('un objetivo invalido se rechaza con 400 en vez de ignorarse', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-400-'));
  const provider = { id: 'obj400', async streamChat() { return { content: 'ok', reasoning: '', toolCalls: [] }; } };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ model: 'm', cwd, input: 'hola', objective: { goal: 'sin criterios' } }),
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.match(body.error, /Objetivo inválido/);
  } finally {
    await instance.close();
  }
});

test('la sesion guarda y borra el objetivo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-session-'));
  const provider = { id: 'objsess', async streamChat() { return { content: 'ok', reasoning: '', toolCalls: [] }; } };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const put = (sessionId, body) =>
    fetch(`${base}/api/sessions/${sessionId}`, { method: 'PUT', headers: json, body: JSON.stringify(body) });
  try {
    const sessionId = await makeSession(base, cwd);
    const saved = await (await put(sessionId, { objective: { goal: 'g', criteria: [{ run: 'pnpm test' }] } })).json();
    assert.equal(saved.session.objective.goal, 'g');
    assert.equal(saved.session.objective.criteria[0].run, 'pnpm test');

    const cleared = await (await put(sessionId, { objective: null })).json();
    assert.equal(cleared.session.objective, null, 'objective: null lo borra');
  } finally {
    await instance.close();
  }
});

test('/api/modes lista el modo autonomo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-modes-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const body = await (await fetch(`${base}/api/modes`)).json();
    const ids = body.modes.map((m) => m.id);
    assert.ok(ids.includes('autonomo'), `modos: ${ids.join(', ')}`);
    assert.equal(body.modes.find((m) => m.id === 'autonomo').label, 'Autónomo');
  } finally {
    await instance.close();
  }
});

test('el objetivo solo corre en modo Autónomo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-mode-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(CONFIG_OBJETIVO));
  const provider = {
    id: 'objmode',
    async streamChat() {
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const sessionId = await makeSession(base, cwd);
    const objective = { goal: 'g', maxAttempts: 1, criteria: [{ run: 'node -e "process.exit(0)"' }] };

    // Pedirlo explícito en Build es una contradicción: se rechaza.
    const rejected = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ sessionId, model: 'm', input: 'hola', mode: 'agent', objective }),
    });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /modo Autónomo/);

    // Guardado en la sesión, en Build se ignora: el turno corre sin verificar.
    const put = await fetch(`${base}/api/sessions/${sessionId}`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ objective }),
    });
    assert.equal(put.status, 200);
    const plain = await chatWithObjective(base, { sessionId, model: 'm', input: 'sin verificar', mode: 'agent' });
    const done = plain.find((e) => e.type === 'done');
    assert.equal(done.data.objective, undefined);
    assert.equal(done.data.stopReason, 'end_turn');
    assert.equal(plain.filter((e) => e.type === 'verify').length, 0);

    // En Autónomo sí.
    const verified = await chatWithObjective(base, { sessionId, model: 'm', input: 'verificá', mode: 'autonomo' });
    assert.equal(verified.find((e) => e.type === 'done').data.stopReason, 'objective_met');
  } finally {
    await instance.close();
  }
});

test('un objetivo inválido no borra el que ya estaba guardado', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-put-'));
  const { instance, base } = await startServer({ cwd });
  const put = (sessionId, body) =>
    fetch(`${base}/api/sessions/${sessionId}`, { method: 'PUT', headers: json, body: JSON.stringify(body) });
  try {
    const sessionId = await makeSession(base, cwd);
    const objective = { goal: 'los tests pasan', criteria: [{ run: 'pnpm test' }] };
    await put(sessionId, { objective });

    // Un typo en el objetivo es un 400: antes se guardaba como null y borraba el bueno.
    const invalid = await put(sessionId, { objective: { goal: 'sin criterios' } });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /Objetivo inválido/);

    const still = await (await fetch(`${base}/api/sessions/${sessionId}`)).json();
    assert.equal(still.session.objective.goal, 'los tests pasan', 'el objetivo bueno sobrevive al typo');

    // `null` sí lo borra, que es la forma de decir "esto ya no aplica".
    const cleared = await (await put(sessionId, { objective: null })).json();
    assert.equal(cleared.session.objective, null);
  } finally {
    await instance.close();
  }
});

test('la verificación queda guardada como mensaje y no viaja al modelo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-stored-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(CONFIG_OBJETIVO));
  let captured = [];
  const provider = {
    id: 'objstored',
    async streamChat(_config, opts) {
      captured = opts.messages ?? [];
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const sessionId = await makeSession(base, cwd);
    await chatWithObjective(base, {
      sessionId,
      model: 'm',
      mode: 'autonomo',
      input: 'verificá',
      objective: { goal: 'el health responde', maxAttempts: 1, criteria: [{ run: 'node -e "process.exit(0)"' }] },
    });

    // Queda en el historial, con su nombre: es lo que la consola dibuja al recargar.
    const detail = await (await fetch(`${base}/api/sessions/${sessionId}`)).json();
    const stored = detail.messages.find((m) => m.name === 'objective');
    assert.ok(stored, 'guarda un mensaje con name "objective"');
    const data = JSON.parse(stored.content);
    assert.equal(data.goal, 'el health responde');
    assert.equal(data.met, true);
    assert.equal(data.attempts, 1);
    assert.equal(data.results.length, 1);
    assert.equal(data.results[0].ok, true);

    // El turno siguiente NO lo manda al proveedor (si no, el modelo leería el JSON).
    await chatWithObjective(base, { sessionId, model: 'm', mode: 'agent', input: 'seguimos' });
    assert.ok(captured.length > 0, 'el segundo turno llegó al proveedor');
    assert.equal(captured.filter((m) => m.name === 'objective').length, 0);
    const leaked = captured.filter((m) => typeof m.content === 'string' && m.content.includes('"met"'));
    assert.deepEqual(leaked, [], 'la tarjeta no entra al contexto del modelo');
  } finally {
    await instance.close();
  }
});

test('un comando de criterio denegado no se ejecuta y el criterio falla', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-deny-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify({ permissions: { bash: 'deny' } }));
  const provider = {
    id: 'objdeny',
    async streamChat() {
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const sessionId = await makeSession(base, cwd);
    const events = await chatWithObjective(base, {
      sessionId,
      model: 'm',
      mode: 'autonomo',
      input: 'denegado',
      objective: { goal: 'no corre', criteria: [{ run: 'node -e "require(\'fs\').writeFileSync(\'pwn.txt\',\'x\')"' }] },
    });
    const done = events.find((e) => e.type === 'done');
    assert.equal(done.data.stopReason, 'gave_up');
    assert.match(done.data.content, /permiso denegado/);
    // El comando no se ejecutó: el archivo que iba a crear no existe.
    await assert.rejects(() => stat(path.join(cwd, 'pwn.txt')));
  } finally {
    await instance.close();
  }
});
