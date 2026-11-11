// Voz (TTS): sintesis bajo demanda de la consola + ajustes persistidos en
// app.json (la casa). La config no necesita recarga: cada consumidor la lee
// cuando va a hablar.

import { listarVoces, MAX_TEXTO } from '../lib/core.js';
import { readApp, writeApp } from '../lib/core.js';
import { ffmpegDisponible } from '../lib/ffmpeg.js';
import { resolveTts, sanearVoz, sanearRate, sanearPitch } from '../lib/ttsSettings.js';
import { sintetizarVoz } from '../lib/ttsEngine.js';
import { sendJson, sendError, readJson } from '../lib/http.js';

const cacheVoces = { at: 0, data: null, filtro: 'es-' };

async function catalogoVoces(filtro) {
  const now = Date.now();
  if (cacheVoces.data && cacheVoces.filtro === filtro && now - cacheVoces.at < 600000) {
    return cacheVoces.data;
  }
  const voces = await listarVoces(filtro);
  cacheVoces.at = now;
  cacheVoces.data = voces;
  cacheVoces.filtro = filtro;
  return voces;
}

export function registerTts(route, ctx) {
  route('GET', '/api/tts/settings', async ({ res }) => {
    const config = resolveTts(ctx.app);
    sendJson(res, 200, { ...config, ffmpeg: await ffmpegDisponible() });
  });

  route('PUT', '/api/tts/settings', async ({ req, res }) => {
    const body = await readJson(req);
    const app = readApp();
    const actual = resolveTts(ctx.app);
    const next = { ...actual };

    if ('enabled' in body) next.enabled = body.enabled === true;
    if ('voice' in body) next.voice = sanearVoz(body.voice, actual.voice);
    if ('rate' in body) next.rate = sanearRate(body.rate, actual.rate);
    if ('pitch' in body) next.pitch = sanearPitch(body.pitch, actual.pitch);
    if ('model' in body) next.model = String(body.model ?? '').trim();
    if (body.announce && typeof body.announce === 'object') {
      const announce = { ...actual.announce };
      for (const key of ['start', 'tools', 'end', 'answer']) {
        if (key in body.announce) announce[key] = body.announce[key] === true;
      }
      next.announce = announce;
    }

    app.tts = next;
    writeApp(app);
    ctx.app = app;
    sendJson(res, 200, { ...next, ffmpeg: await ffmpegDisponible() });
  });

  route('GET', '/api/tts/voices', async ({ res, query }) => {
    const pedido = String(query.get('filter') ?? 'es-').trim() || 'es-';
    const filtro = /^[a-zA-Z]{2}-?$/.test(pedido) ? pedido : 'es-';
    try {
      const voces = await catalogoVoces(filtro);
      sendJson(res, 200, { voices: voces });
    } catch (error) {
      sendError(res, 502, `No pude listar las voces: ${error?.message ?? error}`);
    }
  });

  route('GET', '/api/tts', async ({ res, query }) => {
    const config = resolveTts(ctx.app);
    const texto = String(query.get('texto') ?? '').trim().slice(0, MAX_TEXTO);
    if (!texto) return sendError(res, 400, 'Falta "texto".');
    const voz = sanearVoz(query.get('voice'), config.voice);
    const rate = sanearRate(query.get('rate'), config.rate);
    const pitch = sanearPitch(query.get('pitch'), config.pitch);
    try {
      const mp3 = await sintetizarVoz(ctx, texto, { voice: voz, rate, pitch });
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': mp3.length,
        'Cache-Control': 'no-store',
      });
      res.end(mp3);
    } catch (error) {
      sendError(res, 502, `No pude sintetizar: ${error?.message ?? error}`);
    }
  });
}
