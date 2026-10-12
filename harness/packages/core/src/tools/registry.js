import { TOOL_DEFINITIONS, TOOL_NAMES } from './schema.js';
import { EXECUTORS } from './executors.js';
import { evaluatePermission } from './permissions.js';

/**
 * Build the local tool registry.
 *
 * @param {object} opts
 * @param {string} opts.root - workspace root (all paths are confined here)
 * @param {string[]} [opts.enabled] - tool names to expose (default: all)
 * @param {object} [opts.permissions] - policy per tool ('allow'|'ask'|'deny' or pattern map)
 * @param {(name:string, args:object)=>Promise<boolean>} [opts.onAsk] - interactive approval
 * @param {(payload:{title:string, questions:object[]})=>Promise<{answers:object,cancelled?:boolean}>} [opts.onQuestion] - interactive form
 * @param {boolean} [opts.yes] - auto-approve 'ask' (non-interactive)
 * @param {AbortSignal} [opts.signal] - cancela las tools de larga duracion (bash, git)
 */
export function createToolRegistry({ root, enabled, permissions = {}, onAsk, onQuestion, yes = false, signal } = {}) {
  const names = new Set(enabled?.length ? enabled : TOOL_NAMES);
  const definitions = TOOL_DEFINITIONS.filter((d) => names.has(d.function.name));

  async function authorize(name, args = {}) {
    let decision = evaluatePermission(name, args, permissions);
    if (decision === 'ask') {
      if (onAsk) decision = (await onAsk(name, args)) ? 'allow' : 'deny';
      else decision = yes ? 'allow' : 'deny';
    }
    return decision;
  }

  async function execute(name, args = {}) {
    if (!names.has(name) || !(name in EXECUTORS)) {
      return `Error: herramienta desconocida "${name}".`;
    }

    const decision = await authorize(name, args);
    if (decision === 'deny') {
      const detail = args?.command ?? args?.path ?? '';
      return `Permiso denegado para "${name}"${detail ? ` (${detail})` : ''}.`;
    }

    return EXECUTORS[name](root, args, { signal, onQuestion });
  }

  return {
    root,
    definitions,
    names: [...names],
    handles: (name) => names.has(name) && name in EXECUTORS,
    authorize,
    execute,
  };
}
