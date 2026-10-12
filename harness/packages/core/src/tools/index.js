import { createToolRegistry } from './registry.js';
import { MCP_ROUTER_NAME, planMcpTools } from './mcp.js';

export { createToolRegistry } from './registry.js';
export { TOOL_DEFINITIONS, TOOL_NAMES } from './schema.js';
export { DEFAULT_PERMISSIONS, evaluatePermission } from './permissions.js';
export { resolveInRoot, toRel } from './paths.js';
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
    if (planned.routed && name === MCP_ROUTER_NAME) {
      const tool = String(args?.tool ?? '').trim();
      if (!mcp?.handles?.(tool)) return `Herramienta MCP desconocida: "${tool}". Mirá el índice de MCP.`;
      return mcp.call(tool, args?.args ?? {});
    }
    if (mcp?.handles?.(name)) return mcp.call(name, args);
    return `Error: herramienta desconocida "${name}".`;
  }

  return { definitions, execute, registry, mcp: { routed: planned.routed } };
}
