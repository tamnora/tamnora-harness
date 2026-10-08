import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT_PACKAGE_NAME = '@danieltmn/tamnora';

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';

/**
 * Resolve the harness package dir (where its package.json lives) by walking up
 * from `startUrl`. Robust to file depth so callers don't count `../`.
 */
export function packageRoot(startUrl = import.meta.url) {
  let dir = path.dirname(fileURLToPath(startUrl));
  for (let i = 0; i < 10; i++) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      if (pkg.name === ROOT_PACKAGE_NAME) return dir;
    } catch {
      /* no hay package.json acá: seguir subiendo */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Version publicada del harness (`0.0.0` si no se puede leer). */
export function readPackageVersion(startUrl = import.meta.url) {
  const root = packageRoot(startUrl);
  if (!root) return '0.0.0';
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    String(value ?? '').trim()
  );
  if (!match) return null;
  return { nums: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? '' };
}

/**
 * Semver minimo: devuelve -1 / 0 / 1. Una version sin prerelease ordena por
 * encima de una con prerelease (1.0.0 > 1.0.0-beta). Si alguna no se entiende,
 * las trata como iguales (no queremos gritar "actualizacion disponible" por un
 * formato raro).
 */
export function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  for (let i = 0; i < 3; i++) {
    if (va.nums[i] > vb.nums[i]) return 1;
    if (va.nums[i] < vb.nums[i]) return -1;
  }
  if (va.pre === vb.pre) return 0;
  if (!va.pre) return 1;
  if (!vb.pre) return -1;
  return va.pre < vb.pre ? -1 : 1;
}

/**
 * Ultima version publicada en el registro npm, sin depender de `npm` en el
 * PATH. `fetchImpl` es inyectable para tests.
 */
export async function fetchLatestVersion({
  pkg = ROOT_PACKAGE_NAME,
  tag = 'latest',
  registry = DEFAULT_REGISTRY,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetch no disponible');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetchImpl(`${registry}/${pkg}`, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const distTags = data?.['dist-tags'] ?? {};
    const version = distTags[tag] || distTags.latest;
    if (!version || !/^\d+\.\d+\.\d+/.test(String(version))) {
      throw new Error('respuesta sin version valida');
    }
    return String(version);
  } finally {
    clearTimeout(timer);
  }
}
