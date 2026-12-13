import { createToolRegistry } from './registry.js';
import { MCP_ROUTER_NAME, planMcpTools } from './mcp.js';

export { createToolRegistry } from './registry.js';
export { TOOL_DEFINITIONS, TOOL_NAMES } from './schema.js';
export { DEFAULT_PERMISSIONS, evaluatePermission, bashGuard } from './permissions.js';
export { resolveInRoot, resolveReadable, toRel, realpathDeep } from './paths.js';
export { globToRegExp, walkFiles, DEFAULT_IGNORES } from './glob.js';
export { MCP_ROUTER_NAME, MCP_AUTO_THRESHOLD, useLazyMcp, buildMcpIndex, mcpRouterDefinition, planMcpTools } from './mcp.js';
export * as executors from './executors.js';

/**
 * Combine local tools with an optional MCP registry into a single
 * `{ definitions, execute }` pair for the agent loop.
 *
 * When the MCP registry advertises many tools (`mcpMode: 'auto'`/`'lazy'`),
 * only the pinned tools keep their full schema and the rest are reached through
 * the `mcp_call` router; the caller injects `buildMcpIndex(mcp.tools)` into the
 * prompt so the model knows what exists.
 *
 * @param {object} opts - same options as createToolRegistry, plus:
 * @param {{definitions:object[], tools?:object[], handles:(n:string)=>boolean, call:Function}} [opts.mcp]
 * @param {'auto'|'eager'|'lazy'} [opts.mcpMode]
 * @param {string[]} [opts.mcpPinned] - tool/server names always exposed in full
 * @param {number} [opts.mcpThreshold] - auto cut-over (default 12)
 */
export function createTools({ mcp, mcpMode = 'auto', mcpPinned = [], mcpThreshold, ...registryOptions } = {}) {
  const registry = createToolRegistry(registryOptions);
  const planned = planMcpTools(mcp, { mode: mcpMode, pinned: mcpPinned, threshold: mcpThreshold });
  const definitions = [...registry.definitions, ...planned.definitions];

  async function execute(name, args, context) {
    if (registry.handles(name)) return registry.execute(name, args, context);
    // Las tools MCP y el router pasan por el mismo control de permisos que las
    // locales (default `ask`): se evalua/consulta con el nombre real de la tool.
    const routed = planned.routed && name === MCP_ROUTER_NAME;
    const toolName = routed ? String(args?.tool ?? '').trim() : name;
    if (mcp?.handles?.(toolName)) {
      const toolArgs = routed ? args?.args ?? {} : args;
      const decision = await registry.authorize(toolName, toolArgs);
      if (decision === 'deny') return `Permiso denegado para "${toolName}".`;
      return mcp.call(toolName, toolArgs);
    }
    if (routed) return `Herramienta MCP desconocida: "${toolName}". Mirá el índice de MCP.`;
    return `Error: herramienta desconocida "${name}".`;
  }

  return { definitions, execute, registry, mcp: { routed: planned.routed } };
}
