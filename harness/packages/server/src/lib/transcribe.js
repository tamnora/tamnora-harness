// Transcripcion de audio a texto, compartida por Telegram (notas de voz) y la
// consola (microfono en el input). Usa el endpoint OpenAI-compatible
// `/audio/transcriptions` del proveedor (OpenAI, Groq, ...).

import { apiRoot } from './core.js';

export const DEFAULT_TRANSCRIBE_MODEL = 'whisper-1';

/** Detalle legible del error del proveedor (OpenAI/Groq devuelven `{error:{message}}`). */
async function providerError(res) {
  const body = await res.text().catch(() => '');
  try {
    const json = JSON.parse(body);
    return json?.error?.message || json?.error || json?.message || body;
  } catch {
    return body;
  }
}

export async function transcribeAudio(
  ctx,
  { buffer, filename = 'audio.webm', mime = '', providerId, model, language } = {}
) {
  const id = providerId || ctx.effectiveProviderId();
  const settings = { ...(ctx.providerSettings(id) ?? {}), apiKey: ctx.apiKeyFor(id) };
  // `providerSettings` no trae el baseUrl de los proveedores builtin (lo resuelve
  // el runtime), asi que resolvemos como lo hace el agente.
  const resolved = ctx.resolveProvider?.(settings)?.config ?? {};
  const baseUrl = apiRoot(settings.baseUrl || resolved.baseUrl || '');
  const apiKey = settings.apiKey || resolved.apiKey || '';
  if (!baseUrl) throw new Error(`el proveedor "${id}" no tiene baseUrl para transcribir`);
  const form = new FormData();
  form.append('file', new Blob([buffer], mime ? { type: mime } : undefined), filename);
  form.append('model', model || DEFAULT_TRANSCRIBE_MODEL);
  // Whisper espera ISO-639-1 (`es`, no `es-AR`): sin esto autodetecta y en clips
  // cortos se confunde de idioma.
  const idioma = String(language ?? '').trim().split(/[-_]/)[0].toLowerCase();
  if (/^[a-z]{2}$/.test(idioma)) form.append('language', idioma);
  const res = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    body: form,
  });
  if (!res.ok) {
    const detail = String((await providerError(res)) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const hint = res.status === 404 ? ` — "${id}" no expone /audio/transcriptions` : '';
    throw new Error(
      `transcripción falló (HTTP ${res.status})${hint}${detail ? `: ${detail}` : ''}`
    );
  }
  const data = await res.json();
  return String(data.text ?? '').trim();
}
