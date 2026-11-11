// Cabeceras de seguridad de la consola. La consola es una SPA sin build: sus
// scripts son modulos propios, asi que `script-src 'self'` alcanza y un XSS por
// un hueco del renderer de markdown no puede cargar ni ejecutar codigo ajeno.

const FONTS_CSS = 'https://fonts.googleapis.com';
const FONTS_FILES = 'https://fonts.gstatic.com';

export const CSP_DIRECTIVES = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'", FONTS_CSS],
  'font-src': ["'self'", FONTS_FILES, 'data:'],
  'img-src': ["'self'", 'data:', 'blob:', 'http:', 'https:'],
  'media-src': ["'self'", 'blob:', 'data:'],
  'connect-src': ["'self'"],
  // La pestaña preview embebe el dev server del usuario (local o por tunel).
  'frame-src': ['http:', 'https:'],
  'frame-ancestors': ["'self'"],
  'manifest-src': ["'self'"],
  'worker-src': ["'self'", 'blob:'],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
};

export function buildCsp(directives = CSP_DIRECTIVES) {
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

const CSP_VALUE = buildCsp();

export const CSP_MODES = ['enforce', 'report-only', 'off'];

export function cspMode(config) {
  const mode = config?.server?.csp;
  return CSP_MODES.includes(mode) ? mode : 'enforce';
}

/**
 * Setea las cabeceras en `res` antes de `writeHead` (que las mezcla). La CSP solo
 * va en lo que no es API: en un JSON o un SSE no protege nada.
 */
export function applySecurityHeaders(res, { api = false, csp = 'enforce' } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=()');
  if (api || csp === 'off') return;
  const name = csp === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
  res.setHeader(name, CSP_VALUE);
}
