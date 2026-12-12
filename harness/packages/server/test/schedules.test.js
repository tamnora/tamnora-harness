import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, waitFor } from './helpers.js';
import { importLegacyReports, RUN_RETENTION } from '../src/lib/scheduler.js';

const json = { 'Content-Type': 'application/json' };

/** Proveedor que anota los mensajes de cada turno y responde un informe fijo. */
function recordingProvider(replies = []) {
  const calls = [];
  let index = 0;
  return {
    calls,
    id: 'fake',
    async streamChat(_config, { messages, onEvent }) {
      calls.push(messages);
      const content = replies[index++] ?? `informe ${calls.length}`;
      onEvent?.({ type: 'text', delta: content, full: content });
      return { content, reasoning: '', toolCalls: [], usage: { total_tokens: 1234 } };
    },
  };
}

async function setup(replies) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sched-'));
  const provider = recordingProvider(replies);
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const create = (body) =>
    fetch(`${base}/api/schedules`, { method: 'POST', headers: json, body: JSON.stringify(body) }).then((r) => r.json());
  return { cwd, provider, instance, base, create };
}

test('una corrida guarda su informe en schedule_runs', async () => {
  const { instance, base, create } = await setup(['informe del dia']);
  try {
    await create({ id: 'ciber', name: 'Ciber', type: 'agent', spec: 'daily 09:00', prompt: 'investigá', model: 'm' });
    const fired = await instance.ctx.scheduler.runNow('ciber');
    assert.equal(fired.ok, true);
    assert.equal(fired.report, 'informe del dia');

    const { runs } = await (await fetch(`${base}/api/schedules/ciber/runs`)).json();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].status, 'ok');
    assert.ok(runs[0].durationMs >= 0);
    assert.ok(runs[0].id);

    const detail = await (await fetch(`${base}/api/schedules/runs/${runs[0].id}`)).json();
    assert.equal(detail.run.report, 'informe del dia');
    assert.equal(detail.run.tokens, 1234);
  } finally {
    await instance.close();
  }
});

test('la corrida siguiente recibe el informe anterior como contexto', async () => {
  const { provider, instance, create } = await setup(['informe UNO', 'informe DOS']);
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'investigá', model: 'm' });
    await instance.ctx.scheduler.runNow('ciber');
    await instance.ctx.scheduler.runNow('ciber');
    assert.equal(provider.calls.length, 2);
    const second = provider.calls[1];
    const userText = second
      .filter((m) => m.role === 'user')
      .map((m) => String(m.content))
      .join('\n');
    assert.match(userText, /informe UNO/, 'la segunda corrida deberia ver el informe de la primera');
    // El contexto no acumula: cada corrida arranca limpia.
    assert.equal(second.filter((m) => m.role === 'user').length, 1);
  } finally {
    await instance.close();
  }
});

test('las sesiones de las corridas no aparecen en el sidebar', async () => {
  const { instance, base, create } = await setup(['informe']);
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'investigá', model: 'm' });
    await instance.ctx.scheduler.runNow('ciber');

    const sessions = (await (await fetch(`${base}/api/sessions`)).json()).sessions;
    assert.equal(sessions.some((s) => s.title === 'Tarea: ciber'), false);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.sessions.some((s) => s.title === 'Tarea: ciber'), false);
    // La sesion existe (es donde corrio el agente), solo que fuera de la lista.
    assert.equal(instance.ctx.store.listSessions(50, { excludeScheduler: true }).length, 0);
    assert.equal(instance.ctx.store.listSessions(50).length, 1);
  } finally {
    await instance.close();
  }
});

test('una corrida fallida queda registrada con su error', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sched-'));
  const provider = {
    id: 'boom',
    async streamChat() {
      throw new Error('sin cuota');
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await fetch(`${base}/api/schedules`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ id: 'roto', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' }),
    });
    await assert.rejects(() => instance.ctx.scheduler.runNow('roto'));
    const { runs } = await (await fetch(`${base}/api/schedules/roto/runs`)).json();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].status, 'error');
    assert.match(runs[0].error, /sin cuota/);
  } finally {
    await instance.close();
  }
});

test('el historial se queda con las ultimas corridas', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' });
    for (let i = 0; i < RUN_RETENTION + 1; i += 1) await instance.ctx.scheduler.runNow('ciber');
    const { runs } = await (await fetch(`${base}/api/schedules/ciber/runs?limit=200`)).json();
    assert.equal(runs.length, RUN_RETENTION);
    const schedule = (await (await fetch(`${base}/api/schedules`)).json()).schedules[0];
    assert.equal(schedule.runCount, RUN_RETENTION);
  } finally {
    await instance.close();
  }
});

test('borrar la tarea borra sus corridas', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' });
    await instance.ctx.scheduler.runNow('ciber');
    const { runs } = await (await fetch(`${base}/api/schedules/ciber/runs`)).json();
    await fetch(`${base}/api/schedules/ciber`, { method: 'DELETE' });
    const gone = await fetch(`${base}/api/schedules/runs/${runs[0].id}`);
    assert.equal(gone.status, 404);
    assert.equal(instance.ctx.store.countScheduleRuns('ciber'), 0);
  } finally {
    await instance.close();
  }
});

test('pausar no cuenta como corrida', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' });
    const before = instance.ctx.store.getSchedule('ciber');
    await fetch(`${base}/api/schedules/ciber/toggle`, { method: 'POST' });
    const after = instance.ctx.store.getSchedule('ciber');
    assert.equal(after.enabled, false);
    assert.equal(after.nextRun, null);
    assert.equal(after.lastRun, before.lastRun);
  } finally {
    await instance.close();
  }
});

test('importa el historial de la sesion vieja y es idempotente', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'daily 09:00', prompt: 'x', model: 'm' });
    const store = instance.ctx.store;
    const sessionId = store.createSession({ title: 'Tarea: Ciber', cwd: instance.ctx.cwd });
    // Dos turnos con su informe final y un turno que no llego a responder.
    const t0 = Date.now() - 7200000;
    store.addMessages(sessionId, [
      { role: 'user', content: 'turno 1' },
      { role: 'assistant', content: 'informe viejo 1' },
      { role: 'user', content: 'turno 2' },
      { role: 'tool', name: 'fetch_url', content: 'ruido' },
      { role: 'assistant', content: 'informe viejo 2' },
      { role: 'user', content: 'turno 3 sin respuesta' },
    ]);
    store.setSetting('scheduleSession:ciber', sessionId);

    const first = importLegacyReports(instance.ctx);
    assert.equal(first.length, 1);
    assert.equal(first[0].runs, 2);
    assert.equal(store.countScheduleRuns('ciber'), 2);
    // La sesion vieja ya no ensucia el sidebar.
    assert.equal(store.listSessions(50, { excludeScheduler: true }).length, 0);
    // El segundo arranque no duplica nada.
    importLegacyReports(instance.ctx);
    assert.equal(store.countScheduleRuns('ciber'), 2);
    // Y la marca se borro: la migracion no vuelve a correr.
    assert.equal(store.getSetting('scheduleSession:ciber'), null);

    const { runs } = await (await fetch(`${base}/api/schedules/ciber/runs`)).json();
    assert.equal(runs.length, 2);
    const detail = await (await fetch(`${base}/api/schedules/runs/${runs[0].id}`)).json();
    assert.match(detail.run.report, /informe viejo/);
    assert.ok(t0 < Date.now());
  } finally {
    await instance.close();
  }
});

test('correr a mano responde sin esperar el turno', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sched-'));
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const provider = {
    id: 'slow',
    async streamChat(_config, { onEvent }) {
      await gate;
      onEvent?.({ type: 'text', delta: 'tarde', full: 'tarde' });
      return { content: 'tarde', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await fetch(`${base}/api/schedules`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ id: 'lenta', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' }),
    });
    const res = await fetch(`${base}/api/schedules/lenta/run`, { method: 'POST' });
    assert.equal(res.status, 202);
    const accepted = await res.json();
    assert.ok(accepted.runId);
    // La corrida todavia no termino, pero el server ya contesto.
    assert.equal(instance.ctx.store.getScheduleRun(accepted.runId), null);
    release();
    const done = await waitFor(() => Boolean(instance.ctx.store.getScheduleRun(accepted.runId)));
    assert.equal(done, true);
    assert.equal(instance.ctx.store.getScheduleRun(accepted.runId).status, 'ok');
  } finally {
    release();
    await instance.close();
  }
});

test('una tarea no corre dos veces a la vez', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sched-'));
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const provider = {
    id: 'slow',
    async streamChat(_config, { onEvent }) {
      await gate;
      onEvent?.({ type: 'text', delta: 'uno', full: 'uno' });
      return { content: 'uno', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await fetch(`${base}/api/schedules`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ id: 'unica', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' }),
    });
    const first = await fetch(`${base}/api/schedules/unica/run`, { method: 'POST' });
    assert.equal(first.status, 202);
    // La segunda llega con la primera en vuelo: no se abre otro turno.
    const second = await fetch(`${base}/api/schedules/unica/run`, { method: 'POST' });
    assert.equal(second.status, 409);
    await assert.rejects(() => instance.ctx.scheduler.runNow('unica'), /ya está corriendo/);
    release();
    const accepted = await first.json();
    await waitFor(() => Boolean(instance.ctx.store.getScheduleRun(accepted.runId)));
    // Terminada, la tarea vuelve a aceptar corridas.
    await fetch(`${base}/api/schedules/unica/run`, { method: 'POST' });
  } finally {
    release();
    await instance.close();
  }
});

test('las sesiones de las corridas podadas se borran', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' });
    for (let i = 0; i < RUN_RETENTION + 1; i += 1) await instance.ctx.scheduler.runNow('ciber');
    const store = instance.ctx.store;
    // La retencion tambien vale para las sesiones: sin esto cada corrida dejaba
    // una sesion con sus mensajes para siempre, fuera del sidebar pero en la base.
    assert.equal(store.listSessions(200).length, RUN_RETENTION);
    const { runs } = await (await fetch(`${base}/api/schedules/ciber/runs?limit=200`)).json();
    for (const run of runs) assert.ok(store.getSession(run.sessionId), 'la sesion de una corrida visible sigue existiendo');
  } finally {
    await instance.close();
  }
});

test('borrar la tarea borra tambien las sesiones de sus corridas', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'every 1 h', prompt: 'x', model: 'm' });
    await instance.ctx.scheduler.runNow('ciber');
    const store = instance.ctx.store;
    assert.equal(store.listSessions(50).length, 1);
    await fetch(`${base}/api/schedules/ciber`, { method: 'DELETE' });
    assert.equal(store.listSessions(50).length, 0);
  } finally {
    await instance.close();
  }
});

test('una tarea shell deja su corrida con informe', async () => {
  const { instance, base, create } = await setup();
  try {
    await create({ id: 'ver', type: 'shell', spec: 'every 1 h', command: 'node', args: ['--version'] });
    const res = await fetch(`${base}/api/schedules/ver/run`, { method: 'POST' });
    const data = await res.json();
    assert.equal(res.status, 200);
    // El shell es sincronico: la consola no tiene que decir "corriendo…".
    assert.equal(data.accepted, false);
    const { runs } = await (await fetch(`${base}/api/schedules/ver/runs`)).json();
    assert.equal(runs.length, 1);
    const detail = await (await fetch(`${base}/api/schedules/runs/${runs[0].id}`)).json();
    assert.match(detail.run.report, /node --version/);
  } finally {
    await instance.close();
  }
});

test('la importacion respeta la retencion', async () => {
  const { instance, create } = await setup();
  try {
    await create({ id: 'ciber', type: 'agent', spec: 'daily 09:00', prompt: 'x', model: 'm' });
    const store = instance.ctx.store;
    const sessionId = store.createSession({ title: 'Tarea: Ciber', cwd: instance.ctx.cwd });
    const messages = [];
    for (let i = 0; i < RUN_RETENTION + 5; i += 1) {
      messages.push({ role: 'user', content: `turno ${i}` }, { role: 'assistant', content: `informe ${i}` });
    }
    store.addMessages(sessionId, messages);
    store.setSetting('scheduleSession:ciber', sessionId);

    const [imported] = importLegacyReports(instance.ctx);
    // Se importan las ultimas: las viejas quedaban guardadas pero fuera del
    // alcance de la UI (el listado corta en la retencion).
    assert.equal(imported.runs, RUN_RETENTION);
    assert.equal(imported.skipped, 5);
    assert.equal(store.countScheduleRuns('ciber'), RUN_RETENTION);
  } finally {
    await instance.close();
  }
});
