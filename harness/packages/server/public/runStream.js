// Streaming SSE resumible para la consola.
//
// El tunel (o un proxy) puede cortar la conexion sin que el `fetch` se entere:
// `reader.read()` queda esperando para siempre y el turno se queda "pensando..."
// sin fin. Estos helpers agregan un watchdog de silencio, recuerdan el cursor
// (`id:`) de cada frame para reanudar donde se quedo, y reintentan con backoff.

// El server manda un comentario `: ping` cada 15 s (lib/http.js). Tres pings
// perdidos ya no son transitorios: algo se murio.
export const SILENCE_MS = 45000;

const DEFAULT_BACKOFF = [1000, 2000, 4000, 8000, 10000];

function abortError() {
  return new DOMException('Aborted', 'AbortError');
}

/** Espera `ms` abortable: si el caller cancela, no hay que esperar al timer. */
export function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(abortError());
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Combina varias senales en una. No usamos `AbortSignal.any` porque en Android
 * Chrome viejo no existe y la consola se abre mucho desde el celular.
 */
export function linkSignals(signals) {
  const list = signals.filter(Boolean);
  if (!list.length) return { signal: undefined, abort: () => {} };
  if (list.length === 1) return { signal: list[0], abort: () => list[0].abort() };
  const controller = new AbortController();
  const onAbort = (event) => controller.abort(event.target.reason);
  for (const signal of list) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  return { signal: controller.signal, abort: () => controller.abort() };
}

async function httpError(res) {
  let message = res.statusText;
  try {
    message = (await res.json())?.error ?? message;
  } catch {
    // nos quedamos con statusText
  }
  const error = new Error(message || `HTTP ${res.status}`);
  error.status = res.status;
  return error;
}

/** El stream quedo mudo: cortamos por nuestra cuenta, no el servidor. */
function silentError(from) {
  const error = new Error('La conexion quedo muda (se corto el stream).');
  error.name = 'SilentStream';
  error.resumable = true;
  error.from = from;
  return error;
}

/**
 * Lee un stream SSE y entrega `(event, data, id)` por frame.
 *
 * Corta si pasan `silenceMs` sin bytes. Al hacerlo tira un error `SilentStream`
 * con `from` = ultimo cursor recibido, para que el llamador pueda reanudar
 * desde ahi en vez de desde cero.
 */
export async function streamSse(
  url,
  { method = 'GET', body, csrf, signal, silenceMs = SILENCE_MS, fetchImpl = fetch } = {},
  onEvent
) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-csrf'] = csrf;

  const watchdog = new AbortController();
  let lastId = null;
  let timer = null;
  let silent = false;
  const linked = linkSignals([signal, watchdog.signal]);
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      silent = true;
      watchdog.abort();
    }, silenceMs);
  };

  try {
    const res = await fetchImpl(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: linked.signal,
    });
    if (!res.ok) throw await httpError(res);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    arm();
    for (;;) {
      const { value, done } = await reader.read();
      // Cualquier byte cuenta como vida: el heartbeat es un comentario SSE y
      // nunca llega a `onEvent`.
      arm();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let event = null;
        let data = '';
        let id = null;
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
        }
        if (id !== null) lastId = id;
        // Frame de comentario (`: ping`): el watchdog ya lo conto como vida,
        // pero no hay nada que entregar.
        if (!event && !data) continue;
        let parsed = {};
        if (data) {
          try {
            parsed = JSON.parse(data);
          } catch {
            parsed = { raw: data };
          }
        }
        try {
          onEvent(event || 'message', parsed, id);
        } catch (error) {
          // Un error del handler NO es una caida del transporte: si lo dejamos
          // pasar, `followRun` reintenta en bucle y el sintoma es un
          // "reconectando..." eterno que no dice nada. Se propaga con su tipo
          // para que el llamador pueda distinguirlo y no reintentar.
          error.eventHandler = true;
          throw error;
        }
      }
    }
    if (silent) throw silentError(lastId);
  } catch (error) {
    // Si el watchdog fue el que corto, el AbortError obscurece la causa.
    if (silent && error?.name === 'AbortError') throw silentError(lastId);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function backoffDelay(index, backoff = DEFAULT_BACKOFF) {
  const step = backoff[Math.min(Math.max(index, 0), backoff.length - 1)];
  return Number(step) || 1000;
}

/**
 * Reintenta `open()` con backoff hasta que el run termine o se agoten los
 * intentos.
 *
 * `open(cursor)` hace una conexion y devuelve `{ finished, cursor }` cuando el
 * turno acaba, o tira error si el transporte se cayo. Los `AbortError` nunca se
 * reintentan: son el usuario cancelando o el boton `parar`. Tampoco los errores
 * marcados con `eventHandler`: esos son un bug de la consola, y reintentarlos
 * solo tapa el sintoma y quema el backoff.
 *
 * `from` es el cursor inicial: se pasa el ultimo `id:` conocido cuando ya
 * estabamos escuchando este turno y lo que se perdio esta despues.
 */
export async function followRun({ open, onRetry = null, backoff = DEFAULT_BACKOFF, attempts = Infinity, signal, from = 0, sleep = delay }) {
  let cursor = Number(from) || 0;
  let attempt = 0;
  for (;;) {
    if (signal?.aborted) throw abortError();
    try {
      const result = await open(cursor, signal);
      if (result?.cursor !== undefined) cursor = result.cursor;
      return { finished: true, cursor, attempts: attempt };
    } catch (error) {
      if (error?.name === 'AbortError' || error?.eventHandler) throw error;
      // El error sabe hasta donde llegamos: preferimos su cursor.
      if (error?.from != null) cursor = Number(error.from) || cursor;
      attempt += 1;
      if (attempt > attempts) throw error;
      const wait = backoffDelay(attempt - 1, backoff);
      onRetry?.({ attempt, delay: wait, error, cursor });
      await sleep(wait, signal);
    }
  }
}