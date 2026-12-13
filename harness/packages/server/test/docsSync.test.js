// La tabla de endpoints contra las rutas que registra el server.
//
// La doc vive en `AGENTS.md` (lo que aplica a todos los turnos) y en `docs/`
// (el detalle por tema). Esto lee los dos: si se agrega una ruta y no se
// documenta (o la doc menciona una ruta que ya no existe), lo detecta sin tener
// que acordarse de mirar. Compara rutas, no metodos: la tabla usa abreviaturas
// (`GET/PUT /api/settings`) y no hace falta que enumere cada combinacion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(TEST_DIR, '..', 'src');

function findAgentsMd() {
  let dir = TEST_DIR;
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(dir, 'AGENTS.md');
    if (existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  throw new Error('no encontre AGENTS.md subiendo desde test/');
}

const AGENTS_MD = findAgentsMd();
const DOCS_DIR = path.join(path.dirname(AGENTS_MD), 'docs');

/** Archivos de doc: AGENTS.md mas todos los .md de docs/. */
function docFiles() {
  if (!existsSync(DOCS_DIR)) return [AGENTS_MD];
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? walk(full) : full.endsWith('.md') ? [full] : [];
    });
  return [AGENTS_MD, ...walk(DOCS_DIR)];
}

/** Rutas `/api/...` que registra el server (`route('METHOD', '/api/...')`). */
function codeRoutes() {
  const files = [path.join(SRC_DIR, 'server.js'), ...readdirSync(path.join(SRC_DIR, 'routes')).map((f) => path.join(SRC_DIR, 'routes', f))];
  const routes = new Set();
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/route\('(GET|POST|PUT|DELETE|PATCH)',\s*'(\/api\/[^']*)'/g)) routes.add(m[2]);
  }
  return routes;
}

/** Paths `/api/...` que menciona la doc (AGENTS.md y docs/, tabla y prosa). */
function docPaths() {
  const paths = new Set();
  for (const file of docFiles()) {
    const text = readFileSync(file, 'utf8');
    // El `*` entra en la clase: el router acepta un comodin final
    // (`/api/preview/:id/*`) y sin esto la doc se leia cortada en el asterisco.
    for (const m of text.matchAll(/\/api\/[A-Za-z0-9_\-/:.*]+/g)) {
      const p = m[0].replace(/[.,;:]+$/, '');
      if (/^\/api\/?\**$/.test(p)) continue; // menciones comodin ("/api/...", "/api/*"), no rutas
      paths.add(p);
    }
  }
  return paths;
}

/** `/api/sessions/:id` y `/api/sessions/:name` son la misma ruta. */
const norm = (p) => p.replace(/\/:[A-Za-z]+/g, '/:p');

const code = codeRoutes();
const doc = docPaths();
const codeByNorm = new Map([...code].map((p) => [norm(p), p]));
const docByNorm = new Map([...doc].map((p) => [norm(p), p]));

test('hay rutas registradas para comparar (el parser no se rompio)', () => {
  assert.ok(code.size > 60, `solo se leyeron ${code.size} rutas del server`);
  assert.ok(doc.size > 60, `solo se leyeron ${doc.size} paths de la doc`);
});

test('toda ruta del server esta documentada (AGENTS.md o docs/)', () => {
  const faltan = [...codeByNorm].filter(([n]) => !docByNorm.has(n)).map(([, p]) => p);
  assert.deepEqual(faltan, [], `rutas sin documentar en la doc: ${faltan.join(', ')}`);
});

test('todo /api/... que menciona la doc existe en el server', () => {
  const sobran = [...docByNorm].filter(([n]) => !codeByNorm.has(n)).map(([, p]) => p);
  assert.deepEqual(sobran, [], `paths de la doc que ya no existen: ${sobran.join(', ')}`);
});
