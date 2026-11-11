// Sintesis de voz con eleccion de motor: si el modelo del chat sabe hablar
// (familia tts, o el ajuste `app.json` -> `tts.model`), se usa el endpoint
// OpenAI-compatible `POST /audio/speech` del proveedor; si no (o si falla), cae
// a Edge Read Aloud (gratis, sin API key) como siempre.

import { apiRoot, modelCapabilities, sintetizar } from './core.js';

/** '+10%' / '1.25' -> 1.1 / 1.25, default 1. */
function speedFromRate(rate) {
  const text = String(rate ?? '').trim();
  const pct = /^([+-]?\d+)%$/.exec(text);
  if (pct) return Math.min(4, Math.max(0.25, 1 + Number(pct[1]) / 100));
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? Math.min(4, Math.max(0.25, n)) : 1;
}

/** Modelo TTS efectivo: ajuste propio -> el modelo del chat si habla -> null (Edge). */
export function ttsModelFor(ctx) {
  const saved = ctx.app?.tts && typeof ctx.app.tts === 'object' ? ctx.app.tts : {};
  const explicit = String(saved.model ?? '').trim();
  if (explicit) return explicit;
  const active = String(ctx.effectiveModel?.() ?? '').trim();
  return active && modelCapabilities(active).tts ? active : null;
}

async function providerSpeech(ctx, model, texto, { voice, rate, signal } = {}) {
  const id = ctx.effectiveProviderId?.();
  const settings = { ...(ctx.providerSettings(id) ?? {}), apiKey: ctx.apiKeyFor(id) };
  const resolved = ctx.resolveProvider?.(settings)?.config ?? {};
  const baseUrl = apiRoot(settings.baseUrl || resolved.baseUrl || '');
  const apiKey = settings.apiKey || resolved.apiKey || '';
  if (!baseUrl) throw new Error(`el proveedor "${id}" no tiene baseUrl para sintetizar`);
  const speak = (v) =>
    fetch(`${baseUrl}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, input: texto, voice: v || 'alloy', speed: speedFromRate(rate), response_format: 'mp3' }),
      signal,
    });
  // Las voces de Edge no existen en el proveedor: si rechaza la voz, una
  // segunda chance con la default antes de caer a Edge entero.
  let res = await speak(voice);
  if (!res.ok && voice && voice !== 'alloy') res = await speak('alloy');
  if (!res.ok) {
    const detail = String((await res.text().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`audio/speech falló (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Sintetiza voz y devuelve el MP3: proveedor del chat si el modelo habla,
 * Edge como fallback (tambien cuando el proveedor falla).
 */
export async function sintetizarVoz(ctx, texto, opciones = {}) {
  const model = ttsModelFor(ctx);
  if (model) {
    try {
      return await providerSpeech(ctx, model, texto, opciones);
    } catch (error) {
      if (opciones.signal?.aborted) throw error;
      console.error(`[tts] el proveedor no pudo sintetizar (${error?.message ?? error}); cae a Edge`);
    }
  }
  return sintetizar(texto, opciones);
}
