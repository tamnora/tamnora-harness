import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  loadConfig,
  Store,
  databasePath,
  homeDir,
  readApp,
  resolveProviderRuntime,
  resolveApiKey,
  composeProviderSettings,
  buildMcpRegistry,
} from './lib/core.js';
import { sendJson, sendError } from './lib/http.js';
import { createPromptBuilder, DEFAULT_SYSTEM_PROMPT } from './lib/prompt.js';
import { createApprovalBroker } from './lib/approvals.js';
import { createStaticHandler } from './static.js';
import { requireLogin, requireCsrf } from './auth.js';
import { registerAuth } from './routes/auth.js';
import { registerSessions } from './routes/sessions.js';
import { registerFolders } from './routes/folders.js';
import { registerFiles } from './routes/files.js';
import { registerModels } from './routes/models.js';
import { registerProviders } from './routes/providers.js';
import { registerMcp } from './routes/mcp.js';
import { registerChat } from './routes/chat.js';
import { registerEval } from './routes/eval.js';

const VERSION = readVersion();

function readVersion() {
  try {
    const pkg = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../../package.json', import.meta.url)), 'utf8')
    );
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const DEFAULT_PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const AUTH_OPEN = new Set(['/api/health', '/api/auth/login', '/api/auth/me']);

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
  dbPath,
} = {}) {
  const config = await loadConfig(cwd);
  const app = readApp();
  const authEnabled = Boolean(app.user && app.user.password);
  const store = new Store(dbPath ?? databasePath(cwd));
  const systemPromptFor = createPromptBuilder({ cwd, files: config.instructions });
  const systemPrompt = (await systemPromptFor(cwd)) || DEFAULT_SYSTEM_PROMPT;
  const approvals = createApprovalBroker({ timeoutMs: config.approvalTimeoutMs });
  const autoApproved = new Set();
  const isAutoApprove = (sessionId) => autoApproved.has(sessionId);
  const setAutoApprove = (sessionId, value) => (value ? autoApproved.add(sessionId) : autoApproved.delete(sessionId));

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
  const effectiveMode = () => store.getSetting('activeMode') || 'agent';

  const ctx = {
    cwd,
    config,
    app,
    authEnabled,
    store,
    systemPrompt,
    systemPromptFor,
    approvals,
    isAutoApprove,
    setAutoApprove,
    yes,
    effectiveProviderId,
    effectiveModel,
    effectiveMode,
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
    sendJson(res, 200, {
      ok: true,
      name: 'tamnora',
      cwd,
      home: os.homedir(),
      tamnoraHome: homeDir(),
      version: VERSION,
    });
  });

  registerAuth(route, ctx);
  registerSessions(route, ctx);
  registerFolders(route, ctx);
  registerFiles(route, ctx);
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
      if (authEnabled && !AUTH_OPEN.has(url.pathname)) {
        if (!requireLogin(app, req, res)) return;
        if (req.method !== 'GET' && req.method !== 'HEAD' && !requireCsrf(app, req, res)) return;
      }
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
        options.port ?? port ?? config.server?.port ?? 4517,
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
    approvals.cancelAll();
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
