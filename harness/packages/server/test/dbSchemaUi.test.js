// La pestaña Base de datos en un navegador de verdad: un esquema guardado se
// tiene que ver como tarjetas con sus columnas, marcas y relaciones, y la
// pantalla no puede desbordar ni tirar errores de consola.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

// Tres tablas y dos relaciones: `crm_cobros` no tiene nada que ver con
// `crm_clientes`, que es la que se pasa por el puntero en el test. Sin una
// relación ajena, la atenuación de las demás curvas (`.dim`) no se probaba.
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
    {
      id: 't_3',
      name: 'crm_cobros',
      columns: [
        { id: 'c_6', name: 'id', type: 'INT', pk: true, nn: true },
        { id: 'c_7', name: 'vendedor_id', type: 'INT', nn: true, fk: { tableId: 't_2', columnId: 'c_4' } },
      ],
    },
  ],
};

// El arranque de la consola no es instantaneo y con la suite completa tarda mas
// que cualquier espera fija: se espera a que `boot()` marque el documento y a que
// el panel quede dibujado, en vez de dormir 400 + 500 ms.
const RECORRIDO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 10 s por espera: los dos waitFor juntos tienen que entrar en el tope de 30 s
  // que tiene cada pedido a DevTools (si no, el test moriria por el tope de CDP).
  const waitFor = async (fn, ms = 10000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      try {
        const valor = fn();
        if (valor) return valor;
      } catch (e) {
        /* todavia no */
      }
      await wait(50);
    }
    return null;
  };
  const out = {};
  out.boot = Boolean(await waitFor(() => document.documentElement.dataset.boot === 'ok'));
  document.querySelector('#more-menu button[data-tab="ajustes"]').click();
  document.getElementById('ajustes-tab-basedatos').click();
  const panel = await waitFor(() => {
    const node = document.getElementById('ajustes-panel-basedatos');
    return node.classList.contains('active') && node.querySelectorAll('.dbschema-table').length === 3 && node;
  });
  out.activo = Boolean(panel);
  if (!panel) return out;
  out.tarjetas = [...panel.querySelectorAll('.dbschema-table')].map((card) => ({
    nombre: card.querySelector('.dbschema-table-name').textContent,
    columnas: [...card.querySelectorAll('.dbschema-col')].map((row) => row.textContent),
  }));
  out.marcas = [...panel.querySelectorAll('.dbschema-mark.pk')].map((n) => n.textContent);
  out.fks = [...panel.querySelectorAll('.dbschema-col-fk')].map((n) => n.textContent.trim());
  out.relaciones = [...panel.querySelectorAll('.dbschema-relation')].map((n) => n.textContent.replace(/\\s+/g, ' ').trim());
  out.estado = document.getElementById('dbschema-status').textContent;
  // La fila con FK tiene que entrar en la tarjeta y el nombre no quedar cortado.
  out.desbordeColumnas = [...panel.querySelectorAll('.dbschema-table')].map((card) => {
    const box = card.getBoundingClientRect();
    const filas = [...card.querySelectorAll('.dbschema-col')].filter((row) => row.scrollWidth > row.clientWidth + 1);
    const fks = [...card.querySelectorAll('.dbschema-col-fk')].filter(
      (node) => node.getBoundingClientRect().right > box.right + 1
    );
    return filas.length + fks.length;
  });
  out.nombresCortados = [...panel.querySelectorAll('.dbschema-col-name')]
    .filter((node) => node.scrollWidth > node.clientWidth + 1)
    .map((node) => node.textContent);
  out.leyenda = [...panel.querySelectorAll('.dbschema-legend .dbschema-mark')].map((node) => node.textContent);
  // Con el puntero sobre una tabla se resalta su relacion, se atenuan las ajenas
  // y se marcan las tablas conectadas.
  const conClientes = panel.querySelector('.dbschema-table[data-table="crm_clientes"]');
  conClientes.dispatchEvent(new Event('pointerenter'));
  out.hover = {
    calientes: panel.querySelectorAll('#dbschema-links path.hot').length,
    atenuadas: panel.querySelectorAll('#dbschema-links path.dim').length,
    conectada: panel.querySelector('.dbschema-table[data-table="crm_vendedores"]').classList.contains('related'),
    ajena: panel.querySelector('.dbschema-table[data-table="crm_cobros"]').classList.contains('related'),
  };
  conClientes.dispatchEvent(new Event('pointerleave'));
  out.hoverFuera = panel.querySelectorAll('#dbschema-links path.hot, #dbschema-links path.dim').length;
  // "ampliar" es un boton con icono + texto: el SVG se estiraba hasta el ancho
  // libre y quedaba un icono de 47 px en un boton de 67 de alto, descentrado.
  const ampliar = document.getElementById('dbschema-expand');
  const cajaAmpliar = ampliar.getBoundingClientRect();
  const iconoAmpliar = ampliar.querySelector('svg').getBoundingClientRect();
  out.ampliar = {
    alto: Math.round(cajaAmpliar.height),
    icono: Math.round(iconoAmpliar.width) + 'x' + Math.round(iconoAmpliar.height),
    desvioV: Math.round(
      Math.abs(iconoAmpliar.top - cajaAmpliar.top - (cajaAmpliar.bottom - iconoAmpliar.bottom))
    ),
  };
  // Los de zoom son .btn.icon con el glifo como texto: .dbschema-toolbar .btn
  // (flex) les pisaba el display: grid de .btn.icon y el glifo quedaba a la
  // izquierda (25 px de desvio).
  out.zoom = ['dbschema-zoom-out', 'dbschema-zoom-in'].map((id) => {
    const boton = document.getElementById(id);
    const caja = boton.getBoundingClientRect();
    const rango = document.createRange();
    rango.selectNodeContents(boton);
    const glifo = rango.getClientRects()[0];
    return {
      id,
      caja: Math.round(caja.width) + 'x' + Math.round(caja.height),
      desvioH: Math.round(Math.abs(glifo.left - caja.left - (caja.right - glifo.right))),
    };
  });
  out.desborde = document.documentElement.scrollWidth - document.documentElement.clientWidth;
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
    { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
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
        assert.equal(r.boot, true, 'la consola no termino el arranque');
        assert.equal(r.activo, true, 'el panel no quedo activo con las tarjetas dibujadas');
        assert.deepEqual(r.tarjetas.map((t) => t.nombre), ['crm_clientes', 'crm_vendedores', 'crm_cobros']);
        assert.deepEqual(r.tarjetas[0].columnas, [
          'idINTPK',
          'nombreVARCHAR(180)NN',
          'vendedor_idINTNN→ crm_vendedores.id',
        ]);
        assert.ok(r.marcas.length >= 3, `faltan las marcas PK: ${r.marcas}`);
        assert.deepEqual(r.fks, ['→ crm_vendedores.id', '→ crm_vendedores.id']);
        assert.deepEqual(r.relaciones, [
          'crm_clientes.vendedor_id→crm_vendedores.id',
          'crm_cobros.vendedor_id→crm_vendedores.id',
        ]);
        assert.match(r.estado, /3 tablas · 7 columnas/);
        assert.deepEqual(
          r.desbordeColumnas,
          [0, 0, 0],
          `hay filas de columna que se salen de la tarjeta: ${JSON.stringify(r.desbordeColumnas)}`
        );
        assert.deepEqual(r.nombresCortados, [], `columnas con el nombre cortado: ${r.nombresCortados}`);
        assert.deepEqual(r.leyenda, ['PK', 'NN', 'UNIQUE', '→ FK'], 'falta la leyenda de marcas');
        assert.deepEqual(
          r.hover,
          { calientes: 1, atenuadas: 1, conectada: true, ajena: false },
          'el hover no resalta la relacion propia ni atenua la ajena'
        );
        assert.equal(r.hoverFuera, 0, 'al salir el puntero quedan curvas resaltadas');
        assert.ok(r.desborde <= 1, `la pagina desborda ${r.desborde}px`);
        assert.ok(r.ampliar.alto <= 40, `el boton "ampliar" mide ${r.ampliar.alto} px de alto (${label})`);
        assert.equal(r.ampliar.icono, '15x15', `el icono de "ampliar" mide ${r.ampliar.icono} (${label})`);
        assert.ok(r.ampliar.desvioV <= 1, `el icono de "ampliar" esta descentrado ${r.ampliar.desvioV} px (${label})`);
        for (const zoom of r.zoom) {
          assert.ok(zoom.desvioH <= 1, `el boton ${zoom.id} tiene el glifo descentrado ${zoom.desvioH} px (${label})`);
        }
        const ruido = (shot.consoleMessages ?? []).filter((m) => /error/i.test(m.type ?? '') && !RUIDO.test(m.text ?? ''));
        assert.deepEqual(ruido, [], `errores de consola: ${JSON.stringify(ruido)}`);
      } finally {
        await instance.close();
      }
    }
  );
}
