// Transcripcion bajo demanda para la consola (dictado del input) + sus ajustes.
// El microfono graba, manda el audio como data URL y recibe el texto. Comparte el
// mismo helper que las notas de voz de Telegram.
//
// El proveedor activo no siempre sabe transcribir (p.ej. DeepSeek), por eso hay
// un proveedor/modelo de transcripcion propio: `app.json` -> `transcribe`, con
// fallback a lo configurado en Telegram y recien despues al proveedor activo.

import { readApp, writeApp, reconocerGoogle } from '../lib/core.js';
import { transcribeAudio } from '../lib/transcribe.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

const MODES = new Set(['server', 'google', 'browser']);

// El tipo puede traer parámetros (`audio/webm;codecs=opus`): el grupo 1 es el
// MIME (sin coma) y el grupo 2 el base64.
const DATA_URL = /^data:([^,]+);base64,(.+)$/s;

const EXT_POR_MIME = [
  ['wav', 'wav'],
  ['ogg', 'ogg'],
  ['opus', 'ogg'],
  ['mp4', 'm4a'],
  ['m4a', 'm4a'],
  ['mpeg', 'mp3'],
  ['mp3', 'mp3'],
  ['flac', 'flac'],
  ['webm', 'webm'],
];

/** Extension coherente con el MIME para que el proveedor detecte el formato. */
function filenameFor(mime) {
  const base = String(mime || '').toLowerCase();
  const found = EXT_POR_MIME.find(([needle]) => base.includes(needle));
  return `audio.${found ? found[1] : 'webm'}`;
}

/** Proveedor/modelo efectivos: ajuste propio -> Telegram -> proveedor activo. */
export function resolveTranscribe(app = {}, override = {}) {
  const saved = app.transcribe && typeof app.transcribe === 'object' ? app.transcribe : {};
  const telegram = app.telegram && typeof app.telegram === 'object' ? app.telegram : {};
  return {
    provider:
      String(override.provider ?? '').trim() || saved.provider || telegram.transcribeProvider || undefined,
    model: String(override.model ?? '').trim() || saved.model || telegram.transcribeModel || undefined,
  };
}

function settingsView(app) {
  const saved = app.transcribe && typeof app.transcribe === 'object' ? app.transcribe : {};
  const telegram = app.telegram && typeof app.telegram === 'object' ? app.telegram : {};
  return {
    // `server` usa el proveedor de abajo; `google` usa el servicio de voz de
    // Chromium (sin API key, en el server); `browser` usa la transcripción nativa
    // del navegador (Web Speech API), sin pasar por el server.
    mode: MODES.has(saved.mode) ? saved.mode : 'server',
    language: String(saved.language ?? 'es-AR'),
    provider: String(saved.provider ?? ''),
    model: String(saved.model ?? ''),
    fallback: {
      provider: String(telegram.transcribeProvider ?? ''),
      model: String(telegram.transcribeModel ?? ''),
    },
  };
}

export function registerTranscribe(route, ctx) {
  route('GET', '/api/transcribe/settings', ({ res }) => {
    sendJson(res, 200, settingsView(ctx.app));
  });

  route('PUT', '/api/transcribe/settings', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const next = { ...(app.transcribe ?? {}) };
    if ('mode' in body) next.mode = MODES.has(body.mode) ? body.mode : 'server';
    if ('language' in body) next.language = String(body.language ?? '').trim() || 'es-AR';
    if ('provider' in body) next.provider = String(body.provider ?? '').trim();
    if ('model' in body) next.model = String(body.model ?? '').trim();
    app.transcribe = next;
    writeApp(app);
    ctx.app = app;
    sendJson(res, 200, settingsView(app));
  });

  route('POST', '/api/transcribe', async ({ req, res }) => {
    const body = await readJson(req, { limit: 25 * 1024 * 1024 });
    const match = DATA_URL.exec(String(body.audio ?? ''));
    if (!match) return sendError(res, 400, 'Falta el audio (data URL base64).');
    const mime = match[1].split(';')[0].trim();
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length) return sendError(res, 400, 'El audio está vacío.');
    const { provider, model } = resolveTranscribe(ctx.app, body);
    const language = String(body.language ?? '').trim() || ctx.app?.transcribe?.language || 'es-AR';
    const mode = String(body.engine ?? '').trim() || (MODES.has(ctx.app?.transcribe?.mode) ? ctx.app.transcribe.mode : 'server');
    try {
      const text =
        mode === 'google'
          ? await reconocerGoogle(buffer, { lang: language })
          : await transcribeAudio(ctx, {
              buffer,
              mime,
              filename: filenameFor(mime),
              providerId: provider,
              model,
              language,
            });
      if (!text) return sendError(res, 422, 'No se pudo transcribir el audio.');
      sendJson(res, 200, { text });
    } catch (error) {
      console.error(`[transcribe] ${error?.message ?? error}`);
      sendError(res, 502, error?.message ?? String(error));
    }
  });
}
