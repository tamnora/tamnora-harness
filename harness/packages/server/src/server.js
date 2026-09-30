import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadConfig,
  loadInstructions,
  Store,
  databasePath,
  resolveProviderRuntime,
  resolveApiKey,
  composeProviderSettings,
  buildMcpRegistry,
} from './lib/core.js';
import { sendJson, sendError } from './lib/http.js';
import { createStaticHandler } from './static.js';
import { registerSessions } from './routes/sessions.js';
import { registerFolders } from './routes/folders.js';
import { registerModels } from './routes/models.js';
import { registerProviders } from './routes/providers.js';
import { registerMcp } from './routes/mcp.js';
import { registerChat } from './routes/chat.js';
import { registerEval } from './routes/eval.js';

const DEFAULT_PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const DEFAULT_SYSTEM_PROMPT =
  'Eres Tamnora, un asistente útil. Responde en el idioma del usuario y usa las herramientas cuando aporten valor.';

/**
 * Create the harness HTTP server (REST + SSE) bound to a project directory.
 * Does not start listening; call `listen()`.
 *
 * @param {object} [opts]
 * @param {string} [opts.cwd] - project dir (tamnora.json / AGENTS.md)
 * @param {string} [opts.host]
 * @param {number} [opts.port]
 * @param {string} [opts.staticDir] - override the console directory
 * @param {Function} [opts.resolveProvider] - injection point (tests)
 * @param {boolean} [opts.yes] - auto-approve tools with permission "ask"
 * @param {boolean} [opts.loadMcp] - connect configured MCP servers (default true)
 */
export async function createTamnoraServer({
  cwd = process.cwd(),
  host,
  port,
  staticDir,
  resolveProvider,
  yes = false,
  loadMcp = true,
} = {}) {
  const config = await loadConfig(cwd);
  const instructions = await loadInstructions(cwd, config.instructions);
  const store = new Store(databasePath(cwd));
  const systemPrompt = instructions?.trim() || DEFAULT_SYSTEM_PROMPT;

  let mcpPromise = null;
  const getMcp = async () => {
    if (!loadMcp || !(config.mcp?.length)) return null;
    if (!mcpPromise) mcpPromise = buildMcpRegistry(config.mcp);
    return mcpPromise;
  };

  const customProviderDefs = () =>
    store
      .listProviders()
      .filter((p) => p.custom)
      .map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, models: p.models }));

  const providerSettings = (id) =>
    composeProviderSettings({
      providerId: id,
      stored: store.getProvider(id) ?? {},
      config,
      customProviders: customProviderDefs(),
    });

  const effectiveProviderId = () => store.getSetting('activeProvider') || config.provider;
  const effectiveModel = () => store.getSetting('activeModel') || config.model;

  const ctx = {
    cwd,
    config,
    store,
    systemPrompt,
    yes,
    effectiveProviderId,
    effectiveModel,
    providerSettings,
    customProviderDefs,
    apiKeyFor: (id) => resolveApiKey(providerSettings(id).apiKey, process.env),
    resolveProvider: resolveProvider ?? ((settings) => resolveProviderRuntime(settings)),
    getMcp,
  };

  const routes = [];
  const route = (method, pattern, handler) =>
    routes.push({ method, segments: pattern.split('/').filter(Boolean), handler });

  route('GET', '/api/health', ({ res }) => {
    sendJson(res, 200, { ok: true, name: 'tamnora', cwd, version: '0.0.0' });
  });

  registerSessions(route, ctx);
  registerFolders(route, ctx);
  registerModels(route, ctx);
  registerProviders(route, ctx);
  registerMcp(route, ctx);
  registerChat(route, ctx);
  registerEval(route, ctx);

  function matchRoute(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    for (const r of routes) {
      if (r.method !== method || r.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < r.segments.length; i++) {
        const segment = r.segments[i];
        if (segment.startsWith(':')) params[segment.slice(1)] = decodeURIComponent(parts[i]);
        else if (segment !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return { handler: r.handler, params };
    }
    return null;
  }

  const serveStatic = createStaticHandler(staticDir ?? DEFAULT_PUBLIC_DIR);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      const matched = matchRoute(req.method, url.pathname);
      if (!matched) return sendError(res, 404, `Ruta no encontrada: ${req.method} ${url.pathname}`);
      try {
        await matched.handler({ req, res, params: matched.params, query: url.searchParams });
      } catch (error) {
        if (res.headersSent) {
          try {
            res.end();
          } catch {
            // already closed
          }
        } else {
          sendError(res, 500, error?.message ?? String(error));
        }
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('405');
      return;
    }
    try {
      await serveStatic(req, res, url.pathname);
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(error?.message ?? error));
    }
  });

  const listen = (options = {}) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(
        options.port ?? port ?? config.server?.port ?? 4317,
        options.host ?? host ?? config.server?.host ?? '127.0.0.1',
        () => {
          const address = server.address();
          resolve({
            host: address.address,
            port: address.port,
            url: `http://${address.address === '::' ? '127.0.0.1' : address.address}:${address.port}`,
          });
        }
      );
    });

  const close = async () => {
    try {
      const registry = mcpPromise ? await mcpPromise : null;
      registry?.close?.();
    } catch {
      // ignore MCP shutdown errors
    }
    try {
      store.close();
    } catch {
      // already closed
    }
    await new Promise((resolve) => server.close(() => resolve()));
  };

  return { server, config, store, ctx, listen, close, staticDir: staticDir ?? DEFAULT_PUBLIC_DIR };
}
