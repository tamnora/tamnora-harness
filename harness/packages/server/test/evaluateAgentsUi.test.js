// `/evaluar-agents`: mide las instrucciones, dibuja el informe en el chat y le
// pasa los números al modelo para que arme el plan (sin escribir todavía).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const DOC = ['# Proyecto', '', '## Build', 'texto del build '.repeat(3000), '', '## Consola', 'texto '.repeat(3000), ''].join(
  '\n'
);

const evaluar = (cwd) => `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 200 && document.documentElement.dataset.boot !== 'ok'; i += 1) await wait(50);
  const chrome = await import('/chrome.js');
  await chrome.createSessionIn(${JSON.stringify(cwd)});
  await wait(200);
  const chat = await import('/chat.js');
  chat.chatInput.value = '/evaluar-agents';
  await chat.sendMessage();
  await wait(1200);
  return { texto: document.body.textContent };
})()`;

test(
  'el comando mide AGENTS.md, avisa el corte de 64 KiB y pide el plan',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 120000 },
  async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-eval-agents-'));
    await writeFile(path.join(cwd, 'AGENTS.md'), DOC);
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: evaluar(cwd),
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.match(r.texto, /Instrucciones demasiado grandes/);
      assert.match(r.texto, /64 KiB se come el/);
      assert.match(r.texto, /sección más pesada/);
      assert.match(r.texto, /Consola/);
      // El prompt que recibe el modelo: números medidos y la orden de no escribir.
      assert.match(r.texto, /Quiero achicar las instrucciones/);
      assert.match(r.texto, /No edites ni crees archivos hasta que te dé el OK/);
    } finally {
      await instance.close();
    }
  }
);
