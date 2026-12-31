// Regresion del bug del 2026-12-07: en movil, al arrancar con pestañas
// persistidas, la consola mostraba la bienvenida y la sesion LADO A LADO,
// partiendo la pantalla al medio con el texto cortado.
//
// La causa: un panel nacia VISIBLE y dependia de que `activateSession` llegara a
// ocultar el resto. Si una request se colgaba (4G) el arranque no terminaba y
// quedaban dos paneles visibles. El invariante que se fija aca: en `#panes`
// nunca hay mas de un panel visible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

const RUIDO = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;

const MEDIR = `() => {
  const visible = (node) => {
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !node.hidden;
  };
  const panes = [...document.querySelectorAll('#panes > .messages')];
  return {
    total: panes.length,
    visibles: panes.filter(visible).map((p) => Math.round(p.getBoundingClientRect().width)),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}`;

// El camino que rompia: registrar paneles sin llegar a activarlos (equivale a
// que el arranque se corte por una request colgada).
const REGISTRAR_SIN_ACTIVAR = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let error = null;
  try {
    const mod = await import('/sessions.js');
    mod.registerSession({ id: 'regresion-1', title: 'regresion 1', cwd: '' }, []);
    mod.registerSession({ id: 'regresion-2', title: 'regresion 2', cwd: '' }, []);
  } catch (e) {
    error = String(e && e.message ? e.message : e);
  }
  // Esperar a que los paneles esten en el DOM antes de medir.
  for (let i = 0; i < 50; i++) {
    if (document.querySelectorAll('#panes > .messages').length >= 3) break;
    await wait(100);
  }
  const out = (${MEDIR})();
  out.error = error;
  return out;
})()`;

// El camino normal: abrir una sesion desde el sidebar.
const ABRIR_SESION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 40; i++) {
    if (document.querySelector('.session-item')) break;
    await wait(100);
  }
  document.querySelector('.group-head')?.click();
  await wait(200);
  document.querySelector('.session-item')?.click();
  await wait(900);
  const blank = document.getElementById('messages');
  const out = (${MEDIR})();
  out.blankHidden = blank.hidden;
  return out;
})()`;

for (const [label, width, height] of [['movil', 390, 844], ['escritorio', 1280, 800]]) {
  test(
    `consola (${label}): un panel nace oculto y solo hay uno visible`,
    { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
    async () => {
      const { instance, base } = await startServer();
      try {
        const shot = await captureScreenshot(base, {
          allowPrivate: true,
          width,
          height,
          waitMs: 300,
          timeoutMs: 30000,
          preScript: REGISTRAR_SIN_ACTIVAR,
        });
        const r = shot.preScriptResult;
        assert.ok(r, 'el recorrido no devolvio resultado');
        assert.equal(r.error, null, `el import de /sessions.js fallo: ${r.error}`);
        assert.equal(r.total, 3, 'deberian existir la bienvenida y los dos paneles registrados');
        assert.equal(r.visibles.length, 1, `habia ${r.visibles.length} paneles visibles a la vez: ${JSON.stringify(r.visibles)}`);
        assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);

        const reales = shot.consoleErrors.filter((e) => !RUIDO.test(e.text));
        assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola');
      } finally {
        await instance.close();
      }
    },
  );
}

test(
  'consola (movil): abrir una sesion deja un solo panel a lo ancho',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const id = instance.store.createSession({ title: 'con historial', provider: 'p', model: 'm', cwd: process.cwd() });
      instance.store.addMessage(id, { role: 'user', content: 'hola' });
      instance.store.addMessage(id, { role: 'assistant', content: 'respuesta' });

      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 390,
        height: 844,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: ABRIR_SESION,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el recorrido no devolvio resultado');
      assert.equal(r.visibles.length, 1, `habia ${r.visibles.length} paneles visibles: ${JSON.stringify(r.visibles)}`);
      assert.equal(r.visibles[0], 390, 'el panel visible tiene que ocupar el ancho completo');
      assert.equal(r.blankHidden, true, 'la bienvenida tiene que quedar oculta');
      assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);
    } finally {
      await instance.close();
    }
  },
);

// Una sesion larga llega paginada: la consola baja las ultimas PAGE_SIZE y el
// resto se pide con el boton. Se verifica que el boton cargue los viejos, en
// orden y sin duplicar.
const CARGAR_ANTERIORES = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 40; i++) {
    if (document.querySelector('.session-item')) break;
    await wait(100);
  }
  document.querySelector('.group-head')?.click();
  await wait(200);
  document.querySelector('.session-item')?.click();
  await wait(1200);

  const pane = document.querySelector('#panes > .messages:not([hidden])');
  const cuenta = () => pane.querySelectorAll(':scope > .msg').length;
  const textos = () => [...pane.querySelectorAll(':scope > .msg .text')].map((n) => n.textContent.trim());
  const out = { alAbrir: cuenta(), boton: Boolean(pane.querySelector('.load-older')) };

  const btn = pane.querySelector('.load-older');
  if (btn) {
    btn.click();
    for (let i = 0; i < 60; i++) {
      if (cuenta() > out.alAbrir) break;
      await wait(100);
    }
    await wait(300);
    out.despues = cuenta();
    out.primerTexto = textos()[0];
    out.botonTrasCargar = Boolean(pane.querySelector('.load-older'));
    // El mensaje mas viejo tiene que quedar primero y no repetirse.
    const todos = textos();
    out.repetidos = todos.length - new Set(todos).size;
  }
  return out;
})()`;

test('consola: el boton carga los mensajes anteriores sin duplicar', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const id = instance.store.createSession({ title: 'sesion larga', provider: 'p', model: 'm', cwd: process.cwd() });
    // 80 mensajes: mas que PAGE_SIZE (60), asi que hay una pagina anterior.
    for (let i = 0; i < 80; i++) {
      instance.store.addMessage(id, { role: i % 2 ? 'assistant' : 'user', content: `mensaje ${i}` });
    }

    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 900,
      waitMs: 400,
      timeoutMs: 40000,
      preScript: CARGAR_ANTERIORES,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el recorrido no devolvio resultado');
    assert.equal(r.alAbrir, 60, 'la primera pagina trae PAGE_SIZE mensajes');
    assert.equal(r.boton, true, 'con historial pendiente aparece el boton');
    assert.equal(r.despues, 80, 'al cargar anteriores se suman los que faltaban');
    assert.equal(r.primerTexto, 'mensaje 0', 'el mas viejo queda primero');
    assert.equal(r.botonTrasCargar, false, 'sin historial pendiente el boton desaparece');
    assert.equal(r.repetidos, 0, 'ningun mensaje se duplica');
  } finally {
    await instance.close();
  }
});

// Footer compacto en movil: en reposo queda input + enviar, y escribir NO lo
// despliega (las pills y el estado salen solo con el boton de 3 puntos, o cuando hay
// algo que mostrar: adjuntos, cola, turno en curso). En escritorio nunca se colapsa
// (el CSS vive en el breakpoint de 820 px, que es el mismo de `isMobile()`).
const COMPACTAR = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const alto = () => Math.round(document.querySelector('.composer').getBoundingClientRect().height);
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const out = {};

  await wait(400);
  out.reposo = { alto: alto(), compacto: form.classList.contains('is-compact') };

  input.focus();
  await wait(250);
  out.conFoco = { alto: alto(), compacto: form.classList.contains('is-compact') };

  input.value = 'hola';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(250);
  out.escribiendo = { alto: alto(), compacto: form.classList.contains('is-compact') };

  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.blur();
  await wait(350);
  out.vacioSinFoco = { alto: alto(), compacto: form.classList.contains('is-compact') };
  // Nada se desborda al costado.
  out.overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  return out;
})()`;

test('consola (movil): el composer se colapsa en reposo y se expande al usar', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 390,
      height: 844,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: COMPACTAR,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'la medicion no devolvio resultado');
    assert.equal(r.reposo.compacto, true, 'en reposo queda compacto');
    // Antes eran 233 px (28% de 844). El tope deja margen sin ser fragil.
    assert.ok(r.reposo.alto <= 90, `el composer en reposo ocupa ${r.reposo.alto}px (se esperaba <= 90)`);
    // El foco NO despliega: desplegarse mueve la fila bajo el dedo y el click del
    // mismo toque terminaba cayendo en el statusbar o en el pill de modelo (los dos
    // abren el modal). Tampoco despliega escribir: las herramientas salen con el
    // boton de 3 puntos.
    assert.equal(r.conFoco.compacto, true, 'con el foco sigue compacto (no tiene que moverse)');
    assert.equal(r.conFoco.alto, r.reposo.alto, 'el foco no puede cambiar el alto del composer');
    assert.equal(r.escribiendo.compacto, true, 'escribiendo sigue compacto');
    assert.equal(r.escribiendo.alto, r.reposo.alto, 'escribir no puede cambiar el alto del composer');
    assert.equal(r.vacioSinFoco.compacto, true, 'vacio y sin foco vuelve a colapsar');
    assert.equal(r.overflow, 0, `scroll horizontal de ${r.overflow}px`);
  } finally {
    await instance.close();
  }
});

test('consola (escritorio): el composer no se colapsa', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 900,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: COMPACTAR,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'la medicion no devolvio resultado');
    // La clase puede aplicarse, pero sin el @media no oculta nada: lo que manda
    // es que la altura no baje.
    assert.ok(r.reposo.alto >= r.conFoco.alto - 2, 'en escritorio la altura no cambia con el foco');
    assert.ok(r.reposo.alto > 90, `en escritorio el composer mantiene su alto (${r.reposo.alto}px)`);
  } finally {
    await instance.close();
  }
});

// Regresion del 2026-12-07: aprobar desde Telegram dejaba la tarjeta de la
// consola diciendo "requiere aprobación" para siempre, porque
// `resolvePermissionCard(entry, null)` salia antes de tocar el veredicto.
const PERMISO_REMOTO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const cards = await import('/cards.js');
  // Un contenedor como el que usa el chat (message.tools).
  const host = document.createElement('div');
  document.body.appendChild(host);
  const message = { tools: host, bubble: host, wrap: host };
  cards.addPermissionCard(message, { askId: 'ask-prueba', name: 'bash', args: { command: 'git ls-files' } });

  const card = host.querySelector('.perm-card');
  const antes = {
    veredicto: card.querySelector('.perm-actions .muted').textContent.trim(),
    icono: card.querySelector('.perm-icon').textContent,
  };

  // Asi llega desde Telegram: applyState resuelve con null.
  cards.resolvePermissionCard(cards.livePermission('ask-prueba'), null);
  await wait(200);

  const botones = [...card.querySelectorAll('.perm-actions button')];
  return {
    antes,
    despues: {
      veredicto: card.querySelector('.perm-actions .muted').textContent.trim(),
      icono: card.querySelector('.perm-icon').textContent,
      deshabilitados: botones.every((b) => b.disabled),
      colapsada: card.classList.contains('collapsed'),
      // El pendiente vive en el mapa: al resolverse tiene que desaparecer.
      siguePendiente: Boolean(cards.livePermission('ask-prueba')),
    },
  };
})()`;

test('consola: un permiso resuelto desde Telegram deja de decir "requiere aprobación"', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 900,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: PERMISO_REMOTO,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el recorrido no devolvio resultado');
    assert.equal(r.antes.veredicto, 'requiere aprobación', 'arranca esperando');
    assert.equal(r.antes.icono, '⚠');
    // Lo que fallaba: el texto quedaba congelado en "requiere aprobación".
    assert.notEqual(r.despues.veredicto, 'requiere aprobación', 'el veredicto tiene que cambiar');
    assert.equal(r.despues.veredicto, 'resuelto en otra ventana');
    assert.equal(r.despues.icono, '·');
    assert.equal(r.despues.deshabilitados, true, 'los botones quedan inertes');
    assert.equal(r.despues.colapsada, true, 'la tarjeta se colapsa');
  } finally {
    await instance.close();
  }
});

// El origen del mensaje: un mensaje escrito por Telegram se ve distinto de uno
// propio. El historial viejo (sin channel) no lleva marca.
const CHIP_ORIGEN = `(async () => {
  const cards = await import('/chat.js');
  const pane = document.getElementById('messages');
  const out = {};
  // Se dibuja desde "SQLite" con renderStored, como al abrir una sesion.
  cards.renderStored({ role: 'user', content: 'desde telegram', channel: 'telegram' }, pane);
  cards.renderStored({ role: 'user', content: 'escrito aca', channel: 'console' }, pane);
  cards.renderStored({ role: 'user', content: 'historial viejo sin canal' }, pane);
  const labels = [...pane.querySelectorAll(':scope > .msg.user .msg-label')];
  out.chips = labels.map((l) => {
    const chip = l.querySelector('.msg-channel');
    return chip ? chip.textContent.trim() : '';
  });
  out.total = labels.length;
  // El chip no rompe el ancho del panel.
  out.overflow = pane.scrollWidth - pane.clientWidth;
  return out;
})()`;

test('consola: el mensaje de Telegram lleva el chip de origen y el de la consola no', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 900,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: CHIP_ORIGEN,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el recorrido no devolvio resultado');
    assert.equal(r.total, 3, 'se dibujaron los tres mensajes');
    assert.equal(r.chips[0], 'telegram', 'el de Telegram se marca');
    assert.equal(r.chips[1], '', 'el de la consola no');
    assert.equal(r.chips[2], '', 'el historial viejo tampoco');
    assert.equal(r.overflow, 0, 'el chip no desborda el pane');
  } finally {
    await instance.close();
  }
});

// Cada mensaje lleva su fecha y hora en la fila de la etiqueta (`31/12 15:29`),
// con la fecha completa en el `title`. El historial se dibuja con `renderStored`,
// igual que al abrir una sesion.
const SELLO_HORA = `(async () => {
  const chat = await import('/chat.js');
  const pane = document.getElementById('messages');
  const cuando = new Date(2026, 11, 31, 15, 29, 7).getTime();
  chat.renderStored({ role: 'user', content: 'hola', createdAt: cuando }, pane);
  chat.renderStored({ role: 'assistant', content: 'buenas', createdAt: cuando }, pane);
  const sellos = [...pane.querySelectorAll(':scope > .msg .msg-time')];
  const out = {
    textos: sellos.map((n) => n.textContent.trim()),
    titles: sellos.map((n) => n.title),
    dentro: sellos.every((n) => n.getBoundingClientRect().right <= window.innerWidth + 1),
    overflow: pane.scrollWidth - pane.clientWidth,
  };
  // Un mensaje sin fecha no inventa la de ahora.
  chat.renderStored({ role: 'user', content: 'sin fecha' }, pane);
  out.sinFecha = pane.querySelectorAll(':scope > .msg .msg-time').length;
  return out;
})()`;

test('consola: cada mensaje lleva su fecha y hora', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 390,
      height: 844,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: SELLO_HORA,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el recorrido no devolvio resultado');
    assert.deepEqual(r.textos, ['31/12 15:29', '31/12 15:29'], 'fecha y hora del mensaje, en 24 h');
    assert.match(r.titles[0], /31\/12\/2026/, 'el title trae la fecha completa');
    assert.equal(r.dentro, true, 'el sello no se sale del viewport');
    assert.equal(r.overflow, 0, 'el sello no desborda el pane');
    assert.equal(r.sinFecha, 2, 'sin fecha el mensaje queda sin sello');
  } finally {
    await instance.close();
  }
});

// Regresion del bug del spinner infinito: si el stream del run se pierde (red,
// tunel, la pestana en background) el `finally` que apaga el turno nunca corre y
// la pestaña de la sesion se quedaba con el `.tab-spinner` girando para siempre,
// aunque `/api/state` ya dijera que no hay run. `applyState` no usaba `toDetach`.
const SPINNER_PEGADO = (id) => `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const sessions = await import('/sessions.js');
  const system = await import('/system.js');
  const id = ${JSON.stringify(id)};
  sessions.registerSession({ id, title: 'spinner', cwd: '' }, []);
  const spinners = () => document.querySelectorAll('.session-tab .tab-spinner').length;
  const detach = () =>
    system.applyState({ gone: [], toAttach: [], toDetach: [id], resolvedAsks: [], newAsks: [], remoteActive: [], sessions: [] });
  const out = {};
  sessions.setWorking(id, true);
  await wait(60);
  out.encendido = spinners();
  // En la ventana de gracia (el POST puede no haber llegado al server) no se apaga.
  detach();
  await wait(60);
  out.enGracia = spinners();
  // Pasada la gracia, el server dice que no hay run: se tiene que apagar.
  await wait(2200);
  detach();
  await wait(60);
  out.apagado = spinners();
  return out;
})()`;

test('consola: un turno sin stream se apaga cuando /api/state dice que ya no corre', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const id = instance.store.createSession({ title: 'spinner pegado', cwd: '', provider: 'p', model: 'm' });
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 900,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: SPINNER_PEGADO(id),
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el recorrido no devolvio resultado');
    assert.equal(r.encendido, 1, 'con working el spinner de la pestaña se ve');
    assert.equal(r.enGracia, 1, 'el detach inmediato no apaga un turno recien marcado');
    assert.equal(r.apagado, 0, 'el detach tiene que apagar el spinner (si no, gira para siempre)');
  } finally {
    await instance.close();
  }
});

// Mientras el agente trabaja, subir a leer tiene que quedarse donde la persona
// esta mirando: antes cada mensaje que llegaba devolvia el scroll al final.
const SCROLL_LEYENDO = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 60; i++) {
    if (document.querySelector('.session-item')) break;
    await wait(100);
  }
  document.querySelector('.group-head')?.click();
  await wait(200);
  document.querySelector('.session-item')?.click();
  await wait(1200);
  const pane = document.querySelector('#panes > .messages:not([hidden])');
  const chat = await import('/chat.js');
  const medir = () => ({ top: Math.round(pane.scrollTop), alto: pane.scrollHeight, caja: pane.clientHeight });
  const alFinal = () => pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 1;
  const out = { alAbrir: medir() };

  // Sube a leer y llega contenido nuevo mientras el agente trabaja.
  pane.scrollTop = 0;
  await wait(200);
  const msg = chat.addMessage('assistant', 'mientras lees', pane);
  chat.setText(msg, 'mientras lees\\n\\n' + 'linea\\n'.repeat(40));
  await wait(200);
  out.leyendo = medir();

  // Vuelve al final: ahi se mantiene el comportamiento de siempre.
  pane.scrollTop = pane.scrollHeight;
  await wait(200);
  const msg2 = chat.addMessage('assistant', 'estando al final', pane);
  chat.setText(msg2, 'estando al final\\n\\n' + 'linea\\n'.repeat(20));
  await wait(200);
  out.siguiendo = medir();
  out.quedoAlFinal = alFinal();
  return out;
})()`;

test('consola (movil): si la persona sube a leer, los mensajes nuevos no le mueven el scroll', { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 90000 }, async () => {
  const { instance, base } = await startServer();
  try {
    const id = instance.store.createSession({ title: 'larga', provider: 'p', model: 'm', cwd: process.cwd() });
    for (let i = 0; i < 12; i += 1) {
      instance.store.addMessage(id, { role: 'user', content: `pregunta ${i}` });
      instance.store.addMessage(id, { role: 'assistant', content: `respuesta ${i}\n\n${'detalle\n'.repeat(8)}` });
    }
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 390,
      height: 844,
      waitMs: 400,
      timeoutMs: 30000,
      preScript: SCROLL_LEYENDO,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el recorrido no devolvio resultado');
    assert.equal(r.leyendo.top, 0, `leyendo arriba, el mensaje nuevo no mueve la vista (quedo en ${r.leyendo.top})`);
    assert.ok(r.leyendo.alto > r.leyendo.caja, 'el contenido crecio de verdad: si no, la prueba no dice nada');
    assert.equal(r.quedoAlFinal, true, `de vuelta en el final, el mensaje nuevo la acompania (top ${r.siguiendo.top} de ${r.siguiendo.alto - r.siguiendo.caja})`);
  } finally {
    await instance.close();
  }
});

