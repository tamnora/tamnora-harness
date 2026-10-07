// Perfil del usuario (app.json -> profile). El agente lo lee en cada corrida, así
// que un cambio aplica sin recargar nada.

import { readApp, writeApp } from '../lib/core.js';
import { resolveProfile, sanitizeProfile } from '../lib/profile.js';
import { readJson, sendJson } from '../lib/http.js';

export function registerProfile(route, ctx) {
  route('GET', '/api/profile', ({ res }) => {
    sendJson(res, 200, { profile: resolveProfile(ctx.app) });
  });

  route('PUT', '/api/profile', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = sanitizeProfile(body, resolveProfile(ctx.app));
    app.profile = next;
    writeApp(app);
    ctx.app = app;
    sendJson(res, 200, { profile: next });
  });
}
