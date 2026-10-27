// Entrega de multimedia a un chat: fotos (capturas del tool `screenshot`) y
// notas de voz (TTS). Un fallo del servicio no debe romper el run.

import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { sintetizar, MAX_TEXTO, screenshotsDir } from '../../core.js';
import { mp3AOgg } from '../../ffmpeg.js';
import { resolveTts } from '../../ttsSettings.js';
import { tgForm } from './api.js';

/**
 * Nota de voz con un texto cualquiera. Con ffmpeg manda OGG/Opus
 * (`sendVoice`, aparece como nota de voz); sin ffmpeg cae a audio MP3.
 */
export async function enviarNotaDeVoz(T, chatId, texto, { voice, rate, pitch } = {}) {
  const tts = resolveTts(T.ctx.app);
  const frase = String(texto ?? '').trim().slice(0, MAX_TEXTO);
  if (!frase) return;
  try {
    const mp3 = await sintetizar(frase, {
      voice: voice || tts.voice,
      rate: rate || tts.rate,
      pitch: pitch || tts.pitch,
    });
    const ogg = await mp3AOgg(mp3);
    const form = new FormData();
    form.append('chat_id', chatId);
    if (ogg) {
      form.append('voice', new Blob([ogg], { type: 'audio/ogg' }), 'resumen.ogg');
      await tgForm(T.token, 'sendVoice', form);
    } else {
      form.append('audio', new Blob([mp3], { type: 'audio/mpeg' }), 'resumen.mp3');
      await tgForm(T.token, 'sendAudio', form);
    }
  } catch (error) {
    T.log(`telegram: nota de voz falló: ${error?.message ?? error}`);
  }
}

/** Manda una imagen (una captura del tool `screenshot`). */
export async function enviarFoto(T, chatId, buffer, caption) {
  try {
    const form = new FormData();
    form.append('chat_id', chatId);
    if (caption) form.append('caption', String(caption).slice(0, 1000));
    form.append('photo', new Blob([buffer], { type: 'image/png' }), 'captura.png');
    await tgForm(T.token, 'sendPhoto', form);
  } catch (error) {
    T.log(`telegram: foto falló: ${error?.message ?? error}`);
  }
}

/** Entrega una captura guardada en la casa (por nombre, sin path traversal). */
export async function enviarCaptura(T, chatId, name, caption) {
  const safe = String(name ?? '');
  if (!/^[a-z0-9][a-z0-9-]*\.png$/i.test(safe)) return;
  let buffer;
  try {
    buffer = await readFile(path.join(screenshotsDir(), safe));
  } catch {
    return;
  }
  await enviarFoto(T, chatId, buffer, caption);
}
