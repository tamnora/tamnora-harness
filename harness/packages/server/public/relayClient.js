// Transporte relay para la consola estatica (harness.tamnora.com/console/).
//
// La misma consola corre en el harness local y en el tamnora del sitio: aqui
// cada llamada a `api()` y cada stream se manda por el mailbox del relay y el
// daemon local (`tamnora bridge --tunnel relay`) la ejecuta contra su propio
// server. El token (?t=...) es la credencial compartida con el mailbox.
//
// Requiere runStream.js (streamSse/delay) que ya carga la consola.

import { streamSse, delay } from './runStream.js';

export function installRelayTransport({ base, token }) {
  const cleanToken = String(token ?? '').trim();
  if (!cleanToken) {
    console.warn('[relay] sin token: la consola vera solo la pantalla de login');
  }

  const b64decode = (value) =>
    new TextDecoder().decode(Uint8Array.from(atob(String(value ?? '')), (c) => c.charCodeAt(0)));

  const relayUrl = (action) => `${base}?a=${action}&t=${encodeURIComponent(cleanToken)}`;

  async function post(action, payload, signal) {
    const res = await fetch(relayUrl(action), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      const error = new Error(`relay HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return res.json();
  }

  function applyCookies(headers) {
    for (const cookie of headers?.['set-cookie'] ?? []) {
      const kv = String(cookie).split(';')[0];
      if (kv && kv.includes('=')) document.cookie = `${kv}; Path=/`;
    }
  }

  /** Request sincrono: PHP espera inline la respuesta completa del mailbox. */
  async function request(path, { method = 'GET', body, headers = {} } = {}) {
    const envelope = {
      method,
      path,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
      stream: false,
    };
    const data = await post('send', envelope);
    if (data.error) {
      const error = new Error(data.error);
      error.status = Number(data.status) || 0;
      throw error;
    }
    applyCookies(data.headers);
    const text = b64decode(data.body);
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    if (Number(data.status) >= 400) {
      const error = new Error(parsed?.error ?? `HTTP ${data.status}`);
      error.status = Number(data.status);
      throw error;
    }
    return parsed;
  }

  const parseOrRaw = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  };

  /**
   * Stream via mailbox: abre el rid y consume `a=stream` (SSE con cursor).
   * Si el PHP corta (max_execution_time) reconecta y repite desde el cursor:
   * el replay es del mailbox, NO re-ejecuta el request original.
   */
  async function stream(path, { method = 'POST', body, headers = {}, signal, silenceMs } = {}, onEvent) {
    const envelope = {
      method,
      path,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
      stream: true,
    };
    const opened = await post('send', envelope, signal);
    if (opened.error) {
      const error = new Error(opened.error);
      error.status = Number(opened.status) || 0;
      throw error;
    }
    const rid = opened.rid;
    let cursor = 0;
    let attempt = 0;
    for (;;) {
      if (signal?.aborted) {
        const error = new Error('Aborted', 'AbortError');
        error.name = 'AbortError';
        throw error;
      }
      try {
        let finished = false;
        await streamSse(
          `${base}?a=stream&t=${encodeURIComponent(cleanToken)}&rid=${encodeURIComponent(rid)}&from=${cursor}`,
          { signal, silenceMs },
          (event, data, id) => {
            if (id != null) cursor = Number(id) || cursor;
            if (event === 'chunk') {
              const payload = data?.payload ?? {};
              if (!payload.done) {
                onEvent(payload.ev || 'message', payload.data != null ? parseOrRaw(payload.data) : {}, payload.id ?? null);
              }
              return;
            }
            // meta: headers del run o cierre del daemon.
            if (data?.payload?.done) finished = true;
            else if (data?.payload?.error) {
              const error = new Error(data.payload.error);
              error.fatalRelay = true;
              throw error;
            }
          }
        );
        return { finished };
      } catch (error) {
        if (error?.name === 'AbortError' || error?.fatalRelay) throw error;
        attempt += 1;
        await delay(Math.min(8000, 1000 * 2 ** (attempt - 1)), signal);
      }
    }
  }

  window.relayTransport = { token: cleanToken, base, request, stream, enabled: Boolean(cleanToken) };
  return window.relayTransport;
}

/** Pantalla minima si no hay token: pide uno y recarga. */
export function showRelayTokenGate() {
  document.body.innerHTML = '';
  document.body.style.visibility = 'visible';
  const form = document.createElement('form');
  form.style.cssText = 'max-width:420px;margin:15vh auto;font-family:ui-sans-serif,system-ui;padding:0 16px';
  form.innerHTML = `
    <h1 style="font-size:20px">Tamnora Console</h1>
    <p style="color:#777;font-size:14px">Pegá el token del bridge (o escaneá el QR del <code>tamnora bridge --tunnel relay</code>).</p>
    <input name="t" placeholder="token" style="width:100%;padding:10px;font-size:14px" autocomplete="off" />
    <button style="margin-top:10px;padding:10px 16px">entrar</button>`;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = form.elements.t.value.trim();
    if (!value) return;
    localStorage.setItem('tamnora-relay-token', value);
    const params = new URLSearchParams(location.search);
    params.delete('t');
    location.href = location.pathname + (params.toString() ? `?${params}` : '');
    location.reload();
  });
  document.body.append(form);
}
