import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { startTelegramChannel } from '../src/lib/channels/telegram.js';

const reply = (data) => ({ ok: true, json: async () => data });

const FAKE_FRAME = new TextEncoder().encode('Path:audio\r\nFFF364MP3').buffer;

/** WebSocket falso: entrega un frame de audio y cierra con turn.end. */
class FakeWebSocket {
  constructor() {
    this.listeners = new Map();
    this.binaryType = 'arraybuffer';
    setTimeout(() => {
      this.fire('open', {});
      this.fire('message', FAKE_FRAME);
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

/** Mock de fetch que registra los envios multipart (sendVoice/sendAudio). */
function installVozFetchMock() {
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
  return { sent, updates, multipart, restore: () => { global.fetch = original; } };
}

function makeCtx(cwd, app = {}) {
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

/** Deja un proyecto ya elegido (sin pasar por el selector). */
function preselect(ctx, cwd, chatId = '7') {
  const sessionId = ctx.store.createSession({ title: 'test', provider: 'fake', model: 'm', cwd });
  ctx.store.setSetting(`telegram:chat:${chatId}`, sessionId);
  return sessionId;
}

test('el cierre del turno de Telegram no manda audio aunque la voz esté activada', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgvoz-'));
  const ctx = makeCtx(cwd, { tts: { enabled: true, voice: 'es-AR-ElenaNeural', rate: '+0%', announce: { end: true } } });
  preselect(ctx, cwd);
  const mock = installVozFetchMock();
  const original = global.WebSocket;
  global.WebSocket = FakeWebSocket;
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));
    assert.equal(mock.multipart.length, 0);
  } finally {
    global.WebSocket = original;
    channel.stop();
    mock.restore();
  }
});

test('con la voz apagada, el turno de Telegram termina sin audios', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgvoz-'));
  const ctx = makeCtx(cwd, {});
  preselect(ctx, cwd);
  const mock = installVozFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));
    assert.equal(mock.multipart.length, 0);
  } finally {
    channel.stop();
    mock.restore();
  }
});

test('la tool speak manda una nota de voz aunque la narración esté apagada', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tgspeak-'));
  const ctx = makeCtx(cwd, {});
  const mock = installVozFetchMock();
  const original = global.WebSocket;
  global.WebSocket = FakeWebSocket;
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    ctx.store.setSetting('telegram:session:sess-1', '7');
    channel.notify('sess-1', { type: 'tool_call', data: { name: 'speak', args: { texto: 'Hola, esto es una prueba' } } });
    await waitFor(() => mock.multipart.length > 0);
    assert.equal(mock.multipart[0].chatId, '7');
    assert.match(mock.multipart[0].method, /^send(Voice|Audio)$/);
  } finally {
    global.WebSocket = original;
    channel.stop();
    mock.restore();
  }
});
