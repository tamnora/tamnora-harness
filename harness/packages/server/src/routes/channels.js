// Configuracion de los canales de mensajeria desde la consola. La config vive
// en app.json (casa); al guardar se recargan los canales en caliente.

import { readApp, writeApp } from '../lib/core.js';
import { getTelegramBotInfo } from '../lib/channels/telegram.js';
import { sanitizeNotify } from '../lib/channels/index.js';
import { readJson, sendJson } from '../lib/http.js';

function sanitizeAllowed(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function registerChannels(route, ctx) {
  route('GET', '/api/channels', ({ res }) => {
    sendJson(res, 200, { telegram: ctx.channels.status() });
  });

  route('PUT', '/api/channels/telegram', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = { ...(app.telegram ?? {}) };

    if ('token' in body) {
      const token = String(body.token ?? '').trim();
      // El cliente puede mandar la mascara (`••••1234`): no pisar el token real.
      if (!token.includes('•')) next.token = token;
    }
    if ('allowedChatIds' in body) next.allowedChatIds = sanitizeAllowed(body.allowedChatIds);
    if ('transcribeModel' in body) next.transcribeModel = String(body.transcribeModel ?? '').trim() || 'whisper-1';
    if ('transcribeProvider' in body) next.transcribeProvider = String(body.transcribeProvider ?? '').trim();
    if ('notify' in body) next.notify = sanitizeNotify(body.notify);

    app.telegram = next;
    writeApp(app);
    ctx.app = app;
    ctx.channels.load();
    sendJson(res, 200, { telegram: ctx.channels.status() });
  });

  route('POST', '/api/channels/telegram/test', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    let token = String(body.token ?? '').trim();
    if (!token || token.includes('•')) token = ctx.channels.readConfig().token ?? '';
    sendJson(res, 200, await getTelegramBotInfo(token));
  });
}
