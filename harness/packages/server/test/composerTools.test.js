// En movil el composer se colapsa en reposo y las herramientas (modo, modelo,
// esfuerzo, estado del run) quedaban inalcanzables: para verlas habia que enfocar
// el input, y en movil enfocar abre el teclado, que tapa justo lo que se quiere
// tocar. Se agrega un boton de 3 puntos que las despliega sin enfocar el input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 10000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      try {
        const v = fn();
        if (v) return v;
      } catch (e) {
        /* todavia no */
      }
      await wait(50);
    }
    return null;
  };
  const form = document.getElementById('chat-form');
  const btn = document.getElementById('composer-tools');
  const top = document.querySelector('.composer-top');
  const status = document.getElementById('statusbar');
  const visible = (node) => {
    if (!node) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== 'hidden';
  };
  const out = {};
  await wait(400);

  out.hayBoton = Boolean(btn);
  out.botonVisibleEnReposo = visible(btn);
  out.altoBoton = btn ? Math.round(btn.getBoundingClientRect().height) : 0;
  // El icono tiene que quedar centrado en su boton. Pisar el display:grid de
  // .add-btn con inline-flex lo dejaba 10px a la izquierda.
  if (btn) {
    const b = btn.getBoundingClientRect();
    const svg = btn.querySelector('svg');
    if (svg) {
      const s = svg.getBoundingClientRect();
      out.centrado = {
        dx: Math.round(s.left + s.width / 2 - (b.left + b.width / 2)),
        dy: Math.round(s.top + s.height / 2 - (b.top + b.height / 2)),
      };
    }
  }
  out.reposoCompacto = form.classList.contains('is-compact');
  // En reposo las herramientas estan ocultas: ese era el bug.
  out.topOcultoEnReposo = !visible(top) && !visible(status);

  btn?.click();
  await wait(250);
  out.abierto = {
    compacto: form.classList.contains('is-compact'),
    top: visible(top),
    status: visible(status),
    expanded: btn?.getAttribute('aria-expanded'),
  };
  // El input NO tiene que haberse enfocado: en movil eso abre el teclado.
  out.inputEnfocado = document.activeElement === document.getElementById('chat-input');

  // Se puede tocar el select de modo con las herramientas abiertas.
  const mode = document.getElementById('mode-pill');
  out.modeVisible = visible(mode);

  btn?.click();
  await wait(250);
  out.cerrado = {
    compacto: form.classList.contains('is-compact'),
    top: visible(top),
    expanded: btn?.getAttribute('aria-expanded'),
  };

  out.overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  return out;
})()`;

test(
  'consola (movil): el boton de 3 puntos despliega las herramientas del composer',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: GUION,
      });
      const errores = shot.consoleErrors
        .map((e) => e?.text ?? e?.message ?? String(e))
        .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
      assert.deepEqual(errores, [], 'la consola tiro errores al usar el boton');

      const r = shot.preScriptResult;
      assert.ok(r, 'la medicion no devolvio resultado');
      assert.equal(r.hayBoton, true, 'falta el boton de 3 puntos');
      assert.equal(r.botonVisibleEnReposo, true, 'tiene que verse sin enfocar el input');
      assert.ok(r.altoBoton >= 28, `el boton mide ${r.altoBoton}px (minimo tactil 28)`);
      assert.ok(r.centrado, 'no se pudo medir el centrado del icono');
      assert.equal(r.centrado.dx, 0, `el icono esta ${r.centrado.dx}px descentrado en horizontal`);
      assert.equal(r.centrado.dy, 0, `el icono esta ${r.centrado.dy}px descentrado en vertical`);
      assert.equal(r.reposoCompacto, true, 'el composer arranca colapsado');
      assert.equal(r.topOcultoEnReposo, true, 'en reposo las herramientas estan ocultas');

      assert.equal(r.abierto.compacto, false, 'tocar el boton despliega el composer');
      assert.equal(r.abierto.top, true, 'se ven las pills (modo, carpeta, modelo)');
      assert.equal(r.abierto.status, true, 'se ve el estado del run');
      assert.equal(r.abierto.expanded, 'true', 'el boton anuncia que esta abierto');
      assert.equal(r.modeVisible, true, 'el select de modo queda tocable');
      assert.equal(r.inputEnfocado, false, 'no enfoca el input: en movil abriria el teclado');

      assert.equal(r.cerrado.compacto, true, 'tocar de nuevo vuelve a colapsar');
      assert.equal(r.cerrado.top, false);
      assert.equal(r.cerrado.expanded, 'false');
      assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);
    } finally {
      await instance.close();
    }
  }
);

test(
  'consola (escritorio): el boton de 3 puntos no aparece (no hay nada que desplegar)',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 800,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: `(() => {
          const btn = document.getElementById('composer-tools');
          const box = btn.getBoundingClientRect();
          return { visible: box.width > 0 && box.height > 0, display: getComputedStyle(btn).display };
        })()`,
      });
      const r = shot.preScriptResult;
      assert.equal(r.visible, false, 'en escritorio el boton se esconde');
      assert.equal(r.display, 'none');
    } finally {
      await instance.close();
    }
  }
);

// Tocar el input abria el modal. El composer esta anclado abajo, asi que expandirse
// empujaba 119 px la fila del input DURANTE el mismo toque que le daba el foco: el
// click caia entonces en `#model-pill` (mitad de arriba del input) o en `#statusbar`
// (mitad de abajo), y los dos abren el modal. El arreglo es que el foco no expanda,
// y que tampoco expanda el texto escrito: las herramientas salen solo con el boton
// de 3 puntos (o cuando hay algo que mostrar: adjuntos, cola, turno en curso).
const GUION_FOCO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 20000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) { try { if (fn()) return true; } catch (e) {} await wait(50); }
    return false;
  };
  await waitFor(() => document.documentElement.dataset.boot === 'ok', 30000);
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const btn = document.getElementById('composer-tools');
  const quien = (n) => (n ? (n.id || n.tagName) : 'nada');
  // Los que abren el modal (o un menu) si el click les cae encima.
  const ABRE_MODAL = new Set(['statusbar', 'mode-pill', 'effort-pill', 'model-pill', 'settings-toggle']);
  const abreModal = (node) => {
    let n = node;
    while (n && n !== document.body) { if (n.id && ABRE_MODAL.has(n.id)) return n.id; n = n.parentElement; }
    return null;
  };

  const out = { compactoAlArrancar: form.classList.contains('is-compact') };
  const rect = input.getBoundingClientRect();
  const x = Math.round(rect.left + rect.width / 2);
  // Todo el alto del input: el dedo puede caer en cualquier parte.
  const ys = [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => Math.round(rect.top + rect.height * f));

  input.focus();
  await wait(250);
  out.sigueCompacto = form.classList.contains('is-compact');
  out.mismaFila = Math.round(input.getBoundingClientRect().top) === Math.round(rect.top);
  out.bajoElDedo = ys.map((y) => quien(document.elementFromPoint(x, y)));
  out.abreModal = ys.map((y) => abreModal(document.elementFromPoint(x, y))).filter(Boolean);

  // Escribir NO expande: con texto escrito quedan las mismas tres cosas que en
  // reposo (input, 3 puntos y enviar) y nada se mueve bajo el dedo.
  const altoReposo = Math.round(form.getBoundingClientRect().height);
  input.value = 'hola';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(250);
  out.escribiendo = {
    compacto: form.classList.contains('is-compact'),
    alto: Math.round(form.getBoundingClientRect().height),
    pills: document.getElementById('cwd-pill').getBoundingClientRect().height > 0,
    status: document.getElementById('statusbar').getBoundingClientRect().height > 0,
    masOpciones: document.getElementById('effort-pill').getBoundingClientRect().height > 0,
  };
  out.altoReposo = altoReposo;
  // El boton de 3 puntos sigue siendo la via para desplegar, tambien con texto escrito.
  btn?.click();
  await wait(250);
  out.desplegadoConTexto = {
    compacto: form.classList.contains('is-compact'),
    pills: document.getElementById('cwd-pill').getBoundingClientRect().height > 0,
  };
  btn?.click();
  await wait(150);
  return out;
})()`;

test(
  'consola (movil): tocar el input no abre el modal ni mueve la fila',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: GUION_FOCO,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'la medicion no devolvio resultado');
      assert.equal(r.compactoAlArrancar, true, 'el composer arranca colapsado');
      assert.equal(r.sigueCompacto, true, 'enfocar el input no tiene que expandir el composer');
      assert.equal(r.mismaFila, true, 'enfocar el input movio la fila (el click caeria en otra cosa)');
      assert.deepEqual(
        r.abreModal,
        [],
        `tocar el input abre el modal: el click cae en ${r.abreModal.join(', ')}`
      );
      assert.deepEqual(
        [...new Set(r.bajoElDedo)],
        ['chat-input'],
        `debajo del dedo ya no esta el input sino: ${[...new Set(r.bajoElDedo)].join(', ')}`
      );
      assert.equal(r.escribiendo.compacto, true, 'escribir no tiene que expandir el composer');
      assert.equal(
        r.escribiendo.alto,
        r.altoReposo,
        `escribir cambio el alto del composer (${r.altoReposo} -> ${r.escribiendo.alto})`,
      );
      assert.equal(r.escribiendo.pills, false, 'con texto escrito no se ven las pills');
      assert.equal(r.escribiendo.status, false, 'con texto escrito no se ve el estado del run');
      assert.equal(r.escribiendo.masOpciones, false, 'con texto escrito no aparecen adjuntar/dictar/esfuerzo');
      assert.equal(r.desplegadoConTexto.compacto, false, 'el boton de 3 puntos despliega aunque haya texto');
      assert.equal(r.desplegadoConTexto.pills, true, 'desplegado con el boton se ven las pills');
    } finally {
      await instance.close();
    }
  }
);

// Reportado el 2026-12-23: con el agente trabajando, tocar el boton de 3 puntos no
// hacia nada. El despliegue automatico (`busy`, cola, adjuntos) se sumaba con `||`
// al booleano del boton, asi que el composer quedaba siempre abierto y no habia
// forma de ocultarlo en un movil. Ahora es un cajon manual: el turno en curso y la
// cola no lo abren (colapsado ya se ven detener, interrumpir y el cartel de la
// cola) y el boton manda.
const guionTurno = (id) => `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 20000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) { try { if (fn()) return true; } catch (e) {} await wait(50); }
    return false;
  };
  await waitFor(() => document.documentElement.dataset.boot === 'ok', 30000);
  const form = document.getElementById('chat-form');
  const btn = document.getElementById('composer-tools');
  const chat = await import('/chat.js');
  const core = await import('/core.js');
  const sessions = await import('/sessions.js');

  // Turno en curso (y con la cola cargada), por los caminos reales de la consola:
  // el composer NO se abre solo.
  const id = '${id}';
  core.state.panes.set(id, { el: document.getElementById('messages'), working: false, attached: false });
  core.state.sessionId = id;
  sessions.setWorking(id, true);
  chat.enqueueMessage(id, 'otro', []);
  await wait(200);
  // El arranque es asincronico: se reafirma el estado justo antes de medir, sin
  // await en el medio, para no depender del tiempo.
  core.state.sessionId = id;
  if (!core.state.panes.has(id)) {
    core.state.panes.set(id, { el: document.getElementById('messages'), working: false, attached: false });
  }
  sessions.setWorking(id, true);
  const sinTocar = {
    compacto: form.classList.contains('is-compact'),
    expanded: btn.getAttribute('aria-expanded'),
    detener: !document.getElementById('stop-btn')?.hidden,
    interrumpir: !document.getElementById('interrupt-btn')?.hidden,
  };

  // El boton de 3 puntos lo abre...
  btn.click();
  await wait(150);
  const trasPrimerToque = {
    compacto: form.classList.contains('is-compact'),
    expanded: btn.getAttribute('aria-expanded'),
  };

  // ...y lo vuelve a cerrar, con el turno todavia en curso.
  btn.click();
  await wait(150);
  const trasSegundoToque = {
    compacto: form.classList.contains('is-compact'),
    expanded: btn.getAttribute('aria-expanded'),
  };
  return { sinTocar, trasPrimerToque, trasSegundoToque };
})()`;

test(
  'consola (movil): con el turno en curso el composer no se abre solo y el boton de 3 puntos manda',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const creada = await (
        await fetch(`${base}/api/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'turno' }),
        })
      ).json();
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: guionTurno(creada.id),
      });
      const errores = shot.consoleErrors
        .map((e) => e?.text ?? e?.message ?? String(e))
        .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
      assert.deepEqual(errores, [], 'la consola tiro errores al usar el boton con un turno en curso');

      const r = shot.preScriptResult;
      assert.ok(r, 'la medicion no devolvio resultado');
      assert.equal(r.sinTocar.compacto, true, 'con el turno en curso el composer NO se abre solo');
      assert.equal(r.sinTocar.expanded, 'false');
      // Colapsado no se pierde ningun control de accion: los dos botones siguen ahi.
      assert.equal(r.sinTocar.detener, true, 'colapsado se sigue viendo el boton de detener');
      assert.equal(r.sinTocar.interrumpir, true, 'colapsado se sigue viendo el boton de interrumpir');
      assert.equal(r.trasPrimerToque.compacto, false, 'el boton de 3 puntos lo abre');
      assert.equal(r.trasPrimerToque.expanded, 'true');
      assert.equal(r.trasSegundoToque.compacto, true, 'y lo vuelve a cerrar con el turno en curso');
      assert.equal(r.trasSegundoToque.expanded, 'false');
    } finally {
      await instance.close();
    }
  }
);

// Al enviar, el composer se oculta solo: la tarjeta desplegada se comia la
// pantalla mientras el agente trabajaba. El envio se hace con un turno en curso
// (`working: true`), asi el mensaje queda en cola y no hace falta red.
const guionEnvio = (id) => `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 20000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) { try { if (fn()) return true; } catch (e) {} await wait(50); }
    return false;
  };
  await waitFor(() => document.documentElement.dataset.boot === 'ok', 30000);
  const form = document.getElementById('chat-form');
  const btn = document.getElementById('composer-tools');
  const input = document.getElementById('chat-input');
  const chat = await import('/chat.js');
  const core = await import('/core.js');
  const sessions = await import('/sessions.js');

  // La sesion existe en el server: si fuera inventada, el reconciliador la
  // cerraria (no esta en /api/state) y el submit no tendria donde encolar.
  const id = '${id}';
  core.state.panes.set(id, { el: document.getElementById('messages'), working: false, attached: false });
  core.state.sessionId = id;
  // Turno en curso, marcado como lo marca la consola (con su ventana de gracia:
  // un toDetach del reconciliador no lo apaga mientras tanto).
  sessions.setWorking(id, true);
  // La persona abre las herramientas: el composer queda desplegado.
  chat.setComposerTools(true);
  await wait(150);
  const antes = {
    compacto: form.classList.contains('is-compact'),
    expanded: btn.getAttribute('aria-expanded'),
  };

  // El arranque de la consola es asincronico: entre el wait y el envio pudo
  // cambiar la sesion activa o reemplazar el record (que nace con working:false).
  // Se reafirma aca mismo, sin await en el medio, para que el submit caiga
  // siempre en la rama de cola y el test no dependa del tiempo.
  core.state.sessionId = id;
  if (!core.state.panes.has(id)) {
    core.state.panes.set(id, { el: document.getElementById('messages'), working: false, attached: false });
  }
  sessions.setWorking(id, true);

  input.value = 'hola';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  // El encolado es sincronico (sendMessage no hace await antes de encolar).
  const enColaYa = (core.state.queues.get(id) ?? []).length;
  await wait(300);
  const despues = {
    compacto: form.classList.contains('is-compact'),
    expanded: btn.getAttribute('aria-expanded'),
    enCola: (core.state.queues.get(id) ?? []).length,
    enColaYa,
    inputVacio: input.value === '',
  };

  // Y se puede volver a abrir con el boton de 3 puntos.
  btn.click();
  await wait(150);
  const reabierto = { compacto: form.classList.contains('is-compact') };
  return { antes, despues, reabierto };
})()`;

test(
  'consola (movil): al enviar, el composer se oculta solo',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const creada = await (
        await fetch(`${base}/api/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'envio' }),
        })
      ).json();
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 400,
        timeoutMs: 30000,
        preScript: guionEnvio(creada.id),
      });
      const errores = shot.consoleErrors
        .map((e) => e?.text ?? e?.message ?? String(e))
        .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
      assert.deepEqual(errores, [], 'la consola tiro errores al enviar');

      const r = shot.preScriptResult;
      assert.ok(r, 'la medicion no devolvio resultado');
      assert.equal(r.antes.compacto, false, 'arranca desplegado (lo abrio la persona)');
      assert.equal(r.antes.expanded, 'true');
      assert.equal(r.despues.enColaYa, 1, 'el submit tiene que encolar el mensaje');
      assert.equal(r.despues.inputVacio, true, 'el submit tiene que vaciar el input');
      assert.equal(r.despues.compacto, true, 'al enviar el composer se oculta solo');
      assert.equal(r.despues.expanded, 'false');
      assert.equal(r.reabierto.compacto, false, 'y se puede volver a abrir');
    } finally {
      await instance.close();
    }
  }
);
