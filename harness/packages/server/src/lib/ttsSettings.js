// Config de voz (TTS) efectiva: lo guardado en app.json (la casa) sobre los
// defaults. La leen la ruta de ajustes y el canal de Telegram en el momento de
// hablar, asi un cambio no necesita recargar nada.

import { VOZ_POR_DEFECTO } from './core.js';

export const DEFAULT_TTS = {
  enabled: false,
  voice: VOZ_POR_DEFECTO,
  rate: '+0%',
  pitch: '+0Hz',
  announce: { start: true, tools: true, end: true, advice: true, answer: false, summary: false },
};

/** Merge de defaults + lo guardado (con `announce` aplanado a booleans). */
export function resolveTts(app) {
  const saved = app?.tts && typeof app.tts === 'object' ? app.tts : {};
  const announce = { ...DEFAULT_TTS.announce, ...(saved.announce ?? {}) };
  for (const key of ['start', 'tools', 'end', 'advice', 'answer', 'summary']) announce[key] = announce[key] === true;
  return {
    ...DEFAULT_TTS,
    ...saved,
    announce,
    enabled: saved.enabled === true,
    voice: typeof saved.voice === 'string' && saved.voice ? saved.voice : DEFAULT_TTS.voice,
    rate: typeof saved.rate === 'string' && saved.rate ? saved.rate : DEFAULT_TTS.rate,
    pitch: typeof saved.pitch === 'string' && saved.pitch ? saved.pitch : DEFAULT_TTS.pitch,
  };
}

/** Sanitiza un nombre de voz (ej. "es-AR-ElenaNeural"). */
export function sanearVoz(value, fallback = VOZ_POR_DEFECTO) {
  const voz = String(value ?? '').trim();
  return /^[a-zA-Z]{2}-[a-zA-Z]{2}-[a-zA-Z]+$/.test(voz) ? voz : fallback;
}

/** Sanitiza una velocidad: "+20%", "-15%", "20%" -> "+20%". */
export function sanearRate(value, fallback = '+0%') {
  const match = /^([+-]?)(\d+)%$/.exec(String(value ?? '').trim());
  if (!match) return fallback;
  const numero = Math.min(100, Number(match[2]));
  if (numero === 0) return '+0%';
  return `${match[1] === '-' ? '-' : '+'}${numero}%`;
}

/** Sanitiza un tono: "+10Hz", "-20Hz", "30Hz" -> "+30Hz". */
export function sanearPitch(value, fallback = '+0Hz') {
  const match = /^([+-]?)(\d+)Hz$/.exec(String(value ?? '').trim());
  if (!match) return fallback;
  const numero = Math.min(50, Number(match[2]));
  if (numero === 0) return '+0Hz';
  return `${match[1] === '-' ? '-' : '+'}${numero}Hz`;
}
