// Acciones sobre la máquina (apagar/reiniciar, arranque automático) y el modo
// full autónomo de una sesión. Los efectos reales se inyectan: un test no puede
// apagar la máquina ni tocar el Startup del usuario.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer, readSse } from './helpers.js';
import { powerCommand } from '../src/lib/power.js';

const json = { 'Content-Type': 'application/json' };

async function newSession(base, cwd) {
  const created = await (
    await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ title: 't', model: 'm', cwd }),
    })
  ).json();
  return created.session.id;
}

test('powerCommand arma el comando por plataforma', () => {
  assert.deepEqual(powerCommand('restart', 'win32'), { command: 'shutdown', args: ['/r', '/t', '5'] });
  assert.deepEqual(powerCommand('shutdown', 'win32'), { command: 'shutdown', args: ['/s', '/t', '5'] });
  assert.match(powerCommand('restart', 'darwin').args.at(-1), /restart/);
  assert.deepEqual(powerCommand('shutdown', 'linux'), { command: 'shutdown', args: ['-h', 'now'] });
  // Una accion que no existe no arma nada.
  assert.equal(powerCommand('formatear', 'win32'), null);
});

test('POST /api/power dispara la accion y responde 202', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-power-'));
  const { instance, base } = await startServer({ cwd });
  const pedidos = [];
  instance.ctx.spawnPower = ({ action }) => {
    pedidos.push(action);
    return { ok: true, pid: 4321, command: `shutdown /t ${action === 'restart' ? '/r' : '/s'}` };
  };
  try {
    const res = await fetch(`${base}/api/power`, { method: 'POST', headers: json, body: JSON.stringify({ action: 'restart' }) });
    assert.equal(res.status, 202);
    const data = await res.json();
    assert.equal(data.action, 'restart');
    assert.equal(data.command, 'shutdown /t /r');
    assert.deepEqual(pedidos, ['restart']);
  } finally {
    await instance.close();
  }
});

test('POST /api/power rechaza una accion invalida sin tocar la máquina', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-power-'));
  const { instance, base } = await startServer({ cwd });
  let llamado = false;
  instance.ctx.spawnPower = () => {
    llamado = true;
    return { ok: true };
  };
  try {
    const res = await fetch(`${base}/api/power`, { method: 'POST', headers: json, body: JSON.stringify({ action: 'formatear' }) });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /accion invalida/);
    assert.equal(llamado, false);
  } finally {
    await instance.close();
  }
});

test('GET /api/autostart informa el estado', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-autostart-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const res = await fetch(`${base}/api/autostart`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(typeof data.installed, 'boolean');
    assert.ok(data.path, 'el estado dice dónde vive el lanzador');
    assert.equal(data.platform, process.platform);
  } finally {
    await instance.close();
  }
});

test('POST /api/autostart instala y quita con el CLI', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-autostart-'));
  const { instance, base } = await startServer({ cwd });
  const acciones = [];
  instance.ctx.runAutostart = async (action) => {
    acciones.push(action);
    return { ok: true, installed: action === 'install', path: '/x/Tamnora.lnk', output: `autostart ${action}` };
  };
  try {
    const alta = await fetch(`${base}/api/autostart`, { method: 'POST', headers: json, body: JSON.stringify({ action: 'install' }) });
    assert.equal(alta.status, 200);
    assert.match((await alta.json()).output, /autostart install/);

    const baja = await fetch(`${base}/api/autostart`, { method: 'POST', headers: json, body: JSON.stringify({ action: 'remove' }) });
    assert.equal(baja.status, 200);
    assert.deepEqual(acciones, ['install', 'remove']);
  } finally {
    await instance.close();
  }
});

test('POST /api/autostart valida la accion y propaga el fallo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-autostart-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const invalida = await fetch(`${base}/api/autostart`, { method: 'POST', headers: json, body: JSON.stringify({ action: 'pausar' }) });
    assert.equal(invalida.status, 400);

    instance.ctx.runAutostart = async () => ({ ok: false, error: 'no se pudo crear el acceso directo' });
    const fallo = await fetch(`${base}/api/autostart`, { method: 'POST', headers: json, body: JSON.stringify({ action: 'install' }) });
    assert.equal(fallo.status, 500);
    assert.match((await fallo.json()).error, /acceso directo/);
  } finally {
    await instance.close();
  }
});

test('GET/POST /api/sessions/:id/autonomy enciende y apaga el full autónomo', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-auto-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const id = await newSession(base, cwd);
    const estado = async () => (await (await fetch(`${base}/api/sessions/${id}/autonomy`)).json()).autonomy;
    assert.equal(await estado(), false, 'arranca apagado');

    const on = await fetch(`${base}/api/sessions/${id}/autonomy`, { method: 'POST', headers: json, body: JSON.stringify({ on: true }) });
    assert.equal(on.status, 200);
    assert.equal((await on.json()).autonomy, true);
    assert.equal(await estado(), true);

    await fetch(`${base}/api/sessions/${id}/autonomy`, { method: 'POST', headers: json, body: JSON.stringify({ on: false }) });
    assert.equal(await estado(), false);

    const inexistente = await fetch(`${base}/api/sessions/nope/autonomy`, { method: 'POST', headers: json, body: JSON.stringify({ on: true }) });
    assert.equal(inexistente.status, 404);
  } finally {
    await instance.close();
  }
});

test('full autónomo: ask_user se responde solo y no abre formulario', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-auto-'));
  let visto = '';
  const provider = {
    id: 'auto',
    async streamChat(_config, { messages }) {
      const toolMsg = messages.filter((m) => m.role === 'tool' && m.name === 'ask_user').pop();
      if (toolMsg) {
        visto = String(toolMsg.content ?? '');
        return { content: 'listo', reasoning: '', toolCalls: [] };
      }
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: '1',
            type: 'function',
            function: {
              name: 'ask_user',
              arguments: JSON.stringify({ title: 't', questions: [{ id: 'q', label: '¿Sigo?', type: 'text' }] }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const id = await newSession(base, cwd);
    await fetch(`${base}/api/sessions/${id}/autonomy`, { method: 'POST', headers: json, body: JSON.stringify({ on: true }) });

    const frames = await readSse(
      `${base}/api/chat`,
      { method: 'POST', headers: json, body: JSON.stringify({ sessionId: id, model: 'm', input: 'hola' }) },
      (_data, event) => event === 'done',
      8000
    );

    assert.equal(frames.some((f) => f.event === 'question'), false, 'no se le pregunta nada a un humano');
    assert.match(visto, /decidí vos/, `el modelo recibe la directiva de decidir solo (vio: ${visto})`);
  } finally {
    await instance.close();
  }
});

test('sin full autónomo el formulario de ask_user sí se emite', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-auto-'));
  const provider = {
    id: 'manual',
    async streamChat() {
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: '1',
            type: 'function',
            function: {
              name: 'ask_user',
              arguments: JSON.stringify({ title: 't', questions: [{ id: 'q', label: '¿Sigo?', type: 'text' }] }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    const id = await newSession(base, cwd);
    const frames = await readSse(
      `${base}/api/chat`,
      { method: 'POST', headers: json, body: JSON.stringify({ sessionId: id, model: 'm', input: 'hola' }) },
      (_data, event) => event === 'question',
      8000
    );
    assert.ok(frames.some((f) => f.event === 'question'), 'sin full autónomo el formulario se muestra');
  } finally {
    await instance.close();
  }
});
