import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAgentTools } from '../src/lib/agentTools.js';
import { createPromptBuilder } from '../src/lib/prompt.js';
import { startServer } from './helpers.js';
import { schemaJsonPath, schemaMarkdownPath } from '../../core/src/dbschema/index.js';

async function workspace() {
  return mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-tool-'));
}

function tools(permissions = {}) {
  const calls = [];
  const ctx = {
    config: { permissions: {} },
    effectivePermissions: () => permissions,
  };
  const admin = createAgentTools(ctx);
  const run = async (args, cwd, approve = async () => true) => {
    const watched = async (name, payload) => {
      calls.push({ name, payload });
      return approve(name, payload);
    };
    const out = await admin.execute('db_schema', args, { approve: watched, cwd });
    return { out, calls };
  };
  return { admin, run, calls };
}

test('db_schema esta registrada y no esta entre las de solo lectura', () => {
  const { admin } = tools();
  assert.equal(admin.handles('db_schema'), true);
  assert.equal(admin.readOnly.has('db_schema'), false);
  const definition = admin.definitions.find((d) => d.function.name === 'db_schema');
  assert.deepEqual(definition.function.parameters.required, ['action']);
  assert.ok(definition.function.parameters.properties.action.enum.includes('relation'));
});

test('db_schema read no pide permiso y avisa cuando no hay esquema', async () => {
  const cwd = await workspace();
  const { run, calls } = tools();
  const { out } = await run({ action: 'read' }, cwd);
  assert.match(out, /Todavía no hay esquema guardado/);
  assert.equal(calls.length, 0);
});

test('db_schema arma el esquema, lo guarda y lo devuelve', async () => {
  const cwd = await workspace();
  const { run } = tools();

  const created = await run(
    {
      action: 'table',
      table: 'usuarios',
      comment: 'cuentas',
      columns: [
        { name: 'id', type: 'INT', pk: true },
        { name: 'email', type: 'VARCHAR(255)', unique: true },
      ],
    },
    cwd
  );
  assert.match(created.out, /Tabla "usuarios" creada/);
  assert.match(created.out, /\.tamnora\/db-schema\/schema\.json/);

  await run({ action: 'table', table: 'pedidos', columns: [{ name: 'id', type: 'INT', pk: true }, { name: 'usuario_id', type: 'INT' }] }, cwd);
  const relation = await run({ action: 'relation', from: 'pedidos.usuario_id', to: 'usuarios.id' }, cwd);
  assert.match(relation.out, /FK pedidos\.usuario_id → usuarios\.id/);

  const read = await run({ action: 'read' }, cwd);
  assert.match(read.out, /# Esquema de la base/);
  assert.match(read.out, /`usuario_id` INT · NN · FK → usuarios\.id/);

  const json = JSON.parse(await readFile(schemaJsonPath(cwd), 'utf8'));
  assert.equal(json.tables.length, 2);
  const markdown = await readFile(schemaMarkdownPath(cwd), 'utf8');
  assert.match(markdown, /## Relaciones/);

  const asJson = await run({ action: 'read', format: 'json' }, cwd);
  assert.equal(JSON.parse(asJson.out).tables.length, 2);
});

test('db_schema pide permiso en las acciones de escritura y respeta el deny', async () => {
  const cwd = await workspace();
  const denied = tools();
  const res = await denied.run({ action: 'table', table: 'x', columns: [{ name: 'id', type: 'INT' }] }, cwd, async () => false);
  assert.match(res.out, /Permiso denegado para "db_schema"/);
  assert.equal(res.calls.length, 1);

  const blocked = tools({ db_schema: 'deny' });
  const res2 = await blocked.run({ action: 'table', table: 'x', columns: [{ name: 'id', type: 'INT' }] }, cwd);
  assert.match(res2.out, /Permiso denegado/);
  assert.equal(res2.calls.length, 0);
});

test('db_schema devuelve el error de validacion sin romper el turno', async () => {
  const cwd = await workspace();
  const { run } = tools();
  const bad = await run({ action: 'table', table: 'tabla con espacios' }, cwd);
  assert.match(bad.out, /No se pudo actualizar el esquema: Nombre de tabla inválido/);
  const unknown = await run({ action: 'explotar' }, cwd);
  assert.match(unknown.out, /Acción de db_schema desconocida/);
});

test('el esquema guardado se inyecta en el system prompt', async () => {
  const cwd = await workspace();
  const { run } = tools();
  await run({ action: 'table', table: 'usuarios', columns: [{ name: 'id', type: 'INT', pk: true }] }, cwd);

  const withSchema = await createPromptBuilder({ cwd, files: [], dbSchema: true })(cwd);
  assert.match(withSchema, /## Esquema de la base/);
  assert.match(withSchema, /- usuarios: id PK/);

  const without = await createPromptBuilder({ cwd, files: [], dbSchema: false })(cwd);
  assert.doesNotMatch(without, /## Esquema de la base/);
});

test('el agente crea el esquema por chat y una sesión nueva lo ve en el prompt', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-e2e-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify({ permissions: { db_schema: 'allow' } }));
  let captured = '';
  let calledTool = false;
  const provider = {
    id: 'dbschema',
    async streamChat(_config, { messages }) {
      captured = messages?.[0]?.content ?? '';
      if (messages.some((m) => m.role === 'tool' && m.name === 'db_schema')) {
        calledTool = true;
        return { content: 'esquema guardado', reasoning: '', toolCalls: [] };
      }
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: '1',
            type: 'function',
            function: {
              name: 'db_schema',
              arguments: JSON.stringify({
                action: 'table',
                table: 'usuarios',
                comment: 'cuentas',
                columns: [
                  { name: 'id', type: 'INT', pk: true },
                  { name: 'email', type: 'VARCHAR(255)', unique: true },
                ],
              }),
            },
          },
        ],
      };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    const first = await (
      await fetch(`${base}/api/sessions`, { method: 'POST', headers: json, body: JSON.stringify({ title: 'a', model: 'm', cwd }) })
    ).json();
    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ sessionId: first.session.id, model: 'm', input: 'armá el esquema' }),
      })
    ).text();
    assert.equal(calledTool, true);

    const schema = JSON.parse(await readFile(schemaJsonPath(cwd), 'utf8'));
    assert.equal(schema.tables.length, 1);
    assert.equal(schema.tables[0].name, 'usuarios');

    // Sesión nueva: el bloque llega por el system prompt, sin que el modelo lea archivos.
    captured = '';
    const second = await (
      await fetch(`${base}/api/sessions`, { method: 'POST', headers: json, body: JSON.stringify({ title: 'b', model: 'm', cwd }) })
    ).json();
    await (
      await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ sessionId: second.session.id, model: 'm', input: '¿qué tablas hay?' }),
      })
    ).text();
    assert.match(captured, /## Esquema de la base/);
    assert.match(captured, /- usuarios: id PK, email VARCHAR\(255\)/);
  } finally {
    await instance.close();
  }
});
