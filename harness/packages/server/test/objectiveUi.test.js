// La UI del objetivo (chip del composer + formulario) manejada en un navegador de
// verdad. Sin esto, un handler roto o un diálogo que no cierra solo se descubre
// usándolo. Se saltea si no hay Chrome/Edge/Chromium.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // El boot de la consola es por HTTP, asi que se espera por condicion y no por un
  // tiempo fijo: con la maquina cargada los tiempos fijos no alcanzan (asi fallaba
  // de forma intermitente). loadModes() llena las opciones del <select id="mode">.
  const waitFor = async (fn, ms = 10000, step = 50) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      try {
        if (fn()) return true;
      } catch (e) {
        /* todavia no */
      }
      await wait(step);
    }
    return false;
  };
  const out = {};
  // La carga inicial (auth + health + providers + modos) es lo que mas tarda con la
  // maquina saturada: se le da un tope mucho mas alto que a las esperas de la UI.
  out.llegoModos = await waitFor(
    () => [...document.querySelectorAll('#mode option')].some((o) => o.value === 'autonomo'),
    30000,
  );
  const pill = document.getElementById('objective-pill');
  const menu = document.getElementById('mode-menu');
  const select = document.getElementById('mode');

  out.ocultoEnBuild = pill.hidden;

  // Cambiar a Autónomo por el mismo camino que el usuario (el <select>), que es
  // lo que dispara setMode + renderModePill. Se reintenta porque loadModes()
  // termina en paralelo (despues de llenar las opciones hace otro fetch y vuelve a
  // fijar el valor de settings), asi que puede pisar el cambio: es una carrera del
  // arranque, no del control.
  const ponerAutonomo = async (ms = 20000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      if (select.value !== 'autonomo') {
        select.value = 'autonomo';
        select.dispatchEvent(new Event('change'));
      }
      await wait(100);
      if (!pill.hidden) return true;
    }
    return false;
  };
  out.esperoChip = await ponerAutonomo();
  out.visibleEnAutonomo = !pill.hidden;
  out.modoEnSelect = select.value;
  out.etiquetaInicial = document.getElementById('objective-pill-label').textContent;
  out.itemEnMenu = Boolean(menu && menu.querySelector('[data-kind="autonomo"]'));

  pill.click();
  await waitFor(() => document.querySelector('dialog.objective-modal')?.open);
  const dialog = document.querySelector('dialog.objective-modal');
  out.dialogoAbierto = Boolean(dialog && dialog.open);
  if (dialog) {
    out.filas = dialog.querySelectorAll('.objective-row').length;
    const guardar = [...dialog.querySelectorAll('button')].find((b) => b.textContent.includes('guardar'));
    // Guardar vacío no debe cerrar el diálogo.
    guardar.click();
    // Verificacion negativa: hay que darle un plazo a que (no) pase algo.
    await wait(400);
    out.sigueAbiertoTrasVacio = dialog.open;

    const goal = dialog.querySelector('.objective-form input[aria-label="objetivo"]');
    const row = dialog.querySelector('.objective-row');
    const kind = row.querySelector('.objective-kind');
    const value = row.querySelector('.objective-value');
    kind.value = 'url';
    kind.dispatchEvent(new Event('change'));
    value.value = 'http://127.0.0.1:4517/api/health';
    goal.value = 'el server responde';
    guardar.click();
    await waitFor(() => !document.querySelector('dialog.objective-modal'));
    out.cerroAlGuardar = !document.querySelector('dialog.objective-modal');
    out.etiquetaTrasGuardar = document.getElementById('objective-pill-label').textContent;
    out.tooltip = pill.title;

    // Desborde horizontal con el diálogo abierto, en el ancho que toque.
    out.ancho = window.innerWidth;
  }

  // Reabrir para medir el formulario (ya con datos).
  pill.click();
  await waitFor(() => document.querySelector('dialog.objective-modal'));
  const again = document.querySelector('dialog.objective-modal');
  if (again) {
    out.desbordeDialogo = Math.max(0, again.scrollWidth - again.clientWidth);
    const box = again.getBoundingClientRect();
    out.dentroDePantalla = box.left >= -1 && box.right <= window.innerWidth + 1;
    out.botonQuitar = [...again.querySelectorAll('button')].some((b) => b.textContent.includes('quitar objetivo'));
    out.quitarVisible = (() => {
      const node = [...again.querySelectorAll('button')].find((b) => b.textContent.includes('quitar objetivo'));
      if (!node) return false;
      const r = node.getBoundingClientRect();
      return r.width >= 28 && r.height >= 28;
    })();
    again.querySelector('button')?.click();
  }
  return out;
})()`;

async function runScript(width) {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, { preScript: GUION, waitMs: 400, width, height: 800, allowPrivate: true });
    const errores = shot.consoleErrors
      .map((e) => e?.text ?? e?.message ?? String(e))
      .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
    return { resultado: shot.preScriptResult, errores };
  } finally {
    await instance.close();
  }
}

test('el chip de objetivo aparece en Autónomo y el formulario guarda', { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' }, async () => {
  const { resultado, errores } = await runScript(1280);
  assert.deepEqual(errores, [], 'la consola tiró errores al usar el objetivo');
  assert.equal(resultado.llegoModos, true, 'el boot cargó los modos (loadModes) antes de tiempo');
  assert.equal(resultado.ocultoEnBuild, true, 'en Build sin objetivo el chip no molesta');
  assert.equal(
    resultado.visibleEnAutonomo,
    true,
    `en Autónomo el chip se muestra (espera agotada: ${!resultado.esperoChip}, modo en el <select>: "${resultado.modoEnSelect}")`,
  );
  assert.equal(resultado.etiquetaInicial, 'sin objetivo');
  assert.equal(resultado.itemEnMenu, true, 'el modo Autónomo está en el menú del pill');
  assert.equal(resultado.dialogoAbierto, true, 'el chip abre el formulario');
  assert.equal(resultado.filas, 1, 'arranca con una fila de criterio');
  assert.equal(resultado.sigueAbiertoTrasVacio, true, 'guardar vacío no cierra el diálogo');
  assert.equal(resultado.cerroAlGuardar, true, 'guardar con datos cierra');
  assert.equal(resultado.etiquetaTrasGuardar, '1 criterio', 'el chip resume el objetivo guardado');
  assert.match(resultado.tooltip, /el server responde/);
  assert.equal(resultado.desbordeDialogo, 0, 'el formulario no desborda');
  assert.equal(resultado.dentroDePantalla, true, 'el formulario entra en pantalla');
  assert.equal(resultado.botonQuitar, true, 'con objetivo guardado se puede quitar');
  assert.equal(resultado.quitarVisible, true, 'el botón de quitar es tocable (>= 28 px)');
});

test('el formulario del objetivo entra en un móvil angosto', { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' }, async () => {
  const { resultado, errores } = await runScript(390);
  assert.deepEqual(errores, []);
  assert.equal(resultado.desbordeDialogo, 0, 'sin scroll horizontal en 390 px');
  assert.equal(resultado.dentroDePantalla, true);
  assert.equal(resultado.cerroAlGuardar, true);
});

// Al recargar, la tarjeta no puede depender de los eventos SSE (no existen): se
// reconstruye desde el mensaje `name: 'objective'` que guarda el server.
const GUION_RECARGA = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Esperar condiciones, no tiempos fijos: el sidebar y el pane llegan por HTTP y
  // con la suite completa el server puede tardar mas.
  const waitFor = async (fn, ms = 8000) => {
    const desde = Date.now();
    while (Date.now() - desde < ms) {
      const valor = fn();
      if (valor) return valor;
      await wait(100);
    }
    return null;
  };
  const out = {};
  await waitFor(() => document.querySelector('.session-group'));
  for (const group of [...document.querySelectorAll('.session-group')]) {
    if (group.querySelector('.group-sessions')?.hidden) group.querySelector('.group-head')?.click();
  }
  const buscar = () => [...document.querySelectorAll('.session-item')].find((li) => li.textContent.includes('con objetivo'));
  const item = await waitFor(buscar);
  out.encontroSesion = Boolean(item);
  item?.click();
  const card = await waitFor(() => document.querySelector('.objective-card'));
  out.tarjetas = document.querySelectorAll('.objective-card').length;
  out.titulo = card?.querySelector('.objective-title')?.textContent ?? '';
  out.clase = card?.className ?? '';
  out.filas = card?.querySelectorAll('.objective-result').length ?? 0;
  out.detalle = card?.querySelector('.objective-detail')?.textContent ?? '';
  return out;
})()`;

test('la tarjeta del objetivo se reconstruye al recargar', { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' }, async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-obj-reload-'));
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify({ permissions: { bash: 'allow' } }));
  const provider = {
    id: 'objreload',
    async streamChat() {
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };
  const { instance, base } = await startServer({ cwd, resolveProvider: () => ({ provider, config: {} }) });
  const json = { 'Content-Type': 'application/json' };
  try {
    // Un turno con objetivo deja el mensaje guardado; después se abre la consola
    // como lo haría un reload.
    const created = await (
      await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ title: 'con objetivo', model: 'm', cwd }),
      })
    ).json();
    await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        sessionId: created.session.id,
        model: 'm',
        mode: 'autonomo',
        input: 'dejá el health en verde',
        objective: { goal: 'el health responde', maxAttempts: 1, criteria: [{ run: 'node -e "process.exit(0)"' }] },
      }),
    }).then((r) => r.text());

    const shot = await captureScreenshot(base, {
      preScript: GUION_RECARGA,
      waitMs: 500,
      width: 1180,
      height: 820,
      allowPrivate: true,
    });
    const errores = shot.consoleErrors
      .map((e) => e?.text ?? e?.message ?? String(e))
      .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
    assert.deepEqual(errores, []);
    const r = shot.preScriptResult;
    assert.equal(r.encontroSesion, true, 'la sesión aparece en el sidebar');
    assert.equal(r.tarjetas, 1, 'la tarjeta se dibuja desde el historial');
    assert.match(r.titulo, /el health responde/);
    assert.equal(r.filas, 1);
    assert.match(r.clase, /done/, 'un objetivo cumplido se ve en verde');
    assert.match(r.detalle, /exit 0/);
  } finally {
    await instance.close();
  }
});
