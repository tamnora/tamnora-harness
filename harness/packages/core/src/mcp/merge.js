// Merge de servidores MCP: `tamnora.json` + los guardados en la base.
//
// La base es global, asi que un servidor guardado puede ser de alcance
// `global` (vale para todos los proyectos) o `project` (solo para la carpeta
// desde la que se instalo). El server y el CLI usan el mismo merge, asi que un
// MCP instalado desde la consola se ve igual en los dos.

import path from 'node:path';

/** Ruta normalizada para comparar carpetas (en Windows, sin distinguir mayus). */
export function normMcpDir(value) {
  if (!value) return '';
  const resolved = path.resolve(String(value));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * @param {object} opts
 * @param {object[]} [opts.configServers] - `mcp[]` de `tamnora.json`
 * @param {object[]} [opts.storeServers] - filas de `mcp_servers`
 * @param {string} [opts.cwd] - si viene, filtra los de alcance `project`
 * @returns {object[]}
 */
export function mergeMcpServers({ configServers = [], storeServers = [], cwd = null } = {}) {
  const fromConfig = (Array.isArray(configServers) ? configServers : [])
    .filter((server) => server?.id)
    .map((server) => ({ ...server, scope: server.scope ?? 'global', source: 'config' }));
  const fromStore = (Array.isArray(storeServers) ? storeServers : []).map((row) => ({
    id: row.id,
    name: row.name ?? row.id,
    type: row.transport ?? 'stdio',
    command: row.command ?? undefined,
    args: Array.isArray(row.config?.args) ? row.config.args : [],
    url: row.url ?? undefined,
    env: row.config?.env ?? undefined,
    inheritEnv: row.config?.inheritEnv === true,
    cwd: row.cwd ?? row.config?.cwd ?? undefined,
    enabled: row.enabled !== false,
    scope: row.scope ?? 'global',
    source: 'store',
  }));
  // La base pisa a `tamnora.json` en las colisiones de id.
  const byId = new Map();
  for (const server of fromConfig) byId.set(server.id, server);
  for (const server of fromStore) byId.set(server.id, server);
  const all = [...byId.values()];
  if (!cwd) return all;
  const here = normMcpDir(cwd);
  return all.filter((server) => server.scope !== 'project' || (server.cwd && normMcpDir(server.cwd) === here));
}
