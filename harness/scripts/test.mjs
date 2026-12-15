// `pnpm test` con el temporal de la corrida aislado.
//
// Los tests crean decenas de carpetas con `mkdtemp` y ninguna las borra: medido el
// 2026-12-13, el %TEMP% tenia 2.779 carpetas `tamnora-*` y 3,8 GB. En vez de tocar
// 46 llamadas, cada corrida apunta `tmpdir()` a **una** carpeta propia
// (`TEMP`/`TMP`/`TMPDIR`) y se borra entera al terminar, en cualquier caso.
//
// `TAMNORA_KEEP_TEMP=1` la conserva (para mirar una base o un log de un test que
// fallo): la ruta se imprime al final.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GLOB = 'harness/packages/*/test/*.test.js';
const KEEP = process.env.TAMNORA_KEEP_TEMP === '1';
// Una corrida que muere de golpe (kill -9, cierre de la terminal) no llega a
// borrar su carpeta: las que quedan de antes se podan al arrancar. Los perfiles
// de `core/src/browser` tambien viven en el temporal y alguno se escapa del
// subtree de la corrida, asi que van con el mismo criterio.
const STALE_MS = 6 * 60 * 60 * 1000;
const STALE_PREFIXES = ['tamnora-run-', 'tamnora-browser-'];

function pruneStale() {
  const base = os.tmpdir();
  let entries = [];
  try {
    entries = readdirSync(base, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!STALE_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
    const full = path.join(base, entry.name);
    try {
      if (Date.now() - statSync(full).mtimeMs < STALE_MS) continue;
      rmSync(full, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // en uso o sin permisos: la proxima corrida lo intenta
    }
  }
}

pruneStale();
const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'tamnora-run-'));

function cleanup() {
  if (KEEP) {
    process.stderr.write(`\ntemporal de la corrida (conservado): ${tmpRoot}\n`);
    return;
  }
  try {
    rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    process.stderr.write(`\nno se pudo borrar el temporal ${tmpRoot}: ${error?.message ?? error}\n`);
  }
}

// Tope por test. Los archivos que abren Chrome muchas veces no declaran
// `timeout` propio: si una llamada al navegador no volvia (CDP sin respuesta),
// el test no terminaba nunca y la suite quedaba colgada. Con el tope, ese test
// sale `cancelled` y la corrida termina con codigo 1 en vez de quedarse ahi.
// Un test que declara su propio `timeout` sigue mandando (`package.json` de
// core y cualquier test con `{ timeout }`).
const TEST_TIMEOUT_MS = 120000;

// Los argumentos del que invoca van antes del glob: si se pasan despues, Node
// los toma como archivos de test y un `pnpm test --test-name-pattern=foo` no
// filtra nada.
const args = [
  '--disable-warning=ExperimentalWarning',
  `--test-timeout=${TEST_TIMEOUT_MS}`,
  '--test',
  ...process.argv.slice(2),
  GLOB,
];

const child = spawn(process.execPath, args, {
  cwd: ROOT,
  stdio: 'inherit',
  // `tmpdir()` lee TEMP/TMP en Windows y TMPDIR en el resto. Los procesos de test
  // que lanza el runner heredan el entorno, asi que todos caen en la misma carpeta.
  env: { ...process.env, TMPDIR: tmpRoot, TMP: tmpRoot, TEMP: tmpRoot },
});

const forward = (signal) => child.kill(signal);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => forward(signal));

child.on('error', (error) => {
  process.stderr.write(`no se pudo correr los tests: ${error?.message ?? error}\n`);
  cleanup();
  process.exit(1);
});

child.on('exit', (code, signal) => {
  cleanup();
  if (signal) {
    process.exit(1);
    return;
  }
  process.exit(code ?? 0);
});
