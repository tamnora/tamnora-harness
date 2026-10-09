import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { appConfigPath, ensureHome } from './home.js';

/**
 * Configuracion de la app del server (no del proyecto): puerto, tunel y, mas
 * adelante, el usuario y los secretos de autenticacion.
 */
export const DEFAULT_APP = {
  port: 4517,
  host: '127.0.0.1',
  tunnel: { provider: 'tailscale', domain: '' },
  authSecret: '',
  user: null,
  // Datos del usuario para que el agente lo conozca (se inyecta en el prompt).
  profile: { address: '', name: '', language: '', notes: '', fields: {} },
};

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function readApp() {
  let data = {};
  try {
    data = JSON.parse(readFileSync(appConfigPath(), 'utf8'));
  } catch {
    data = {};
  }
  const app = { ...DEFAULT_APP, ...(data && typeof data === 'object' ? data : {}) };
  app.tunnel = { ...DEFAULT_APP.tunnel, ...(app.tunnel || {}) };
  // tunnelmole fue el default viejo y quedo persistido en instalaciones previas:
  // ahora es legacy, asi que se migra a tailscale (seguis pudiendo forzar
  // `--tunnel tunnelmole` en cada corrida).
  if (app.tunnel.provider === 'tunnelmole' || app.tunnel.provider === 'tmole') {
    app.tunnel.provider = 'tailscale';
  }
  return app;
}

export function writeApp(app) {
  ensureHome();
  const file = appConfigPath();
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(app, null, 2)}\n`);
  renameSync(tmp, file);
}

/** Crea `app.json` con un `authSecret` si falta. Devuelve la app efectiva. */
export function ensureApp() {
  const app = readApp();
  if (!app.authSecret) {
    app.authSecret = randomToken(32);
    writeApp(app);
  }
  return app;
}
