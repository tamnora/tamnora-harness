// Guarda de hosts para salidas del harness: bloquea loopback, redes privadas,
// link-local, CGNAT y rangos IPv6 internos (incluido IPv4-mapped). La usan
// `fetch_url` (tambien en cada redirect) y el navegador headless.

import net from 'node:net';
import { lookup } from 'node:dns/promises';

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.intranet', '.lan', '.home.arpa'];

export function normalizeHost(hostname) {
  return String(hostname ?? '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function isBlockedV4(octets) {
  const [a, b] = octets;
  if (!Number.isInteger(a) || !Number.isInteger(b)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function parseV4(value) {
  const parts = String(value).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return parts;
}

function parseV6(value) {
  let text = String(value).toLowerCase().split('%')[0];
  const embedded = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (embedded) {
    const v4 = parseV4(embedded[1]);
    if (!v4) return null;
    const hex = `${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
    text = text.slice(0, text.length - embedded[1].length) + hex;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const groups = [...left, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...right];
  if (groups.length !== 8) return null;
  const parsed = groups.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
  return parsed.some(Number.isNaN) ? null : parsed;
}

function isBlockedV6(groups) {
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  if (groups.every((g) => g === 0)) return true; // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
    return true; // ::1
  }
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isBlockedV4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]); // 64:ff9b::/96
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0 || g5 === 0xffff)) {
    return isBlockedV4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]); // IPv4-compatible / mapped
  }
  return false;
}

/** `true` si la IP (v4 o v6) es loopback, privada, link-local o reservada. */
export function isBlockedAddress(address) {
  const value = normalizeHost(address);
  const family = net.isIP(value);
  if (family === 4) return isBlockedV4(parseV4(value) ?? []);
  if (family === 6) return isBlockedV6(parseV6(value));
  return true;
}

/** `true` si el hostname (o literal IP) no debe usarse para salir del harness. */
export function isBlockedHost(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (net.isIP(host)) return isBlockedAddress(host);
  if (host === 'localhost' || host === 'localhost.localdomain') return true;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (!host.includes('.')) return true; // una sola etiqueta suele ser un host interno
  return false;
}

/** Valida una URL http(s) para una salida del harness. */
export function checkHttpUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { error: 'falta "url".' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: `URL inválida: "${raw}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Solo se admite http(s).' };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { error: `host bloqueado (${normalizeHost(parsed.hostname)}).` };
  }
  return { url: parsed.toString(), parsed };
}

/**
 * Validacion para `preview_url`: la vista previa embebe un dev server, que casi
 * siempre es local (127.0.0.1, LAN), asi que NO aplica la guarda de hosts
 * privados de `checkHttpUrl`. Se bloquean igual los hosts de metadatos de la
 * nube y las direcciones link-local/multicast.
 */
export function checkPreviewUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { error: 'falta "url".' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: `URL inválida: "${raw}".` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Solo se admite http(s).' };
  }
  const host = normalizeHost(parsed.hostname);
  if (!host) return { error: 'URL inválida (sin host).' };
  if (host === 'metadata' || host.endsWith('.internal')) {
    return { error: `host bloqueado (${host}).` };
  }
  if (net.isIP(host) && isLinkLocalOrReserved(host)) {
    return { error: `host bloqueado (${host}).` };
  }
  return { url: parsed.toString(), parsed };
}

function isLinkLocalOrReserved(address) {
  const value = normalizeHost(address);
  const family = net.isIP(value);
  if (family === 4) {
    const [a, b] = parseV4(value) ?? [];
    return a === 0 || (a === 169 && b === 254) || a >= 224;
  }
  if (family === 6) {
    const groups = parseV6(value) ?? [];
    const [g0] = groups;
    return groups.every((g) => g === 0) || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00;
  }
  return true;
}

/**
 * Como `checkHttpUrl`, pero ademas resuelve el hostname y valida las IPs: un
 * dominio publico que resuelva a una IP interna (DNS rebinding) no pasa. Vale
 * para la URL inicial y para cada redirect.
 */
export async function checkHttpUrlResolved(value) {
  const checked = checkHttpUrl(value);
  if (checked.error) return checked;
  const host = normalizeHost(checked.parsed.hostname);
  if (net.isIP(host)) return checked;
  let addresses;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    return { error: `No pude resolver el host "${host}".` };
  }
  if (!addresses.length) return { error: `No pude resolver el host "${host}".` };
  for (const { address } of addresses) {
    if (isBlockedAddress(address)) {
      return { error: `host bloqueado (${host} resuelve a ${normalizeHost(address)}).` };
    }
  }
  return checked;
}
