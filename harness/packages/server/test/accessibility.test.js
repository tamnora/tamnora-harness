// Accesibilidad de la consola que se verifica sobre el texto de los archivos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readStyles } from './themeCss.js';

const PUBLIC = new URL('../public/', import.meta.url);
const css = readStyles();

/** Contenido del bloque `@media (...)` que empieza en `inicio`. */
function bloqueMedia(inicio) {
  const abre = css.indexOf('{', inicio);
  let prof = 0;
  for (let i = abre; i < css.length; i += 1) {
    if (css[i] === '{') prof += 1;
    else if (css[i] === '}') {
      prof -= 1;
      if (prof === 0) return css.slice(abre + 1, i);
    }
  }
  throw new Error('bloque sin cerrar');
}

test('prefers-reduced-motion apaga transiciones y los pulsos decorativos', () => {
  const inicio = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(inicio >= 0, 'falta el bloque de movimiento reducido');
  const bloque = bloqueMedia(inicio);
  assert.match(bloque, /transition-duration:\s*0\.01ms/);
  assert.match(bloque, /scroll-behavior:\s*auto/);
  assert.match(bloque, /animation:\s*none/);
});

test('toda animacion infinita que no es un indicador de progreso se apaga con movimiento reducido', () => {
  // Quedan fuera los loaders y el spinner: indican que el agente esta trabajando.
  const PROGRESO = new Set(['loader-thinking', 'loader-working', 'spin']);
  const bloque = bloqueMedia(css.indexOf('@media (prefers-reduced-motion: reduce)'));

  const reglas = [...css.matchAll(/([^{}]+)\{([^{}]*animation:\s*([a-z-]+)[^;}]*infinite[^;}]*;?[^{}]*)\}/g)];
  assert.ok(reglas.length >= 5, 'no se leyeron las animaciones');
  for (const [, selectores, , nombre] of reglas) {
    if (PROGRESO.has(nombre)) continue;
    for (const selector of selectores.split(',').map((s) => s.trim()).filter(Boolean)) {
      const limpio = selector.split('\n').pop().trim();
      assert.ok(bloque.includes(limpio), `"${limpio}" anima (${nombre}) y no se apaga con movimiento reducido`);
    }
  }
});

test('el scroll animado de JS respeta el movimiento reducido', () => {
  for (const archivo of readdirSync(PUBLIC).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(new URL(archivo, PUBLIC), 'utf8');
    assert.ok(!/behavior:\s*['"]smooth['"]/.test(src), `${archivo} fuerza scroll animado: usar scrollBehavior()`);
  }
});

test('en pantallas tactiles los campos van a 16px (iOS hace zoom con menos)', () => {
  const inicio = css.indexOf('@media (pointer: coarse), (max-width: 480px)');
  assert.ok(inicio >= 0, 'falta el bloque tactil');
  const bloque = bloqueMedia(inicio);
  assert.match(bloque, /select,[\s\S]*font-size:\s*16px/);
  assert.match(bloque, /min-height:\s*40px/);
});

test('el foco de teclado es visible en botones, enlaces y elementos enfocables', () => {
  assert.match(css, /button:focus-visible, a:focus-visible, summary:focus-visible, \[tabindex\]:focus-visible \{\s*outline: 2px solid var\(--accent\)/);
});

test('las regiones que cambian solas se anuncian a lectores de pantalla', () => {
  const html = readFileSync(new URL('index.html', PUBLIC), 'utf8');
  assert.ok(/id="toasts"[^>]*aria-live="polite"/.test(html), 'los avisos (toasts) deberian ser aria-live');
  assert.ok(/id="sb-activity"[^>]*(role="status"|aria-live)/.test(html), 'la actividad del agente deberia ser un status');
});

test('en movil la version del harness se ve en el menu de 3 puntos', () => {
  const html = readFileSync(new URL('index.html', PUBLIC), 'utf8');
  // Con 360-390 px la cabecera no tiene lugar para la version: vive en el menu.
  assert.match(html, /id="menu-ver"/, 'falta el lugar de la version en el menu');
  // La de la cabecera se oculta en pantalla chica y la del menu se muestra.
  assert.match(css, /\.brand \.ver \{\s*display: none;/, 'en movil la version de la cabecera se oculta');
  assert.match(css, /\.menu-ver \{[^}]*display: flex/, 'y la del menu se muestra');
  assert.match(css, /\.menu-ver \{[^}]*display: none/, 'en escritorio no se repite (ya esta en la cabecera)');
});
