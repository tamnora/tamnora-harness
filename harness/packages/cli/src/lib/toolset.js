// Toolset del CLI: tools locales + servidores MCP (de `tamnora.json` y de la
// base global) + las tools de administracion (instalar MCP/skills).
//
// El registro MCP se puede recargar en caliente: si el agente instala un MCP
// durante el turno, la tool queda disponible en el turno siguiente.

import { buildMcpRegistry, createTools, mergeMcpServers } from './core.js';
import { color } from '../ui/color.js';
import { mcpIndexBlock, mcpSettings } from './runtime.js';
import { createCliAdminTools, skillsIndex } from './adminTools.js';

/**
 * @param {object} opts
 * @param {string} opts.cwd
 * @param {object} opts.config - `tamnora.json`
 * @param {object} opts.store - `Store` de la base global
 * @param {string[]} [opts.enabled] - tools habilitadas
 * @param {object} [opts.permissions]
 * @param {boolean} [opts.yes] - autoaprobar permisos "ask"
 * @param {(name:string,args:object)=>Promise<boolean>} [opts.onAsk]
 * @param {string[]} [opts.writeExtensions] - extensiones que el modo permite escribir
 * @param {AbortSignal} [opts.signal]
 */
export async function createCliToolset({
  cwd,
  config,
  store,
  enabled,
  permissions,
  yes,
  onAsk,
  writeExtensions,
  signal,
} = {}) {
  const { mode: mcpMode, pinned: mcpPinned } = mcpSettings(store, config);
  let mcp = null;
  let local = { definitions: [], execute: async () => '' };
  let admin = { definitions: [], handles: () => false, execute: async () => '' };
  let enabledTools = enabled;
  let enabledExt = writeExtensions;
  // En los modos restringidos (plan/voz) solo se exponen las tools de
  // administracion que solo leen.
  let adminReadOnly = false;

  const servers = () =>
    mergeMcpServers({ configServers: config?.mcp, storeServers: store.listMcpServers(), cwd }).filter(
      (server) => server.enabled !== false
    );

  const connect = async () => {
    try {
      mcp?.close?.();
    } catch {
      // ignore MCP shutdown errors
    }
    mcp = null;
    const list = servers();
    if (!list.length) return null;
    try {
      mcp = await buildMcpRegistry(list);
    } catch (error) {
      process.stderr.write(color.yellow(`MCP: ${error.message}\n`));
      mcp = null;
    }
    return mcp;
  };

  admin = createCliAdminTools({
    store,
    cwd,
    getMcp: async () => mcp,
    reloadMcp: async () => {
      await connect();
      await rebuild();
    },
  });

  async function rebuild() {
    local = createTools({
      root: cwd,
      enabled: enabledTools,
      permissions,
      yes,
      onAsk,
      mcp,
      mcpMode,
      mcpPinned,
      writeExtensions: enabledExt,
      signal,
    });
  }

  await connect();
  await rebuild();

  const adminDefinitions = () =>
    adminReadOnly
      ? admin.definitions.filter((d) => admin.readOnly?.has(d.function.name))
      : admin.definitions;

  const definitions = () => [...local.definitions, ...adminDefinitions()];

  async function execute(name, args, context) {
    if (admin.handles(name)) return admin.execute(name, args, context);
    return local.execute(name, args, context);
  }

  return {
    get definitions() {
      return definitions();
    },
    execute,
    rebuild,
    /** Cambia el set de tools locales (cambio de modo) y recalcula el toolset. */
    async setEnabled(list, { readOnly = false, writeExtensions: ext } = {}) {
      enabledTools = list;
      adminReadOnly = readOnly;
      if (ext !== undefined) enabledExt = ext;
      await rebuild();
    },
    mcpBlock: () => mcpIndexBlock(mcp, { mode: mcpMode }),
    skillsBlock: () => skillsIndex(cwd),
    close: () => mcp?.close?.(),
  };
}
