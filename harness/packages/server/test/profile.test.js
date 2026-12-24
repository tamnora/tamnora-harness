import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome, readApp } from '../../core/src/index.js';
import { resolveProfile, sanitizeProfile, profilePrompt } from '../src/lib/profile.js';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer(overrides = {}) {
  const cwd = overrides.cwd ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-prof-')));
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

test('resolveProfile y sanitizeProfile normalizan los datos', () => {
  assert.deepEqual(resolveProfile({}), { address: '', assistant: '', name: '', language: '', notes: '', fields: {} });
  const next = sanitizeProfile({
    address: '  Amo  ',
    name: 'Daniel',
    language: 'es',
    notes: '  corto y al pie  ',
    fields: { 'zona horaria': 'CET', vacio: '', '  ': 'x' },
  });
  assert.equal(next.address, 'Amo');
  assert.equal(next.notes, 'corto y al pie');
  assert.deepEqual(next.fields, { 'zona horaria': 'CET' });
});

test('profilePrompt arma el bloque solo con lo que hay', () => {
  assert.equal(profilePrompt(resolveProfile({})), '');
  const block = profilePrompt({ address: 'Señor', name: 'Daniel', language: '', notes: 'Preferí respuestas cortas.', fields: { Empresa: 'Tamnora' } });
  assert.match(block, /## Sobre el usuario/);
  assert.match(block, /como: "Señor"/);
  assert.match(block, /Nombre: Daniel/);
  assert.match(block, /Notas: Preferí respuestas cortas\./);
  assert.match(block, /Empresa: Tamnora/);
  assert.ok(!block.includes('Idioma preferido'));
  assert.ok(!block.includes('## Cómo te llaman'));
  const named = profilePrompt({ assistant: 'Tammy', address: '', name: '', language: '', notes: '', fields: {} });
  assert.equal(named, '## Cómo te llaman\n- El usuario te llama "Tammy".');
  const both = profilePrompt({ assistant: 'Tammy', address: 'Señor', name: '', language: '', notes: '', fields: {} });
  assert.ok(both.indexOf('## Cómo te llaman') < both.indexOf('## Sobre el usuario'));
});

test('el perfil se guarda en app.json y se inyecta en el system prompt', async () => {
  const { instance, base, cwd } = await startServer();
  try {
    const initial = await (await fetch(`${base}/api/profile`)).json();
    assert.equal(initial.profile.address, '');

    const put = await fetch(`${base}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: 'Compañero', name: 'Daniel', language: 'es', fields: { ciudad: 'Rosario' } }),
    });
    assert.equal(put.status, 200);
    const saved = (await put.json()).profile;
    assert.equal(saved.address, 'Compañero');

    // Persistido en la casa (app.json), no solo en memoria.
    assert.equal(readApp().profile.address, 'Compañero');

    const prompt = await instance.ctx.systemPromptFor(cwd);
    assert.match(prompt, /## Sobre el usuario/);
    assert.match(prompt, /como: "Compañero"/);
    assert.match(prompt, /ciudad: Rosario/);

    const reloaded = await (await fetch(`${base}/api/profile`)).json();
    assert.equal(reloaded.profile.fields.ciudad, 'Rosario');
  } finally {
    await instance.close();
  }
});
