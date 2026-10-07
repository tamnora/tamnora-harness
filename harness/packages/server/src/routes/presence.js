// Reporte de pestañas abiertas de la consola. No hay estado que devolver: el
// cliente manda su lista (latido) y las que cerró, y el server lo recuerda
// mientras no venzan.

import { readJson, sendJson } from '../lib/http.js';

const toIds = (value) =>
  Array.isArray(value) ? value.map((v) => String(v).trim()).filter(Boolean) : [];

export function registerPresence(route, ctx) {
  route('POST', '/api/presence', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    ctx.presence?.close?.(toIds(body.closed));
    ctx.presence?.touch?.(toIds(body.sessions));
    sendJson(res, 200, { ok: true });
  });
}
