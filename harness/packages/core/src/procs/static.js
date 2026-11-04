// Chip para servir un directorio como sitio estatico con el servidor sin
// dependencias. Lo usa la vista previa de un HTML en el explorador.

import { fileURLToPath } from 'node:url';

const STATIC_SERVER = fileURLToPath(new URL('../../../../scripts/static-server.mjs', import.meta.url));
const STATIC_PORT = 8080;

export function staticServerChip(dir, { port = STATIC_PORT, label } = {}) {
  return {
    label: label ?? `sitio estático (${port})`,
    command: process.execPath,
    args: [STATIC_SERVER, dir, String(port)],
    cwd: dir,
    port,
  };
}
