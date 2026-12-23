// El modal de logs de `procs` y los colores ANSI.
//
// `npm run build` (Vite en Windows) escribe codigos de escape en el stdout aunque
// se lea por un pipe; antes se veian como `[36m` con un caracter de control
// adelante. Ahora el modal los interpreta: un span por tramo, con la clase de su
// color. Se prueba con un proceso de verdad que escribe la linea de Vite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

// La primera linea de `vite build`: el nombre en cyan, el mensaje en verde.
const SALIDA = '\u001b[36mvite v5.2.8 \u001b[32mbuilding for production...\u001b[39m';

const GUION = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (fn, ms = 20000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      if (await fn()) return true;
      await wait(120);
    }
    return false;
  };
  const ex = await import('/explorer.js');
  const data = await (await fetch('/api/procs')).json();
  const proc = (data.procs || [])[0];
  if (!proc) return { sinProc: true };

  ex.openProcLogs(proc);
  const box = document.querySelector('#procs-logs-body');
  const llego = await waitFor(() => box.textContent.includes('building'));

  // una sonda con la variable del tema: es el color que la clase debe dar
  const sonda = document.createElement('i');
  sonda.style.color = 'var(--ansi-cyan)';
  document.body.appendChild(sonda);
  const cyan = getComputedStyle(sonda).color;
  sonda.style.color = 'var(--ansi-green)';
  const green = getComputedStyle(sonda).color;
  sonda.remove();

  const spans = [...box.querySelectorAll('span')];
  return {
    sinProc: false,
    abierto: Boolean(document.querySelector('#procs-logs-modal')?.open),
    llego,
    texto: box.textContent,
    tramos: spans.length,
    primero: { clase: spans[0]?.className ?? '', color: spans[0] ? getComputedStyle(spans[0]).color : '', texto: spans[0]?.textContent ?? '' },
    segundo: { clase: spans[1]?.className ?? '', color: spans[1] ? getComputedStyle(spans[1]).color : '', texto: spans[1]?.textContent ?? '' },
    cyan,
    green,
  };
})()`;

test('el modal de logs pinta los colores ANSI de la salida del proceso', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip(SIN_NAVEGADOR);
  const cwd = mkdtempSync(path.join(tmpdir(), 'tamnora-logs-ansi-'));
  const { instance, base } = await startServer({ cwd });
  let procId = null;
  try {
    const res = await fetch(`${base}/api/procs/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cwd,
        command: process.execPath,
        // El proceso escribe los escapes tal cual: es lo que hace Vite en Windows.
        args: ['-e', `process.stdout.write(${JSON.stringify(SALIDA)})`],
      }),
    });
    const started = await res.json();
    assert.equal(res.status, 201, `no arranco el proceso: ${JSON.stringify(started)}`);
    procId = started.proc?.id ?? null;
    assert.ok(procId, 'el server no devolvio el id del proceso');

    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 800,
      waitMs: 400,
      timeoutMs: 40000,
      preScript: GUION,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el navegador no devolvio resultado');
    assert.equal(r.sinProc, false, 'el modal no encontro el proceso');
    assert.equal(r.abierto, true, 'el modal de logs no se abrio');
    assert.equal(r.llego, true, 'la salida del proceso no llego al modal');

    // El texto es el que se lee: sin codigos de escape
    assert.match(r.texto, /vite v5\.2\.8/);
    assert.match(r.texto, /building for production\.\.\./);
    assert.ok(!r.texto.includes('[36m'), `quedaron secuencias visibles: ${JSON.stringify(r.texto)}`);
    assert.ok(!r.texto.includes('\u001b'), 'quedo un caracter de escape en el texto');

    // Un span por tramo con color, y cada uno con el color de su variable del tema
    assert.equal(r.tramos, 2, `se esperaban 2 tramos y vinieron ${r.tramos}`);
    assert.equal(r.primero.clase, 'ansi-fg-cyan');
    assert.equal(r.segundo.clase, 'ansi-fg-green');
    assert.equal(r.primero.color, r.cyan, 'el tramo cyan no usa --ansi-cyan');
    assert.equal(r.segundo.color, r.green, 'el tramo verde no usa --ansi-green');
    assert.notEqual(r.primero.color, r.segundo.color, 'los dos tramos salieron del mismo color');
  } finally {
    if (procId) {
      await fetch(`${base}/api/procs/${procId}`, { method: 'DELETE' }).catch(() => null);
    }
    await instance.close();
  }
});
