// Navegador headless sin dependencias: usa el Chrome/Edge/Chromium del sistema y
// lo maneja por el protocolo DevTools (CDP) sobre el WebSocket global de Node
// 22+ (el mismo recurso que usa el cliente de TTS de Edge). Permite sacar una
// captura de una pagina y leer los errores de consola, que es lo que un
// `fetch_url` (GET crudo, sin JS) no puede hacer.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isBlockedHost, normalizeHost } from '../net/hosts.js';

const LAUNCH_TIMEOUT_MS = 15000;
// Tope para cada pedido a DevTools: si el navegador se cuelga a mitad de camino,
// la promesa rechaza en vez de dejar al test (o al server) esperando para siempre.
const CDP_TIMEOUT_MS = 30000;

function winPaths() {
  const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const out = [];
  for (const root of roots) {
    out.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    out.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  }
  return out;
}

function androidPaths() {
  // Termux (Android) instala chromium en $PREFIX/bin (`pkg install x11-repo chromium`).
  // Rutas POSIX fijas: no van por `path.join`, que en Windows las vuelve `\\`.
  const prefix = String(process.env.PREFIX || '/data/data/com.termux/files/usr').replace(/\/+$/, '');
  return [`${prefix}/bin/chromium`, `${prefix}/bin/chromium-browser`];
}

const CANDIDATES = {
  win32: winPaths(),
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/snap/bin/chromium',
  ],
  android: androidPaths(),
};

/** Candidatos a binario del navegador para una plataforma (Android = Termux). */
export function browserCandidates(platform = process.platform) {
  return CANDIDATES[platform] ?? [];
}

/** Ruta al navegador headless, o null. `TAMNORA_BROWSER` la forca. */
export function findBrowserPath() {
  const override = process.env.TAMNORA_BROWSER;
  if (override && existsSync(override)) return override;
  for (const candidate of browserCandidates()) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertAllowedUrl(raw, allowPrivate = false) {
  let parsed;
  try {
    parsed = new URL(String(raw));
  } catch {
    throw new Error(`URL inválida: ${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Solo se admite http(s): ${raw}`);
  }
  // `allowPrivate` es para abrir nuestro **propio** server local (el smoke test
  // de la consola). Las tools no lo usan: ahi la guarda anti-SSRF es total.
  if (!allowPrivate && isBlockedHost(parsed.hostname)) {
    throw new Error(`host bloqueado (${normalizeHost(parsed.hostname)}).`);
  }
}

function isBlockedNavigation(raw, allowPrivate = false) {
  try {
    const parsed = new URL(String(raw));
    if (!parsed.hostname) return parsed.protocol === 'file:';
    return !allowPrivate && isBlockedHost(parsed.hostname);
  } catch {
    return false;
  }
}

function launchBrowser(bin) {
  return new Promise((resolve, reject) => {
    const profile = mkdtempSync(path.join(tmpdir(), 'tamnora-browser-'));
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      // En Android (Termux) no hay sandbox de Chrome ni /dev/shm util.
      ...(process.platform === 'android' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      'about:blank',
    ];
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new Error(`no se pudo ejecutar el navegador: ${error.message}`));
      return;
    }

    let settled = false;
    let stderr = '';
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error('el navegador no arrancó (timeout de DevTools)'))),
      LAUNCH_TIMEOUT_MS
    );

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (match) finish(() => resolve({ child, wsUrl: match[1], profile }));
    });
    child.on('error', (error) => finish(() => reject(new Error(`no se pudo ejecutar el navegador: ${error.message}`))));
    child.on('exit', () => finish(() => reject(new Error('el navegador se cerró antes de estar listo'))));
  });
}

export class CdpConnection {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Set();
    ws.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      } catch {
        return;
      }
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message || 'error de CDP'));
        else resolve(message.result ?? {});
      } else {
        for (const listener of this.listeners) listener(message);
      }
    });
  }

  open() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout conectando al navegador')), 10000);
      this.ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      this.ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('no se pudo conectar al navegador'));
      }, { once: true });
    });
  }

  send(method, params = {}, sessionId, timeoutMs = CDP_TIMEOUT_MS) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`el navegador no respondió a ${method} (timeout de ${timeoutMs} ms)`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* nada */
    }
  }
}

function describeArg(arg) {
  if (!arg) return '';
  if ('value' in arg) {
    return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  }
  if (arg.description) return arg.description;
  if (arg.preview?.properties?.length) {
    return arg.preview.properties.map((p) => `${p.name}: ${p.value}`).join(', ');
  }
  return String(arg.type ?? '');
}

async function openPage(wsUrl, url, { timeoutMs = 20000, collectMessages = true, allowPrivate = false } = {}) {
  const cdp = new CdpConnection(new WebSocket(wsUrl));
  await cdp.open();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });

  const messages = [];
  const push = (level, text) => {
    const value = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (value) messages.push({ level, text: value });
  };
  if (collectMessages) {
    cdp.on((message) => {
      if (message.sessionId && message.sessionId !== sessionId) return;
      if (message.method === 'Runtime.consoleAPICalled') {
        const level = message.params.type === 'warning' ? 'warning' : message.params.type;
        push(level, (message.params.args ?? []).map(describeArg).join(' '));
      } else if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails ?? {};
        push('error', details.exception?.description || details.text || 'excepción');
      } else if (message.method === 'Log.entryAdded') {
        const entry = message.params.entry ?? {};
        if (entry.level === 'error' || entry.level === 'warning') push(entry.level, entry.text);
      }
    });
  }

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId).catch(() => {});

  const loaded = new Promise((resolve) => {
    const off = cdp.on((message) => {
      if (message.method === 'Page.loadEventFired' && message.sessionId === sessionId) {
        off();
        resolve();
      }
    });
  });
  let blockedUrl = '';
  const offNav = cdp.on((message) => {
    if (message.method !== 'Page.frameNavigated' || message.sessionId !== sessionId) return;
    const frame = message.params?.frame;
    if (!frame || frame.parentId || !frame.url || frame.url === 'about:blank') return;
    if (isBlockedNavigation(frame.url, allowPrivate)) blockedUrl = frame.url;
  });
  try {
    await cdp.send('Page.navigate', { url }, sessionId);
    await Promise.race([loaded, delay(timeoutMs)]);
  } finally {
    offNav();
  }
  if (!blockedUrl) {
    try {
      const { result } = await cdp.send(
        'Runtime.evaluate',
        { expression: 'location.href', returnByValue: true },
        sessionId
      );
      const finalUrl = String(result?.value ?? '');
      if (finalUrl && isBlockedNavigation(finalUrl, allowPrivate)) blockedUrl = finalUrl;
    } catch {
      /* sin runtime disponible: nos quedamos con los eventos de navegacion */
    }
  }
  if (blockedUrl) {
    throw new Error(`host bloqueado (${normalizeHost(new URL(blockedUrl).hostname)}).`);
  }

  return { cdp, sessionId, targetId, messages };
}

/** Cierra el navegador y sus hijos. En Windows `child.kill` no mata el arbol. */
function killBrowser(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      /* nada */
    }
  } else {
    try {
      child.kill('SIGKILL');
    } catch {
      /* nada */
    }
  }
}

async function withBrowser(url, options, run) {
  assertAllowedUrl(url, options.allowPrivate === true);
  const bin = findBrowserPath();
  if (!bin) {
    throw new Error('no encontré Chrome/Edge/Chromium; definí TAMNORA_BROWSER con la ruta al ejecutable');
  }
  const { child, wsUrl, profile } = await launchBrowser(bin);
  try {
    const page = await openPage(wsUrl, url, options);
    try {
      return await run(page);
    } finally {
      page.cdp.close();
    }
  } finally {
    killBrowser(child);
    // Chrome tarda en soltar el profile: darle un respiro y no fallar si queda.
    await delay(200);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* profile bloqueado: queda en temp, no es fatal */
    }
  }
}

/**
 * Captura PNG de una URL. Devuelve `{ buffer, width, height, consoleErrors }`.
 */
export async function captureScreenshot(url, { fullPage = false, width = 1280, height = 720, waitMs = 800, timeoutMs, allowPrivate = false, preScript = '', colorScheme = '' } = {}) {
  return withBrowser(url, { timeoutMs, collectMessages: true, allowPrivate }, async ({ cdp, sessionId, messages }) => {
    await cdp
      .send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId)
      .catch(() => {});
    // Para paginas que se tematizan con `prefers-color-scheme` (el sitio, no la
    // consola): emula el esquema del sistema.
    if (colorScheme) {
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: colorScheme }] }, sessionId).catch(() => {});
    }
    let preScriptResult = null;
    if (preScript) {
      // Sin `.catch`: si el preScript no se puede evaluar (el navegador dejo de
      // contestar y vencio el tope de CDP, o el contexto se perdio) el error
      // tiene que verse. Tragarlo dejaba `preScriptResult: null` y el test
      // fallaba con "el script no devolvio resultado", escondiendo la causa.
      const evaluado = await cdp.send(
        'Runtime.evaluate',
        { expression: preScript, returnByValue: true, awaitPromise: true },
        sessionId
      );
      preScriptResult = evaluado?.result?.value ?? evaluado?.value ?? null;
    }
    if (waitMs > 0) await delay(waitMs);
    const shot = await cdp.send(
      'Page.captureScreenshot',
      { format: 'png', captureBeyondViewport: Boolean(fullPage) },
      sessionId
    );
    const errors = messages.filter((m) => m.level === 'error');
    return { buffer: Buffer.from(shot.data, 'base64'), width, height, consoleErrors: errors, preScriptResult };
  });
}

/**
 * Abre una URL y devuelve los mensajes de consola. `{ messages, errors }`.
 */
export async function readConsole(url, { waitMs = 1500, timeoutMs, allowPrivate = false } = {}) {
  return withBrowser(url, { timeoutMs, collectMessages: true, allowPrivate }, async ({ messages }) => {
    if (waitMs > 0) await delay(waitMs);
    const errors = messages.filter((m) => m.level === 'error');
    return { messages, errors };
  });
}

// Antes de imprimir: fuentes listas e imagenes cargadas. Si no, el PDF sale con
// los huecos de las imagenes que todavia estaban bajando.
const PRINT_READY = `(async () => {
  await (document.fonts?.ready ?? Promise.resolve());
  const pending = [...(document.images ?? [])].filter((img) => !img.complete);
  if (pending.length) {
    await Promise.race([
      Promise.all(pending.map((img) => new Promise((done) => {
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      }))),
      new Promise((done) => setTimeout(done, 4000)),
    ]);
  }
  return true;
})()`;

/**
 * PDF (A4) de un documento HTML, con el Chrome/Edge headless del sistema. El
 * HTML se sirve en un http efimero de loopback —el navegador solo acepta
 * http(s)— y se imprime con `Page.printToPDF`. `cookie` (opcional, la de la
 * request que pidio el PDF) se carga para el origen del `<base href>`: las
 * imagenes y los assets del documento siguen resolviendo con login activo.
 */
export async function printPdfFromHtml(html, { cookie = '', timeoutMs } = {}) {
  const doc = String(html ?? '');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(doc);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}/documento.html`;
    return await withBrowser(url, { timeoutMs, collectMessages: false, allowPrivate: true }, async ({ cdp, sessionId }) => {
      const base = /<base\s+href="([^"]+)"/i.exec(doc)?.[1];
      if (cookie && base) {
        await cdp.send('Network.enable', {}, sessionId).catch(() => {});
        for (const pair of String(cookie).split(';')) {
          const at = pair.indexOf('=');
          if (at < 1) continue;
          await cdp
            .send('Network.setCookie', { name: pair.slice(0, at).trim(), value: pair.slice(at + 1).trim(), url: base }, sessionId)
            .catch(() => {});
        }
      }
      await cdp
        .send('Runtime.evaluate', { expression: PRINT_READY, returnByValue: true, awaitPromise: true }, sessionId)
        .catch(() => {});
      const { data } = await cdp.send(
        'Page.printToPDF',
        // `Page.printToPDF` no tiene `format`: el A4 va en pulgadas (210x297mm).
        // El margen lo pone el CSS del documento (`@page { margin: 14mm }`), asi
        // que no se pasan margenes propios; el fondo se imprime igual.
        { paperWidth: 8.2677, paperHeight: 11.6929, printBackground: true, preferCSSPageSize: false },
        sessionId
      );
      return Buffer.from(data, 'base64');
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
