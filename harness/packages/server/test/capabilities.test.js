// Autonomia del agente: bloque de capacidades en el prompt, instalacion de
// MCPs/skills/plugins con verificacion, alcance por proyecto y politica de
// permisos por tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';

/** Provider que llama una tool y despues devuelve texto. */
function toolProvider(name, args, capture = {}) {
  let calls = 0;
  return {
    id: 'tool',
    async streamChat(_config, { messages }) {
      calls += 1;
      const done = messages.some((m) => m.role === 'tool');
      if (done) {
        capture.result = messages.find((m) => m.role === 'tool')?.content ?? '';
        capture.system = messages.find((m) => m.role === 'system')?.content ?? '';
        return { content: 'listo', reasoning: '', toolCalls: [] };
      }
      capture.calls = calls;
      capture.system = messages.find((m) => m.role === 'system')?.content ?? '';
      return {
        content: '',
        reasoning: '',
        toolCalls: [{ id: 't1', function: { name, arguments: JSON.stringify(args) } }],
      };
    },
  };
}

async function chat(base, body) {
  const created = await (
    await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 't', model: 'm' }),
    })
  ).json();
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: created.session.id, model: 'm', ...body }),
  });
  await res.text();
  return created.session.id;
}

test('el prompt de agente anuncia las capacidades de instalacion', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-cap-'));
  const capture = {};
  const provider = toolProvider('list_skills', {}, capture);
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await chat(base, { input: 'hola' });
    assert.match(capture.system, /Si te falta una herramienta/);
    assert.match(capture.system, /install_mcp/);
    assert.match(capture.system, /install_skill/);
    assert.match(capture.system, /install_plugin/);
    // La lista de tools locales sale del core (no esta hardcodeada).
    assert.match(capture.system, /show_chart/);
    assert.match(capture.system, /preview_url/);
  } finally {
    await instance.close();
  }
});

test('en modo plan el bloque de capacidades no promete tools de administracion', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-cap-plan-'));
  const capture = {};
  const provider = toolProvider('list_skills', {}, capture);
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await chat(base, { input: 'hola', mode: 'plan' });
    assert.match(capture.system, /solo investigas/);
    assert.doesNotMatch(capture.system, /install_mcp\{ registry \}/);
  } finally {
    await instance.close();
  }
});

test('install_mcp verifica la conexion y reporta el error', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mcp-check-'));
  const capture = {};
  const provider = toolProvider('install_mcp', { id: 'roto', command: 'no-existe-este-comando-xyz' }, capture);
  const { instance, base } = await startServer({
    cwd,
    loadMcp: true,
    resolveProvider: () => ({ provider, config: {} }),
  });
  try {
    await chat(base, { input: 'instalá', yes: true });
    assert.match(capture.result, /NO se pudo conectar/);
    assert.match(capture.result, /no-existe-este-comando-xyz/);
  } finally {
    await instance.close();
  }
});

test('install_mcp conecta de verdad y anuncia las tools', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mcp-ok-'));
  const capture = {};
  const provider = toolProvider(
    'install_mcp',
    { id: 'eco', command: 'node', args: ['harness/scripts/mcp-echo-server.mjs'] },
    capture
  );
  const { instance, base } = await startServer({
    cwd,
    loadMcp: true,
    resolveProvider: () => ({ provider, config: {} }),
  });
  try {
    await chat(base, { input: 'instalá', yes: true });
    assert.match(capture.result, /registrado y conectado/);
    assert.match(capture.result, /tools disponibles/);
  } finally {
    await instance.close();
  }
});

test('install_skill con scope project escribe en la carpeta de la sesion', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-skill-scope-'));
  const capture = {};
  const provider = toolProvider(
    'install_skill',
    { id: 'mi-skill', content: '---\nname: Mi skill\n---\nCuerpo.', scope: 'project' },
    capture
  );
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await chat(base, { input: 'instalá la skill', yes: true });
    assert.match(capture.result, /instalada en el proyecto/);
    const file = path.join(cwd, '.tamnora', 'skills', 'mi-skill', 'SKILL.md');
    const content = await readFile(file, 'utf8');
    assert.match(content, /Cuerpo\./);
  } finally {
    await instance.close();
  }
});

test('install_plugin crea el plugin y la tool queda disponible', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-plugin-'));
  const capture = {};
  const plugin = [
    "export default {",
    "  name: 'demo',",
    "  tools: [{ name: 'saludar', description: 'saluda', parameters: { quien: { type: 'string' } },",
    "    handler: (args) => `Hola ${args.quien}` }],",
    '};',
  ].join('\n');
  const provider = toolProvider('install_plugin', { id: 'demo', content: plugin }, capture);
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await chat(base, { input: 'creá el plugin', yes: true });
    assert.match(capture.result, /Plugin "demo" instalado/);
    assert.match(capture.result, /plugin__demo__saludar/);

    // La tool esta cargada: el registro de plugins la expone.
    const plugins = await (await fetch(`${base}/api/plugins?cwd=${encodeURIComponent(cwd)}`)).json();
    assert.ok(plugins.plugins.some((p) => p.name === 'plugin__demo__saludar'));
  } finally {
    await instance.close();
  }
});

test('un MCP de alcance project solo aplica a su proyecto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-mcp-scope-'));
  const other = await mkdtemp(path.join(tmpdir(), 'tamnora-mcp-otro-'));
  const capture = {};
  const provider = toolProvider(
    'install_mcp',
    { id: 'eco', command: 'node', args: ['harness/scripts/mcp-echo-server.mjs'], scope: 'project' },
    capture
  );
  const { instance, base } = await startServer({
    cwd,
    loadMcp: true,
    resolveProvider: () => ({ provider, config: {} }),
  });
  try {
    await chat(base, { input: 'instalá', yes: true });
    // La vista de gestion muestra todos los servidores.
    const all = await (await fetch(`${base}/api/mcp`)).json();
    const eco = all.servers.find((s) => s.id === 'eco');
    assert.equal(eco.scope, 'project');
    assert.equal(eco.cwd, cwd);
    // La vista por proyecto filtra los de alcance `project`.
    const otherList = await (await fetch(`${base}/api/mcp?cwd=${encodeURIComponent(other)}`)).json();
    assert.ok(!otherList.servers.some((s) => s.id === 'eco'));
    const mine = await (await fetch(`${base}/api/mcp?cwd=${encodeURIComponent(cwd)}`)).json();
    assert.ok(mine.servers.some((s) => s.id === 'eco'));
  } finally {
    await instance.close();
  }
});

test('install_agent registra un subagente en el proyecto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-agent-'));
  const capture = {};
  const provider = toolProvider(
    'install_agent',
    { id: 'revisor', description: 'Revisa cambios', mode: 'plan', body: 'Revisá el diff.' },
    capture
  );
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await chat(base, { input: 'creá el subagente', yes: true });
    assert.match(capture.result, /Subagente "revisor" registrado/);
    const file = path.join(cwd, '.tamnora', 'agents', 'revisor.md');
    const content = await readFile(file, 'utf8');
    assert.match(content, /mode: plan/);
    assert.match(content, /Revisá el diff\./);
    // El subagente queda disponible para delegar.
    const agents = await (await fetch(`${base}/api/agents?cwd=${encodeURIComponent(cwd)}`)).json();
    assert.ok(agents.agents.some((a) => a.id === 'revisor'));
  } finally {
    await instance.close();
  }
});

test('la politica de permisos se guarda y se aplica por tool', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-perms-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permissions: { install_skill: 'allow', 'mcp__*': 'deny', write: '' } }),
    });
    const data = await put.json();
    assert.equal(data.settings.permissions.install_skill, 'allow');
    assert.equal(data.settings.permissions['mcp__*'], 'deny');
    assert.ok(!('write' in data.settings.permissions));
  } finally {
    await instance.close();
  }
});

test('los hooks se recargan sin reiniciar el server', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-reload-'));
  await mkdir(path.join(cwd, '.tamnora', 'hooks'), { recursive: true });
  await writeFile(
    path.join(cwd, 'tamnora.json'),
    JSON.stringify({ hooks: ['.tamnora/hooks/*.mjs'], plugins: ['.tamnora/plugins/*.mjs'] })
  );
  const { instance, base } = await startServer({ cwd });
  try {
    const before = await (await fetch(`${base}/api/hooks`)).json();
    assert.equal(before.hooks.length, 0);
    await writeFile(
      path.join(cwd, '.tamnora', 'hooks', 'nuevo.mjs'),
      "export default { name: 'nuevo', events: { 'run.start': () => {} } };\n"
    );
    const reload = await fetch(`${base}/api/hooks/reload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd }),
    });
    const data = await reload.json();
    assert.ok(data.hooks.some((h) => h.id === 'nuevo'));
  } finally {
    await instance.close();
  }
});

test('install_hook habilita los hooks del proyecto y los recarga', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-hook-'));
  const capture = {};
  const hook = "export default { name: 'auditar', events: { 'run.start': () => {} } };\n";
  const provider = toolProvider('install_hook', { id: 'auditar', content: hook }, capture);
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  try {
    await chat(base, { input: 'creá el hook', yes: true });
    assert.match(capture.result, /Hook "auditar" instalado/);
    const hooks = await (await fetch(`${base}/api/hooks?cwd=${encodeURIComponent(cwd)}`)).json();
    assert.ok(hooks.hooks.some((h) => h.id === 'auditar'));
  } finally {
    await instance.close();
  }
});
