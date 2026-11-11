// Ajustes de generacion de imagenes (`app.json` -> `imageGen`). No hay UI todavia:
// se configuran por aca (o editando app.json) igual que los de transcripcion.
// El proveedor/modelo efectivos tienen fallback al proveedor activo.

import { readApp, writeApp } from '../lib/core.js';
import { readJson, sendJson } from '../lib/http.js';
import { DEFAULT_IMAGE_MODEL, DEFAULT_IMAGE_SIZE } from '../lib/imagegen.js';

function settingsView(app) {
  const saved = app.imageGen && typeof app.imageGen === 'object' ? app.imageGen : {};
  return {
    provider: String(saved.provider ?? ''),
    model: String(saved.model ?? ''),
    size: String(saved.size ?? '') || DEFAULT_IMAGE_SIZE,
  };
}

export function registerImageGen(route, ctx) {
  route('GET', '/api/imagegen/settings', ({ res }) => {
    sendJson(res, 200, settingsView(ctx.app));
  });

  route('PUT', '/api/imagegen/settings', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = { ...(app.imageGen ?? {}) };
    if ('provider' in body) next.provider = String(body.provider ?? '').trim();
    if ('model' in body) next.model = String(body.model ?? '').trim() || DEFAULT_IMAGE_MODEL;
    if ('size' in body) next.size = String(body.size ?? '').trim() || DEFAULT_IMAGE_SIZE;
    app.imageGen = next;
    writeApp(app);
    ctx.app = app;
    sendJson(res, 200, settingsView(app));
  });
}
