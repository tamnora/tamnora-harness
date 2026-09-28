// Environment access that works in Node and (defensively) in the browser.
// The Node CLI/harness reads keys from process.env (e.g. OPENROUTER_API_KEY
// or the VITE_* variants used by the web app).

export function getEnv() {
  if (typeof process !== 'undefined' && process.env) return process.env;
  return {};
}

/** First defined value among the given env names. */
export function envValue(names, fallback = '') {
  const env = getEnv();
  const list = Array.isArray(names) ? names : [names];
  for (const name of list) {
    const value = env[name];
    if (value !== undefined && value !== '') return value;
  }
  return fallback;
}
