import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome, scopeDirective, STRICT_SCOPE_PROMPT } from '../../core/src/index.js';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer(overrides = {}) {
  const cwd = overrides.cwd ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-scope-')));
  setHome(cwd);
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
    ...overrides,
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url, cwd };
}

test('scopeDirective devuelve el bloque solo cuando esta activo', () => {
  assert.equal(scopeDirective(false), '');
  assert.equal(scopeDirective(true), STRICT_SCOPE_PROMPT);
  assert.match(STRICT_SCOPE_PROMPT, /EXACTAMENTE/);
});

test('el toggle estricto se persiste y se inyecta en el system prompt', async () => {
  const { instance, base, cwd } = await startServer();
  const put = (body) =>
    fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    const initial = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(initial.settings.strictScope, false);

    let prompt = await instance.ctx.systemPromptFor(cwd);
    assert.ok(!prompt.includes(STRICT_SCOPE_PROMPT), 'sin el toggle el prompt no trae la directiva');

    const saved = await put({ strictScope: true });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).settings.strictScope, true);

    prompt = await instance.ctx.systemPromptFor(cwd);
    assert.ok(prompt.includes(STRICT_SCOPE_PROMPT), 'con el toggle on la directiva entra al prompt');

    const reloaded = await (await fetch(`${base}/api/settings`)).json();
    assert.equal(reloaded.settings.strictScope, true);

    await put({ strictScope: false });
    prompt = await instance.ctx.systemPromptFor(cwd);
    assert.ok(!prompt.includes(STRICT_SCOPE_PROMPT), 'apagarlo la saca del prompt');
  } finally {
    await instance.close();
  }
});
