import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT_PACKAGE_NAME = '@danieltmn/tamnora';

/**
 * Resolve the published package version by walking up from `startUrl` until a
 * package.json named `@danieltmn/tamnora` is found. Robust to file depth so
 * callers don't have to count `../` levels.
 */
export function readPackageVersion(startUrl = import.meta.url) {
  let dir = path.dirname(fileURLToPath(startUrl));
  for (let i = 0; i < 10; i++) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      if (pkg.name === ROOT_PACKAGE_NAME && pkg.version) return pkg.version;
    } catch {
      /* no hay package.json acá: seguir subiendo */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return '0.0.0';
}
