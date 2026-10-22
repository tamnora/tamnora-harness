// Redaccion de secretos para no filtrarlos a la conversacion (y de ahi al
// historial, a la UI o a un canal de mensajeria). Es defensa en profundidad:
// la barrera principal es no inyectar secretos en el entorno de los MCP.

import { getEnv } from './env.js';

/** Un nombre de variable "sensible" (token, password, key, credencial...). */
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|CREDENTIAL|AUTH|COOKIE|SESSION)/i;

/** Patrones de tokens conocidos, utiles aunque no vengan de una variable. */
const SECRET_PATTERNS = [
  /npm_[A-Za-z0-9]{16,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /ya29\.[A-Za-z0-9_-]{20,}/g,
  /gsk_[A-Za-z0-9]{20,}/g, // Groq
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g, // token de bot de Telegram
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

export const REDACTED = '[REDACTADO]';

/** ¿El nombre de la variable parece contener un secreto? */
export function isSecretName(name) {
  return SECRET_NAME.test(String(name ?? ''));
}

/**
 * Nombre sensible con criterio mas estricto (para el scrub de entorno): solo
 * credenciales reales, para no romper variables legitimas como `SSH_AUTH_SOCK`
 * o `DBUS_SESSION_BUS_ADDRESS` que matchean el patron amplio de `isSecretName`.
 */
const SENSITIVE_ENV_NAME = /(API[_-]?KEY|ACCESS[_-]?KEY|SECRET|PASSWORD|PASSWD|TOKEN|CREDENTIAL|PRIVATE[_-]?KEY|OAUTH)/i;

export function isSensitiveEnvName(name) {
  return SENSITIVE_ENV_NAME.test(String(name ?? ''));
}

/**
 * Copia el entorno sin las variables con nombre de credencial, para no filtrar
 * secretos a un proceso hijo (`bash`). Conserva PATH/HOME/etc. Defensa en
 * profundidad: el comando del modelo no puede leer `env` y ver las claves.
 */
export function scrubEnv(env = getEnv()) {
  const out = {};
  for (const [name, value] of Object.entries(env ?? {})) {
    if (isSensitiveEnvName(name)) continue;
    out[name] = value;
  }
  return out;
}

/**
 * Valores de entorno que hay que redactar: los de variables con nombre
 * sensible y al menos 8 caracteres (evita tapar valores triviales).
 * @param {Record<string,string>} [env]
 * @returns {string[]} ordenados de mayor a menor (los mas largos primero)
 */
export function secretValues(env = getEnv()) {
  const values = new Set();
  for (const [name, value] of Object.entries(env ?? {})) {
    if (!isSecretName(name)) continue;
    const text = String(value ?? '');
    if (text.length >= 8) values.add(text);
  }
  return [...values].sort((a, b) => b.length - a.length);
}

/**
 * Redacta secretos conocidos (valores de env sensibles + patrones de tokens).
 * @param {string} text
 * @param {{env?:Record<string,string>, extra?:string[]}} [opts]
 * @returns {string}
 */
export function redactSecrets(text, { env, extra = [] } = {}) {
  let output = String(text ?? '');
  if (!output) return output;

  const values = [...secretValues(env), ...extra].filter((v) => v && v.length >= 8);
  for (const value of values) {
    if (output.includes(value)) output = output.split(value).join(REDACTED);
  }
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, REDACTED);
  }
  return output;
}

/**
 * Redacta recursivamente strings y valores bajo claves sensibles en un objeto.
 * @param {unknown} value
 * @param {{env?:Record<string,string>, extra?:string[]}} [opts]
 */
export function redactDeep(value, opts = {}) {
  if (typeof value === 'string') return redactSecrets(value, opts);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, opts));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = isSecretName(key) ? REDACTED : redactDeep(item, opts);
    }
    return result;
  }
  return value;
}

/**
 * Enmascara un valor para mostrarlo al cliente (nunca el secreto completo).
 * `env:VAR` se conserva para que se vea la indireccion.
 */
export function maskSecret(value) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text.startsWith('env:')) return text;
  if (text.length <= 4) return '••••';
  return `••••${text.slice(-4)}`;
}

/** Enmascara un mapa de env para devolverlo por la API. */
export function maskEnv(env) {
  if (!env || typeof env !== 'object') return env ?? null;
  const result = {};
  for (const [key, value] of Object.entries(env)) {
    result[key] = isSecretName(key) ? maskSecret(value) : String(value ?? '');
  }
  return result;
}
