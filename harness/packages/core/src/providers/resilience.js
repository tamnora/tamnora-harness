/** Reintentos con backoff exponencial y jitter para llamadas a proveedores. */

export function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

/**
 * Heuristica de error transitorio: timeouts, 429 y 5xx, y errores de red.
 * Los AbortError nunca se reintentan.
 */
export function isRetryableError(err) {
  if (!err || isAbortError(err)) return false;
  const status = err.status ?? err.statusCode ?? err.response?.status;
  if (status) return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
  const code = String(err.code || err.cause?.code || '');
  if (
    ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(
      code
    )
  ) {
    return true;
  }
  const message = String(err.message || '').toLowerCase();
  return /timeout|timed out|network|socket|fetch failed|econnreset|temporar|rate limit|overloaded|503|502|529/.test(message);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    // Sin `unref`: en Node 22 un timer sin referencias deja que el event loop se
    // vacíe y `node:test` cancela los tests ("Promise resolution is still
    // pending..."). Si abortan, el listener de abajo lo limpia.
    const timer = setTimeout(resolve, ms);
    if (!signal) return;
    if (signal.aborted) {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

/**
 * Ejecuta `fn` reintentando errores transitorios.
 *
 * @param {(attempt:number)=>Promise<any>} fn
 * @param {object} [opts]
 * @param {number} [opts.retries=0] - reintentos extra (total = retries + 1 intentos)
 * @param {number} [opts.baseDelayMs=500]
 * @param {number} [opts.maxDelayMs=8000]
 * @param {AbortSignal} [opts.signal]
 * @param {(err:any)=>boolean} [opts.shouldRetry] - anula la heuristica por intento
 * @param {(attempt:number, delayMs:number, err:any)=>void} [opts.onRetry]
 */
export async function withRetry(fn, opts = {}) {
  const { retries = 0, baseDelayMs = 500, maxDelayMs = 8000, signal, shouldRetry, onRetry } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw err;
      const retryable = shouldRetry ? shouldRetry(err) : isRetryableError(err);
      if (attempt >= retries || !retryable) throw err;
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) * (0.5 + Math.random() * 0.5);
      onRetry?.(attempt + 1, delay, err);
      await sleep(delay, signal);
    }
  }
}
