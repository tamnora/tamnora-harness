import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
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

test('db_schema import_sql vuelca el DDL del texto y de un archivo del workspace', async () => {
  const cwd = await workspace();
  const { run } = tools();

  const fromText = await run(
    {
      action: 'import_sql',
      sql: `CREATE TABLE usuarios (
        id INT NOT NULL PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE
      );
      CREATE TABLE pedidos (
        id INT NOT NULL PRIMARY KEY,
        usuario_id INT NOT NULL,
        FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
      );`,
    },
    cwd
  );
  assert.match(fromText.out, /DDL importado \(merge\): 2 tablas, 4 columnas, 1 relación/);

  const json = JSON.parse(await readFile(schemaJsonPath(cwd), 'utf8'));
  assert.equal(json.tables.length, 2);
  assert.match(await readFile(schemaMarkdownPath(cwd), 'utf8'), /`usuario_id` INT · NN · FK → usuarios\.id/);

  await writeFile(path.join(cwd, 'dump.sql'), 'CREATE TABLE notas (id INT NOT NULL PRIMARY KEY, texto TEXT);', 'utf8');
  const fromFile = await run({ action: 'import_sql', path: 'dump.sql' }, cwd);
  assert.match(fromFile.out, /DDL importado \(merge\): 1 tabla, 2 columnas/);
  const after = JSON.parse(await readFile(schemaJsonPath(cwd), 'utf8'));
  assert.deepEqual(after.tables.map((t) => t.name).sort(), ['notas', 'pedidos', 'usuarios']);
});

test('db_schema import_sql rechaza archivos fuera del workspace y el modo replace vacia', async () => {
  const cwd = await workspace();
  const { run } = tools();
  await run({ action: 'table', table: 'vieja', columns: [{ name: 'id', type: 'INT', pk: true }] }, cwd);

  const outside = await run({ action: 'import_sql', path: '../../etc/passwd' }, cwd);
  assert.match(outside.out, /tiene que estar dentro de la carpeta de trabajo/);

  const missing = await run({ action: 'import_sql' }, cwd);
  assert.match(missing.out, /Pasá "sql"/);

  const replaced = await run(
    { action: 'import_sql', mode: 'replace', sql: 'CREATE TABLE nueva (id INT NOT NULL PRIMARY KEY);' },
    cwd
  );
  assert.match(replaced.out, /DDL importado \(replace\): 1 tabla, 1 columnas/);
  const json = JSON.parse(await readFile(schemaJsonPath(cwd), 'utf8'));
  assert.deepEqual(json.tables.map((t) => t.name), ['nueva']);
});

test('GET /api/db-schema devuelve tablas, marcas y relaciones', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-route-'));
  await mkdir(path.join(cwd, '.tamnora', 'db-schema'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'db-schema', 'schema.json'),
    JSON.stringify({
      version: 1,
      engine: 'mariadb',
      tables: [
        {
          id: 't_1',
          name: 'usuarios',
          columns: [
            { id: 'c_1', name: 'id', type: 'INT', pk: true, nn: true },
            { id: 'c_2', name: 'email', type: 'VARCHAR(255)', unique: true },
          ],
        },
        {
          id: 't_2',
          name: 'pedidos',
          columns: [
            { id: 'c_3', name: 'id', type: 'INT', pk: true },
            { id: 'c_4', name: 'usuario_id', type: 'INT', nn: true, fk: { tableId: 't_1', columnId: 'c_1' } },
          ],
        },
      ],
    }),
    'utf8'
  );
  const { instance, base } = await startServer({ cwd });
  try {
    const data = await (await fetch(`${base}/api/db-schema`)).json();
    assert.equal(data.engine, 'mariadb');
    assert.deepEqual(data.tables.map((t) => t.name), ['usuarios', 'pedidos']);
    assert.equal(data.tables[0].columns[0].pk, true);
    assert.equal(data.tables[0].columns[1].unique, true);
    assert.equal(data.tables[1].columns[1].fk, 'usuarios.id');
    assert.deepEqual(data.relations, [{ from: 'pedidos.usuario_id', to: 'usuarios.id' }]);
    assert.match(data.markdown, /# Esquema de la base/);
    assert.match(data.root, /db-schema$/);
  } finally {
    await instance.close();
  }
});

test('GET /api/db-schema responde vacio cuando el proyecto no tiene esquema', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-empty-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const data = await (await fetch(`${base}/api/db-schema`)).json();
    assert.deepEqual(data.tables, []);
    assert.deepEqual(data.relations, []);
    assert.equal(data.markdown, '');
  } finally {
    await instance.close();
  }
});

// El esquema es del proyecto de la sesion: la consola manda `cwd` y la ruta
// tiene que leer el `.tamnora/db-schema` de esa carpeta, no el del server.
test('GET /api/db-schema lee el esquema del proyecto que pide cwd', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-cwd-'));
  const otro = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-otro-'));
  await mkdir(path.join(cwd, '.tamnora', 'db-schema'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'db-schema', 'schema.json'),
    JSON.stringify({
      version: 1,
      engine: 'mysql',
      tables: [{ id: 't_1', name: 'cuentas', x: 0, y: 0, columns: [{ id: 'c_1', name: 'id', type: 'INT', pk: true }] }],
    }),
  );
  const { instance, base } = await startServer({ cwd });
  try {
    const propio = await (await fetch(`${base}/api/db-schema?cwd=${encodeURIComponent(cwd)}`)).json();
    assert.deepEqual(propio.tables.map((t) => t.name), ['cuentas']);
    assert.ok(propio.root.startsWith(cwd), `la ruta es de la carpeta pedida: ${propio.root}`);
    const ajeno = await (await fetch(`${base}/api/db-schema?cwd=${encodeURIComponent(otro)}`)).json();
    assert.deepEqual(ajeno.tables, [], 'el otro proyecto no tiene esquema');
    const inexistente = await fetch(`${base}/api/db-schema?cwd=${encodeURIComponent(path.join(otro, 'no-existe'))}`);
    assert.equal(inexistente.status, 400);
  } finally {
    await instance.close();
  }
});

test('PUT /api/db-schema/layout guarda posiciones y hace auto layout', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-layout-'));
  await mkdir(path.join(cwd, '.tamnora', 'db-schema'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'db-schema', 'schema.json'),
    JSON.stringify({
      version: 1,
      engine: 'mysql',
      tables: [
        { id: 't_1', name: 'usuarios', x: 0, y: 0, columns: [{ id: 'c_1', name: 'id', type: 'INT', pk: true }] },
        { id: 't_2', name: 'pedidos', x: 0, y: 0, columns: [{ id: 'c_2', name: 'id', type: 'INT', pk: true }] },
      ],
    }),
    'utf8'
  );
  const { instance, base } = await startServer({ cwd });
  const json = { 'Content-Type': 'application/json' };
  try {
    const moved = await fetch(`${base}/api/db-schema/layout`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ positions: [{ table: 'usuarios', x: 40, y: 90 }] }),
    });
    assert.equal(moved.status, 200);
    const out = await moved.json();
    assert.deepEqual(out.moved, [{ table: 'usuarios', x: 40, y: 90 }]);
    const saved = JSON.parse(await readFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), 'utf8'));
    assert.equal(saved.tables.find((t) => t.name === 'usuarios').x, 40);
    assert.equal(saved.tables.find((t) => t.name === 'usuarios').y, 90);

    const auto = await fetch(`${base}/api/db-schema/layout`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ auto: true }),
    });
    assert.equal(auto.status, 200);
    const autoOut = await auto.json();
    assert.equal(autoOut.moved, 2);
    const after = JSON.parse(await readFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), 'utf8'));
    assert.ok(after.tables.some((t) => t.x > 0 || t.y > 0));

    const bad = await fetch(`${base}/api/db-schema/layout`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ positions: [{ table: 'fantasma', x: 1, y: 1 }] }),
    });
    assert.equal(bad.status, 400);
    const empty = await fetch(`${base}/api/db-schema/layout`, {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({}),
    });
    assert.equal(empty.status, 400);
  } finally {
    await instance.close();
  }
});

test('PUT /api/db-schema/layout responde 404 sin esquema', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-layout-vacio-'));
  const { instance, base } = await startServer({ cwd });
  try {
    const res = await fetch(`${base}/api/db-schema/layout`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auto: true }),
    });
    assert.equal(res.status, 404);
  } finally {
    await instance.close();
  }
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
