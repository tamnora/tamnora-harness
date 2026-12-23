// Permission policy for tools: 'allow' | 'ask' | 'deny'.
//
// A tool's policy is either a single decision or an object mapping patterns to
// decisions (useful for `bash`, matching the command). The special key '*'
// provides the fallback.

export const DEFAULT_PERMISSIONS = {
  read: 'allow',
  // Seudo-tool: leer un proyecto vecino (fuera del workspace, dentro de la
  // carpeta que lo contiene). La consulta el registry, no el modelo.
  read_outer: 'ask',
  read_document: 'allow',
  list: 'allow',
  glob: 'allow',
  grep: 'allow',
  git_status: 'allow',
  git_diff: 'allow',
  git_log: 'allow',
  fetch_url: 'allow',
  speak: 'allow',
  screenshot: 'allow',
  console_errors: 'allow',
  preview_url: 'allow',
  ask_user: 'allow',
  offer_choices: 'allow',
  show_plan: 'allow',
  show_chart: 'allow',
  write: 'ask',
  edit: 'ask',
  bash: 'ask',
  git_commit: 'ask',
  generate_image: 'ask',
};

function patternToRegExp(pattern) {
  let re = '';
  for (const c of String(pattern)) {
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if ('+.^$(){}|[]\\'.includes(c)) re += `\\${c}`;
    else re += c;
  }
  return new RegExp(`^${re}$`);
}

function matchPattern(pattern, subject) {
  try {
    return patternToRegExp(pattern).test(subject);
  } catch {
    return false;
  }
}

function subjectFor(name, args) {
  if (name === 'bash') return args?.command ?? '';
  if (name === 'git_commit') return args?.message ?? '';
  if (name === 'fetch_url') return args?.url ?? '';
  if (name === 'generate_image') return args?.prompt ?? '';
  if (name === 'screenshot' || name === 'console_errors' || name === 'preview_url') return args?.url ?? '';
  return args?.path ?? '';
}

// Guardas de `bash`: comandos catastroficos o irreversibles que no deberian
// colarse aunque la policy sea `allow` (o `--yes`). `deny` = nunca legitimo;
// `ask` = nunca se autoaprueba (siempre consulta, aunque bash sea `allow`).
const BASH_DENY = [
  /:\s*\(\s*\)\s*\{[\s\S]*\}\s*;?\s*:/, // fork bomb :(){ :|:& };:
  /\bmkfs(\.|\s|$)/i,
  /\bdd\b[^\n]*\bof=\/dev\//i,
  />\s*\/dev\/(sd|nvme|disk)/i,
  /\bchmod\s+-R\s+777\s+\/(\s|$)/i,
  /\b(?:format|del|erase|rd|rmdir)\b[^\n]*\b[a-z]:[\\/]\*/i, // Windows: borrar/formatear unidad
  /\b(?:remove-item|del|rd|rmdir|format)\b[^\n]*(?:-recurse|-r\b)[^\n]*\b[a-z]:\\?\s*$/i,
];
const BASH_ASK = [
  /\bgit\s+push\b[^\n]*(\s-f\b|\s--force\b)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
];

// `rm` con flags peligrosos: se parsean los tokens en vez de mirar la grafia,
// porque `rm --recursive --force /`, `rm -r -f /` y `rm -rf /` son lo mismo y
// las regex de un solo cluster de flags solo cazaban la ultima.
const RM_DEADLY_TARGETS = /^(\/|\/\*|\/\.\.|~|\$HOME|\$\{HOME\}|[a-z]:\\?(\*)?)$/i;
const RM_WORKSPACE_TARGETS = /^(\*|\.{1,2}|\.\/?)$/i;

/** Invocaciones de `rm` del comando: flags normalizados + primer argumento. */
function rmInvocations(command) {
  const out = [];
  for (const segment of String(command).split(/[;&|\n]/)) {
    const m = /(?:^|\s)(?:sudo\s+)?rm\s+(.*)$/i.exec(segment);
    if (!m) continue;
    let recursive = false;
    let force = false;
    let target = '';
    for (const token of m[1].trim().split(/\s+/).filter(Boolean)) {
      if (token === '--') continue;
      if (token.startsWith('--')) {
        if (/^--(recursive|no-preserve-root)$/i.test(token)) recursive = true;
        if (/^--force$/i.test(token)) force = true;
        continue;
      }
      if (token.startsWith('-')) {
        const letters = token.slice(1);
        if (/[rR]/.test(letters)) recursive = true;
        if (/f/.test(letters)) force = true;
        continue;
      }
      target = token.replace(/^["']|["']$/g, '');
      break;
    }
    out.push({ recursive, force, target });
  }
  return out;
}

/** Devuelve `'deny'`/`'ask'` si el comando es peligroso, o `null`. */
export function bashGuard(command) {
  const text = String(command ?? '');
  if (!text.trim()) return null;
  for (const re of BASH_DENY) if (re.test(text)) return 'deny';
  for (const re of BASH_ASK) if (re.test(text)) return 'ask';
  for (const rm of rmInvocations(text)) {
    if (!rm.recursive) continue;
    if (RM_DEADLY_TARGETS.test(rm.target)) return 'deny';
    if (rm.force && RM_WORKSPACE_TARGETS.test(rm.target)) return 'ask';
  }
  return null;
}

const RANK = { allow: 0, ask: 1, deny: 2 };

/**
 * Decide la permission para un tool call.
 *
 * La politica se busca por nombre exacto de tool. Si no hay, se prueban las
 * claves con comodin (`"mcp__*": "allow"`, `"plugin__*": "deny"`), que matchean
 * contra el **nombre de la tool** (no contra sus argumentos).
 *
 * @returns {'allow'|'ask'|'deny'}
 */
export function evaluatePermission(name, args = {}, permissions = {}) {
  let value = permissions[name];
  if (value === undefined) value = toolNamePattern(name, permissions);
  const policy = value ?? DEFAULT_PERMISSIONS[name] ?? 'ask';
  let decision = 'ask';

  if (typeof policy === 'string') {
    decision = policy;
  } else if (policy && typeof policy === 'object') {
    const subject = subjectFor(name, args);
    let fallback = 'ask';
    let matched = false;
    for (const [pattern, d] of Object.entries(policy)) {
      if (pattern === '*') {
        fallback = d;
        continue;
      }
      if (matchPattern(pattern, subject)) {
        decision = d;
        matched = true;
        break;
      }
    }
    if (!matched) decision = fallback;
  }

  // Piso de seguridad: un comando peligroso no se puede autoaprobar por policy.
  if (name === 'bash') {
    const guard = bashGuard(args?.command);
    if (guard && RANK[guard] > RANK[decision]) decision = guard;
  }
  return decision;
}

/** Valor de una clave de politica que matchea el nombre de la tool (`mcp__*`). */
function toolNamePattern(name, permissions = {}) {
  for (const [pattern, value] of Object.entries(permissions)) {
    if (!pattern.includes('*') || pattern === '*') continue;
    if (typeof value !== 'string') continue;
    if (matchPattern(pattern, name)) return value;
  }
  return undefined;
}
