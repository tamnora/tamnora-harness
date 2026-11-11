import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveInRoot, toRel } from '../src/tools/paths.js';
import { evaluatePermission, bashGuard } from '../src/tools/permissions.js';
import { createTools, createToolRegistry } from '../src/tools/index.js';
import {
  fetchUrlTool,
  gitDiffTool,
  previewUrlTool,
  screenshotTool,
  consoleTool,
  askUserTool,
  offerChoicesTool,
  showPlanTool,
  showChartTool,
  normalizeChartSpec,
  generateImageTool,
} from '../src/tools/executors.js';

async function makeWorkspace() {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-ws-'));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src', 'a.js'), 'const a = 1;\nconst b = 2;\n');
  await writeFile(path.join(root, 'README.md'), '# Hola\n');
  return root;
}

test('resolveInRoot confines paths to the workspace', async () => {
  const root = await makeWorkspace();
  assert.equal(toRel(root, resolveInRoot(root, 'src/a.js')), 'src/a.js');
  assert.throws(() => resolveInRoot(root, '../secret'), /fuera del workspace/);
  assert.throws(() => resolveInRoot(root, path.join(root, '..', 'x')), /fuera del workspace/);
});

test('evaluatePermission applies defaults and pattern maps', () => {
  assert.equal(evaluatePermission('read', {}, {}), 'allow');
  assert.equal(evaluatePermission('write', {}, {}), 'ask');
  assert.equal(
    evaluatePermission('bash', { command: 'git status' }, { bash: { 'git *': 'allow', '*': 'deny' } }),
    'allow'
  );
  assert.equal(
    evaluatePermission('bash', { command: 'rm -rf /' }, { bash: { 'git *': 'allow', '*': 'deny' } }),
    'deny'
  );
});

test('bashGuard marca comandos peligrosos (piso de seguridad)', () => {
  assert.equal(bashGuard('rm -rf /'), 'deny');
  assert.equal(bashGuard('sudo rm -rf ~'), 'deny');
  assert.equal(bashGuard('mkfs.ext4 /dev/sda1'), 'deny');
  assert.equal(bashGuard('dd if=/dev/zero of=/dev/sda'), 'deny');
  assert.equal(bashGuard('git push --force origin main'), 'ask');
  assert.equal(bashGuard('git reset --hard HEAD~3'), 'ask');
  assert.equal(bashGuard('rm -rf .'), 'ask');
  assert.equal(bashGuard('rm -rf ./build'), null);
  assert.equal(bashGuard('npm test'), null);

  // El piso no se saltea con una policy permisiva.
  assert.equal(evaluatePermission('bash', { command: 'rm -rf /' }, { bash: 'allow' }), 'deny');
  assert.equal(evaluatePermission('bash', { command: 'git push -f' }, { bash: 'allow' }), 'ask');
  assert.equal(evaluatePermission('bash', { command: 'rm -rf ./dist' }, { bash: 'allow' }), 'allow');
});

test('bashGuard tolera grafías alternativas de flags en rm', () => {
  assert.equal(bashGuard('rm --recursive --force /'), 'deny');
  assert.equal(bashGuard('rm -r -f /'), 'deny');
  assert.equal(bashGuard('rm -fr /'), 'deny');
  assert.equal(bashGuard('rm -r -f ~'), 'deny');
  assert.equal(bashGuard('rm --recursive --force *'), 'ask');
  assert.equal(bashGuard('rm -r -f .'), 'ask');
  assert.equal(bashGuard('rm -rf ./build'), null);
  assert.equal(bashGuard('rm archivo.txt'), null);
});

test('el tier ask del piso de seguridad no se autoaprueba con yes', async () => {
  const root = await makeWorkspace();
  const auto = createToolRegistry({ root, permissions: { bash: 'allow' }, yes: true });
  assert.equal(await auto.authorize('bash', { command: 'rm -rf *' }), 'deny', 'yes no saltea la guarda');

  const interactive = createToolRegistry({ root, permissions: { bash: 'allow' }, onAsk: async () => true });
  assert.equal(await interactive.authorize('bash', { command: 'rm -rf *' }), 'allow', 'onAsk si puede aprobar');

  // Con `yes`, un ask normal (sin guarda) sigue autoaprobando.
  assert.equal(await auto.authorize('write', { path: 'x.txt' }), 'allow');
});

test('git_diff rechaza refs que parecen opciones', async () => {
  const root = await makeWorkspace();
  const result = await gitDiffTool(root, { ref: '--output=/tmp/inyectado' });
  assert.match(result, /ref.*inválido/i);
});

test('resolveInRoot no deja escapar por symlink', async () => {
  const root = await makeWorkspace();
  const outside = await mkdtemp(path.join(tmpdir(), 'tamnora-fuera-'));
  await writeFile(path.join(outside, 'secreto.txt'), 'no tocar');
  try {
    await symlink(outside, path.join(root, 'link'), 'junction');
  } catch {
    return; // el fs no permite crear symlinks: nada que probar
  }
  assert.throws(() => resolveInRoot(root, 'link/secreto.txt'), /fuera del workspace/);
  assert.equal(toRel(root, resolveInRoot(root, 'src/a.js')), 'src/a.js');
});

test('local tools read, write, list, glob, grep and edit', async () => {
  const root = await makeWorkspace();
  const reg = createToolRegistry({ root, permissions: { write: 'allow', edit: 'allow' } });

  assert.match(await reg.execute('read', { path: 'src/a.js' }), /const a = 1;/);
  assert.match(await reg.execute('list', { path: 'src' }), /a\.js/);
  assert.match(await reg.execute('glob', { pattern: '**/*.js' }), /src\/a\.js/);
  assert.match(await reg.execute('grep', { pattern: 'const b', include: '*.js' }), /src\/a\.js:2/);

  await reg.execute('write', { path: 'src/new.txt', content: 'nuevo' });
  assert.equal(await readFile(path.join(root, 'src', 'new.txt'), 'utf8'), 'nuevo');

  await reg.execute('edit', { path: 'src/a.js', oldString: 'const a = 1;', newString: 'const a = 42;' });
  assert.match(await readFile(path.join(root, 'src', 'a.js'), 'utf8'), /const a = 42;/);
});

test('edit refuses ambiguous replacements without replaceAll', async () => {
  const root = await makeWorkspace();
  await writeFile(path.join(root, 'dup.txt'), 'x\nx\n');
  const reg = createToolRegistry({ root, permissions: { edit: 'allow' } });
  assert.match(
    await reg.execute('edit', { path: 'dup.txt', oldString: 'x', newString: 'y' }),
    /aparece 2 veces/
  );
  assert.match(
    await reg.execute('edit', { path: 'dup.txt', oldString: 'x', newString: 'y', replaceAll: true }),
    /Editado/
  );
});

test('writeExtensions limita write/edit por extension', async () => {
  const root = await makeWorkspace();
  const reg = createToolRegistry({
    root,
    permissions: { write: 'allow', edit: 'allow' },
    writeExtensions: ['.md', '.json'],
  });

  assert.match(await reg.execute('write', { path: 'nota.md', content: '# hola' }), /Creado|Escrito/);
  assert.match(await reg.execute('write', { path: 'datos.json', content: '{}' }), /Creado|Escrito/);
  assert.match(await reg.execute('write', { path: 'src/x.txt', content: 'nope' }), /solo se permite crear o editar/);
  assert.match(await reg.execute('write', { path: 'sin_extension', content: 'nope' }), /solo se permite crear o editar/);

  assert.match(
    await reg.execute('edit', { path: 'datos.json', oldString: '{}', newString: '{"a":1}' }),
    /Editado/
  );
  assert.match(
    await reg.execute('edit', { path: 'nota.txt', oldString: 'x', newString: 'y' }),
    /solo se permite crear o editar/
  );

  // Leer sigue permitido aunque la extension no este en la lista.
  assert.match(await reg.execute('read', { path: 'src/a.js' }), /const a = 1;/);

  // Sin writeExtensions no hay restriccion (modo agent intacto).
  const open = createToolRegistry({ root, permissions: { write: 'allow' } });
  assert.match(await open.execute('write', { path: 'src/libre.txt', content: 'ok' }), /Creado|Escrito/);
});

test('permission "ask" is denied by default and allowed with yes', async () => {
  const root = await makeWorkspace();
  const denied = createToolRegistry({ root });
  assert.match(await denied.execute('write', { path: 'z.txt', content: 'z' }), /Permiso denegado/);

  const allowed = createToolRegistry({ root, yes: true });
    assert.match(await allowed.execute('write', { path: 'z.txt', content: 'z' }), /Creado|Escrito/);
});

test('fetchUrlTool rejects invalid URLs and private hosts', async () => {
  const root = await makeWorkspace();
  assert.match(await fetchUrlTool(root, { url: 'not-a-url' }), /URL inválida/);
  assert.match(await fetchUrlTool(root, { url: 'ftp://example.com' }), /http\(s\)/);
  assert.match(await fetchUrlTool(root, { url: 'http://127.0.0.1:9/' }), /host bloqueado/);
  assert.match(await fetchUrlTool(root, { url: 'http://192.168.1.10/' }), /host bloqueado/);
  assert.match(await fetchUrlTool(root, { url: 'http://169.254.169.254/' }), /host bloqueado/);
});

async function withFetch(stub, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test('fetchUrlTool converts HTML to readable text', async () => {
  const html =
    '<html><head><title>Hola &amp; chau</title><style>x{}</style></head>' +
    '<body><nav>menu</nav><h1>Titulo</h1><p>Parrafo<br>dos</p><script>evil()</script></body></html>';
  const out = await withFetch(
    async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(out, /# Hola & chau/);
  assert.match(out, /Titulo/);
  assert.match(out, /Parrafo/);
  assert.doesNotMatch(out, /evil\(\)/);
  assert.doesNotMatch(out, /<p>/);
});

test('fetchUrlTool flags Cloudflare/JS challenges', async () => {
  const body = '<html><head><title>Just a moment...</title></head><body>challenge-platform</body></html>';
  const out = await withFetch(
    async () => new Response(body, { status: 403, headers: { 'content-type': 'text/html', server: 'cloudflare' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(out, /Cloudflare/);
  assert.doesNotMatch(out, /challenge-platform/);
});

test('fetchUrlTool does not dump non-text bodies', async () => {
  const out = await withFetch(
    async () => new Response('%PDF-1.4 binary', { status: 200, headers: { 'content-type': 'application/pdf' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/x.pdf' })
  );
  assert.match(out, /no textual/);
  assert.doesNotMatch(out, /%PDF/);
});

test('fetchUrlTool raw returns the original body', async () => {
  const html = '<html><body><p>hola</p></body></html>';
  const out = await withFetch(
    async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/', raw: true })
  );
  assert.match(out, /<p>hola<\/p>/);
});

test('fetchUrlTool revalida el host en cada redirect', async () => {
  let calls = 0;
  const out = await withFetch(
    async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:9/admin' } });
    },
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(out, /host bloqueado/);
  assert.equal(calls, 1, 'no debe pedir el destino bloqueado');
});

test('fetchUrlTool bloquea redirects a IPv6 internos y protocolos no http', async () => {
  const mapped = await withFetch(
    async () => new Response(null, { status: 301, headers: { location: 'http://[::ffff:127.0.0.1]/' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(mapped, /host bloqueado/);

  const file = await withFetch(
    async () => new Response(null, { status: 302, headers: { location: 'file:///etc/passwd' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(file, /protocolo no permitido/);
});

test('fetchUrlTool sigue redirects a hosts publicos', async () => {
  const out = await withFetch(
    async (url) => {
      if (String(url) === 'https://example.com/') {
        return new Response(null, { status: 301, headers: { location: 'https://example.org/final' } });
      }
      return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
    },
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(out, /200 .*example\.org\/final/);
  assert.match(out, /ok/);
});

test('fetchUrlTool corta cadenas de redirects demasiado largas', async () => {
  const out = await withFetch(
    async () => new Response(null, { status: 302, headers: { location: 'https://example.com/loop' } }),
    () => fetchUrlTool(null, { url: 'https://example.com/' })
  );
  assert.match(out, /demasiadas redirecciones/);
});

test('createTools combines local and MCP tool routing', async () => {
  const root = await makeWorkspace();
  const mcp = {
    definitions: [{ type: 'function', function: { name: 'mcp__x__ping', parameters: {} } }],
    handles: (n) => n === 'mcp__x__ping',
    call: async () => 'pong',
  };
  const denied = createTools({ root, mcp });
  assert.match(await denied.execute('mcp__x__ping', {}), /denegado/);

  const { definitions, execute } = createTools({ root, mcp, permissions: { 'mcp__x__ping': 'allow' } });
  assert.ok(definitions.some((d) => d.function.name === 'mcp__x__ping'));
  assert.equal(await execute('mcp__x__ping', {}), 'pong');
  assert.match(await execute('nope', {}), /desconocida/);
});

test('bash runs inside the workspace root', async () => {
  const root = await makeWorkspace();
  const reg = createToolRegistry({ root, permissions: { bash: 'allow' } });
  const out = await reg.execute('bash', { command: 'echo hola' });
  assert.match(out, /hola/);
  assert.match(out, /\[exit 0\]/);
});

test('bash no hereda variables con pinta de secreto', async () => {
  const root = await makeWorkspace();
  process.env.TAMNORA_TEST_API_KEY = 'supersecret123';
  process.env.TAMNORA_TEST_OK = 'visible';
  try {
    const reg = createToolRegistry({ root, permissions: { bash: 'allow' } });
    const out = await reg.execute('bash', {
      command: `node -e "process.stdout.write('K='+String(process.env.TAMNORA_TEST_API_KEY)+' O='+process.env.TAMNORA_TEST_OK)"`,
    });
    assert.doesNotMatch(out, /supersecret123/);
    assert.match(out, /visible/);
  } finally {
    delete process.env.TAMNORA_TEST_API_KEY;
    delete process.env.TAMNORA_TEST_OK;
  }
});

test('bash se cancela cuando aborta la señal del run', async () => {
  const root = await makeWorkspace();
  const ac = new AbortController();
  const reg = createToolRegistry({ root, permissions: { bash: 'allow' }, signal: ac.signal });
  const promise = reg.execute('bash', { command: 'node -e "setTimeout(() => {}, 5000)"', timeout: 30 });
  setTimeout(() => ac.abort(), 150);
  const out = await promise;
  assert.match(out, /cancelado/);
});

test('bash con la señal ya abortada no arranca el proceso', async () => {
  const root = await makeWorkspace();
  const ac = new AbortController();
  ac.abort();
  const reg = createToolRegistry({ root, permissions: { bash: 'allow' }, signal: ac.signal });
  assert.match(await reg.execute('bash', { command: 'echo hola' }), /cancelado/);
});

test('la tool speak valida el texto y la recorta', async () => {
  const root = await makeWorkspace();
  const reg = createToolRegistry({ root });
  assert.equal(evaluatePermission('speak', {}, {}), 'allow');
  assert.match(await reg.execute('speak', {}), /falta "texto"/);
  assert.match(await reg.execute('speak', { texto: 'Hola mundo' }), /Hola mundo/);
  const largo = await reg.execute('speak', { texto: 'a'.repeat(2000) });
  assert.ok(largo.length < 2000, 'el texto largo se recorta');
  const { definitions } = createTools({ root: await makeWorkspace() });
  assert.ok(definitions.some((d) => d.function.name === 'speak'));
});

test('screenshot, console_errors y preview_url validan la URL sin lanzar el navegador', async () => {
  assert.match(previewUrlTool(null, { url: 'https://example.com/x' }), /example\.com/);
  assert.match(previewUrlTool(null, { url: 'http://127.0.0.1:5173/' }), /127\.0\.0\.1/, 'preview permite loopback');
  assert.match(previewUrlTool(null, {}), /falta "url"/);
  assert.match(await screenshotTool(null, { url: 'ftp://x' }), /Solo se admite http/);
  assert.match(await screenshotTool(null, {}), /falta "url"/);
  assert.match(await screenshotTool(null, { url: 'http://127.0.0.1:4517/' }), /host bloqueado/);
  assert.match(await screenshotTool(null, { url: 'http://[fd00::1]/' }), /host bloqueado/);
  assert.match(await consoleTool(null, { url: 'no-url' }), /URL inválida/);
  assert.match(await consoleTool(null, { url: 'http://localhost:4517/' }), /host bloqueado/);
  assert.equal(evaluatePermission('screenshot', {}, {}), 'allow');
  assert.equal(evaluatePermission('console_errors', {}, {}), 'allow');
  assert.equal(evaluatePermission('preview_url', {}, {}), 'allow');
  const { definitions } = createTools({ root: await makeWorkspace() });
  for (const name of ['screenshot', 'console_errors', 'preview_url']) {
    assert.ok(definitions.some((d) => d.function.name === name), `falta ${name}`);
  }
});

test('ask_user: fallback sin canal y respuestas formateadas con onQuestion', async () => {
  assert.match(await askUserTool(null, {}), /Error/);
  assert.match(await askUserTool(null, { questions: [{ id: 'n', label: 'Nombre' }] }), /canal/);

  const out = await askUserTool(
    null,
    {
      questions: [
        { id: 'n', label: 'Nombre' },
        { id: 'f', label: 'Framework', type: 'select', options: ['React', 'Vue'] },
      ],
    },
    { onQuestion: async () => ({ ok: true, answers: { n: 'Ana', f: 'Vue' } }) }
  );
  assert.match(out, /Nombre: Ana/);
  assert.match(out, /Framework: Vue/);

  const cancelled = await askUserTool(null, { questions: [{ id: 'n', label: 'N' }] }, { onQuestion: async () => ({ ok: false }) });
  assert.match(cancelled, /no respondi/i);

  assert.equal(evaluatePermission('ask_user', {}, {}), 'allow');
  const { definitions } = createTools({ root: await makeWorkspace() });
  assert.ok(definitions.some((d) => d.function.name === 'ask_user'));
});

test('offer_choices valida question y options', async () => {
  assert.match(offerChoicesTool(null, {}), /Error/);
  const out = offerChoicesTool(null, { question: '¿Sigo?', options: ['sí', 'no'] });
  assert.match(out, /sí/);
  assert.match(out, /no/);
  assert.equal(evaluatePermission('offer_choices', {}, {}), 'allow');
});

test('show_plan valida steps y marca el estado', () => {
  assert.match(showPlanTool(null, {}), /Error/);
  const out = showPlanTool(null, {
    title: 'Plan',
    steps: [
      { text: 'Uno', status: 'done' },
      { text: 'Dos', status: 'active' },
      { text: 'Tres' },
    ],
  });
  assert.match(out, /\[x\] Uno/);
  assert.match(out, /\[~\] Dos/);
  assert.match(out, /\[ \] Tres/);
  assert.equal(evaluatePermission('show_plan', {}, {}), 'allow');
});

test('show_chart valida labels y series numericas', () => {
  assert.match(showChartTool(null, {}), /Error/);
  assert.match(showChartTool(null, { labels: ['a'], series: [] }), /Error/);

  const spec = normalizeChartSpec({
    type: 'line',
    title: 'Ventas',
    labels: ['Ene', 'Feb', 'Mar'],
    series: [{ name: '2025', values: [10, 22, null] }],
  });
  assert.equal(spec.type, 'line');
  assert.deepEqual(spec.series[0].values, [10, 22, 0]);
  assert.equal(spec.labels.length, 3);

  const out = showChartTool(null, {
    type: 'pie',
    labels: ['a', 'b'],
    series: [{ name: 'S', values: [1, 2] }],
    unit: 'USD',
  });
  assert.match(out, /Torta/);
  assert.match(out, /1, 2/);
  assert.match(out, /USD/);
  assert.equal(evaluatePermission('show_chart', {}, {}), 'allow');
});

test('generate_image delega en onImage y devuelve meta.image', async () => {
  assert.match(await generateImageTool(null, { prompt: 'un gato' }), /No hay generador/);
  assert.match(await generateImageTool(null, {}, { onImage: async () => ({}) }), /Error: falta "prompt"/);

  let pedido = null;
  const out = await generateImageTool(
    null,
    { prompt: '  un gato astronauta  ', size: '500x500' },
    {
      onImage: async (req) => {
        pedido = req;
        return { name: 'gen-1-abc.png', width: 1024, height: 1024, bytes: 2048 };
      },
    }
  );
  assert.equal(pedido.prompt, 'un gato astronauta');
  assert.equal(pedido.size, '500x500');
  assert.equal(out.meta.image.name, 'gen-1-abc.png');
  assert.match(out.content, /capturas\/gen-1-abc\.png/);

  // Size con formato raro se descarta (usa la default del generador).
  const sinSize = await generateImageTool(
    null,
    { prompt: 'x', size: 'grande' },
    { onImage: async (req) => ({ name: 'g.png', width: req.size }) }
  );
  assert.equal(sinSize.meta.image.width, undefined);

  const failed = await generateImageTool(null, { prompt: 'x' }, { onImage: async () => { throw new Error('402 pago'); } });
  assert.match(failed, /^Error generando la imagen: 402 pago/);

  assert.equal(evaluatePermission('generate_image', {}, {}), 'ask');
});
