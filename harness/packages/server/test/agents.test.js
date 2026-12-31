import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';

const json = { 'Content-Type': 'application/json' };

test('manages subagents from the console (CRUD + toggle)', async () => {
  const { instance, base } = await startServer();
  try {
    let data = await (await fetch(`${base}/api/agents`)).json();
    assert.deepEqual(data.agents, []);

    let res = await fetch(`${base}/api/agents/revisor`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({
        name: 'Revisor',
        description: 'Busca bugs',
        provider: 'openai',
        model: 'gpt',
        mode: 'plan',
        effort: 'high',
        maxRounds: 4,
        tools: ['read', 'grep'],
        skills: ['code-review'],
        body: '# Rol\nMirá el diff.',
      }),
    });
    assert.equal(res.status, 200);
    data = await res.json();
    const agent = data.agents.find((item) => item.id === 'revisor');
    assert.equal(agent.name, 'Revisor');
    assert.equal(agent.effort, 'high');
    assert.equal(agent.mode, 'plan');
    assert.equal(agent.maxRounds, 4);
    assert.deepEqual(agent.tools, ['read', 'grep']);
    assert.deepEqual(agent.skills, ['code-review']);
    assert.equal(agent.enabled, true);

    const detail = await (await fetch(`${base}/api/agents/revisor`)).json();
    assert.match(detail.agent.body, /Mirá el diff/);

    // `background` viaja en el AGENT.md. El formulario de la consola no manda el
    // campo: guardar sin el no puede borrarlo.
    res = await fetch(`${base}/api/agents/revisor`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ description: 'Busca bugs', body: '# Rol\nMirá el diff.', background: true }),
    });
    data = await res.json();
    assert.equal(data.agents.find((item) => item.id === 'revisor').background, true);

    res = await fetch(`${base}/api/agents/revisor`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ description: 'Busca bugs', body: '# Rol\nMirá el diff.' }),
    });
    data = await res.json();
    assert.equal(data.agents.find((item) => item.id === 'revisor').background, true, 'guardar sin el campo no lo borra');
    const conBackground = await (await fetch(`${base}/api/agents/revisor`)).json();
    assert.equal(conBackground.agent.background, true, 'y el detalle lo informa');

    res = await fetch(`${base}/api/agents/revisor`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ description: 'Busca bugs', body: '# Rol\nMirá el diff.', background: false }),
    });
    data = await res.json();
    assert.equal(data.agents.find((item) => item.id === 'revisor').background, false);

    res = await fetch(`${base}/api/agents/revisor/toggle`, { method: 'POST' });
    data = await res.json();
    assert.equal(data.enabled, false);
    data = await (await fetch(`${base}/api/agents`)).json();
    assert.equal(data.agents[0].enabled, false);

    res = await fetch(`${base}/api/agents/revisor/toggle`, { method: 'POST' });
    assert.equal((await res.json()).enabled, true);

    res = await fetch(`${base}/api/agents/revisor`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    data = await res.json();
    assert.deepEqual(data.agents, []);
  } finally {
    await instance.close();
  }
});

test('rejects invalid subagent payloads', async () => {
  const { instance, base } = await startServer();
  try {
    let res = await fetch(`${base}/api/agents/${encodeURIComponent('../escape')}`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ body: 'x' }),
    });
    assert.equal(res.status, 400);

    res = await fetch(`${base}/api/agents/vacio`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ mode: 'plan' }),
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /cuerpo o una descripción/);
  } finally {
    await instance.close();
  }
});

test('effort persists globally and per session', async () => {
  const { instance, base } = await startServer();
  try {
    let data = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(data.settings.effort, '');

    let res = await fetch(`${base}/api/settings`, { method: 'PUT', headers: json, body: JSON.stringify({ effort: 'max' }) });
    data = await res.json();
    assert.equal(data.settings.effort, 'max');

    res = await fetch(`${base}/api/settings`, { method: 'PUT', headers: json, body: JSON.stringify({ effort: 'auto' }) });
    assert.equal((await res.json()).settings.effort, '');

    res = await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ title: 'con esfuerzo', model: 'm', effort: 'low' }),
    });
    const created = await res.json();
    assert.equal(created.session.effort, 'low');

    res = await fetch(`${base}/api/sessions/${created.session.id}`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ effort: 'high' }),
    });
    assert.equal((await res.json()).session.effort, 'high');
  } finally {
    await instance.close();
  }
});

test('a named subagent runs with its own model, effort and instructions', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-subagent-'));
  const calls = { parent: 0 };
  const sub = {};
  const parent = {
    id: 'parent',
    async streamChat() {
      calls.parent += 1;
      if (calls.parent === 1) {
        return {
          content: '',
          reasoning: '',
          toolCalls: [
            {
              id: 't1',
              type: 'function',
              function: {
                name: 'task',
                arguments: JSON.stringify({ agent: 'revisor', description: 'revisión', prompt: 'revisá el cambio' }),
              },
            },
          ],
        };
      }
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  const revisor = {
    id: 'revisor',
    async streamChat(_config, { model, messages, reasoningEffort }) {
      Object.assign(sub, { model, reasoningEffort, system: messages?.[0]?.content ?? '' });
      return { content: 'resumen del revisor', reasoning: '', toolCalls: [] };
    },
  };
  const providers = { parent, revisor };
  const { instance, base } = await startServer({
    cwd,
    resolveProvider: ({ providerId }) => ({ provider: providers[providerId] ?? parent, config: {} }),
  });
  try {
    await fetch(`${base}/api/agents/revisor`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({
        name: 'Revisor',
        description: 'Busca bugs',
        provider: 'revisor',
        model: 'revisor-model',
        mode: 'plan',
        effort: 'high',
        body: 'MARCADOR_REVISOR',
      }),
    });

    const created = await (
      await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ title: 'delegar', model: 'parent-model', provider: 'parent' }),
      })
    ).json();
    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ sessionId: created.session.id, input: 'delegá al revisor', model: 'parent-model', provider: 'parent' }),
      })
    ).text();

    assert.equal(sub.model, 'revisor-model');
    assert.equal(sub.reasoningEffort, 'high');
    assert.match(sub.system, /MARCADOR_REVISOR/);
    assert.equal(calls.parent >= 2, true);
  } finally {
    await instance.close();
  }
});
