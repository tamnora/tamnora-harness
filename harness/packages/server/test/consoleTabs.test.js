// Recorre la consola en un navegador de verdad: abre cada vista y cada panel de
// ajustes, y exige que (a) el click muestre lo que dice y (b) no haya errores de
// consola. Es la red de seguridad para tocar la UI sin verla: un panel que
// queda en blanco o un handler roto aparece aca y no en el uso diario.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());
const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

const RECORRIDO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (node) => {
    if (!node) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden';
  };
  const out = { views: [], panels: [], overflow: [] };

  for (const button of [...document.querySelectorAll('#more-menu button[data-tab]')]) {
    const name = button.dataset.tab;
    button.click();
    await wait(250);
    const view = document.getElementById('view-' + name);
    out.views.push({ name, active: Boolean(view && view.classList.contains('active')), visible: visible(view) });
    const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (wide > 1) out.overflow.push({ where: 'view:' + name, px: wide });
  }

  document.querySelector('#more-menu button[data-tab="ajustes"]')?.click();
  await wait(250);
  const triggers = [...document.querySelectorAll('.ajustes-tab')];
  for (const trigger of triggers) {
    const name = trigger.dataset.panel;
    trigger.click();
    await wait(200);
    const panel = document.querySelector('.ajustes-panel[data-panel="' + name + '"]');
    out.panels.push({ name, active: Boolean(panel && panel.classList.contains('active')), visible: visible(panel) });
    const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (wide > 1) out.overflow.push({ where: 'panel:' + name, px: wide });
  }
  return out;
})()`;

for (const [label, width, height] of [['escritorio', 1280, 800], ['tablet', 820, 1180], ['movil', 390, 844], ['movil angosto', 360, 740]]) {
  test(
    `consola (${label}): cada vista y cada panel de ajustes se muestra sin errores`,
    { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
    async () => {
      const { instance, base } = await startServer();
      try {
        const shot = await captureScreenshot(base, {
          allowPrivate: true,
          width,
          height,
          waitMs: 300,
          timeoutMs: 30000,
          preScript: RECORRIDO,
        });
        const result = shot.preScriptResult;
        assert.ok(result, 'el recorrido no devolvio resultado');

        assert.ok(result.views.length >= 5, `vistas recorridas: ${JSON.stringify(result.views)}`);
        for (const view of result.views) {
          assert.ok(view.active && view.visible, `la vista "${view.name}" no se mostro (${label})`);
        }
        assert.ok(result.panels.length >= 5, `paneles recorridos: ${JSON.stringify(result.panels)}`);
        for (const panel of result.panels) {
          assert.ok(panel.active && panel.visible, `el panel "${panel.name}" no se mostro (${label})`);
        }
        assert.deepEqual(result.overflow, [], `scroll horizontal de pagina (${label})`);

        const reales = shot.consoleErrors.filter((e) => !RUIDO.test(e.text));
        assert.deepEqual(reales.map((e) => e.text), [], `errores de consola (${label})`);
      } finally {
        await instance.close();
      }
    },
  );
}


const NAVEGACION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (node) => {
    if (!node || node.hidden) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const type = (input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const key = (node, k) => node.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const visibles = () => [...document.querySelectorAll('.ajustes-tab')].filter((t) => !t.hidden).map((t) => t.dataset.panel);
  const grupos = () => [...document.querySelectorAll('.ajustes-group')].filter((g) => !g.hidden).map((g) => g.dataset.group);
  const out = { movil: window.innerWidth <= 820 };

  document.querySelector('#more-menu button[data-tab="ajustes"]').click();
  await wait(300);
  const wrap = document.querySelector('.ajustes-wrap');
  const search = document.getElementById('ajustes-search');
  out.nivelInicial = wrap.dataset.level;
  out.todas = visibles().length;

  type(search, 'voz');
  out.filtradoVoz = visibles();
  out.gruposVoz = grupos();
  type(search, 'tema');
  out.filtradoTema = visibles();
  type(search, 'zzzzzz');
  out.sinResultados = { tabs: visibles().length, mensaje: shown(document.getElementById('ajustes-empty')), grupos: grupos().length };
  type(search, 'limites');
  key(search, 'Enter');
  await wait(150);
  out.enter = { activo: document.querySelector('.ajustes-tab.active')?.dataset.panel, selected: document.querySelector('.ajustes-tab[aria-selected="true"]')?.dataset.panel, nivel: wrap.dataset.level };

  if (out.movil) {
    out.movilDetalle = { lista: shown(document.querySelector('.ajustes-side')), volver: shown(document.getElementById('ajustes-back')) };
    document.getElementById('ajustes-back').click();
    await wait(100);
    out.movilLista = { nivel: wrap.dataset.level, lista: shown(document.querySelector('.ajustes-side')), detalle: shown(document.querySelector('.ajustes-main')) };
  }

  type(search, '');
  key(search, 'Escape');
  type(search, 'zzz');
  key(search, 'Escape');
  out.escape = { valor: search.value, tabs: visibles().length };

  document.getElementById('search-toggle').click();
  await wait(200);
  const palette = document.getElementById('palette-input');
  type(palette, 'tema');
  await wait(100);
  const etiquetas = [...document.querySelectorAll('#palette-list .palette-item-label')].map((n) => n.textContent);
  out.palette = etiquetas;
  const item = [...document.querySelectorAll('#palette-list .palette-item')].find((n) => n.textContent.includes('Ajustes · Apariencia'));
  item?.click();
  await wait(400);
  out.paletteSalto = {
    vista: document.getElementById('view-ajustes').classList.contains('active'),
    panel: document.querySelector('.ajustes-panel.active')?.dataset.panel,
    nivel: wrap.dataset.level,
  };
  return out;
})()`;

for (const [label, width, height] of [['escritorio', 1280, 800], ['movil', 390, 844]]) {
  test(
    `ajustes (${label}): buscador, Enter, Escape, volver y palette`,
    { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
    async () => {
      const { instance, base } = await startServer();
      try {
        const shot = await captureScreenshot(base, { allowPrivate: true, width, height, waitMs: 300, timeoutMs: 30000, preScript: NAVEGACION });
        const r = shot.preScriptResult;
        assert.ok(r, 'el script no devolvio resultado');

        assert.equal(r.todas, 13, 'sin busqueda se ven las 13 secciones');
        assert.deepEqual(r.filtradoVoz, ['voz']);
        assert.deepEqual(r.gruposVoz, ['canales'], 'los grupos sin resultados se ocultan');
        assert.ok(r.filtradoTema.includes('apariencia'), 'busca por palabra clave');
        assert.deepEqual(r.sinResultados, { tabs: 0, mensaje: true, grupos: 0 });
        assert.deepEqual(r.enter, { activo: 'limites', selected: 'limites', nivel: 'panel' });
        assert.deepEqual(r.escape, { valor: '', tabs: 13 }, 'Escape limpia la busqueda y vuelve a mostrar todo');
        assert.ok(r.palette.some((label) => label === 'Ajustes · Apariencia'), `la palette no encontro Apariencia: ${r.palette}`);
        assert.deepEqual(r.paletteSalto, { vista: true, panel: 'apariencia', nivel: 'panel' });

        if (r.movil) {
          assert.equal(r.nivelInicial, 'list', 'en movil se abre en la lista');
          assert.deepEqual(r.movilDetalle, { lista: false, volver: true }, 'en el detalle se oculta la lista y aparece volver');
          assert.deepEqual(r.movilLista, { nivel: 'list', lista: true, detalle: false }, 'volver regresa a la lista');
        }

        const reales = shot.consoleErrors.filter((e) => !RUIDO.test(e.text));
        assert.deepEqual(reales.map((e) => e.text), [], `errores de consola (${label})`);
      } finally {
        await instance.close();
      }
    },
  );
}


const TAMANOS = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(1200);
  const chicos = [];
  const scan = (donde) => {
    for (const node of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=menuitem], summary')) {
      const box = node.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || getComputedStyle(node).visibility === 'hidden') continue;
      if (node.type === 'checkbox' || node.type === 'radio' || node.type === 'range') continue;
      if (box.width < 28 || box.height < 28) chicos.push(donde + ' ' + (node.id ? '#' + node.id : node.tagName.toLowerCase() + '.' + String(node.className).split(' ')[0]) + ' ' + Math.round(box.width) + 'x' + Math.round(box.height));
    }
  };
  scan('chat');
  for (const tab of ['providers', 'ajustes', 'eval', 'runs']) {
    document.querySelector('#more-menu button[data-tab="' + tab + '"]').click();
    await wait(250);
    scan(tab);
  }
  for (const trigger of document.querySelectorAll('.ajustes-tab')) {
    trigger.click();
    await wait(120);
    scan('ajustes:' + trigger.dataset.panel);
  }
  return chicos;
})()`;

for (const [label, width, height] of [['movil', 390, 844], ['movil angosto', 360, 740]]) {
  test(
    `controles tactiles (${label}): ninguno mide menos de 28 px`,
    { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
    async () => {
      const { instance, base } = await startServer();
      try {
        const shot = await captureScreenshot(base, { allowPrivate: true, width, height, waitMs: 200, timeoutMs: 30000, preScript: TAMANOS });
        assert.deepEqual(shot.preScriptResult, [], `controles demasiado chicos (${label})`);
      } finally {
        await instance.close();
      }
    },
  );
}
