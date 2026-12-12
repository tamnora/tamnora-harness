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

const DEFAULTS = {
  theme: 'light',
  font: 'clasico',
  chatFont: 14.5,
  scale: 1,
  presets: { light: 'paper', dark: 'mocha' },
  colors: { light: null, dark: null },
};

test('la apariencia arranca con los defaults', async () => {
  const { instance, base } = await startServer();
  try {
    const { settings } = await (await fetch(`${base}/api/settings`)).json();
    assert.deepEqual(settings.appearance, DEFAULTS);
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
          theme: 'dark',
          font: 'sistema',
          chatFont: 18,
          scale: 1.1,
          presets: { light: 'github', dark: 'mocha' },
          colors: { light: { bg: '#DFE8FF' }, dark: { text: '#e8eefc', accent: '#6bb0ff' } },
        },
      }),
    });
    assert.equal(put.status, 200);
    const saved = (await put.json()).settings.appearance;
    assert.deepEqual(saved, {
      theme: 'dark',
      font: 'sistema',
      chatFont: 18,
      scale: 1.1,
      presets: { light: 'github', dark: 'mocha' },
      colors: { light: { bg: '#dfe8ff' }, dark: { text: '#e8eefc', accent: '#6bb0ff' } },
    });
    assert.equal(readApp().appearance.theme, 'dark');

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
      body: JSON.stringify({
        appearance: {
          theme: 'inventado',
          font: 'raro',
          chatFont: 99,
          scale: 5,
          presets: { light: 'mocha', dark: 'github' },
          colors: { light: { bg: 'azul' }, dark: { text: '#12' } },
        },
      }),
    });
    const saved = (await put.json()).settings.appearance;
    assert.deepEqual(saved, {
      theme: 'light',
      font: 'clasico',
      chatFont: 20,
      scale: 1.3,
      presets: { light: 'paper', dark: 'mocha' },
      colors: { light: null, dark: null },
    });
  } finally {
    await instance.close();
  }
});

test('un body viejo (theme preset + bgLight) se migra a los dos temas', async () => {
  const { instance, base } = await startServer();
  try {
    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: { theme: 'github', bgLight: '#102', bgDark: 'nope' } }),
    });
    const saved = (await put.json()).settings.appearance;
    assert.equal(saved.theme, 'light');
    assert.deepEqual(saved.presets, { light: 'github', dark: 'mocha' });
    assert.deepEqual(saved.colors, { light: { bg: '#110022' }, dark: null });
  } finally {
    await instance.close();
  }
});

test('un colors incompleto reemplaza el slot entero (y null lo borra)', async () => {
  const { instance, base } = await startServer();
  try {
    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: { colors: { light: { bg: '#ffffff', accent: '#123456' } } } }),
    });
    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: { colors: { light: { accent: '#abcdef' } } } }),
    });
    const saved = (await put.json()).settings.appearance;
    assert.deepEqual(saved.colors.light, { accent: '#abcdef' });

    const cleared = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: { colors: { light: null } } }),
    });
    assert.equal((await cleared.json()).settings.appearance.colors.light, null);
  } finally {
    await instance.close();
  }
});
