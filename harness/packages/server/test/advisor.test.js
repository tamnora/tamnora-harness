import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  resolveAdvisor,
  advisorShouldRun,
  collectChangedFiles,
  collectToolSummary,
  buildAdvisorPrompt,
  consultAdvisor,
} from '../src/lib/advisor.js';
import { createTamnoraServer } from '../src/index.js';
import { setHome } from '../../core/src/index.js';

const editMessages = () => [
  {
    role: 'assistant',
    content: '',
    tool_calls: [
      { id: 'c1', function: { name: 'edit', arguments: JSON.stringify({ path: 'src/a.js' }) } },
    ],
  },
  { role: 'tool', tool_call_id: 'c1', name: 'edit', content: '- const token = "secreto"\n+ const token = process.env.TOKEN' },
];

test('resolveAdvisor mezcla defaults y sanitiza', () => {
  assert.equal(resolveAdvisor({}).enabled, false);
  assert.equal(resolveAdvisor({}).summary, false);
  const saved = resolveAdvisor({ advisor: { enabled: true, notes: 'x', maxWords: 999, summary: true } });
  assert.equal(saved.enabled, true);
  assert.equal(saved.code, true);
  assert.equal(saved.summary, true);
  assert.equal(saved.maxWords, 120);
  const off = resolveAdvisor({ advisor: { code: false, explain: false, advice: false, maxWords: 5 } });
  assert.equal(off.maxWords, 10);
  assert.equal(off.code, false);
});

test('advisorShouldRun exige tools o respuesta larga', () => {
  assert.equal(advisorShouldRun({ toolCalls: 0, answer: 'corto' }), false);
  assert.equal(advisorShouldRun({ toolCalls: 1, answer: '' }), true);
  assert.equal(advisorShouldRun({ toolCalls: 0, answer: 'x'.repeat(201) }), true);
});

test('collectChangedFiles arma path + diff de write/edit', () => {
  const files = collectChangedFiles(editMessages());
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'src/a.js');
  assert.match(files[0].diff, /secreto/);
});

test('collectToolSummary lista las tools del turno', () => {
  const summary = collectToolSummary(editMessages());
  assert.equal(summary.length, 1);
  assert.match(summary[0], /^edit:/);
});

test('buildAdvisorPrompt respeta los toggles y las notas', () => {
  const { system, user } = buildAdvisorPrompt({
    userInput: 'hola',
    answer: 'listo',
    toolSummary: ['edit: src/a.js'],
    changedFiles: [{ path: 'src/a.js', diff: '- x\n+ y' }],
    options: { code: false, explain: true, advice: true, notes: 'avisame de secretos', maxWords: 20 },
  });
  assert.doesNotMatch(system, /problema real en el codigo/);
  assert.match(system, /explicar un proceso/);
  assert.match(system, /avisame de secretos/);
  assert.match(user, /PEDIDO DEL USUARIO/);
  assert.match(user, /src\/a\.js/);
});

test('buildAdvisorPrompt pide un solo mensaje con el resumen cuando options.summary', () => {
  const { system } = buildAdvisorPrompt({
    userInput: 'hola',
    answer: 'listo',
    options: { summary: true, code: false, explain: false, advice: false, maxWords: 20 },
  });
  assert.match(system, /UN SOLO mensaje/);
  assert.match(system, /resumen muy breve/);
  assert.match(system, /code\|explain\|advice\|summary/);
  assert.doesNotMatch(system, /"summary":/);
  assert.doesNotMatch(system, /Tu trabajo NO es repetir/);
});

const fakeProvider = (content) => ({ streamChat: async () => ({ content }) });

test('consultAdvisor interpreta speak:true', async () => {
  const advice = await consultAdvisor({
    provider: fakeProvider('{"speak":true,"kind":"code","text":"Ojo con el token en src/a.js."}'),
    config: {},
    model: 'x',
    messages: editMessages(),
    options: { code: true, explain: true, advice: true, maxWords: 40 },
  });
  assert.equal(advice.speak, true);
  assert.equal(advice.kind, 'code');
  assert.match(advice.text, /token/);
});

test('consultAdvisor devuelve un resumen solo como kind summary', async () => {
  const advice = await consultAdvisor({
    provider: fakeProvider('{"speak":true,"kind":"summary","text":"Revisaste el token y lo pasaste a env."}'),
    config: {},
    model: 'x',
    messages: editMessages(),
    options: { summary: true, code: false, explain: false, advice: false, maxWords: 40 },
  });
  assert.equal(advice.speak, true);
  assert.equal(advice.kind, 'summary');
  assert.match(advice.text, /Revisaste el token/);
  const off = await consultAdvisor({
    provider: fakeProvider('{"speak":false,"text":"algo"}'),
    config: {},
    model: 'x',
    messages: [],
    options: { summary: false, code: true, explain: true, advice: true },
  });
  assert.equal(off.speak, false);
  assert.equal(off.text, '');
});

test('consultAdvisor respeta speak:false, JSON invalido y errores', async () => {
  const off = await consultAdvisor({
    provider: fakeProvider('{"speak":false,"text":""}'),
    config: {},
    model: 'x',
    messages: [],
    options: {},
  });
  assert.equal(off.speak, false);
  assert.equal(
    await consultAdvisor({ provider: fakeProvider('no json'), config: {}, model: 'x', messages: [], options: {} }),
    null
  );
  const boom = {
    streamChat: async () => {
      throw new Error('boom');
    },
  };
  assert.equal(await consultAdvisor({ provider: boom, config: {}, model: 'x', messages: [], options: {} }), null);
});

test('consultAdvisor recorta a maxWords', async () => {
  const long = 'palabra '.repeat(50).trim();
  const advice = await consultAdvisor({
    provider: fakeProvider(JSON.stringify({ speak: true, kind: 'advice', text: long })),
    config: {},
    model: 'x',
    messages: [],
    options: { maxWords: 10, code: true, explain: true, advice: true },
  });
  assert.ok(advice.text.split(' ').length <= 11);
  assert.match(advice.text, /…$/);
});

test('GET/PUT /api/advisor/settings y POST /api/advisor/test con proveedor inyectado', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-advisor-'));
  setHome(cwd);
  let reply = '{"speak":true,"kind":"code","text":"Cuidado con el secreto."}';
  const provider = { streamChat: async () => ({ content: reply }) };
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider, config: {} }),
  });
  instance.ctx.store.setSetting('activeProvider', 'fake');
  instance.ctx.store.setSetting('activeModel', 'test-model');
  const info = await instance.listen({ port: 0 });
  const base = info.url;
  try {
    const initial = await (await fetch(`${base}/api/advisor/settings`)).json();
    assert.equal(initial.enabled, false);

    const put = await fetch(`${base}/api/advisor/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, code: false, summary: true, maxWords: 500 }),
    });
    const saved = await put.json();
    assert.equal(saved.enabled, true);
    assert.equal(saved.code, false);
    assert.equal(saved.summary, true);
    assert.equal(saved.maxWords, 120);

    const on = await (await fetch(`${base}/api/advisor/test`, { method: 'POST' })).json();
    assert.equal(on.speak, true);
    assert.match(on.text, /secreto/);

    reply = '{"speak":false,"text":""}';
    const off = await (await fetch(`${base}/api/advisor/test`, { method: 'POST' })).json();
    assert.equal(off.speak, false);
  } finally {
    await instance.close();
  }
});

test('el asesor emite el evento advice al cerrar el turno', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-advice-'));
  setHome(cwd);
  let calls = 0;
  const provider = {
    id: 'fake',
    streamChat: async (_config, { onEvent } = {}) => {
      calls += 1;
      if (calls === 1) {
        const text = `Listo. ${'x'.repeat(220)}`;
        onEvent?.({ type: 'text', delta: text, full: text });
        return { content: text, reasoning: '', toolCalls: [] };
      }
      return {
        content: '{"speak":true,"kind":"code","text":"Revisaste la sesión. Cuidado con el token."}',
        reasoning: '',
        toolCalls: [],
      };
    },
  };
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider, config: {} }),
  });
  instance.ctx.app = {
    ...instance.ctx.app,
    advisor: { enabled: true, code: true, explain: true, advice: true, summary: true, notes: '', maxWords: 40 },
  };
  instance.ctx.store.setSetting('activeProvider', 'fake');
  instance.ctx.store.setSetting('activeModel', 'test-model');
  const info = await instance.listen({ port: 0 });
  try {
    const res = await fetch(`${info.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'quién soy', model: 'test-model', provider: 'fake' }),
    });
    const body = await res.text();
    assert.equal(calls, 2);
    assert.match(body, /event: advice/);
    assert.match(body, /Cuidado con el token/);
    assert.match(body, /Revisaste la sesión/);
    assert.equal((body.match(/event: advice/g) ?? []).length, 1);
  } finally {
    await instance.close();
  }
});
