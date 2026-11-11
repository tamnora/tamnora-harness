// Generacion de imagenes, compartida por la consola y los canales que arman
// tools. Regla de resolucion: **el mismo modelo del chat primero** — si el
// modelo activo sabe generar imagenes, genera el (endpoint `/images/generations`
// para las familias tipo dall-e/gpt-image, o una respuesta de chat con parte de
// imagen para las tipo gemini-*-image). Si no, cae al ajuste `app.json` ->
// `imageGen` (provider/model/size) y recien ahi al proveedor activo con
// `dall-e-3`. La imagen se guarda en la casa (`screenshots/`), igual que las
// capturas, para que los endpoints y canales existentes la sirvan.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { apiRoot, modelCapabilities, screenshotsDir } from './core.js';

export const DEFAULT_IMAGE_MODEL = 'dall-e-3';
export const DEFAULT_IMAGE_SIZE = '1024x1024';

/** Familias que generan por el endpoint de imagenes (no por chat). */
const IMAGE_API = /dall-e|gpt-image|imagen-/i;

/**
 * Defaults cuando ni el modelo del chat ni `imageGen` generan imagenes.
 * OpenRouter enruta la generacion por chat (con `modalities`), y su catalogo
 * no usa ids `dall-e-*`; el resto asume el endpoint de imagenes estandar.
 */
const PROVIDER_IMAGE_DEFAULTS = {
  openrouter: { model: 'google/gemini-2.5-flash-image', viaChat: true },
};

/** Como genera este modelo: por chat (salida de imagen) o por /images/generations. */
const viaChatFor = (model) => !IMAGE_API.test(model) && modelCapabilities(model).image;

/** Detalle legible del error del proveedor (OpenAI devuelve `{error:{message}}`). */
async function providerError(res) {
  const body = await res.text().catch(() => '');
  try {
    const json = JSON.parse(body);
    return json?.error?.message || json?.error || json?.message || body;
  } catch {
    return body;
  }
}

/** Formato por magic bytes + dimensiones cuando se pueden leer (PNG/JPEG). */
function imageInfo(buffer) {
  if (buffer.length > 24 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return {
      ext: 'png',
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    // JPEG: buscar el marcador SOF (el alto/ancho viven ahi).
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) break;
      const marker = buffer[i + 1];
      const size = buffer.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { ext: 'jpg', height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
      }
      i += 2 + size;
    }
    return { ext: 'jpg' };
  }
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp' };
  }
  if (buffer.toString('ascii', 0, 3) === 'GIF') return { ext: 'gif' };
  return null;
}

/** Data URL o URL remota -> buffer. */
async function urlToBuffer(url, signal) {
  const text = String(url ?? '');
  const data = /^data:([^,]+);base64,(.+)$/s.exec(text);
  if (data) return Buffer.from(data[2], 'base64');
  const res = await fetch(text, { signal });
  if (!res.ok) throw new Error(`no se pudo descargar la imagen devuelta (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** POST /images/generations (familia dall-e/gpt-image). */
async function viaImagesApi(baseUrl, apiKey, { model, prompt, size, signal }) {
  const url = `${baseUrl}/images/generations`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({ model, prompt, n: 1, size: size || DEFAULT_IMAGE_SIZE }),
    signal,
  });
  if (!res.ok) {
    const detail = String((await providerError(res)) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`generación falló (HTTP ${res.status}) en ${url}${detail ? `: ${detail}` : ''}`);
  }
  const data = await res.json().catch(() => null);
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  if (item?.b64_json) return Buffer.from(String(item.b64_json), 'base64');
  if (item?.url) return urlToBuffer(item.url, signal);
  throw new Error('el proveedor no devolvió una imagen');
}

/** Busca una parte de imagen en la respuesta de un chat (OpenAI-compatible). */
function imageFromMessage(message) {
  const fromImages = Array.isArray(message?.images) ? message.images : [];
  const fromContent = Array.isArray(message?.content) ? message.content : [];
  for (const part of [...fromImages, ...fromContent]) {
    const url = part?.image_url?.url ?? part?.url;
    if (url) return url;
  }
  return null;
}

/** Chat con salida de imagen (familia gemini-*-image y afines). */
async function viaChatImage(baseUrl, apiKey, { model, prompt, signal }) {
  const endpoint = `${baseUrl}/chat/completions`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      modalities: ['text', 'image'],
      messages: [{ role: 'user', content: prompt }],
    }),
    signal,
  });
  if (!res.ok) {
    const detail = String((await providerError(res)) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new Error(`generación falló (HTTP ${res.status}) en ${endpoint}${detail ? `: ${detail}` : ''}`);
  }
  const data = await res.json().catch(() => null);
  const message = data?.choices?.[0]?.message;
  const url = imageFromMessage(message);
  if (!url) {
    const text = typeof message?.content === 'string' ? message.content.slice(0, 160) : '';
    throw new Error(`el modelo no devolvió una imagen${text ? `: ${text}` : ''}`);
  }
  return urlToBuffer(url, signal);
}

function resolveTarget(ctx, { model, providerId: override }, saved) {
  // 1) modelo explicito de la tool; 2) el modelo del chat si genera imagenes;
  // 3) el ajuste imageGen; 4) el default conocido del proveedor.
  const explicit = String(model ?? '').trim();
  if (explicit) {
    const id = String(override ?? '').trim() || String(ctx.effectiveProviderId?.() ?? '');
    return { providerId: id, model: explicit, viaChat: viaChatFor(explicit) };
  }
  const chatModel = String(ctx.effectiveModel?.() ?? '').trim();
  if (chatModel && modelCapabilities(chatModel).image) {
    return {
      providerId: String(override ?? '').trim() || String(ctx.effectiveProviderId?.() ?? ''),
      model: chatModel,
      viaChat: viaChatFor(chatModel),
    };
  }
  const providerId =
    String(override ?? '').trim() || String(saved.provider ?? '').trim() || String(ctx.effectiveProviderId?.() ?? '');
  const savedModel = String(saved.model ?? '').trim();
  if (savedModel) return { providerId, model: savedModel, viaChat: viaChatFor(savedModel) };
  const fallback = PROVIDER_IMAGE_DEFAULTS[providerId] ?? { model: DEFAULT_IMAGE_MODEL, viaChat: false };
  return { providerId, model: fallback.model, viaChat: fallback.viaChat };
}

/**
 * Pide una imagen y la guarda en la casa. Devuelve
 * `{ name, bytes, width, height, model }`. Lanza `Error` con detalle legible.
 */
export async function generateImage(ctx, { prompt, size, model, providerId: override, signal } = {}) {
  const app = ctx.app ?? {};
  const saved = app.imageGen && typeof app.imageGen === 'object' ? app.imageGen : {};
  const target = resolveTarget(ctx, { model, providerId: override }, saved);

  const settings = { ...(ctx.providerSettings(target.providerId) ?? {}), apiKey: ctx.apiKeyFor(target.providerId) };
  // `providerSettings` no trae el baseUrl de los proveedores builtin (lo resuelve
  // el runtime), asi que resolvemos como lo hace el agente. `apiRoot` recorta el
  // sufijo de endpoint si el usuario pego la URL completa como baseUrl.
  const resolved = ctx.resolveProvider?.(settings)?.config ?? {};
  const baseUrl = apiRoot(settings.baseUrl || resolved.baseUrl || '');
  const apiKey = settings.apiKey || resolved.apiKey || '';
  if (!baseUrl) throw new Error(`el proveedor "${target.providerId}" no tiene baseUrl para generar imágenes`);

  const buffer = target.viaChat
    ? await viaChatImage(baseUrl, apiKey, { model: target.model, prompt, signal })
    : await viaImagesApi(baseUrl, apiKey, { model: target.model, prompt, size, signal });
  if (!buffer?.length) throw new Error('el proveedor no devolvió una imagen');
  const info = imageInfo(buffer);
  if (!info) throw new Error('el proveedor devolvió un formato de imagen desconocido');

  const dir = screenshotsDir();
  await mkdir(dir, { recursive: true });
  const name = `gen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${info.ext}`;
  await writeFile(path.join(dir, name), buffer);
  return { name, bytes: buffer.length, width: info.width, height: info.height, model: target.model };
}
