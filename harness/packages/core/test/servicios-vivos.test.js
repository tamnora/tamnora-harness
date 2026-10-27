// Canary de los servicios no oficiales (TTS de Edge y STT de Google). Son los
// unicos que dependen de un servicio externo sin contrato: si cambian el
// protocolo o la clave, el unico sintoma real es un 403. Los tests con mocks
// no lo ven, asi que estos prueban el camino real, pero solo con TAMNORA_LIVE=1
// (piden red y a servicios que pueden estar caidos o barrerte).
//
//   TAMNORA_LIVE=1 node --test harness/packages/core/test/servicios-vivos.test.js
//
// El servicio de Edge solo devuelve MP3 (los formatos riff-/raw- cierran la
// conexion antes de mandar audio), asi que el round trip se hace con ffmpeg en
// el medio para convertir el MP3 a WAV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generarSecMsGec, listarVoces, reconocerGoogle, sintetizar, VOZ_POR_DEFECTO } from '../src/index.js';

const LIVE = process.env.TAMNORA_LIVE === '1';
const liveOpts = LIVE ? {} : { skip: 'red real: correr con TAMNORA_LIVE=1' };

/** MP3 -> WAV 16 kHz mono con ffmpeg. `null` si no hay ffmpeg. */
async function mp3AWav(mp3) {
  return new Promise((resolve) => {
    const hijo = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'wav', '-ar', '16000', '-ac', '1', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
    );
    const salida = [];
    hijo.stdout.on('data', (b) => salida.push(b));
    hijo.on('error', () => resolve(null));
    hijo.on('close', (code) => resolve(code === 0 && salida.length ? Buffer.concat(salida) : null));
    hijo.stdin.on('error', () => {});
    hijo.stdin.end(mp3);
  });
}

test('sintetizar entrega un MP3 real (canary)', liveOpts, async () => {
  const mp3 = await sintetizar('hola', { voice: VOZ_POR_DEFECTO });
  assert.ok(Buffer.isBuffer(mp3), 'deberia devolver un Buffer');
  assert.ok(mp3.length > 1000, `MP3 demasiado chico: ${mp3.length} bytes`);
  assert.equal(mp3[0], 0xff, 'sin frame de MP3: el servicio cambio de formato');
});

test('el catalogo de voces responde con la voz por defecto (canary)', liveOpts, async () => {
  await esperar(3000);
  const voces = await listarVoces('es-');
  assert.ok(Array.isArray(voces) && voces.length > 0, 'el catalogo vino vacio');
  const nombres = voces.map((v) => v.ShortName ?? v.name ?? v);
  assert.ok(nombres.includes(VOZ_POR_DEFECTO), `falta ${VOZ_POR_DEFECTO} en ${JSON.stringify(nombres.slice(0, 3))}`);
});

/** Espera ms antes de abrir otro socket: el servicio de Edge se queja (fallo de
 * handshake) si se le abren varias conexiones seguidas. */
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('ida y vuelta: el audio del TTS se entiende en el STT (canary)', liveOpts, async () => {
  await esperar(3000);
  const mp3 = await sintetizar('hola mundo de prueba', { voice: VOZ_POR_DEFECTO });
  const wav = await mp3AWav(mp3);
  if (!wav) {
    // Sin ffmpeg no hay WAV con el que hacer el viaje: se probo arriba el camino
    // del TTS, que es el que mas se rompe.
    return;
  }
  const texto = await reconocerGoogle(wav, { lang: 'es-AR' });
  assert.ok(/hola/.test(texto), `se entiende otra cosa: "${texto}"`);
});

test('el anti-abuso de Edge sigue generando tokens de 64 hex', () => {
  assert.match(generarSecMsGec(), /^[0-9A-F]{64}$/);
});
