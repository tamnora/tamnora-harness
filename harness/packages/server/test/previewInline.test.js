// Vista previa de un HTML del workspace **sin dev server**: el server sirve el
// archivo y sus assets relativos bajo un id que vence, en un origen opaco.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';
import { createPreviewRoot, previewMime, previewRootFor, resetPreviewRoots } from '../src/lib/previewFiles.js';
import { setHome, ensureApp, writeApp, makeUser } from '../../core/src/index.js';

const json = { 'Content-Type': 'application/json' };

async function workspace() {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-inline-'));
  await mkdir(path.join(root, 'css'), { recursive: true });
  await mkdir(path.join(root, 'sub'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<h1>hola</h1><link rel="stylesheet" href="./css/app.css">');
  await writeFile(path.join(root, 'css', 'app.css'), 'h1 { color: red; }');
  await writeFile(path.join(root, 'sub', 'index.html'), '<p>sub</p>');
  await writeFile(path.join(root, 'datos.json'), '{"a":1}');
  return root;
}

test('el registro de raices vence y no acepta ids inventados', () => {
  resetPreviewRoots();
  const id = createPreviewRoot('/tmp/proyecto', { now: 1000 });
  assert.match(id, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(previewRootFor(id, { now: 2000 }), path.resolve('/tmp/proyecto'));
  assert.equal(previewRootFor('inventado', { now: 2000 }), null);
  // A los 31 minutos ya no existe.
  assert.equal(previewRootFor(id, { now: 1000 + 31 * 60 * 1000 }), null);
});

test('previewMime resuelve por extension', () => {
  assert.match(previewMime('a/index.html'), /^text\/html/);
  assert.match(previewMime('a/app.CSS'), /^text\/css/);
  assert.match(previewMime('a/app.js'), /^text\/javascript/);
  assert.equal(previewMime('a/logo.svg'), 'image/svg+xml');
  assert.equal(previewMime('a/foto.png'), 'image/png');
  assert.equal(previewMime('a/fuente.woff2'), 'font/woff2');
  assert.equal(previewMime('a/desconocido.zzz'), 'application/octet-stream');
});

test('un HTML se sirve sin arrancar procs, con sus assets relativos resueltos', async () => {
  const root = await workspace();
  // Sin procs: antes esto era un 403 y hacia falta un dev server.
  const { instance, base } = await startServer({ cwd: root, config: { processes: { enabled: false } } });
  try {
    const res = await fetch(`${base}/api/files/preview-inline`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ root, path: 'index.html' }),
    });
    assert.equal(res.status, 200);
    const { url } = await res.json();
    assert.match(url, /^\/api\/preview\/[A-Za-z0-9_-]{12}\/index\.html$/);

    const html = await fetch(`${base}${url}`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /^text\/html/);
    assert.equal(html.headers.get('cache-control'), 'no-store');
    // Origen opaco: aunque se abra en una pestana no toca las cookies de la consola.
    assert.match(html.headers.get('content-security-policy'), /sandbox/);
    assert.doesNotMatch(html.headers.get('content-security-policy'), /allow-same-origin/);
    // El documento esta en un origen opaco: sin CORS sus `<script type="module">`
    // y sus `fetch` fallan (lo encontro la prueba en el navegador).
    assert.equal(html.headers.get('access-control-allow-origin'), '*');
    assert.match(await html.text(), /hola/);

    // La ruta relativa del CSS cae en el mismo prefijo y se sirve con su MIME.
    const dir = url.replace(/index\.html$/, '');
    const css = await fetch(`${base}${dir}css/app.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /^text\/css/);
    assert.match(await css.text(), /color: red/);

    // Una carpeta sirve su index.html.
    const sub = await fetch(`${base}${dir}sub/`);
    assert.equal(sub.status, 200);
    assert.match(await sub.text(), /sub/);
  } finally {
    await instance.close();
  }
});

test('la vista previa queda confinada al workspace y al id abierto', async () => {
  const root = await workspace();
  const { instance, base } = await startServer({ cwd: root });
  try {
    const { url } = await (
      await fetch(`${base}/api/files/preview-inline`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ root, path: 'index.html' }),
      })
    ).json();
    const dir = url.replace(/index\.html$/, '');

    // Escapar con `..` no sale del workspace.
    const fuera = await fetch(`${base}${dir}..%2F..%2Fetc%2Fpasswd`);
    assert.equal(fuera.status, 404);

    // Un id que nadie abrio no sirve nada (no hay ?root= arbitrario).
    const inventado = await fetch(`${base}/api/preview/inventado/index.html`);
    assert.equal(inventado.status, 404);
    assert.match((await inventado.json()).error, /expiró/);

    // Un archivo que no existe, tampoco.
    assert.equal((await fetch(`${base}${dir}nope.html`)).status, 404);

    // Pedir la vista previa de algo fuera del workspace se rechaza.
    const fueraDeRaiz = await fetch(`${base}/api/files/preview-inline`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ root, path: '../secreto.txt' }),
    });
    assert.equal(fueraDeRaiz.status, 400);
  } finally {
    await instance.close();
  }
});

test('los assets de la vista previa no piden login (el id es la capacidad)', async () => {
  const root = await workspace();
  setHome(root);
  const app = ensureApp();
  app.user = makeUser('preview', 'secreto123');
  writeApp(app);

  const { instance, base } = await startServer({ cwd: root });
  try {
    // El id se abre como lo haria la consola ya logueada; despues el documento
    // sandboxeado no tiene cookie y aun asi carga sus assets.
    const url = `/api/preview/${createPreviewRoot(root)}/index.html`;

    // Con la consola detras del login, el archivo se sirve igual, y las rutas con
    // sesion siguen cerradas.
    const html = await fetch(`${base}${url}`);
    assert.equal(html.status, 200);
    assert.equal((await fetch(`${base}/api/sessions`)).status, 401);
    // Lo que NO queda exento: la lista de tuneles de preview.
    assert.equal((await fetch(`${base}/api/preview`)).status, 401);
  } finally {
    await instance.close();
  }
});

test('el visor de archivos ya no arranca un dev server', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-inline-ui-'));
  await writeFile(path.join(root, 'index.html'), '<h1>ui</h1>');

  const { instance, base } = await startServer({ cwd: root });
  const pedidos = [];
  instance.ctx.procs.start = (...args) => {
    pedidos.push(args);
    throw new Error('no debería arrancar procesos');
  };
  try {
    await fetch(`${base}/api/files/preview-inline`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ root, path: 'index.html' }),
    });
    assert.deepEqual(pedidos, [], 'la vista previa de un archivo no usa procs');
  } finally {
    await instance.close();
  }
});
