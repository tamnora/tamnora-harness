// El esquema en modal grande: el mismo canvas del panel se muda al dialogo, se
// arrastra ahi adentro, se maximiza a pantalla completa y al cerrar vuelve a su
// lugar. Y la tool `db_schema` deja una tarjeta en el chat con el boton para
// abrirlo, tambien al recargar la sesion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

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

const MODAL = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  const explorer = await import('/explorer.js');
  explorer.setExplorerOpen(true);
  explorer.setExplorerMode('schema');
  await wait(600);

  const modal = document.getElementById('dbschema-modal');
  const wrap = document.getElementById('dbschema-canvas-wrap');
  // El canvas no se dibuja en el panel: vive en su casa oculta hasta que se amplia.
  const panel = document.getElementById('dbschema-canvas-home');
  out.abiertoAntes = modal.open;
  out.enSuCasa = panel.contains(wrap);
  out.anchoPanel = Math.round(document.getElementById('xp-schema').getBoundingClientRect().width);

  document.getElementById('dbschema-expand').click();
  await wait(900);
  out.abierto = modal.open;
  out.enElModal = document.getElementById('dbschema-modal-body').contains(wrap);
  out.anchoModal = Math.round(wrap.getBoundingClientRect().width);
  out.curvas = document.querySelectorAll('#dbschema-links path').length;

  // Arrastre real dentro del modal.
  const card = document.querySelector('.dbschema-table[data-table="usuarios"]');
  const head = card.querySelector('.dbschema-table-head');
  const box = head.getBoundingClientRect();
  const startX = Math.round(box.left + 40);
  const startY = Math.round(box.top + 12);
  const pointer = (type, x, y, target = head) => target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
    clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse',
  }));
  pointer('pointerdown', startX, startY);
  await wait(60);
  pointer('pointermove', startX + 80, startY + 40, window);
  await wait(60);
  pointer('pointerup', startX + 80, startY + 40, window);
  await wait(700);
  out.arrastrada = { left: card.style.left, top: card.style.top };

  // Maximizar: ocupa toda la ventana sin desbordar.
  document.getElementById('dbschema-modal-max').click();
  await wait(400);
  out.maximizado = modal.classList.contains('preview-maximized');
  out.anchoMax = Math.round(modal.getBoundingClientRect().width);
  out.desbordeMax = document.documentElement.scrollWidth - document.documentElement.clientWidth;

  // Cerrar: el canvas vuelve al panel y el modal queda limpio.
  document.getElementById('dbschema-modal-close').click();
  await wait(600);
  out.cerrado = !modal.open;
  out.enElPanel = panel.contains(wrap);
  out.maximizadoAlCerrar = modal.classList.contains('preview-maximized');
  out.anchoPanelFinal = Math.round(document.getElementById('xp-schema').getBoundingClientRect().width);
  out.desborde = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  return out;
})()`;

const CHAT = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  for (let i = 0; i < 40; i += 1) {
    if (document.querySelector('.session-item')) break;
    await wait(100);
  }
  document.querySelector('.group-head')?.click();
  await wait(200);
  [...document.querySelectorAll('.session-item')]
    .find((li) => li.textContent.includes('esquema'))?.click();
  await wait(1200);
  const card = document.querySelector('.schema-card');
  out.tarjeta = Boolean(card);
  out.tablas = [...(card?.querySelectorAll('.schema-card-table') ?? [])].map((n) => n.textContent);
  out.resumen = card?.querySelector('.schema-card-head .muted')?.textContent ?? '';
  card?.querySelector('.schema-card-open')?.click();
  await wait(900);
  out.modalAbierto = document.getElementById('dbschema-modal').open;
  out.enElModal = document.getElementById('dbschema-modal-body').contains(document.getElementById('dbschema-canvas-wrap'));
  out.tarjetasDibujadas = document.querySelectorAll('.dbschema-table').length;
  return out;
})()`;

async function proyectoConEsquema() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-modal-'));
  await mkdir(path.join(cwd, '.tamnora', 'db-schema'), { recursive: true });
  await writeFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), JSON.stringify(ESQUEMA), 'utf8');
  return cwd;
}

test(
  'esquema en modal: se abre grande, se arrastra adentro, maximiza y vuelve al panel',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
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
        preScript: MODAL,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');

      assert.equal(r.abiertoAntes, false, 'el modal no deberia estar abierto de entrada');
      assert.equal(r.enSuCasa, true, 'el canvas tendria que estar en su casa del panel derecho');
      assert.equal(r.abierto, true, 'ampliar no abrio el modal');
      assert.equal(r.enElModal, true, 'el canvas no se movio al modal');
      assert.ok(r.anchoModal > r.anchoPanel, `el modal no es mas grande: ${r.anchoModal} vs ${r.anchoPanel}`);
      assert.equal(r.curvas, 1, 'las relaciones no se redibujaron en el modal');

      const x = Number.parseFloat(r.arrastrada.left);
      const y = Number.parseFloat(r.arrastrada.top);
      assert.ok(x > 40, `el arrastre en el modal no movio x: ${x}`);
      assert.ok(y > 40, `el arrastre en el modal no movio y: ${y}`);
      const saved = JSON.parse(await readFile(path.join(cwd, '.tamnora', 'db-schema', 'schema.json'), 'utf8'));
      const usuarios = saved.tables.find((t) => t.name === 'usuarios');
      assert.equal(`${usuarios.x}px`, r.arrastrada.left, 'la posicion no persistio');
      assert.equal(`${usuarios.y}px`, r.arrastrada.top, 'la posicion no persistio');

      assert.equal(r.maximizado, true, 'maximizar no aplico');
      assert.ok(r.anchoMax >= 1270, `maximizado no ocupa la ventana: ${r.anchoMax}`);
      assert.ok(r.desbordeMax <= 1, `maximizado desborda ${r.desbordeMax}px`);

      assert.equal(r.cerrado, true, 'cerrar no cerro el modal');
      assert.equal(r.enElPanel, true, 'el canvas no volvio al panel');
      assert.equal(r.maximizadoAlCerrar, false, 'el modal quedo maximizado');
      assert.ok(r.anchoPanelFinal < r.anchoModal, 'el canvas no recupero el ancho del panel');
      assert.ok(r.desborde <= 1, `la pagina desborda ${r.desborde}px`);

      const ruido = (shot.consoleMessages ?? []).filter((m) => /error/i.test(m.type ?? '') && !RUIDO.test(m.text ?? ''));
      assert.deepEqual(ruido, [], `errores de consola: ${JSON.stringify(ruido)}`);
    } finally {
      await instance.close();
    }
  }
);

test(
  'la tool db_schema deja una tarjeta en el chat que abre el modal',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-chat-'));
    await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify({ permissions: { db_schema: 'allow' } }));
    const provider = {
      id: 'dbschema',
      async streamChat(_config, { messages }) {
        if (messages.some((m) => m.role === 'tool' && m.name === 'db_schema')) {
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
                  table: 'cuentas',
                  columns: [{ name: 'id_cuenta', type: 'INT', pk: true }],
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
      const session = await (
        await fetch(`${base}/api/sessions`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ title: 'esquema', model: 'm', cwd }),
        })
      ).json();
      await (
        await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ sessionId: session.session.id, model: 'm', input: 'armá el esquema' }),
        })
      ).text();

      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: CHAT,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.tarjeta, true, 'la tarjeta del esquema no aparece en el chat');
      assert.deepEqual(r.tablas, ['cuentas']);
      assert.match(r.resumen, /1 tablas/);
      assert.equal(r.modalAbierto, true, 'el boton de la tarjeta no abrio el modal');
      assert.equal(r.enElModal, true, 'el canvas no se movio al modal');
      assert.equal(r.tarjetasDibujadas, 1);

      const ruido = (shot.consoleMessages ?? []).filter((m) => /error/i.test(m.type ?? '') && !RUIDO.test(m.text ?? ''));
      assert.deepEqual(ruido, [], `errores de consola: ${JSON.stringify(ruido)}`);
    } finally {
      await instance.close();
    }
  }
);
