import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mentionMatches, mentionQuery } from '../public/chatFormat.js';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

// El menu de menciones `@` del composer y la lista de comandos `/` se arman con
// datos del server (subagentes) y una tabla que vive en `commands.js`. Los dos
// fallaban en silencio: `/autoskill` estaba implementado pero no en la lista, y
// `@` no abria nada aunque el backend ya resolvia la mencion.
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (name) => readFile(path.join(pub, name), 'utf8');

const agentes = [
  { id: 'luke', name: 'Luke', description: 'Busca bugs', enabled: true },
  { id: 'revisor', name: 'Revisor', description: 'Revisa el diff', enabled: false },
  { id: 'lucas', name: 'Lucas', description: '', enabled: true },
];

test('mentionQuery solo abre el menu con la arroba al inicio', () => {
  assert.equal(mentionQuery('@'), '', 'la arroba sola ya muestra la lista');
  assert.equal(mentionQuery('@luk'), 'luk');
  assert.equal(mentionQuery('@LUKE'), 'luke');
  assert.equal(mentionQuery('@luke revisá el PR'), null, 'con espacio ya empezo el pedido');
  assert.equal(mentionQuery('dale, @luke mirá'), null, 'la mencion es solo al inicio');
  assert.equal(mentionQuery(''), null);
  assert.equal(mentionQuery('hola'), null);
  assert.equal(mentionQuery(null), null);
});

test('mentionMatches lista los subagentes habilitados que matchean', () => {
  assert.deepEqual(
    mentionMatches(agentes, '').map((a) => a.id),
    ['luke', 'lucas'],
    'sin prefijo muestra los habilitados y deja afuera el apagado'
  );
  assert.deepEqual(
    mentionMatches(agentes, 'luk').map((a) => a.id),
    ['luke'],
    'matchea por prefijo del id, no por parecido'
  );
  assert.deepEqual(mentionMatches(agentes, 'revi').map((a) => a.id), [], 'el apagado no se ofrece');
  assert.deepEqual(mentionMatches(agentes, 'busca').map((a) => a.id), ['luke'], 'busca en la descripcion');
  assert.deepEqual(mentionMatches(agentes, 'zzz'), []);
  assert.deepEqual(mentionMatches(null, ''), []);
});

test('/autoskill esta en la lista de comandos y tiene su case', async () => {
  const source = await read('commands.js');
  const block = source.match(/export const COMMANDS = \[([\s\S]*?)\n\];/)?.[1] ?? '';
  assert.ok(block, 'no se encontro la tabla COMMANDS');
  const entries = [...block.matchAll(/'(\/[^']+)'/g)].map((m) => m[1].split(' ')[0]);
  assert.ok(entries.includes('/autoskill'), `/autoskill falta en COMMANDS (hay: ${entries.join(', ')})`);

  // Cada entrada del menu tiene que poder ejecutarse: una entrada sin `case` en
  // `runCommand` es un comando que aparece y contesta "comando desconocido".
  const cases = new Set([...source.matchAll(/case '([a-z0-9-]+)':/g)].map((m) => m[1]));
  for (const entry of entries) {
    const name = entry.slice(1);
    assert.ok(cases.has(name), `el comando ${entry} esta en el menu pero no tiene case en runCommand`);
  }
});

test('el menu @ usa el contenedor que declara el HTML', async () => {
  const [html, source] = await Promise.all([read('index.html'), read('commands.js')]);
  assert.match(html, /id="mention-menu"/, 'falta el contenedor del menu de menciones');
  assert.ok(source.includes("$('#mention-menu')"), 'commands.js no engancha el contenedor del menu');
  assert.match(source, /mentionQuery\(chatInput\.value\)/, 'el menu no mira lo que se escribe');
  assert.match(source, /mentionItems = mentionMatches\(/, 'el menu no filtra los subagentes');
});

// Lo anterior prueba la logica y los cruces de archivos; esto lo usa como el
// usuario: tipear `@` en el composer de la consola real.
const GUION = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 15000) => {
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
  const input = document.getElementById('chat-input');
  const menu = document.getElementById('mention-menu');
  const out = { hayInput: Boolean(input), hayContenedor: Boolean(menu), arrancaOculto: Boolean(menu?.hidden) };
  const tipear = (valor) => {
    input.value = valor;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (!input || !menu) return out;

  tipear('@');
  out.abreConArroba = Boolean(await waitFor(() => !menu.hidden));
  out.items = [...menu.querySelectorAll('.slash-cmd')].map((n) => n.textContent);

  // Elegir con el mouse (mousedown, como el menu de comandos).
  const boton = [...menu.querySelectorAll('.slash-item')].find((b) => b.textContent.includes('@luke'));
  out.hayBotonLuke = Boolean(boton);
  boton?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  out.valorTrasElegir = input.value;
  out.cerroAlElegir = menu.hidden;

  // Un prefijo que no existe no deja el menu colgado.
  tipear('@');
  await waitFor(() => !menu.hidden);
  tipear('@zzz');
  out.cerroSinMatch = Boolean(await waitFor(() => menu.hidden));

  // Con el pedido empezado (espacio) tampoco es una mencion.
  tipear('@luke revisá el PR');
  await wait(300);
  out.cerroConPedido = menu.hidden;
  return out;
})()`;

test(
  'el menu @ del composer lista los subagentes habilitados',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless' },
  async () => {
    const { instance, base } = await startServer();
    const json = { 'Content-Type': 'application/json' };
    try {
      // Un subagente habilitado y otro apagado: el menu solo ofrece el primero.
      for (const [id, name] of [
        ['luke', 'Luke'],
        ['apagado', 'Apagado'],
      ]) {
        await fetch(`${base}/api/agents/${id}`, {
          method: 'PUT',
          headers: json,
          body: JSON.stringify({ name, description: `${name} revisa`, body: 'Mirá el diff.' }),
        });
      }
      await fetch(`${base}/api/agents/apagado/toggle`, { method: 'POST', headers: json, body: '{}' });

      const shot = await captureScreenshot(base, { preScript: GUION, waitMs: 600, width: 1180, height: 820, allowPrivate: true });
      const errores = shot.consoleErrors
        .map((e) => e?.text ?? e?.message ?? String(e))
        .filter((texto) => !/favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i.test(texto));
      assert.deepEqual(errores, [], 'la consola tiro errores al usar el menu de menciones');

      const r = shot.preScriptResult;
      assert.equal(r.hayInput, true);
      assert.equal(r.hayContenedor, true, 'el contenedor del menu existe en la consola');
      assert.equal(r.arrancaOculto, true, 'el menu no molesta hasta que se pide');
      assert.equal(r.abreConArroba, true, 'escribir @ abre la lista de subagentes');
      assert.deepEqual(r.items, ['@luke'], 'lista el habilitado y deja afuera el apagado');
      assert.equal(r.hayBotonLuke, true);
      assert.equal(r.valorTrasElegir, '@luke ', 'elegir deja la mencion escrita y el cursor listo');
      assert.equal(r.cerroAlElegir, true);
      assert.equal(r.cerroSinMatch, true, 'un prefijo sin coincidencias cierra el menu');
      assert.equal(r.cerroConPedido, true, 'con el pedido empezado ya no es una mencion');
    } finally {
      await instance.close();
    }
  }
);
