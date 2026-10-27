// Smoke test de la consola con un navegador de verdad.
//
// La consola es la parte del harness que ningun test cubria: si un cambio rompe
// un import, deja un `undefined` al cargar o dispara un error en el arranque,
// la pantalla queda en blanco y la suite seguia en verde. Esto la abre en el
// Chrome/Edge del sistema (el mismo navegador headless de las tools `screenshot`
// y `console_errors`) y exige que **no haya errores de consola**.
//
// Se saltea si no hay navegador: es una verificacion de UI, no del engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, readConsole } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

test('la consola carga sin errores de consola', { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' }, async () => {
  const { instance, base } = await startServer();
  try {
    const { errors } = await readConsole(base, { waitMs: 2500, timeoutMs: 30000, allowPrivate: true });
    // Solo importan los errores de la consola. El favicon y el ruido de red (la
    // consola pide fuentes a Google) no son fallos del codigo: sin conexion el
    // test fallaria por algo que no controlamos.
    const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
    const reales = errors.filter((e) => !ruido.test(String(e?.text ?? e?.message ?? e)));
    assert.deepEqual(
      reales.map((e) => e?.text ?? e?.message ?? String(e)),
      [],
      'la consola tiro errores al cargar',
    );
  } finally {
    await instance.close();
  }
});
