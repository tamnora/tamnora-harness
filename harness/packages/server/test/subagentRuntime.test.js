// El contrato de un subagente: trabaja, reporta y se detiene. Estos tests cubren
// los cuatro agujeros que rompian ese contrato:
//  1. todo permiso `ask` se denegaba (el subagente "no podia" escribir),
//  2. un corte por tope de rondas o no-progreso se reportaba como `done`,
//  3. `stall`/`retry` no se reenviaban (un subagente colgado no avisaba nada),
//  4. `maxTokens`/`maxDurationMs` no se pasaban y `maxRounds` caia por `||`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSubagentTool } from '../src/lib/tasks.js';
import { createJobs } from '../src/lib/jobs.js';

// Provider con guion: cada ronda devuelve la proxima respuesta de la lista.
function scriptedProvider(rounds) {
  let index = 0;
  return {
    id: 'scripted',
    async streamChat(_config, { tools = [] } = {}) {
      // La ronda final de cierre (`wrapUp`) va sin tools: ahi el modelo resume.
      if (!tools.length) return { content: 'resumen final', reasoning: '', toolCalls: [] };
      const round = rounds[Math.min(index, rounds.length - 1)];
      index++;
      return round;
    },
  };
}

function fakeCtx({ provider, config = {}, finished = [] } = {}) {
  return {
    config: { agents: { maxRounds: 2 }, maxOutputTokens: 0, promptCaching: false, ...config },
    store: {
      getSetting: () => null,
      createAgent: () => 7,
      addMessages: () => {},
      finishAgent: (id, info) => finished.push(info),
    },
    systemPromptFor: async () => 'system',
    resolveProvider: () => ({ provider, config: {} }),
    providerSettings: () => ({}),
    apiKeyFor: () => '',
    secretExtra: () => [],
    effectivePromptCaching: () => false,
  };
}

function makeTool({ cwd, ctx, events = [], options = {} }) {
  return createSubagentTool(ctx, {
    sessionId: 's1',
    cwd,
    providerId: 'scripted',
    model: 'm',
    permissions: {},
    emit: (type, data) => events.push({ type, data }),
    ...options,
  });
}

const FINAL = { content: 'listo', reasoning: '', toolCalls: [] };

const TOOL_CALL = {
  content: '',
  reasoning: '',
  toolCalls: [{ id: 'c1', type: 'function', function: { name: 'list', arguments: '{}' } }],
};

test('un subagente que no termina se corta por rondas y lo dice', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  const finished = [];
  const events = [];
  const ctx = fakeCtx({ provider: scriptedProvider([TOOL_CALL]), finished });
  const tool = makeTool({ cwd, ctx, events });

  const report = await tool.execute('task', { prompt: 'investigá', mode: 'agent' });

  assert.match(report, /tope de rondas/, `el informe tiene que decir por qué cortó: ${report}`);
  assert.match(report, /2 rondas/, 'y cuántas rondas usó');
  assert.doesNotMatch(report, /\(done\)/, 'no puede reportar un done limpio');

  const end = events.find((e) => e.type === 'agent_end');
  assert.equal(end.data.stopReason, 'max_rounds');
  assert.equal(end.data.rounds, 2);
  assert.match(end.data.reason, /tope de rondas/);
  // La ronda de cierre corre igual: el padre recibe un resumen y no un vacío.
  assert.equal(end.data.wrappedUp, true);
  assert.equal(end.data.content, 'resumen final');
  // En la base queda `done` (un corte no es un fallo) con su resumen.
  assert.equal(finished[0].status, 'done');
});

test('config.agents.maxRounds 0 significa sin tope, no el default de 6', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  const events = [];
  // Con 0 el loop no tiene techo: solo lo frena el no-progreso (dos rondas
  // seguidas con la misma llamada). Si el 0 se leyera como "no declarado", el
  // corte seria por `max_rounds` con el default de 6.
  const ctx = fakeCtx({ provider: scriptedProvider([TOOL_CALL]), config: { agents: { maxRounds: 0 } } });
  const tool = makeTool({ cwd, ctx, events });

  const report = await tool.execute('task', { prompt: 'investigá', mode: 'agent' });

  assert.match(report, /no-progreso/, `con 0 el freno es el no-progreso: ${report}`);
  assert.doesNotMatch(report, /tope de rondas/);
  const end = events.find((e) => e.type === 'agent_end');
  assert.equal(end.data.stopReason, 'no_progress');
});

test('el permiso ask se pregunta en vez de denegarse', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  const write = {
    content: '',
    reasoning: '',
    toolCalls: [
      { id: 'w1', type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: 'nota.md', content: 'hola' }) } },
    ],
  };

  // Sin auto-approve y sin onAsk: se deniega (como antes) y no escribe.
  let ctx = fakeCtx({ provider: scriptedProvider([write, FINAL]) });
  let tool = makeTool({ cwd, ctx, options: { permissions: { write: 'ask' } } });
  await tool.execute('task', { prompt: 'escribí', mode: 'agent' });
  await assert.rejects(readFile(path.join(cwd, 'nota.md'), 'utf8'), 'sin permiso no se escribe');

  // Con onAsk: pregunta y, si autorizan, escribe.
  const preguntados = [];
  ctx = fakeCtx({ provider: scriptedProvider([write, FINAL]) });
  tool = makeTool({
    cwd,
    ctx,
    options: { permissions: { write: 'ask' }, onAsk: async (name) => (preguntados.push(name), true) },
  });
  await tool.execute('task', { prompt: 'escribí', mode: 'agent' });
  assert.deepEqual(preguntados, ['write'], 'el subagente consulta antes de escribir');
  assert.equal(await readFile(path.join(cwd, 'nota.md'), 'utf8'), 'hola');

  // Con autoApprove (la sesion ya autorizo): escribe sin preguntar.
  const cwd2 = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  ctx = fakeCtx({ provider: scriptedProvider([write, FINAL]) });
  tool = makeTool({ cwd: cwd2, ctx, options: { permissions: { write: 'ask' }, autoApprove: true } });
  await tool.execute('task', { prompt: 'escribí', mode: 'agent' });
  assert.equal(await readFile(path.join(cwd2, 'nota.md'), 'utf8'), 'hola');
});

test('el estancamiento de un subagente se reenvia', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  const events = [];
  // Tarda mas que el watchdog pero menos que el test: alcanza para que `stall`
  // se emita y se reenvie con su agentId.
  const lento = {
    id: 'lento',
    async streamChat() {
      await new Promise((r) => setTimeout(r, 120));
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  const ctx = fakeCtx({ provider: lento });
  const tool = makeTool({ cwd, ctx, events, options: { stallWarnMs: 20 } });

  await tool.execute('task', { prompt: 'pensá', mode: 'agent' });

  const stall = events.find((e) => e.type === 'stall');
  assert.ok(stall, `tiene que reenviarse el stall (eventos: ${events.map((e) => e.type).join(', ')})`);
  assert.equal(stall.data.agentId, 7, 'y llevar el agentId para anidarlo en la consola');
});

test('un AGENT.md con background: true delega en segundo plano sin pedirlo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  const ctx = fakeCtx({ provider: scriptedProvider([FINAL, FINAL]), finished: [] });
  // El cierre de un job deja el resumen como mensaje y poda sus eventos efimeros.
  ctx.store.addMessage = () => {};
  ctx.store.clearAgentEvents = () => {};
  const jobs = createJobs({ config: {} });
  const tool = makeTool({
    cwd,
    ctx,
    options: { agents: [{ id: 'luke', name: 'Luke', mode: 'plan', background: true }], jobs },
  });

  // Sin `background` en la llamada manda lo que declara el AGENT.md: el turno
  // padre recupera el control al instante en vez de esperar al subagente.
  const report = await tool.execute('task', { prompt: 'revisá', agent: 'luke' });
  assert.match(report, /iniciado en segundo plano/, `el AGENT.md manda: ${report}`);
  await jobs.waitForIdle();

  // Y un `background: false` explicito lo vuelve sincrono.
  const sincrono = await tool.execute('task', { prompt: 'revisá', agent: 'luke', background: false });
  assert.match(sincrono, /^Subagente "revisá" \(done\)/, `el explicito manda: ${sincrono}`);
});

test('el background de la llamada aguanta que el modelo mande "true" o 1', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sub-'));
  const ctx = fakeCtx({ provider: scriptedProvider([FINAL, FINAL]), finished: [] });
  ctx.store.addMessage = () => {};
  ctx.store.clearAgentEvents = () => {};
  const jobs = createJobs({ config: {} });
  // El AGENT.md no declara background: el valor sale de la llamada.
  const tool = makeTool({ cwd, ctx, options: { agents: [{ id: 'luke', name: 'Luke', mode: 'plan' }], jobs } });

  // El schema pide boolean pero los modelos mandan strings: sin normalizar, el
  // supuesto segundo plano caeria a sincrono y bloquearia el turno.
  const conString = await tool.execute('task', { prompt: 'revisá', agent: 'luke', background: 'true' });
  assert.match(conString, /iniciado en segundo plano/, `"true" es segundo plano: ${conString}`);
  await jobs.waitForIdle();

  const conUno = await tool.execute('task', { prompt: 'revisá', agent: 'luke', background: 1 });
  assert.match(conUno, /iniciado en segundo plano/, `1 es segundo plano: ${conUno}`);
  await jobs.waitForIdle();
});
