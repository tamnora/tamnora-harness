// La pestaña "estructura" muestra un icono distinto por tipo de archivo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureScreenshot, findBrowserPath } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const MUESTRAS = [
  ['README.md', '# hola'],
  ['app.js', 'console.log(1);'],
  ['styles.css', 'body {}'],
  ['main.ts', 'export {};'],
  ['index.html', '<html></html>'],
  ['foto.png', 'png'],
  ['package.json', '{}'],
  ['pnpm-lock.yaml', 'lockfileVersion: 9'],
  ['backup.tar.gz', 'zip'],
  ['cancion.mp3', 'mp3'],
  ['manual.pdf', '%PDF'],
  ['raro.xyz', '?'],
  ['.env', 'A=1'],
];

const MIRAR = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 200 && document.documentElement.dataset.boot !== 'ok'; i += 1) await wait(50);
  const explorer = await import('/explorer.js');
  explorer.setExplorerOpen(true);
  for (let i = 0; i < 120; i += 1) {
    if (document.querySelectorAll('#explorer-tree .tree-row').length) break;
    await wait(50);
  }
  await wait(200);
  const rows = [...document.querySelectorAll('#explorer-tree .tree-row')].map((row) => {
    const fi = row.querySelector('.fi');
    return {
      name: row.querySelector('.tree-name')?.textContent || '',
      kind: [...(fi?.classList || [])].find((c) => c.startsWith('kind-')) || '',
      paths: fi ? fi.querySelectorAll('path').length : 0,
    };
  });
  return { rows };
})()`;

test(
  'estructura: cada tipo de archivo tiene su icono y su color',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 90000 },
  async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-icons-'));
    for (const [name, content] of MUESTRAS) await writeFile(path.join(cwd, name), content);
    const { instance, base } = await startServer({ cwd });
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 1280,
        height: 900,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: MIRAR,
      });
      const r = shot.preScriptResult;
      assert.ok(r?.rows?.length, 'no se dibujó el árbol');

      const porNombre = new Map(r.rows.map((row) => [row.name, row]));
      const esperado = {
        'README.md': 'kind-doc',
        'app.js': 'kind-js',
        'styles.css': 'kind-css',
        'main.ts': 'kind-js',
        'index.html': 'kind-html',
        'foto.png': 'kind-image',
        'package.json': 'kind-config',
        'pnpm-lock.yaml': 'kind-lock',
        'backup.tar.gz': 'kind-archive',
        'cancion.mp3': 'kind-media',
        'manual.pdf': 'kind-pdf',
        'raro.xyz': 'kind-file',
        '.env': 'kind-config',
      };
      for (const [name, kind] of Object.entries(esperado)) {
        const row = porNombre.get(name);
        assert.ok(row, `no aparece ${name} en el árbol`);
        assert.equal(row.kind, kind, `${name} debería ser ${kind}`);
        assert.ok(row.paths >= 2, `${name} quedó sin glifo`);
      }

      // El .db que crea el server también se reconoce como dato.
      const data = porNombre.get('tamnora.db');
      if (data) assert.equal(data.kind, 'kind-data');

      const ruido = /favicon|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_NETWORK|Failed to load resource/i;
      const reales = shot.consoleErrors.filter((e) => !ruido.test(e.text ?? ''));
      assert.deepEqual(reales.map((e) => e.text), [], 'errores de consola');
    } finally {
      await instance.close();
    }
  }
);
