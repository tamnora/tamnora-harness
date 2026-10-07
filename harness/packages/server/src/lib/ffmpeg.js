// Conversion MP3 -> OGG/Opus para las notas de voz de Telegram (sendVoice
// exige OGG con Opus). Telegram acepta MP3 solo como audio normal, asi que sin
// ffmpeg caemos a ese formato. Se detecta una sola vez por proceso.

import { spawn } from 'node:child_process';

let disponible = null;

/** `true` si hay un ffmpeg ejecutable en el PATH (se cachea). */
export function ffmpegDisponible() {
  if (disponible === null) {
    disponible = new Promise((resolve) => {
      const hijo = spawn('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true });
      hijo.on('error', () => resolve(false));
      hijo.on('close', (code) => resolve(code === 0));
    });
  }
  return disponible;
}

/**
 * Convierte un buffer de MP3 a OGG/Opus por stdin/stdout.
 * Devuelve el buffer o `null` si no hay ffmpeg o la conversion falla.
 */
export async function mp3AOgg(mp3) {
  if (!Buffer.isBuffer(mp3) || !mp3.length) return null;
  if (!(await ffmpegDisponible())) return null;
  return new Promise((resolve) => {
    const hijo = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
    );
    const chunks = [];
    let fallo = false;
    hijo.stdout.on('data', (chunk) => chunks.push(chunk));
    hijo.on('error', () => {
      fallo = true;
      resolve(null);
    });
    hijo.on('close', (code) => {
      if (fallo) return;
      resolve(code === 0 && chunks.length ? Buffer.concat(chunks) : null);
    });
    hijo.stdin.on('error', () => {});
    hijo.stdin.end(mp3);
  });
}
