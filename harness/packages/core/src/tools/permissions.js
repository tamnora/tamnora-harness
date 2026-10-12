// Permission policy for tools: 'allow' | 'ask' | 'deny'.
//
// A tool's policy is either a single decision or an object mapping patterns to
// decisions (useful for `bash`, matching the command). The special key '*'
// provides the fallback.

export const DEFAULT_PERMISSIONS = {
  read: 'allow',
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
  write: 'ask',
  edit: 'ask',
  bash: 'ask',
  git_commit: 'ask',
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
  if (name === 'screenshot' || name === 'console_errors' || name === 'preview_url') return args?.url ?? '';
  return args?.path ?? '';
}

// Guardas de `bash`: comandos catastroficos o irreversibles que no deberian
// colarse aunque la policy sea `allow` (o `--yes`). `deny` = nunca legitimo;
// `ask` = nunca se autoaprueba (siempre consulta, aunque bash sea `allow`).
const BASH_DENY = [
  /:\s*\(\s*\)\s*\{[\s\S]*\}\s*;?\s*:/, // fork bomb :(){ :|:& };:
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)(\s+--?[\w-]+)*\s+(\/|~|\$HOME|\/\*)(\s|$)/i,
  /\bmkfs(\.|\s|$)/i,
  /\bdd\b[^\n]*\bof=\/dev\//i,
  />\s*\/dev\/(sd|nvme|disk)/i,
  /\bchmod\s+-R\s+777\s+\/(\s|$)/i,
  /\b(?:format|del|erase|rd|rmdir)\b[^\n]*\b[a-z]:[\\/]\*/i, // Windows: borrar/formatear unidad
  /\b(?:remove-item|del|rd|rmdir|format)\b[^\n]*(?:-recurse|-r\b)[^\n]*\b[a-z]:\\?\s*$/i,
];
const BASH_ASK = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)(\s+--?[\w-]+)*\s+(\*|\.|\.\/)(\s|$)/i, // rm -rf * | . (workspace)
  /\bgit\s+push\b[^\n]*(\s-f\b|\s--force\b)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[a-z]*f/i,
];

/** Devuelve `'deny'`/`'ask'` si el comando es peligroso, o `null`. */
export function bashGuard(command) {
  const text = String(command ?? '');
  if (!text.trim()) return null;
  for (const re of BASH_DENY) if (re.test(text)) return 'deny';
  for (const re of BASH_ASK) if (re.test(text)) return 'ask';
  return null;
}

const RANK = { allow: 0, ask: 1, deny: 2 };

/**
 * Decide the permission for a tool call.
 * @returns {'allow'|'ask'|'deny'}
 */
export function evaluatePermission(name, args = {}, permissions = {}) {
  const value = permissions[name] ?? DEFAULT_PERMISSIONS[name] ?? 'ask';
  let decision = 'ask';

  if (typeof value === 'string') {
    decision = value;
  } else if (value && typeof value === 'object') {
    const subject = subjectFor(name, args);
    let fallback = 'ask';
    let matched = false;
    for (const [pattern, d] of Object.entries(value)) {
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
