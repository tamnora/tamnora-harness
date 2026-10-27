// Sintesis de voz (TTS) con el servicio Edge Read Aloud de Microsoft: las
// voces neuronales gratuitas de Edge, sin API key ni cuenta de Azure.
//
// Port del cliente de streaming de voice-tts, adaptado al WebSocket global de
// Node (>=22, undici): ese WebSocket acepta `origin` y `headers` como bag de
// opciones (extension no estandar de undici), que el servicio exige (User-Agent
// de Edge + token anti-abuso Sec-MS-GEC en la URL). Sin dependencias.
//
// Aqui la salida es buffered (Promise<Buffer>): las frases que habla el harness
// son cortas, el MP3 completo ronda los 50-150 KB y no vale la pena exponer un
// stream con backpressure. Trampas heredadas del original:
//   - sin Sec-MS-GEC (SHA-256 del file time de Windows + token) el servicio da 403;
//   - un cierre del socket antes de `turn.end` deja un MP3 "truncado pero
//     reproducible": eso se convierte en error, no en silencio.

import { createHash, randomBytes } from 'node:crypto';

/** Token publico del cliente de Edge (via en el codigo del navegador). */
export const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';

/** Version de Edge que declaramos (UA + `Sec-MS-GEC-Version`). Tiene que acompanar
 * al endpoint que se use: el de `api.msedgeservices.com` espera un Edge moderno.
 * Si el servicio empieza a rechazar, subirla o pisarla con `TTS_EDGE_VERSION`. */
export const EDGE_VERSION = process.env.TTS_EDGE_VERSION ?? '155.0.3000.102';

/** Formato por defecto: MP3 a 24 kHz, 48 kbps, mono (CBR). */
export const FORMATO_POR_DEFECTO = 'audio-24khz-48kbitrate-mono-mp3';

/** Tope de texto por sintesis: el servicio rechaza mas de ~3000 caracteres. */
export const MAX_TEXTO = 2000;

/** Voz por defecto del harness. */
export const VOZ_POR_DEFECTO = 'es-AR-ElenaNeural';

// Desde octubre de 2026 el host viejo (`speech.platform.bing.com`) responde 403
// a la sintesis. Edge 155 sintetiza por `api.msedgeservices.com`, que acepta el
// mismo token legacy pero como `Ocp-Apim-Subscription-Key`. La lista de voces
// sigue sirviendose desde el host viejo.
const URL_SINTESIS = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const URL_VOCES = `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=${TRUSTED_CLIENT_TOKEN}`;
const ORIGEN_EDGE = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold';
const SEGUNDOS_EPOCA_WINDOWS = 11644473600;
const VENTANA_TICKS = 3000000000n; // 5 minutos en ticks de 100 ns
const DELIMITADOR_AUDIO = Buffer.from('Path:audio\r\n');

const UA_EDGE = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${EDGE_VERSION.split('.')[0]}.0.0.0 Safari/537.36 Edg/${EDGE_VERSION.split('.')[0]}.0.0.0`;

/**
 * Token anti-abuso `Sec-MS-GEC` que exige el servicio: SHA-256 del file time
 * de Windows redondeado a 5 minutos + el client token.
 *
 * @param {number} [ahora] Marca de tiempo en ms (inyectable para pruebas).
 * @returns {string} SHA-256 en mayusculas.
 */
export function generarSecMsGec(ahora = Date.now()) {
  const segundos = Math.floor(ahora / 1000 + SEGUNDOS_EPOCA_WINDOWS);
  const ticks = BigInt(segundos) * 10000000n;
  const redondeado = ticks - (ticks % VENTANA_TICKS);
  return createHash('sha256').update(`${redondeado}${TRUSTED_CLIENT_TOKEN}`, 'ascii').digest('hex').toUpperCase();
}

function escaparXml(valor) {
  return String(valor).replace(/[<>&"']/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '"': return '&quot;';
      default: return '&apos;';
    }
  });
}

/** SSML de una sintesis. Exportado para probar el escape y la prosodia. */
export function generarSsml({ voz, lang, rate, pitch, volume, texto }) {
  const locale = lang ?? (/\w{2}-\w{2}/.exec(String(voz ?? ''))?.[0] ?? '');
  if (!locale) throw new Error(`No se pudo deducir el locale de la voz "${voz}".`);
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escaparXml(locale)}">` +
    `<voice name="${escaparXml(voz)}">` +
    `<prosody rate="${escaparXml(rate)}" pitch="${escaparXml(pitch)}" volume="${escaparXml(volume)}">` +
    `${escaparXml(texto)}` +
    '</prosody></voice></speak>'
  );
}

function urlSintesis() {
  const parametros = new URLSearchParams({
    'Ocp-Apim-Subscription-Key': TRUSTED_CLIENT_TOKEN,
    'Sec-MS-GEC': generarSecMsGec(),
    'Sec-MS-GEC-Version': `1-${EDGE_VERSION}`,
    ConnectionId: randomBytes(16).toString('hex'),
  });
  return `${URL_SINTESIS}?${parametros.toString()}`;
}

/**
 * Marca de tiempo con el formato que espera el servicio (UTC, en ingles).
 * No se usa `toUTCString` porque el servicio pide este formato exacto.
 */
function marcaDeTiempo(ahora = new Date()) {
  const dias = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const meses = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dos = (n) => String(n).padStart(2, '0');
  return (
    `${dias[ahora.getUTCDay()]} ${meses[ahora.getUTCMonth()]} ${dos(ahora.getUTCDate())} ` +
    `${ahora.getUTCFullYear()} ${dos(ahora.getUTCHours())}:${dos(ahora.getUTCMinutes())}:${dos(ahora.getUTCSeconds())} ` +
    'GMT+0000 (Coordinated Universal Time)'
  );
}

/**
 * Sintetiza texto y devuelve el MP3 completo.
 *
 * @param {string} texto Texto a sintetizar (se recorta a MAX_TEXTO).
 * @param {object} [opciones]
 * @param {string} [opciones.voice] Voz (ej. "es-AR-ElenaNeural").
 * @param {string} [opciones.rate] Velocidad, ej. "+20%".
 * @param {string} [opciones.pitch] Tono, ej. "-10Hz".
 * @param {string} [opciones.volume] Volumen, ej. "+0%".
 * @param {string} [opciones.outputFormat] Formato de salida del servicio.
 * @param {number} [opciones.idleTimeout] Maximo de ms sin frames antes de abortar.
 * @param {AbortSignal} [opciones.signal] Para cancelar la sintesis.
 * @returns {Promise<Buffer>} MP3.
 */
export function sintetizar(texto, opciones = {}) {
  // Estas validaciones fallan sin abrir socket, asi que las decide el llamador
  // (y se propagan igual que siempre: en seco, no como promesa rechazada).
  const contenido = String(texto ?? '').slice(0, MAX_TEXTO).trim();
  if (!contenido) throw new Error('El texto está vacío: no hay nada que sintetizar.');
  if (opciones?.signal?.aborted) throw new Error('La síntesis se canceló antes de empezar.');
  return reintentar(() => sintetizarUnaVez(texto, opciones), opciones);
}

/** Reintenta mientras el fallo sea del transporte y no haya llegado audio. */
function reintentar(intento, opciones) {
  const reintentos = Math.max(0, Number(opciones?.reintentos ?? 1));
  const pausaMs = Math.max(0, Number(opciones?.pausaReintentoMs ?? 500));
  return new Promise((resolve, reject) => {
    const correr = (restante) => {
      intento().then(resolve, (error) => {
        if (!restante || !error?.reintento) return reject(error);
        setTimeout(() => correr(restante - 1), pausaMs);
      });
    };
    correr(reintentos);
  });
}

function sintetizarUnaVez(texto, opciones = {}) {
  const {
    voice: voz = VOZ_POR_DEFECTO,
    rate = '+0%',
    pitch = '+0Hz',
    volume = '+0%',
    outputFormat = FORMATO_POR_DEFECTO,
    idleTimeout = 15000,
    signal,
  } = opciones;

  const contenido = String(texto ?? '').slice(0, MAX_TEXTO).trim();
  if (typeof WebSocket === 'undefined') {
    throw new Error('Este Node no trae WebSocket global (se necesita Node 22+).');
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let abrio = false;
    const ws = new WebSocket(urlSintesis(), {
      origin: ORIGEN_EDGE,
      headers: {
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        'Accept-Encoding': 'gzip, deflate, br, zstd',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': UA_EDGE,
      },
    });
    ws.binaryType = 'arraybuffer';

    let termino = false;
    let vigilante = null;

    const fallar = (error) => {
      if (termino) return;
      termino = true;
      clearTimeout(vigilante);
      signal?.removeEventListener('abort', alAbortar);
      try {
        ws.close();
      } catch {
        // ya cerrado
      }
      // Reintenta solo si el fallo fue del transporte antes de llegar audio: un
      // corte a mitad de stream seria un audio truncado, y el servicio que
      // rechaza un formato lo va a volver a rechazar.
      if (!abrio && chunks.length === 0 && !signal?.aborted) error.reintento = true;
      reject(error);
    };

    const alAbortar = () => fallar(new Error('La síntesis se canceló.'));
    const vigilar = () => {
      clearTimeout(vigilante);
      vigilante = setTimeout(() => fallar(new Error(`El servicio no envió audio en ${idleTimeout} ms.`)), idleTimeout);
      vigilante.unref?.();
    };

    signal?.addEventListener('abort', alAbortar, { once: true });
    vigilar();

    ws.addEventListener('open', () => {
      abrio = true;
      ws.send(
        `X-Timestamp:${marcaDeTiempo()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
          JSON.stringify({
            context: {
              synthesis: {
                audio: {
                  metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                  outputFormat,
                },
              },
            },
          }) +
          '\r\n'
      );
      ws.send(
        `X-RequestId:${randomBytes(16).toString('hex')}\r\nContent-Type:application/ssml+xml\r\n` +
          `X-Timestamp:${marcaDeTiempo()}Z\r\nPath:ssml\r\n\r\n` +
          generarSsml({ voz, rate, pitch, volume, texto: contenido })
      );
    });

    ws.addEventListener('message', (event) => {
      vigilar();
      if (event.data instanceof ArrayBuffer) {
        const frame = Buffer.from(event.data);
        const corte = frame.indexOf(DELIMITADOR_AUDIO);
        if (corte === -1) return;
        const audio = frame.subarray(corte + DELIMITADOR_AUDIO.length);
        if (audio.length) chunks.push(Buffer.from(audio));
        return;
      }
      const frame = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString();
      if (frame.includes('Path:turn.end')) {
        termino = true;
        clearTimeout(vigilante);
        signal?.removeEventListener('abort', alAbortar);
        ws.close();
        if (!chunks.length) reject(new Error('El servicio cerró sin entregar audio.'));
        else resolve(Buffer.concat(chunks));
      }
    });

    ws.addEventListener('error', (event) => {
      fallar(new Error(`Error de WebSocket con el servicio: ${event.message ?? 'sin detalle'}`));
    });

    ws.addEventListener('close', () => {
      fallar(new Error('El servicio cerró la conexión antes de terminar: el audio quedaría truncado.'));
    });
  });
}

/**
 * Catalogo de voces del servicio (endpoint publico, con cache propio).
 *
 * @param {string} [filtro] Prefijo de locale (ej. "es-"). Vacio = todas.
 * @param {object} [opciones]
 * @param {AbortSignal} [opciones.signal] Para cancelar la peticion.
 * @returns {Promise<Array<object>>} Voces que empiezan con el filtro.
 */
export async function listarVoces(filtro = 'es-', { signal } = {}) {
  const respuesta = await fetch(URL_VOCES, {
    headers: { 'User-Agent': UA_EDGE, Accept: 'application/json' },
    signal,
  });
  if (!respuesta.ok) throw new Error(`El servicio de voces respondió HTTP ${respuesta.status}.`);
  const voces = await respuesta.json();
  if (!Array.isArray(voces)) throw new Error('La respuesta del servicio de voces no es una lista.');
  if (!filtro) return voces;
  return voces.filter((v) => String(v.Locale ?? '').startsWith(filtro));
}
