import { createToolRegistry } from './registry.js';

export { createToolRegistry } from './registry.js';
export { TOOL_DEFINITIONS, TOOL_NAMES } from './schema.js';
export { DEFAULT_PERMISSIONS, evaluatePermission } from './permissions.js';
export { resolveInRoot, toRel } from './paths.js';
export { globToRegExp, walkFiles, DEFAULT_IGNORES } from './glob.js';
export * as executors from './executors.js';

/**
 * Combine local tools with an optional MCP registry into a single
 * `{ definitions, execute }` pair for the agent loop.
 *
 * @param {object} opts - same options as createToolRegistry, plus:
 * @param {{definitions:object[], handles:(n:string)=>boolean, call:Function}} [opts.mcp]
 */
export function createTools({ mcp, ...registryOptions } = {}) {
  const registry = createToolRegistry(registryOptions);
  const definitions = [...registry.definitions, ...(mcp?.definitions ?? [])];

  async function execute(name, args, context) {
    if (registry.handles(name)) return registry.execute(name, args, context);
    if (mcp?.handles?.(name)) return mcp.call(name, args);
    return `Error: herramienta desconocida "${name}".`;
  }

  return { definitions, execute, registry };
}
