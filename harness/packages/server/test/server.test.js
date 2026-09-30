import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer(overrides = {}) {
  const cwd = overrides.cwd ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-srv-')));
  const instance = await createTamnoraServer({
    cwd,
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
    ...overrides,
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url };
}

test('serves health, providers and the console', async () => {
  const { instance, base } = await startServer();
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.name, 'tamnora');

    const providers = await (await fetch(`${base}/api/providers`)).json();
    assert.ok(providers.providers.some((p) => p.id === 'openrouter'));
    assert.equal(providers.active.provider, 'openrouter');

    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /Tamnora Console/);

    const missing = await fetch(`${base}/api/nope`);
    assert.equal(missing.status, 404);
  } finally {
    await instance.close();
  }
});

test('creates, lists, reads and deletes sessions', async () => {
  const { instance, base } = await startServer();
  try {
    const created = await (
      await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Prueba', model: 'm' }),
      })
    ).json();
    assert.ok(created.session.id);

    const list = await (await fetch(`${base}/api/sessions`)).json();
    assert.equal(list.sessions.length, 1);
    assert.equal(list.sessions[0].title, 'Prueba');

    const detail = await (await fetch(`${base}/api/sessions/${created.session.id}`)).json();
    assert.deepEqual(detail.messages, []);

    const deleted = await fetch(`${base}/api/sessions/${created.session.id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    const afterList = await (await fetch(`${base}/api/sessions`)).json();
    assert.equal(afterList.sessions.length, 0);
  } finally {
    await instance.close();
  }
});

test('streams a chat turn over SSE and persists the messages', async () => {
  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hola', model: 'm' }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const text = await res.text();
    assert.match(text, /event: start/);
    assert.match(text, /event: text/);
    assert.match(text, /event: done/);

    const list = await (await fetch(`${base}/api/sessions`)).json();
    assert.equal(list.sessions.length, 1);
    const detail = await (await fetch(`${base}/api/sessions/${list.sessions[0].id}`)).json();
    const assistant = detail.messages.find((m) => m.role === 'assistant');
    assert.equal(assistant.content, 'hola');
  } finally {
    await instance.close();
  }
});

test('rejects chat without input or model', async () => {
  const { instance, base } = await startServer();
  try {
    const noInput = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'm' }),
    });
    assert.equal(noInput.status, 400);

    const noModel = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hola' }),
    });
    assert.equal(noModel.status, 400);
  } finally {
    await instance.close();
  }
});

test('manages providers and active settings', async () => {
  const { instance, base } = await startServer();
  const json = { 'Content-Type': 'application/json' };
  try {
    const put = await fetch(`${base}/api/providers/deepseek`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({
        label: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-secret-1234',
        models: ['deepseek-chat'],
      }),
    });
    const data = await put.json();
    const ds = data.providers.find((p) => p.id === 'deepseek');
    assert.equal(ds.hasKey, true);
    assert.equal(ds.apiKeyHint.endsWith('1234'), true);
    assert.deepEqual(ds.models, ['deepseek-chat']);

    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ provider: 'deepseek', model: 'deepseek-chat' }),
    });
    const settings = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(settings.settings.provider, 'deepseek');
    assert.equal(settings.settings.model, 'deepseek-chat');

    const list = await (await fetch(`${base}/api/providers`)).json();
    assert.equal(list.active.provider, 'deepseek');

    const deleted = await fetch(`${base}/api/providers/deepseek`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    const after = await (await fetch(`${base}/api/providers`)).json();
    assert.equal(after.providers.find((p) => p.id === 'deepseek').hasKey, false);
  } finally {
    await instance.close();
  }
});

test('runs an evaluation over HTTP and persists the run', async () => {
  const model = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hola' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  const modelBase = `http://127.0.0.1:${model.address().port}/v1`;

  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/eval`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai-compatible',
        baseUrl: modelBase,
        models: ['mock'],
        concurrency: 1,
        tasks: [{ id: 't1', input: 'saluda', expect: { contains: 'hola' } }],
      }),
    });
    const text = await res.text();
    assert.match(text, /event: result/);
    assert.match(text, /event: summary/);
    assert.match(text, /"passed":1/);

    const runs = await (await fetch(`${base}/api/runs`)).json();
    assert.equal(runs.runs.length, 1);
    const detail = await (await fetch(`${base}/api/runs/${runs.runs[0].id}`)).json();
    assert.equal(detail.results.length, 1);
    assert.equal(detail.results[0].passed, 1);
  } finally {
    await instance.close();
    model.close();
  }
});

test('lists workspace folders and rejects invalid paths', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-folders-'));
  await mkdir(path.join(root, 'beta'));
  await mkdir(path.join(root, 'alpha'));
  await writeFile(path.join(root, 'solo-archivo.txt'), 'x');

  const { instance, base } = await startServer();
  try {
    const roots = await (await fetch(`${base}/api/folders`)).json();
    assert.ok(roots.dirs.length >= 1);
    assert.equal(roots.path, null);

    const listed = await (await fetch(`${base}/api/folders?path=${encodeURIComponent(root)}`)).json();
    assert.equal(listed.path, path.resolve(root));
    assert.deepEqual(
      listed.dirs.map((d) => d.name),
      ['alpha', 'beta']
    );
    assert.ok(listed.parent);

    const missing = await fetch(`${base}/api/folders?path=${encodeURIComponent(path.join(root, 'nope'))}`);
    assert.equal(missing.status, 400);

    const file = await fetch(`${base}/api/folders?path=${encodeURIComponent(path.join(root, 'solo-archivo.txt'))}`);
    assert.equal(file.status, 400);
  } finally {
    await instance.close();
  }
});

test('sessions and chat accept a workspace cwd', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-cwd-'));
  const { instance, base } = await startServer();
  try {
    const created = await (
      await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Con carpeta', model: 'm', cwd: root }),
      })
    ).json();
    assert.equal(created.session.cwd, path.resolve(root));

    const bad = await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Mala', cwd: path.join(root, 'nope') }),
    });
    assert.equal(bad.status, 400);

    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hola', model: 'm', cwd: root }),
    });
    const text = await res.text();
    assert.match(text, /event: start/);
    assert.ok(text.includes(`"cwd":${JSON.stringify(path.resolve(root))}`));

    const list = await (await fetch(`${base}/api/sessions`)).json();
    const fromChat = list.sessions.find((s) => s.cwd === path.resolve(root) && s.title !== 'Con carpeta');
    assert.ok(fromChat);
  } finally {
    await instance.close();
  }
});
