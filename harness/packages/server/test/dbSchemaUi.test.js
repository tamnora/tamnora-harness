// La pestaña Base de datos en un navegador de verdad: un esquema guardado se
// tiene que ver como tarjetas con sus columnas, marcas y relaciones, y la
// pantalla no puede desbordar ni tirar errores de consola.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());
const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

const ESQUEMA = {
  version: 1,
  engine: 'mariadb',
  tables: [
    {
      id: 't_1',
      name: 'crm_clientes',
      comment: 'empresas y personas',
      columns: [
        { id: 'c_1', name: 'id', type: 'INT', pk: true, nn: true },
        { id: 'c_2', name: 'nombre', type: 'VARCHAR(180)', nn: true },
        { id: 'c_3', name: 'vendedor_id', type: 'INT', nn: true, fk: { tableId: 't_2', columnId: 'c_4' } },
      ],
    },
    {
      id: 't_2',
      name: 'crm_vendedores',
      columns: [
        { id: 'c_4', name: 'id', type: 'INT', pk: true, nn: true },
        { id: 'c_5', name: 'email', type: 'VARCHAR(255)', unique: true },
      ],
    },
  ],
};

const RECORRIDO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  document.querySelector('#more-menu button[data-tab="ajustes"]').click();
  await wait(400);
  document.getElementById('ajustes-tab-basedatos').click();
  await wait(500);
  const panel = document.getElementById('ajustes-panel-basedatos');
  out.activo = panel.classList.contains('active');
  out.tarjetas = [...panel.querySelectorAll('.dbschema-table')].map((card) => ({
    nombre: card.querySelector('.dbschema-table-name').textContent,
    columnas: [...card.querySelectorAll('.dbschema-col')].map((row) => row.textContent),
  }));
  out.marcas = [...panel.querySelectorAll('.dbschema-mark.pk')].map((n) => n.textContent);
  out.fks = [...panel.querySelectorAll('.dbschema-col-fk')].map((n) => n.textContent.trim());
  out.relaciones = [...panel.querySelectorAll('.dbschema-relation')].map((n) => n.textContent.replace(/\\s+/g, ' ').trim());
  out.estado = document.getElementById('dbschema-status').textContent;
  out.desborde = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  out.errores = [];
  return out;
})()`;

async function proyectoConEsquema() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-ui-'));
  await mkdir(path.join(cwd, '.tamnora', 'db-schema'), { recursive: true });
  await writeFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), JSON.stringify(ESQUEMA), 'utf8');
  return cwd;
}

for (const [label, width, height] of [['escritorio', 1280, 800], ['movil', 390, 844]]) {
  test(
    `ajustes Base de datos (${label}): tarjetas, marcas y relaciones`,
    { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
    async () => {
      const cwd = await proyectoConEsquema();
      const { instance, base } = await startServer({ cwd });
      try {
        const shot = await captureScreenshot(base, {
          allowPrivate: true,
          width,
          height,
          waitMs: 300,
          timeoutMs: 30000,
          preScript: RECORRIDO,
        });
        const r = shot.preScriptResult;
        assert.ok(r, 'el script no devolvio resultado');
        assert.equal(r.activo, true, 'el panel quedo activo');
        assert.deepEqual(r.tarjetas.map((t) => t.nombre), ['crm_clientes', 'crm_vendedores']);
        assert.deepEqual(r.tarjetas[0].columnas, [
          'idINTPK',
          'nombreVARCHAR(180)NN',
          'vendedor_idINTNN→ crm_vendedores.id',
        ]);
        assert.ok(r.marcas.length >= 2, `faltan las marcas PK: ${r.marcas}`);
        assert.deepEqual(r.fks, ['→ crm_vendedores.id']);
        assert.deepEqual(r.relaciones, ['crm_clientes.vendedor_id→crm_vendedores.id']);
        assert.match(r.estado, /2 tablas · 5 columnas/);
        assert.ok(r.desborde <= 1, `la pagina desborda ${r.desborde}px`);
        const ruido = (shot.consoleMessages ?? []).filter((m) => /error/i.test(m.type ?? '') && !RUIDO.test(m.text ?? ''));
        assert.deepEqual(ruido, [], `errores de consola: ${JSON.stringify(ruido)}`);
      } finally {
        await instance.close();
      }
    }
  );
}
