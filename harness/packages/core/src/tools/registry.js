import path from 'node:path';
import { TOOL_DEFINITIONS, TOOL_NAMES } from './schema.js';
import { EXECUTORS } from './executors.js';
import { evaluatePermission, bashGuard } from './permissions.js';

const WRITE_TOOLS = new Set(['write', 'edit']);
// Con `outerRoot` (los vecinos del workspace) estas tools pueden pedir permiso
// para leer afuera; el resto sigue confinado al workspace.
const READ_TOOLS = new Set(['read', 'read_document', 'list', 'glob', 'grep']);

/** True si `target` es `base` o vive dentro de el. */
function inside(base, target) {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Extension (en minusculas) de un path, o '' si no tiene. */
function extensionOf(p) {
  return path.extname(String(p ?? '')).toLowerCase();
}

/**
 * Build the local tool registry.
 *
 * @param {object} opts
 * @param {string} opts.root - workspace root (all paths are confined here)
 * @param {string} [opts.outerRoot] - carpeta que contiene al workspace: con ella, las tools de lectura pueden pedir permiso (`read_outer`) para leer un proyecto vecino
 * @param {string[]} [opts.enabled] - tool names to expose (default: all)
 * @param {object} [opts.permissions] - policy per tool ('allow'|'ask'|'deny' or pattern map)
 * @param {string[]} [opts.writeExtensions] - si se define, `write`/`edit` solo aceptan estas extensiones (p.ej. ['.md', '.json'])
 * @param {(name:string, args:object)=>Promise<boolean>} [opts.onAsk] - interactive approval
 * @param {(payload:{title:string, questions:object[]})=>Promise<{answers:object,cancelled?:boolean}>} [opts.onQuestion] - interactive form
 * @param {(payload:{prompt:string,size?:string,model?:string})=>Promise<{name:string,width?:number,height?:number,bytes?:number}>} [opts.onImage] - image generation (server-side)
 * @param {boolean} [opts.yes] - auto-approve 'ask' (non-interactive)
 * @param {AbortSignal} [opts.signal] - cancela las tools de larga duracion (bash, git)
 */
export function createToolRegistry({ root, outerRoot, enabled, permissions = {}, onAsk, onQuestion, onImage, yes = false, signal, writeExtensions } = {}) {
  // `enabled` undefined = todas; una lista se respeta tal cual (vacía = ninguna,
  // no "todas": un modo restringido no puede quedar sin tools por un filtro).
  const names = new Set(Array.isArray(enabled) ? enabled : TOOL_NAMES);
  const definitions = TOOL_DEFINITIONS.filter((d) => names.has(d.function.name));
  const allowedWrite = Array.isArray(writeExtensions) && writeExtensions.length
    ? new Set(writeExtensions.map((ext) => String(ext).toLowerCase()))
    : null;

  // Restriccion por extension (modo Voz): solo write/edit, y solo si el modo la define.
  const writeAllowed = (name, args = {}) =>
    !allowedWrite || !WRITE_TOOLS.has(name) || allowedWrite.has(extensionOf(args?.path));

  // Ruta pedida por una tool de lectura que se sale del workspace pero cae
  // dentro de `outerRoot` (un proyecto vecino). Devuelve la ruta absoluta, o
  // null si no aplica. Fuera de `outerRoot` no se toca: el executor la rechaza.
  const outerPath = (name, args = {}) => {
    if (!outerRoot || !READ_TOOLS.has(name)) return null;
    const raw = String(args?.path ?? '.').trim() || '.';
    const target = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
    if (inside(root, target)) return null;
    return inside(outerRoot, target) ? target : null;
  };

  async function authorize(name, args = {}) {
    if (!writeAllowed(name, args)) return 'deny';
    const afuera = outerPath(name, args);
    let decision = afuera
      ? evaluatePermission('read_outer', { path: afuera, tool: name }, permissions)
      : evaluatePermission(name, args, permissions);
    if (decision === 'ask') {
      // Un `ask` del piso de seguridad (bashGuard) nunca se autoaprueba con
      // `yes`: sin UI que pregunte (onAsk) queda denegado.
      const guarded = name === 'bash' && bashGuard(args?.command) === 'ask';
      if (onAsk) decision = (await onAsk(afuera ? 'read_outer' : name, afuera ? { path: afuera, tool: name } : args)) ? 'allow' : 'deny';
      else decision = !guarded && yes ? 'allow' : 'deny';
    }
    return decision;
  }

  async function execute(name, args = {}) {
    if (!names.has(name) || !(name in EXECUTORS)) {
      return `Error: herramienta desconocida "${name}".`;
    }
    if (!writeAllowed(name, args)) {
      return `Error: en este modo solo se permite crear o editar ${[...allowedWrite].join(' / ')}.`;
    }

    const decision = await authorize(name, args);
    if (decision === 'deny') {
      const detail = args?.command ?? args?.path ?? '';
      return `Permiso denegado para "${name}"${detail ? ` (${detail})` : ''}.`;
    }

    return EXECUTORS[name](root, args, { signal, onQuestion, onImage, outerRoot });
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
