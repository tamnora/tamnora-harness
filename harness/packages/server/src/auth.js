import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { sendError } from './lib/http.js';
import { tunnelState } from './lib/core.js';
import { isLoopback } from './lib/workspace.js';

/**
 * Autenticacion web con cookie de sesion firmada (stateless), CSRF y bloqueo
 * por intentos fallidos. Sin dependencias externas.
 *
 * La cookie es HttpOnly; el token CSRF se entrega aparte (`/api/auth/me`) y el
 * cliente lo reenvia en el header `x-csrf` en las mutaciones.
 */

const COOKIE = 'tamnora_session';
const SESSION_DAYS = 7;

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}
function sign(data, secret) {
  return createHmac('sha256', secret).update(data).digest('base64url');
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (key) out[key] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// Detras del tunel el server recibe desde loopback: solo ahi confiamos en
// X-Forwarded-Proto para marcar la cookie Secure. Como el cliente del tunel
// corre en la misma maquina, un request por el tunel es indistinguible de uno
// local por direccion: usamos el Host (localhost/127.0.0.1 = local) y el
// estado del bridge para no mandar la cookie sin Secure por el tunel.
function isLocalHost(req) {
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  return !host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function isSecure(req) {
  if (req.socket && req.socket.encrypted) return true;
  const remote = req.socket && req.socket.remoteAddress;
  const loopback = !remote || isLoopback(remote);
  if (!loopback) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  // Peticion por el tunel (host publico + bridge activo): la URL publica es
  // HTTPS, la cookie no tiene que poder viajar por la variante http.
  return Boolean(tunnelState()) && !isLocalHost(req);
}

function serializeCookie(value, req, maxAge) {
  const parts = [`${COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (isSecure(req)) parts.push('Secure');
  if (typeof maxAge === 'number') parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

function makeSession(app, csrf, exp, pv) {
  const payload = b64url(JSON.stringify({ c: csrf, e: exp, pv }));
  return `${payload}.${sign(payload, app.authSecret)}`;
}

export function readSession(app, req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot < 0) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sign(payload, app.authSecret), sig)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data || typeof data.e !== 'number' || data.e < Math.floor(Date.now() / 1000)) return null;
  if ((parseInt(data.pv, 10) || 1) !== (parseInt(app.user?.pv, 10) || 1)) return null;
  return { c: data.c, e: data.e };
}

export function startSession(app, req, res) {
  const csrf = randomBytes(16).toString('hex');
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const token = makeSession(app, csrf, exp, app.user?.pv);
  res.setHeader('Set-Cookie', serializeCookie(token, req, SESSION_DAYS * 86400));
  return csrf;
}

export function endSession(req, res) {
  res.setHeader('Set-Cookie', serializeCookie('', req, 0));
}

export function requireLogin(app, req, res) {
  const session = readSession(app, req);
  if (!session) {
    sendError(res, 401, 'No autorizado');
    return null;
  }
  return session;
}

export function requireCsrf(app, req, res) {
  const session = readSession(app, req);
  const given = String(req.headers['x-csrf'] || '').trim();
  if (!session || !given || !safeEqual(session.c, given)) {
    sendError(res, 403, 'Sesion invalida, recarga la pagina.');
    return null;
  }
  return session;
}

// ---------------------------------------------------------------------------
// Bloqueo por intentos fallidos (en memoria: el server es un proceso).
// ---------------------------------------------------------------------------
// La clave es solo la IP: con `ip|usuario` cada intento con un nombre distinto
// tenia su propio contador y el bloqueo se esquivaba rotando el username. Y el
// usuario se ignora a proposito: X-Forwarded-For lo controla el cliente y con
// un header falsificado se rotaba de IP y se esquivaba el bloqueo.
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_KEYS = 256;
const attempts = new Map();

function clientKey(req) {
  const ip = (req.socket && req.socket.remoteAddress) || 'desconocido';
  return String(ip);
}

function sweepStale(now) {
  if (attempts.size < MAX_KEYS) return;
  for (const [key, st] of attempts) {
    const expired = (!st.lockUntil || st.lockUntil < now) && now - st.first > WINDOW_MS;
    if (expired) attempts.delete(key);
  }
}

export function loginLockRemaining(req) {
  const now = Date.now();
  const st = attempts.get(clientKey(req));
  if (!st || !st.lockUntil) return 0;
  const left = st.lockUntil - now;
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

export function loginRecordFailure(req) {
  const now = Date.now();
  sweepStale(now);
  const key = clientKey(req);
  let st = attempts.get(key);
  if (!st || (!st.lockUntil && now - st.first > WINDOW_MS)) st = { count: 0, first: now, lockUntil: 0 };
  st.count += 1;
  if (st.count >= MAX_ATTEMPTS) st.lockUntil = now + LOCK_MS;
  attempts.set(key, st);
}

export function loginClear(req) {
  attempts.delete(clientKey(req));
}
