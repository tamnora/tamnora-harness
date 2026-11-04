import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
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
  buildMcpIndex,
  useLazyMcp,
  MCP_AUTO_THRESHOLD,
  readPackageVersion,
  scopeDirective,
  normalizeEffort,
} from './lib/core.js';
import { sendJson, sendError } from './lib/http.js';
import { requireTrustedHost, requireSameOrigin } from './lib/workspace.js';
import { applySecurityHeaders, cspMode } from './lib/securityHeaders.js';
import { createPromptBuilder, DEFAULT_SYSTEM_PROMPT } from './lib/prompt.js';
import { profilePrompt, resolveProfile } from './lib/profile.js';
import { skillsBlock } from './lib/skills.js';
import { agentsIndexPrompt } from './lib/agents.js';
import { createApprovalBroker } from './lib/approvals.js';
import { createQuestionBroker } from './lib/questions.js';
import { createPresence } from './lib/presence.js';
import { createRunManager } from './lib/runManager.js';
import { createProcManager } from './lib/procs.js';
import { createChannelsManager } from './lib/channels/index.js';
import { createAgentTools } from './lib/agentTools.js';
import { createStaticHandler } from './static.js';
import { requireLogin, requireCsrf } from './auth.js';
import { registerAuth } from './routes/auth.js';
import { registerSessions } from './routes/sessions.js';
import { registerFolders } from './routes/folders.js';
import { registerFiles } from './routes/files.js';
import { registerGit } from './routes/git.js';
import { registerModels } from './routes/models.js';
import { registerProviders } from './routes/providers.js';
import { registerMcp } from './routes/mcp.js';
import { registerSkills } from './routes/skills.js';
import { registerAgents } from './routes/agents.js';
import { registerMemory } from './routes/memory.js';
import { registerChannels } from './routes/channels.js';
import { registerProfile } from './routes/profile.js';
import { registerTts } from './routes/tts.js';
import { registerTranscribe } from './routes/transcribe.js';
import { registerUpdate } from './routes/update.js';
import { registerReload } from './routes/reload.js';
import { registerAdvisor } from './routes/advisor.js';
import { registerProcs } from './routes/procs.js';
import { registerShell } from './routes/shell.js';
import { registerPreview } from './routes/preview.js';
import { registerChat } from './routes/chat.js';
import { registerEvents } from './routes/events.js';
import { registerState } from './routes/state.js';
import { registerPresence } from './routes/presence.js';
import { registerEval } from './routes/eval.js';
import { registerSchedules } from './routes/schedules.js';
import { createScheduler } from './lib/scheduler.js';
import { createHookRunner } from './lib/hooks.js';
import { createPlugins } from './lib/plugins.js';

const VERSION = readPackageVersion();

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
  telegram = true,
  dbPath,
} = {}) {
  const config = await loadConfig(cwd);
  const app = readApp();
  const authEnabled = Boolean(app.user && app.user.password);
  const store = new Store(dbPath ?? databasePath(cwd));
  const approvals = createApprovalBroker({ timeoutMs: config.approvalTimeoutMs });
  const questions = createQuestionBroker({ timeoutMs: config.questionTimeoutMs });
  const presence = createPresence();
  const runs = createRunManager({ store });
  const procs = createProcManager({ allow: config.processes?.allow });
  const procsEnabled = config.processes?.enabled !== false;
  const autoApproved = new Set();
  const isAutoApprove = (sessionId) => autoApproved.has(sessionId);
  const setAutoApprove = (sessionId, value) => (value ? autoApproved.add(sessionId) : autoApproved.delete(sessionId));

  // MCP servers come from tamnora.json plus the ones saved from the console;
  // the store wins on id collisions.
  const mergedMcpServers = () => {
    const fromConfig = Array.isArray(config.mcp) ? config.mcp : [];
    const fromStore = store.listMcpServers().map((row) => ({
      id: row.id,
      name: row.name ?? row.id,
      type: row.transport ?? 'stdio',
      command: row.command ?? undefined,
      args: Array.isArray(row.config?.args) ? row.config.args : [],
      url: row.url ?? undefined,
      env: row.config?.env ?? undefined,
      inheritEnv: row.config?.inheritEnv === true,
      enabled: row.enabled !== false,
      source: 'store',
    }));
    const byId = new Map();
    for (const server of fromConfig) if (server?.id) byId.set(server.id, { ...server, source: 'config' });
    for (const server of fromStore) byId.set(server.id, server);
    return [...byId.values()];
  };

  let mcpPromise = null;
  let mcpMeta = null;
  const getMcp = async () => {
    if (!loadMcp) return null;
    const servers = mergedMcpServers().filter((s) => s.enabled !== false);
    if (!servers.length) return null;
    if (!mcpPromise) {
      mcpPromise = buildMcpRegistry(servers).then((registry) => {
        mcpMeta = { total: registry.definitions.length, index: buildMcpIndex(registry.tools ?? []) };
        return registry;
      });
    }
    return mcpPromise;
  };

  const reloadMcp = async () => {
    const registry = mcpPromise ? await mcpPromise.catch(() => null) : null;
    try {
      registry?.close?.();
    } catch {
      // ignore MCP shutdown errors
    }
    mcpPromise = null;
    mcpMeta = null;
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
  const settingNumber = (key, fallback) => {
    const value = store.getSetting(key);
    if (value === null || value === undefined || value === '') return fallback ?? 0;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback ?? 0;
  };
  const effectiveMaxRounds = () => settingNumber('maxRounds', config.maxRounds);
  const effectiveMaxTokens = () => settingNumber('maxTokens', config.maxTokens);
  const effectiveMaxDurationMs = () => settingNumber('maxDurationMs', config.maxDurationMs);
  const effectiveMaxOutputTokens = () => settingNumber('maxOutputTokens', config.maxOutputTokens);
  const effectiveStrictScope = () => store.getSetting('strictScope') === true;
  const effectiveEffort = () => normalizeEffort(store.getSetting('activeEffort') ?? config.effort);
  const effectivePromptCaching = () => {
    const stored = store.getSetting('promptCaching');
    if (stored === null || stored === undefined) return config.promptCaching === true;
    return stored === true;
  };
  const MCP_MODES = new Set(['auto', 'eager', 'lazy']);
  const effectiveMcpMode = () => {
    const value = String(store.getSetting('mcpMode') ?? config.mcpMode ?? 'auto');
    return MCP_MODES.has(value) ? value : 'auto';
  };
  const effectiveMcpPinned = () => {
    const stored = store.getSetting('mcpPinned');
    if (Array.isArray(stored)) return stored.map(String);
    return Array.isArray(config.mcpPinned) ? config.mcpPinned.map(String) : [];
  };
  // Indice de tools MCP (para carga diferida con `mcp_call`): solo si el modo
  // es diferido y el registro ya se conecto. Se rearma con cada `reloadMcp`.
  const mcpText = () => {
    if (!mcpMeta?.index) return '';
    const total = mcpMeta.total;
    if (!useLazyMcp(effectiveMcpMode(), total, MCP_AUTO_THRESHOLD)) return '';
    return mcpMeta.index;
  };

  const ctx = {
    cwd,
    config,
    app,
    authEnabled,
    store,
    approvals,
    questions,
    presence,
    runs,
    isAutoApprove,
    setAutoApprove,
    yes,
    effectiveProviderId,
    effectiveModel,
    effectiveMode,
    effectiveMaxRounds,
    effectiveMaxTokens,
    effectiveMaxDurationMs,
    effectiveMaxOutputTokens,
    effectiveStrictScope,
    effectiveEffort,
    effectivePromptCaching,
    effectiveMcpMode,
    effectiveMcpPinned,
    mcpText,
    providerSettings,
    customProviderDefs,
    apiKeyFor: (id) => resolveApiKey(providerSettings(id).apiKey, process.env),
    // Secretos conocidos (API keys guardadas, authSecret, token de Telegram):
    // la redaccion de tool results los tapa aunque no matcheen los patrones
    // genericos de tokens.
    secretExtra: () => {
      const values = [];
      for (const provider of store.listProviders()) {
        const key = String(provider.apiKey ?? '');
        if (key && !key.startsWith('env:')) values.push(key);
      }
      for (const value of [app.authSecret, app.user?.password, ctx.channels?.readConfig?.().token]) {
        if (value) values.push(String(value));
      }
      return values;
    },
    resolveProvider: resolveProvider ?? ((settings) => resolveProviderRuntime(settings)),
    getMcp,
    reloadMcp,
    mergedMcpServers,
    procs,
    procsEnabled,
    // Se completa en `listen()` con el puerto/host reales (util para reiniciar
    // el server tras una actualizacion).
    serverInfo: {
      port: port ?? config.server?.port ?? 4517,
      host: host ?? config.server?.host ?? '127.0.0.1',
      url: '',
    },
  };

  ctx.systemPromptFor = createPromptBuilder({
    cwd,
    files: config.instructions,
    profileText: () => profilePrompt(resolveProfile(ctx.app)),
    skillsText: () => skillsBlock(ctx),
    agentsText: () => agentsIndexPrompt(ctx),
    mcpText: () => ctx.mcpText(),
    scopeText: () => scopeDirective(ctx.effectiveStrictScope()),
    ruleFiles: config.rules ?? [],
    memory: config.memory?.enabled !== false,
  });
  ctx.systemPrompt = (await ctx.systemPromptFor(cwd)) || DEFAULT_SYSTEM_PROMPT;
  ctx.agentTools = createAgentTools(ctx);

  // Hooks locales (opt-in explicito: solo los patrones de `config.hooks[]`).
  // Observan el ciclo de vida.
  ctx.hooks = await createHookRunner(ctx, config.hooks ?? []);
  if (ctx.hooks.count) {
    process.stderr.write(`tamnora: ${ctx.hooks.count} hook(s) cargados desde config.hooks\n`);
  }

  // Plugins locales: tools propias del usuario (solo `config.plugins[]`).
  ctx.plugins = await createPlugins(ctx, config.plugins ?? []);
  if (ctx.plugins.count) {
    process.stderr.write(`tamnora: ${ctx.plugins.count} tool(s) de plugin cargadas desde config.plugins\n`);
  }

  // Canales de mensajeria (Telegram via long polling) si hay token.
  const channels = createChannelsManager(ctx, {
    enabled: telegram,
    log: (message) => process.stderr.write(`${message}\n`),
  });
  channels.load();
  ctx.channels = channels;

  // Planificador de tareas (tick cada 30 s). Arranca cuando el server escucha.
  ctx.scheduler = createScheduler(ctx, { log: (message) => process.stderr.write(`${message}\n`) });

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
      telegram: ctx.telegram,
    });
  });

  registerAuth(route, ctx);
  registerSessions(route, ctx);
  registerFolders(route, ctx);
  registerFiles(route, ctx);
  registerGit(route, ctx);
  registerModels(route, ctx);
  registerProviders(route, ctx);
  registerMcp(route, ctx);
  registerSkills(route, ctx);
  registerAgents(route, ctx);
  registerMemory(route, ctx);
  registerChannels(route, ctx);
  registerProfile(route, ctx);
  registerTts(route, ctx);
  registerTranscribe(route, ctx);
  registerAdvisor(route, ctx);
  registerUpdate(route, ctx);
  registerReload(route, ctx);
  registerProcs(route, ctx);
  registerShell(route, ctx);
  const preview = registerPreview(route, ctx);
  registerChat(route, ctx);
  registerEvents(route, ctx);
  registerState(route, ctx);
  registerPresence(route, ctx);
  registerEval(route, ctx);
  registerSchedules(route, ctx);

  route('GET', '/api/hooks', ({ res }) => {
    sendJson(res, 200, { hooks: ctx.hooks?.list?.() ?? [] });
  });

  route('GET', '/api/plugins', ({ res }) => {
    sendJson(res, 200, { plugins: ctx.plugins?.list?.() ?? [] });
  });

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

  // Los SSE (turno, stream de sesion, canal global) son conexiones que no
  // terminan solas: sin registrarlas, `server.close()` espera indefinidamente y
  // `tamnora server --stop` queda colgado.
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    const isApi = url.pathname.startsWith('/api/');
    applySecurityHeaders(res, { api: isApi, csp: cspMode(config) });

    if (isApi) {
      const matched = matchRoute(req.method, url.pathname);
      if (!matched) return sendError(res, 404, `Ruta no encontrada: ${req.method} ${url.pathname}`);
      // Guardas de request SIEMPRE activas (con o sin auth): DNS-rebinding y
      // CSRF drive-by. Una web ajena no puede leer ni mutar el server local.
      if (!requireTrustedHost(req, res, config.server?.allowedHosts)) return;
      if (req.method !== 'GET' && req.method !== 'HEAD' && !requireSameOrigin(req, res)) return;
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

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  const listen = (options = {}) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(
        options.port ?? port ?? config.server?.port ?? 4517,
        options.host ?? host ?? config.server?.host ?? '127.0.0.1',
        () => {
          const address = server.address();
          const info = {
            host: address.address,
            port: address.port,
            url: `http://${address.address === '::' ? '127.0.0.1' : address.address}:${address.port}`,
          };
          ctx.serverInfo = info;
          ctx.scheduler?.start();
          resolve(info);
        }
      );
    });

  const close = async () => {
    approvals.cancelAll();
    questions.cancelAll();
    runs.cancelAll();
    ctx.scheduler?.stop();
    channels.stop();
    preview.close();
    procs.close();
    try {
      const registry = mcpPromise ? await mcpPromise : null;
      registry?.close?.();
    } catch {
      // ignore MCP shutdown errors
    }
    // Cortar las conexiones abiertas ANTES de esperar al server, y la base
    // DESPUES: un run abortado termina en otro tick y emite `aborted`.
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise((resolve) => server.close(() => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      store.close();
    } catch {
      // already closed
    }
  };

  // Apagado ordenado pedido desde una ruta (actualizacion con un click): cierra
  // el server y termina el proceso para que npm pueda reemplazar los archivos.
  ctx.shutdown = async () => {
    try {
      await close();
    } catch {
      /* ya cerrado */
    }
    process.exit(0);
  };

  return { server, config, store, ctx, listen, close, staticDir: staticDir ?? DEFAULT_PUBLIC_DIR };
}
