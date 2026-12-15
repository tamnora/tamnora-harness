// `/static-server`: el formulario pide runtime, carpeta y puerto, y al arrancar
// deja el proceso en procs y avisa la URL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot } from '../../core/src/browser/index.js';
import { HAY_NAVEGADOR, SIN_NAVEGADOR, startServer } from './helpers.js';

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const abrirFormulario = (port, cwd) => `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 200 && document.documentElement.dataset.boot !== 'ok'; i += 1) await wait(50);
  const chrome = await import('/chrome.js');
  await chrome.createSessionIn(${JSON.stringify(cwd)});
  await wait(200);
  const commands = await import('/commands.js');
  commands.runCommand('static-server');
  for (let i = 0; i < 120; i += 1) {
    if (document.getElementById('static-server-modal')?.open) break;
    await wait(50);
  }
  // El datalist de carpetas se llena con un fetch a /api/files/dirs: se espera
  // a que llegue en vez de dormir un tiempo fijo, que con la suite completa no
  // alcanzaba y el test fallaba por la carpeta del proyecto.
  for (let i = 0; i < 100 && !document.querySelector('#static-server-folders option'); i += 1) await wait(50);
  await wait(200);
  const runtime = document.getElementById('static-server-runtime');
  const folder = document.getElementById('static-server-folder');
  const portInput = document.getElementById('static-server-port');
  const preview = document.getElementById('static-server-preview');
  const antes = {
    defaultPort: portInput.value,
    runtimes: [...runtime.options].map((option) => option.value),
    carpetas: [...document.querySelectorAll('#static-server-folders option')].map((option) => option.value),
    proyecto: document.querySelector('#static-server-modal code')?.textContent ?? '',
    preview: preview.checked,
    abierto: document.getElementById('static-server-modal')?.open === true,
  };

  folder.value = 'website';
  portInput.value = '${port}';
  preview.checked = false;
  document.getElementById('static-server-start').click();
  for (let i = 0; i < 200; i += 1) {
    if (!document.getElementById('static-server-modal')) break;
    await wait(50);
  }
  await wait(600);
  const texto = document.body.textContent;
  return {
    antes,
    cerrado: !document.getElementById('static-server-modal'),
    aviso: texto.includes('Servidor estático'),
    url: texto.includes('http://127.0.0.1:${port}/'),
  };
})()`;

test(
  'el formulario de /static-server arranca el servidor y lo deja en procs',
  { skip: HAY_NAVEGADOR ? false : SIN_NAVEGADOR, timeout: 120000 },
  async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-static-ui-'));
    await writeFile(path.join(cwd, 'index.html'), '<h1>raiz</h1>');
    await mkdir(path.join(cwd, 'website'));
    await writeFile(path.join(cwd, 'website', 'index.html'), '<h1>sitio</h1>');
    const port = await freePort();
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: abrirFormulario(port, cwd),
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.equal(r.antes.abierto, true, 'no se abrió el formulario');
      assert.ok(['8000', '8080'].includes(r.antes.defaultPort), `puerto sugerido raro: ${r.antes.defaultPort}`);
      assert.deepEqual(r.antes.runtimes, ['node', 'python', 'python3', 'php']);
      assert.ok(r.antes.carpetas.includes('website'), 'el datalist no trae la carpeta del proyecto');
      assert.equal(r.antes.proyecto, cwd);
      assert.equal(r.antes.preview, true);

      assert.equal(r.cerrado, true, 'el formulario no se cerró al arrancar');
      assert.equal(r.aviso, true, 'no apareció el aviso del servidor');
      assert.equal(r.url, true, 'el aviso no incluye la URL');

      const list = await (await fetch(`${base}/api/procs`)).json();
      const proc = list.procs.find((item) => item.port === port);
      assert.ok(proc?.running, 'el proceso no quedó corriendo en procs');
      await fetch(`${base}/api/procs/${proc.id}/stop`, { method: 'POST' });
    } finally {
      await instance.close();
    }
  }
);
