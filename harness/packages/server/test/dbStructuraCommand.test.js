// `/db-structura`: un comando con prompt fijo para que el agente sepa que lo que
// se quiere es armar/actualizar el esquema de la base con la tool `db_schema`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (name) => readFile(path.join(pub, name), 'utf8');

test('/db-structura esta en el menu, en la palette y manda su prompt', async () => {
  const [commands, chat] = await Promise.all([read('commands.js'), read('chat.js')]);
  assert.match(commands, /\['\/db-structura',/, 'falta en la tabla COMMANDS');
  assert.match(commands, /hint: '\/db-structura'/, 'falta en la palette (Ctrl+K)');
  assert.match(commands, /case 'db-structura':/, 'falta el case del comando en runCommand');
  assert.match(commands, /case 'db-schema':/, 'falta el alias /db-schema');
  assert.match(
    commands,
    /return \{ handled: false, input: DB_STRUCTURE_PROMPT \};/,
    'el comando no devuelve el prompt'
  );
  const prompt = chat.match(/export const DB_STRUCTURE_PROMPT =([\s\S]*?);\n/)?.[1] ?? '';
  assert.match(prompt, /db_schema/, 'el prompt no nombra la herramienta');
  assert.match(prompt, /db_schema\(\{ action: "read" \}\)/, 'el prompt no empieza leyendo el esquema');
  assert.match(prompt, /No toques el código de la aplicación/, 'el prompt no acota el alcance');
});

const guion = (cwd) => `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 200 && document.documentElement.dataset.boot !== 'ok'; i += 1) await wait(50);
  const chrome = await import('/chrome.js');
  await chrome.createSessionIn(${JSON.stringify(cwd)});
  await wait(200);
  const chat = await import('/chat.js');
  chat.chatInput.value = '/db-structura';
  await chat.sendMessage();
  await wait(1200);
  return { texto: document.body.textContent };
})()`;

test(
  'escribir /db-structura manda el pedido del esquema al agente',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 120000 },
  async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-db-structura-'));
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: guion(cwd),
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.match(r.texto, /Armá o actualizá la estructura de la base/);
      assert.match(r.texto, /db_schema/);
      assert.match(r.texto, /No toques el código de la aplicación/);
    } finally {
      await instance.close();
    }
  }
);
