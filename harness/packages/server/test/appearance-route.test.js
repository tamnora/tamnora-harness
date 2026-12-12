import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome, readApp } from '../../core/src/index.js';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer(overrides = {}) {
  const cwd = overrides.cwd ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-app-')));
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

test('la apariencia arranca con los defaults', async () => {
  const { instance, base } = await startServer();
  try {
    const { settings } = await (await fetch(`${base}/api/settings`)).json();
    assert.deepEqual(settings.appearance, {
      theme: 'paper',
      font: 'clasico',
      chatFont: 14.5,
      scale: 1,
      bgLight: '',
      bgDark: '',
    });
  } finally {
    await instance.close();
  }
});

test('la apariencia se guarda en app.json y se valida', async () => {
  const { instance, base } = await startServer();
  try {
    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appearance: {
          theme: 'github',
          font: 'sistema',
          chatFont: 18,
          scale: 1.1,
          bgLight: '#DFE8FF',
          bgDark: '#101820',
        },
      }),
    });
    assert.equal(put.status, 200);
    const saved = (await put.json()).settings.appearance;
    assert.deepEqual(saved, {
      theme: 'github',
      font: 'sistema',
      chatFont: 18,
      scale: 1.1,
      bgLight: '#dfe8ff',
      bgDark: '#101820',
    });
    assert.equal(readApp().appearance.theme, 'github');
    assert.equal(readApp().appearance.bgDark, '#101820');

    const reloaded = (await (await fetch(`${base}/api/settings`)).json()).settings.appearance;
    assert.deepEqual(reloaded, saved);
  } finally {
    await instance.close();
  }
});

test('la apariencia rechaza valores fuera de rango', async () => {
  const { instance, base } = await startServer();
  try {
    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: { theme: 'inventado', font: 'raro', chatFont: 99, scale: 5 } }),
    });
    const saved = (await put.json()).settings.appearance;
    assert.deepEqual(saved, { theme: 'paper', font: 'clasico', chatFont: 20, scale: 1.3, bgLight: '', bgDark: '' });
  } finally {
    await instance.close();
  }
});

test('un color de fondo invalido se guarda como "sin fondo"', async () => {
  const { instance, base } = await startServer();
  try {
    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: { theme: 'dark', bgLight: 'azul', bgDark: '#102' } }),
    });
    const saved = (await put.json()).settings.appearance;
    assert.equal(saved.bgLight, '');
    assert.equal(saved.bgDark, '#110022');
  } finally {
    await instance.close();
  }
});
