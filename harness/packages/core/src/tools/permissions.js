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

/**
 * Decide the permission for a tool call.
 * @returns {'allow'|'ask'|'deny'}
 */
export function evaluatePermission(name, args = {}, permissions = {}) {
  const value = permissions[name] ?? DEFAULT_PERMISSIONS[name] ?? 'ask';

  if (typeof value === 'string') return value;

  if (value && typeof value === 'object') {
    const subject = subjectFor(name, args);
    let fallback = 'ask';
    for (const [pattern, decision] of Object.entries(value)) {
      if (pattern === '*') {
        fallback = decision;
        continue;
      }
      if (matchPattern(pattern, subject)) return decision;
    }
    return fallback;
  }

  return 'ask';
}
