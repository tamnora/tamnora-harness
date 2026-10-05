import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../../core/src/index.js';
import { createApprovalBroker } from '../src/lib/approvals.js';
import { startTelegramChannel } from '../src/lib/channels/telegram.js';

const reply = (data) => ({ ok: true, json: async () => data });

function installFetchMock() {
  const sent = [];
  const updates = [];
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const method = String(url).split('/').pop();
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
  return { sent, updates, restore: () => { global.fetch = original; } };
}

function makeCtx(cwd) {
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
    app: {},
    store,
    approvals: createApprovalBroker({ timeoutMs: 1000 }),
    effectiveProviderId: () => 'fake',
    effectiveModel: () => 'm',
    effectiveMode: () => 'agent',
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

test('el canal de Telegram cierra el turno y muestra el panel', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tg-'));
  const ctx = makeCtx(cwd);
  const mock = installFetchMock();
  const channel = startTelegramChannel(ctx, { token: 'x', allowedChatIds: ['7'], log: () => {} });
  try {
    mock.updates.push({ update_id: 1, message: { chat: { id: 7 }, text: 'hola' } });
    await waitFor(() => mock.sent.some((m) => /✓ terminado/.test(m.text ?? '')));
    const completion = mock.sent.find((m) => /✓ terminado/.test(m.text ?? ''));
    assert.match(completion.text, /listo/);
    assert.match(completion.text, /1 ronda/);

    mock.updates.push({ update_id: 2, message: { chat: { id: 7 }, text: '/menu' } });
    await waitFor(() => mock.sent.some((m) => m.reply_markup?.inline_keyboard));
    const menu = mock.sent.find((m) => m.reply_markup?.inline_keyboard);
    const datas = menu.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    assert.ok(datas.includes('mode:plan'));
    assert.ok(datas.includes('menu:models'));
    assert.ok(datas.includes('menu:stop'));
  } finally {
    channel.stop();
    mock.restore();
    ctx.store.close();
  }
});
