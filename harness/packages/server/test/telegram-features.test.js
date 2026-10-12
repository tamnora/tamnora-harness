import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { createPresence } from '../src/lib/presence.js';
import { startTelegramChannel, describePermission } from '../src/lib/channels/telegram.js';

const reply = (data) => ({ ok: true, json: async () => data });

class FakeWebSocket {
  constructor() {
    this.listeners = new Map();
    this.binaryType = 'arraybuffer';
    setTimeout(() => {
      this.fire('open', {});
      this.fire('message', new TextEncoder().encode('Path:audio\r\nFFF364MP3').buffer);
      this.fire('message', 'X-RequestId:1\r\nPath:turn.end\r\n');
    }, 0);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener() {}
  send() {}
  close() {
    this.fire('close', {});
  }
  fire(type, arg) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: arg, message: 'fake' });
  }
}

function installFetchMock() {
  const sent = [];
  const multipart = [];
  const updates = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const method = String(url).split('/').pop();
    if (opts.body instanceof FormData) {
      multipart.push({ method, chatId: String(opts.body.get('chat_id') ?? '') });
      return reply({ ok: true, result: true });
    }
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (method === 'getUpdates') {
      const out = updates.splice(0, updates.length);
      if (!out.length) await new Promise((resolve) => setTimeout(resolve, 20));
      return reply({ ok: true, result: out });
    }
    if (method === 'sendMessage' || method === 'editMessageText') {
      sent.push(body);
      return reply({ ok: true, result: { message_id: sent.length } });
    }
    return reply({ ok: true, result: true });
  };
  return { sent, multipart, updates, restore: () => { global.fetch = original; } };
}

function makeCtx(cwd, { app = {}, presence } = {}) {
  const store = new Store(':memory:');
  const provider = {
    id: 'fake',
    async streamChat(_config, { onEvent }) {
      onEvent?.({ type: 'text', delta: 'listo', full: 'listo' });
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  return {
    cwd,
    config: { maxRounds: 2, permissions: {}, telegram: {} },
    app,
    presence,
    store,
    approvals: createApprovalBroker({ timeoutMs: 1000 }),
    effectiveProviderId: () => 'fake',
    effectiveModel: () => 'm',
    effectiveMode: () => 'agent',
    effectiveMcpMode: () => 'auto',
    effectiveMcpPinned: () => [],
    providerSettings: () => ({ baseUrl: 'http://127.0.0.1:1', apiKey: '' }),
    apiKeyFor: () => '',
    customProviderDefs: () => [],
    resolveProvider: () => ({ provider, config: {} }),
    getMcp: async () => null,
    systemPromptFor: async () => 'sys',
    agentTools: { definitions: [], handles: () => false, execute: async () => '' },
  };
}

async function waitFor(fn, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timeout esperando la condición');
}

function seedConversation(ctx, cwd, chatId = '7') {
  const sessionId = ctx.store.createSession({ title: 'test', provider: 'fake', model: 'm', cwd });
  ctx.store.setSetting(`telegram:chat:${chatId}`, sessionId);
  ctx.store.addMessages(sessionId, [
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: 'listo' },
  ]);
  return sessionId;
}

test('/resumen devuelve un resumen en texto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgfeat-'));
  const ctx = makeCtx(cwd);
  seedConversation(ctx, cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: '/resumen' } });
    await waitFor(() => mock.sent.some((m) => /📝 Resumen/.test(m.text ?? '')));
    const resumen = mock.sent.find((m) => /📝 Resumen/.test(m.text ?? ''));
    assert.match(resumen.text, /listo/);
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('/audioresumen devuelve el resumen como nota de voz', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgfeat-'));
  const ctx = makeCtx(cwd);
  seedConversation(ctx, cwd);
  const mock = installFetchMock();
  const original = global.WebSocket;
  global.WebSocket = FakeWebSocket;
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: '/audioresumen' } });
    await waitFor(() => mock.multipart.length > 0);
    assert.ok(mock.sent.some((m) => /📝 Resumen/.test(m.text ?? '')));
    assert.equal(mock.multipart[0].chatId, '7');
  } finally {
    global.WebSocket = original;
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('/proyecto elige una carpeta y crea la sesión ahí', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgfeat-'));
  const ctx = makeCtx(cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: `/proyecto ${cwd}` } });
    await waitFor(() => mock.sent.some((m) => /Proyecto «/.test(m.text ?? '')));
    const sessionId = ctx.store.getSetting('telegram:chat:7');
    assert.ok(sessionId);
    assert.equal(ctx.store.getSession(sessionId).cwd, cwd);
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('notify avisa de un proyecto abierto, con el nombre del proyecto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgfeat-'));
  const presence = createPresence();
  const ctx = makeCtx(cwd, { presence });
  const sessionId = ctx.store.createSession({ title: 'consola', provider: 'fake', model: 'm', cwd });
  presence.touch([sessionId]);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, {
    token: 'x',
    allowedChatIds: ['7'],
    notify: { enabled: true },
    log: () => {},
  });
  try {
    channel.notify(sessionId, { type: 'done', data: { content: 'hecho', rounds: 1, toolCalls: 0, durationMs: 5 } });
    await waitFor(() => mock.sent.some((m) => /Sesión terminada/.test(m.text ?? '')));
    const msg = mock.sent.find((m) => /Sesión terminada/.test(m.text ?? ''));
    assert.match(msg.text, new RegExp(`\\[${path.basename(cwd)}\\]`));
    assert.match(msg.text, /hecho/);
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('notify no avisa si el proyecto no está abierto en la consola', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgfeat-'));
  const ctx = makeCtx(cwd, { presence: createPresence() });
  const sessionId = ctx.store.createSession({ title: 'consola', provider: 'fake', model: 'm', cwd });
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, {
    token: 'x',
    allowedChatIds: ['7'],
    notify: { enabled: true },
    log: () => {},
  });
  try {
    channel.notify(sessionId, { type: 'done', data: { content: 'hecho' } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(mock.sent.length, 0);
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('notify de permiso incluye el proyecto y los botones', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgfeat-'));
  const presence = createPresence();
  const ctx = makeCtx(cwd, { presence });
  const sessionId = ctx.store.createSession({ title: 'consola', provider: 'fake', model: 'm', cwd });
  presence.touch([sessionId]);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, {
    token: 'x',
    allowedChatIds: ['7'],
    notify: { enabled: true },
    log: () => {},
  });
  try {
    channel.notify(sessionId, {
      type: 'permission',
      data: { askId: 'ask-1', sessionId, name: 'bash', args: { command: 'npm test' } },
    });
    await waitFor(() => mock.sent.some((m) => /Permiso:/.test(m.text ?? '')));
    const msg = mock.sent.find((m) => /Permiso:/.test(m.text ?? ''));
    assert.match(msg.text, new RegExp(`\\[${path.basename(cwd)}\\]`));
    assert.match(msg.text, /ejecutar un comando/);
    assert.match(msg.text, /npm test/);
    const datas = msg.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(datas.includes('perm:ask-1:allow'));
    assert.ok(datas.includes('perm:ask-1:all'));
    assert.ok(datas.includes('perm:ask-1:deny'));
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});

test('describePermission explica la accion sin volcar el JSON', () => {
  assert.deepEqual(describePermission('bash', { command: 'npm test' }), {
    action: 'ejecutar un comando en el proyecto',
    detail: 'npm test',
  });
  const write = describePermission('write', { path: 'nota.txt', content: 'hola mundo' });
  assert.match(write.action, /escribir el archivo nota\.txt/);
  assert.match(write.detail, /Contenido: 10 B/);
  assert.doesNotMatch(write.detail, /hola mundo/);
  assert.match(describePermission('edit', { path: 'a.js', oldString: 'const a = 1;' }).detail, /const a = 1;/);
  assert.match(describePermission('screenshot', { url: 'http://127.0.0.1:5173' }).detail, /127\.0\.0\.1/);
  assert.match(describePermission('desconocida', { x: 1 }).action, /desconocida/);
});
