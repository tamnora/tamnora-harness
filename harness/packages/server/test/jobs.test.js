// Trabajos en segundo plano (`docs/coordinador.md`): el coordinador delega con
// `task({ background: true })`, la sesion sigue libre y el resumen queda en la
// conversacion. Lo que mas se prueba son las barandas: los topes rechazan con
// texto (no encolan) y un job no se lleva por delante al turno padre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createJobs, resolveJobLimits } from '../src/lib/jobs.js';
import { Store } from '../../core/src/index.js';
import { startServer } from './helpers.js';

const nuevoStore = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-jobs-'));
  return new Store(path.join(dir, 'tamnora.db'));
};

test('resolveJobLimits aplica los defaults y respeta 0 = sin tope', () => {
  const d = resolveJobLimits();
  assert.equal(d.maxActive, 2);
  assert.equal(d.maxActiveTotal, 4);
  assert.equal(d.maxPerTurn, 3);
  assert.equal(d.maxPerSession, 20);
  assert.equal(d.maxDurationMs, 15 * 60 * 1000);
  assert.equal(d.maxTokensPerSession, 0);
  assert.equal(resolveJobLimits({ maxActive: 0 }).maxActive, 0);
  assert.equal(resolveJobLimits({ maxActive: 'cuatro' }).maxActive, 2, 'un valor invalido cae al default');
});

test('los topes rechazan con texto para el modelo (no encolan)', async () => {
  const store = await nuevoStore();
  const jobs = createJobs({ config: { jobs: { maxActive: 2, maxActiveTotal: 3, maxPerTurn: 2 } }, store });
  try {
    const turn = { count: 0 };
    const base = { sessionId: 's1', cwd: '/w', writable: false, turn };

    // Por turno: dos entran, el tercero se rechaza.
    assert.equal(jobs.canStart(base).ok, true);
    jobs.start({ ...base, agentId: 'a1', title: 'uno', mode: 'plan' });
    assert.equal(jobs.canStart(base).ok, true);
    jobs.start({ ...base, agentId: 'a2', title: 'dos', mode: 'plan' });
    const porTurno = jobs.canStart(base);
    // Con 2 activos ya topa `maxActive` de la sesion: el motivo tiene que nombrarlo.
    assert.equal(porTurno.ok, false);
    assert.match(porTurno.reason, /Tope de trabajos alcanzado/);
    assert.match(porTurno.reason, /"uno", "dos"/, 'dice cuales estan activos');

    // Otra sesion: el tope global (3) todavía da, el siguiente no.
    const otra = { sessionId: 's2', cwd: '/w2', writable: false, turn: { count: 0 } };
    assert.equal(jobs.canStart(otra).ok, true);
    jobs.start({ ...otra, agentId: 'a3', title: 'tres', mode: 'plan' });
    const global = jobs.canStart(otra);
    assert.equal(global.ok, false);
    assert.match(global.reason, /Tope global de trabajos/);
  } finally {
    store.close();
  }
});

test('maxPerTurn y un solo escritor por workspace', async () => {
  const store = await nuevoStore();
  const jobs = createJobs({ config: { jobs: { maxActive: 9, maxActiveTotal: 9, maxPerTurn: 2 } }, store });
  try {
    const turn = { count: 0 };
    jobs.start({ sessionId: 's1', agentId: 'b1', title: 'escribe', cwd: '/w', writable: true, turn });
    const choque = jobs.canStart({ sessionId: 's1', cwd: '/w', writable: true, turn });
    assert.equal(choque.ok, false, 'dos escribiendo en la misma carpeta no');
    assert.match(choque.reason, /Ya hay un trabajo escribiendo/);
    assert.equal(
      jobs.canStart({ sessionId: 's1', cwd: '/w', writable: false, turn }).ok,
      true,
      'los de solo lectura si pueden convivir'
    );
    jobs.start({ sessionId: 's1', agentId: 'b2', title: 'lee', cwd: '/w', writable: false, turn });
    const turno = jobs.canStart({ sessionId: 's1', cwd: '/otro', writable: false, turn });
    assert.equal(turno.ok, false);
    assert.match(turno.reason, /Tope de trabajos de este turno/);
  } finally {
    store.close();
  }
});

test('stop detiene el job y waitForIdle espera a que termine', async () => {
  const store = await nuevoStore();
  const jobs = createJobs({ config: { jobs: {} }, store });
  try {
    const job = jobs.start({ sessionId: 's1', agentId: 'j1', title: 'trabajo', cwd: '/w' });
    assert.equal(job.controller.signal.aborted, false);
    let idle = false;
    const wait = jobs.waitForIdle().then(() => {
      idle = true;
    });
    assert.equal(jobs.stop('j1'), true);
    assert.equal(job.controller.signal.aborted, true, 'el signal propio del job se aborta');
    assert.equal(idle, false, 'todavia no termino');
    jobs.finish('j1', { status: 'aborted' });
    await wait;
    assert.equal(idle, true);
    assert.equal(jobs.list().length, 0);
    assert.equal(jobs.stop('j1'), false, 'un job terminado ya no se para');
  } finally {
    store.close();
  }
});

test('los eventos del job sobreviven al turno siguiente (clearSessionEvents)', async () => {
  const store = await nuevoStore();
  try {
    const sessionId = store.createSession({ title: 's', provider: 'p', model: 'm', cwd: '/w' });
    store.addSessionEvent(sessionId, { type: 'text', data: { full: 'turno' } });
    store.addSessionEvent(sessionId, { agentId: 'job-1', type: 'text', data: { full: 'del job' } });
    store.clearSessionEvents(sessionId);
    const left = store.getSessionEvents(sessionId);
    assert.equal(left.length, 1);
    assert.equal(left[0].agentId, 'job-1', 'solo se borra lo del turno (sin agente)');
    store.clearAgentEvents('job-1');
    assert.equal(store.getSessionEvents(sessionId).length, 0);
  } finally {
    store.close();
  }
});

test('un permiso pedido por un trabajo (sin turno abierto) se ve en /api/state y se aprueba', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg7-'));
  let ronda = 0;
  const provider = {
    id: 'multi',
    async streamChat(_config, { messages, tools = [] }) {
      const isSub = messages.some((m) => m.role === 'system' && /Sos el subagente/.test(String(m.content)));
      if (isSub) {
        // El job pide escribir: con la politica default eso es `ask`.
        const hecho = messages.some((m) => m.role === 'tool' && m.name === 'write');
        if (hecho) return { content: 'escrito', reasoning: '', toolCalls: [] };
        return {
          content: '',
          reasoning: '',
          toolCalls: [
            { id: 'w1', function: { name: 'write', arguments: JSON.stringify({ path: 'nota.txt', content: 'hola' }) } },
          ],
        };
      }
      ronda += 1;
      const done = messages.some((m) => m.role === 'tool' && m.name === 'task');
      if (done) return { content: 'delegué', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: 't1',
            function: {
              name: 'task',
              arguments: JSON.stringify({ description: 'escribir', prompt: 'escribí', mode: 'agent', background: true }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ input: 'escribí algo', model: 'm' }),
      })
    ).text();
    const id = (await (await fetch(`${base}/api/sessions`)).json()).sessions[0].id;

    // El turno ya cerro; el job sigue vivo y pide permiso.
    let ask = null;
    for (let i = 0; i < 80; i += 1) {
      const state = await (await fetch(`${base}/api/state`)).json();
      ask = (state.permissions ?? []).find((p) => p.sessionId === id && p.name === 'write');
      if (ask) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ask, 'el permiso del trabajo tiene que aparecer en /api/state sin turno abierto');
    assert.equal(ronda >= 1, true);

    // Se aprueba desde la consola (el mismo endpoint de siempre) y el job sigue.
    const ok = await fetch(`${base}/api/permissions/${ask.askId}`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ allow: true }),
    });
    assert.equal(ok.status, 200);

    let jobs = null;
    for (let i = 0; i < 80; i += 1) {
      jobs = await (await fetch(`${base}/api/jobs?sessionId=${id}`)).json();
      if (!jobs.active.length && jobs.recent.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(jobs.recent[0].status, 'done', 'el trabajo termino despues de la aprobacion');
  } finally {
    await instance.close();
  }
});

test('al terminar un trabajo, el agente avisa solo (auto-turno del coordinador)', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg4-'));
  const provider = {
    id: 'multi',
    async streamChat(_config, { messages }) {
      const isSub = messages.some((m) => m.role === 'system' && /Sos el subagente/.test(String(m.content)));
      if (isSub) return { content: 'terminé la revisión', reasoning: '', toolCalls: [] };
      const aviso = messages.some(
        (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('Aviso automático')
      );
      if (aviso) return { content: 'El trabajo terminó: revisé todo y no hay problemas.', reasoning: '', toolCalls: [] };
      const done = messages.some((m) => m.role === 'tool' && m.name === 'task');
      if (done) return { content: 'delegué, sigo acá', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: 't1',
            function: {
              name: 'task',
              arguments: JSON.stringify({ description: 'revisar', prompt: 'revisá', background: true }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ input: 'delegá', model: 'm' }),
      })
    ).text();
    const id = (await (await fetch(`${base}/api/sessions`)).json()).sessions[0].id;

    // El trabajo termina y, sin que nadie escriba, el agente avisa en la sesión.
    let aviso = null;
    for (let i = 0; i < 80; i += 1) {
      const detail = await (await fetch(`${base}/api/sessions/${id}`)).json();
      aviso = detail.messages.find(
        (m) => m.role === 'assistant' && String(m.content ?? '').includes('El trabajo terminó')
      );
      if (aviso) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(aviso, 'tiene que aparecer el aviso del coordinador sin que la persona escriba');
    // Y queda el rastro del trabajo y del aviso en el historial.
    const detail = await (await fetch(`${base}/api/sessions/${id}`)).json();
    assert.ok(detail.messages.some((m) => m.name === 'job'), 'el resumen del trabajo sigue en el hilo');
    assert.ok(
      detail.messages.some((m) => m.channel === 'job' && m.role === 'user'),
      'el disparo del aviso queda marcado con su canal'
    );
  } finally {
    await instance.close();
  }
});

test('con report=manual no hay auto-turno: el resumen espera en el hilo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg5-'));
  const provider = {
    id: 'multi',
    async streamChat(_config, { messages }) {
      const isSub = messages.some((m) => m.role === 'system' && /Sos el subagente/.test(String(m.content)));
      if (isSub) return { content: 'terminé', reasoning: '', toolCalls: [] };
      const aviso = messages.some(
        (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('Aviso automático')
      );
      if (aviso) return { content: 'NO DEBERIA APARECER', reasoning: '', toolCalls: [] };
      const done = messages.some((m) => m.role === 'tool' && m.name === 'task');
      if (done) return { content: 'listo', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          { id: 't1', function: { name: 'task', arguments: JSON.stringify({ description: 'algo', prompt: 'x', background: true }) } },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ jobs: { report: 'manual' } }),
    });
    const ajustes = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(ajustes.settings.jobs.report, 'manual');

    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ input: 'delegá', model: 'm' }),
      })
    ).text();
    const id = (await (await fetch(`${base}/api/sessions`)).json()).sessions[0].id;
    for (let i = 0; i < 60; i += 1) {
      const jobs = await (await fetch(`${base}/api/jobs?sessionId=${id}`)).json();
      if (!jobs.active.length && jobs.recent.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    const detail = await (await fetch(`${base}/api/sessions/${id}`)).json();
    assert.ok(!detail.messages.some((m) => String(m.content ?? '').includes('NO DEBERIA APARECER')));
    assert.ok(detail.messages.some((m) => m.name === 'job'), 'el resumen del trabajo igual queda en el hilo');
  } finally {
    await instance.close();
  }
});

test('los topes de trabajos se editan desde Ajustes y se aplican en el acto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg6-'));
  const { instance, base } = await startServer({ cwd });
  const json = { 'Content-Type': 'application/json' };
  try {
    const antes = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(antes.settings.jobs.maxActive, 2, 'los defaults viajan en /api/settings');
    assert.equal(antes.settings.jobs.report, 'auto');

    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ jobs: { maxActive: 1, maxPerTurn: 5, maxMinutes: 99 } }),
    });
    const despues = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(despues.settings.jobs.maxActive, 1);
    assert.equal(despues.settings.jobs.maxPerTurn, 5, 'lo que no se manda no se pisa');

    // El gestor aplica el tope nuevo sin reiniciar.
    const jobs = await (await fetch(`${base}/api/jobs`)).json();
    assert.equal(jobs.limits.maxActive, 1);

    // Un valor basura no rompe: pasa a 0 (sin tope) como documenta la UI.
    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ jobs: { maxActive: 'muchos' } }),
    });
    const final = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(final.settings.jobs.maxActive, 0);
  } finally {
    await instance.close();
  }
});

test('/api/state trae los trabajos activos (la consola pinta la barra con eso)', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg3-'));
  const provider = {
    id: 'multi',
    async streamChat(_config, { messages }) {
      const isSub = messages.some((m) => m.role === 'system' && /Sos el subagente/.test(String(m.content)));
      if (isSub) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        return { content: 'ok', reasoning: '', toolCalls: [] };
      }
      const done = messages.some((m) => m.role === 'tool' && m.name === 'task');
      if (done) return { content: 'listo', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: 't1',
            function: {
              name: 'task',
              arguments: JSON.stringify({ description: 'en curso', prompt: 'algo', background: true }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ input: 'arrancá', model: 'm' }),
      })
    ).text();

    const state = await (await fetch(`${base}/api/state`)).json();
    assert.ok(Array.isArray(state.jobs), '/api/state tiene que traer `jobs`');
    const job = state.jobs.find((j) => j.title === 'en curso');
    assert.ok(job, `el trabajo activo tiene que estar en el estado: ${JSON.stringify(state.jobs)}`);
    assert.equal(job.status, 'running');
    assert.ok(job.startedAt > 0);
    assert.equal(typeof job.mode, 'string');

    // La consola filtra por sesion: el job trae su sessionId.
    assert.ok(job.sessionId, 'sin sessionId la barra no puede filtrar por pestaña');
  } finally {
    await instance.close();
  }
});

test('se puede seguir conversando con el mismo job activo (no hay 409)', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg2-'));
  const provider = {
    id: 'multi',
    async streamChat(_config, { messages }) {
      const isSub = messages.some((m) => m.role === 'system' && /Sos el subagente/.test(String(m.content)));
      if (isSub) {
        // El job tarda: es lo que se necesita para que el segundo mensaje lo pille vivo.
        await new Promise((resolve) => setTimeout(resolve, 700));
        return { content: 'termine', reasoning: '', toolCalls: [] };
      }
      const done = messages.some((m) => m.role === 'tool' && m.name === 'task');
      if (done) return { content: 'listo, sigo acá', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: 't1',
            function: {
              name: 'task',
              arguments: JSON.stringify({ description: 'lento', prompt: 'hacé algo largo', background: true }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    const primera = await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ input: 'arrancá el trabajo', model: 'm' }),
      })
    ).text();
    assert.match(primera, /iniciado en segundo plano/);
    const id = (await (await fetch(`${base}/api/sessions`)).json()).sessions[0].id;

    const jobs = await (await fetch(`${base}/api/jobs?sessionId=${id}`)).json();
    assert.equal(jobs.active.length, 1, 'el job sigue activo');

    // El turno siguiente entra: lo que antes era un 409 (la sesión ocupada).
    const segunda = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ sessionId: id, input: '¿cómo va?', model: 'm' }),
    });
    assert.equal(segunda.status, 200, 'la sesión está libre mientras el job trabaja');
    const texto = await segunda.text();
    assert.match(texto, /event: done/);

    // Y el job recién arrancado termina igual.
    let ultimo = null;
    for (let i = 0; i < 60; i += 1) {
      ultimo = await (await fetch(`${base}/api/jobs?sessionId=${id}`)).json();
      if (!ultimo.active.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(ultimo.active.length, 0);
    assert.equal(ultimo.recent[0].status, 'done');
  } finally {
    await instance.close();
  }
});

test('task en segundo plano: el turno vuelve al instante y el resumen queda en la sesión', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-bg-'));
  const provider = {
    id: 'multi',
    async streamChat(_config, { messages, onEvent }) {
      const isSub = messages.some((m) => m.role === 'system' && /Sos el subagente/.test(String(m.content)));
      if (isSub) {
        onEvent?.({ type: 'text', delta: 'informe', full: 'informe del trabajo' });
        return { content: 'informe del trabajo', reasoning: '', toolCalls: [] };
      }
      const done = messages.some((m) => m.role === 'tool' && m.name === 'task');
      if (done) return { content: 'delegué y sigo acá', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: 't1',
            function: {
              name: 'task',
              arguments: JSON.stringify({ description: 'revisar', prompt: 'revisá el proyecto', background: true }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    const stream = await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ input: 'delegá en segundo plano', model: 'm' }),
      })
    ).text();
    // El turno padre cierra sin esperar al job: la tool devolvio el id.
    assert.match(stream, /iniciado en segundo plano/);
    assert.match(stream, /event: done/);

    const list = await (await fetch(`${base}/api/sessions`)).json();
    const id = list.sessions[0].id;

    // El job termina solo: se espera a que no quede ninguno activo.
    let jobs = null;
    for (let i = 0; i < 60; i += 1) {
      jobs = await (await fetch(`${base}/api/jobs?sessionId=${id}`)).json();
      if (!jobs.active.length && jobs.recent.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(jobs.active.length, 0, 'el job termino');
    assert.equal(jobs.recent.length, 1);
    assert.equal(jobs.recent[0].status, 'done');
    assert.equal(jobs.recent[0].background, true, 'queda marcado como trabajo en segundo plano');
    assert.match(String(jobs.recent[0].summary), /informe del trabajo/);

    // El resumen entra a la sesion como mensaje `job`: el coordinador lo ve en su
    // proximo turno y la consola lo muestra.
    const detail = await (await fetch(`${base}/api/sessions/${id}`)).json();
    const jobMessage = detail.messages.find((m) => m.name === 'job');
    assert.ok(jobMessage, 'falta el mensaje del job en la sesion');
    assert.match(String(jobMessage.content), /revisar/);
    assert.match(String(jobMessage.content), /informe del trabajo/);
  } finally {
    await instance.close();
  }
});
