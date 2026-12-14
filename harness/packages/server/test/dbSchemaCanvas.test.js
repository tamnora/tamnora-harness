// El canvas del esquema en un navegador de verdad: las tarjetas se arrastran y
// la posición queda guardada en schema.json, el auto layout reubica, las
// relaciones se dibujan como curvas y el panel no desborda la página.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());
const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

const ESQUEMA = {
  version: 1,
  engine: 'mysql',
  tables: [
    {
      id: 't_1',
      name: 'usuarios',
      x: 40,
      y: 40,
      columns: [
        { id: 'c_1', name: 'id', type: 'INT', pk: true, nn: true },
        { id: 'c_2', name: 'email', type: 'VARCHAR(255)', unique: true },
      ],
    },
    {
      id: 't_2',
      name: 'pedidos',
      x: 420,
      y: 160,
      columns: [
        { id: 'c_3', name: 'id', type: 'INT', pk: true, nn: true },
        { id: 'c_4', name: 'usuario_id', type: 'INT', nn: true, fk: { tableId: 't_1', columnId: 'c_1' } },
      ],
    },
  ],
};

const RECORRIDO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { pasos: [] };
  document.querySelector('#more-menu button[data-tab="ajustes"]').click();
  await wait(400);
  document.getElementById('ajustes-tab-basedatos').click();
  await wait(700);

  const canvas = document.getElementById('dbschema-canvas');
  const card = document.querySelector('.dbschema-table[data-table="usuarios"]');
  const head = card.querySelector('.dbschema-table-head');
  const antes = { left: card.style.left, top: card.style.top };

  // Arrastre real con eventos de puntero sobre la cabecera.
  const box = head.getBoundingClientRect();
  const startX = Math.round(box.left + 40);
  const startY = Math.round(box.top + 12);
  const pointer = (type, x, y, target = head) => target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
    clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse',
  }));
  pointer('pointerdown', startX, startY);
  await wait(60);
  pointer('pointermove', startX + 120, startY + 60, window);
  await wait(60);
  out.pasos.push({ step: 'arrastrando', left: card.style.left, top: card.style.top });
  pointer('pointerup', startX + 120, startY + 60, window);
  await wait(700);
  out.estadoGuardado = document.getElementById('dbschema-save').textContent;

  out.antes = antes;
  out.despues = { left: card.style.left, top: card.style.top };
  out.curvas = document.querySelectorAll('#dbschema-links path').length;
  out.zoom = document.getElementById('dbschema-zoom').textContent;

  document.getElementById('dbschema-zoom-in').click();
  await wait(120);
  out.zoomIn = document.getElementById('dbschema-zoom').textContent;
  out.canvasZoom = canvas.style.zoom;

  // El PUT del auto layout responde cuando puede: se espera a que el canvas
  // redibuje las tarjetas en vez de una espera fija (con la suite completa la
  // respuesta llegaba despues y el DOM quedaba con la posicion vieja).
  const posiciones = () => [...document.querySelectorAll('.dbschema-table')]
    .map((n) => n.style.left + '/' + n.style.top).join('|');
  const antesDelAuto = posiciones();
  document.getElementById('dbschema-auto').click();
  for (let i = 0; i < 100 && posiciones() === antesDelAuto; i += 1) await wait(100);
  out.trasAuto = [...document.querySelectorAll('.dbschema-table')].map((n) => ({
    name: n.dataset.table, left: n.style.left, top: n.style.top,
  }));
  out.curvasTrasAuto = document.querySelectorAll('#dbschema-links path').length;
  out.desborde = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  out.wrapDesborda = (() => {
    const wrap = document.getElementById('dbschema-canvas-wrap');
    return wrap.scrollWidth - wrap.clientWidth;
  })();
  return out;
})()`;

async function proyectoConEsquema() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-canvas-'));
  await mkdir(path.join(cwd, '.tamnora', 'db-schema'), { recursive: true });
  await writeFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), JSON.stringify(ESQUEMA), 'utf8');
  return cwd;
}

test(
  'canvas del esquema: arrastre, persistencia, zoom y auto layout',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const cwd = await proyectoConEsquema();
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: RECORRIDO,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');

      // Las coordenadas iniciales son las del schema.json.
      assert.equal(r.antes.left, '40px');
      assert.equal(r.antes.top, '40px');
      const arrastrando = r.pasos.find((p) => p.step === 'arrastrando');
      assert.notEqual(arrastrando.left, r.antes.left, 'el arrastre no movio la tarjeta');
      assert.equal(r.despues.left, arrastrando.left, 'al soltar la tarjeta volvio atras');

      // Un arrastre de +120/+60 px deja la tarjeta mas a la derecha y abajo.
      const finalX = Number.parseFloat(r.despues.left);
      const finalY = Number.parseFloat(r.despues.top);
      assert.ok(finalX > 40, `x no crecio: ${finalX}`);
      assert.ok(finalY > 40, `y no crecio: ${finalY}`);

      // La curva de la relación existe y el zoom responde.
      assert.equal(r.curvas, 1);
      assert.equal(r.zoom, '100%');
      assert.equal(r.zoomIn, '110%');
      assert.equal(r.canvasZoom, '1.1');

      // El auto layout reubica las dos tablas sin desbordar la pagina.
      assert.equal(r.trasAuto.length, 2);
      assert.ok(r.trasAuto.some((t) => t.left !== '40px' || t.top !== '40px'));
      assert.equal(r.curvasTrasAuto, 1);
      assert.ok(r.desborde <= 1, `la pagina desborda ${r.desborde}px`);
      assert.ok(r.wrapDesborda >= 0);

      // Lo que quedo en disco es la ultima posicion (el auto layout).
      const saved = JSON.parse(await readFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), 'utf8'));
      const porNombre = new Map(r.trasAuto.map((t) => [t.name, t]));
      for (const table of saved.tables) {
        assert.equal(`${table.x}px`, porNombre.get(table.name).left, `${table.name} x no persistio`);
        assert.equal(`${table.y}px`, porNombre.get(table.name).top, `${table.name} y no persistio`);
      }

      const ruido = (shot.consoleMessages ?? []).filter((m) => /error/i.test(m.type ?? '') && !RUIDO.test(m.text ?? ''));
      assert.deepEqual(ruido, [], `errores de consola: ${JSON.stringify(ruido)}`);
    } finally {
      await instance.close();
    }
  }
);
