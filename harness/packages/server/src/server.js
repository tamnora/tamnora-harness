import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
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
  buildMcpIndex,
  useLazyMcp,
  MCP_AUTO_THRESHOLD,
  mergeMcpServers,
  normMcpDir,
  readPackageVersion,
  scopeDirective,
  normalizeEffort,
  buildCapabilitiesBlock,
  inspectInstructions,
  instructionWarning,
} from './lib/core.js';
import { sendJson, sendError, readJson } from './lib/http.js';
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
import { createJobs } from './lib/jobs.js';
import { reportJobTurn } from './lib/jobReport.js';
import { createProcManager } from './lib/procs.js';
import { createChannelsManager } from './lib/channels/index.js';
import { createAgentTools } from './lib/agentTools.js';
import { createStaticHandler } from './static.js';
import { resolveAppName } from './lib/appName.js';
import { requireLogin, requireCsrf } from './auth.js';
import { registerAuth } from './routes/auth.js';
import { registerSessions } from './routes/sessions.js';
import { registerFolders } from './routes/folders.js';
import { registerFiles } from './routes/files.js';
import { registerInstructions } from './routes/instructions.js';
import { registerGit } from './routes/git.js';
import { registerModels } from './routes/models.js';
import { registerProviders } from './routes/providers.js';
import { registerMcp } from './routes/mcp.js';
import { registerSkills } from './routes/skills.js';
import { registerAgents } from './routes/agents.js';
import { registerMemory } from './routes/memory.js';
import { registerDbSchema } from './routes/dbSchema.js';
import { registerChannels } from './routes/channels.js';
import { registerProfile } from './routes/profile.js';
import { registerTts } from './routes/tts.js';
import { registerTranscribe } from './routes/transcribe.js';
import { registerImageGen } from './routes/imagegen.js';
import { registerUpdate } from './routes/update.js';
import { registerReload } from './routes/reload.js';
import { registerProcs } from './routes/procs.js';
import { registerStaticServer } from './routes/staticServer.js';
import { registerShell } from './routes/shell.js';
import { registerSystem } from './routes/system.js';
import { registerPreview } from './routes/preview.js';
import { registerChat } from './routes/chat.js';
import { registerJobs } from './routes/jobs.js';
import { registerEvents } from './routes/events.js';
import { registerState } from './routes/state.js';
import { registerSummary } from './routes/summary.js';
import { registerPresence } from './routes/presence.js';
import { registerSchedules } from './routes/schedules.js';
import { createScheduler, importLegacyReports } from './lib/scheduler.js';
import { createHookRegistry } from './lib/hooks.js';
import { createPluginRegistry } from './lib/plugins.js';

const VERSION = readPackageVersion();

const DEFAULT_PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const AUTH_OPEN = new Set(['/api/health', '/api/auth/login', '/api/auth/me']);

/**
 * El manifest es la identidad de la app instalada: su `name` es el del icono, y
 * servido como archivo fijo dos PCs dejan dos iconos con el mismo nombre en el
 * mismo telefono. Armado en runtime, cada una dice cual es (`appName` en
 * `app.json`, o el nombre de la PC). Se revalida siempre por ETag para que el
 * telefono tome el nombre nuevo.
 */
function createManifestHandler(templateFile, getApp) {
  let base = null;
  try {
    base = JSON.parse(readFileSync(templateFile, 'utf8'));
  } catch {
    return null;
  }
  return function serveManifest(req, res) {
    const { name, shortName } = resolveAppName(getApp());
    const body = Buffer.from(`${JSON.stringify({ ...base, name, short_name: shortName }, null, 2)}\n`, 'utf8');
    const etag = `W/"${createHash('sha1').update(body).digest('base64url').slice(0, 24)}"`;
    const headers = {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-cache',
      ETag: etag,
    };
    if (String(req.headers['if-none-match'] ?? '').trim() === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}

/**
 * Assets de una vista previa (`/api/preview/<id>/...`). Van exentos de login: el
 * documento vive en un origen opaco (sandbox) y no puede mandar la cookie, asi
 * que el id aleatorio —que vence a los 30 minutos— **es** la capacidad. No
 * incluye `/api/preview` ni `/api/preview/tunnel`, que siguen pidiendo sesion.
 */
const isPreviewAsset = (pathname) => /^\/api\/preview\/[A-Za-z0-9_-]{12}\//.test(pathname);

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
  const instructionsReport = await inspectInstructions(cwd, config.instructions, {
    warn: config.instructionsWarn,
  });
  const instructionsNotice = instructionWarning(instructionsReport);
  if (instructionsNotice) process.stderr.write(`⚠ ${instructionsNotice}\n`);
  const app = readApp();
  const authEnabled = Boolean(app.user && app.user.password);
  const store = new Store(dbPath ?? databasePath());
  const approvals = createApprovalBroker({ timeoutMs: config.approvalTimeoutMs });
  const questions = createQuestionBroker({ timeoutMs: config.questionTimeoutMs });
  const presence = createPresence();
  const runs = createRunManager({ store });
  const jobs = createJobs({ config, store });
  const procs = createProcManager({ allow: config.processes?.allow });
  const procsEnabled = config.processes?.enabled !== false;
  const autoApproved = new Set();
  const isAutoApprove = (sessionId) => autoApproved.has(sessionId);
  const setAutoApprove = (sessionId, value) => (value ? autoApproved.add(sessionId) : autoApproved.delete(sessionId));

  // MCP servers come from tamnora.json plus the ones saved from the console;
  // the store wins on id collisions. Un servidor de alcance `project` solo
  // aplica a la carpeta desde la que se instalo.
  const mergedMcpServers = (cwd = null) =>
    mergeMcpServers({ configServers: config.mcp, storeServers: store.listMcpServers(), cwd });

  // Registro global (servidores de alcance `global`) + registro por proyecto
  // (los de alcance `project` de esa carpeta). Los globales se conectan una
  // sola vez y se comparten entre sesiones.
  const globalRegistry = { promise: null, meta: null };
  const projectRegistries = new Map(); // cwd -> { promise, meta }

  const buildRegistry = async (servers) => {
    const registry = await buildMcpRegistry(servers);
    return { registry, meta: { total: registry.definitions.length, tools: registry.tools ?? [] } };
  };

  const globalServers = () => mergedMcpServers().filter((s) => s.scope !== 'project' && s.enabled !== false);
  const projectServers = (cwd) =>
    mergedMcpServers(cwd).filter((s) => s.scope === 'project' && s.enabled !== false);

  const getGlobalRegistry = async () => {
    if (!loadMcp) return null;
    const servers = globalServers();
    if (!servers.length) return null;
    if (!globalRegistry.promise) globalRegistry.promise = buildRegistry(servers);
    const { registry, meta } = await globalRegistry.promise;
    globalRegistry.meta = meta;
    return registry;
  };

  const getProjectRegistry = async (cwd) => {
    if (!loadMcp || !cwd) return null;
    const key = normMcpDir(cwd);
    const servers = projectServers(cwd);
    if (!servers.length) return null;
    if (!projectRegistries.has(key)) projectRegistries.set(key, { promise: buildRegistry(servers), meta: null });
    const entry = projectRegistries.get(key);
    const { registry, meta } = await entry.promise;
    entry.meta = meta;
    return registry;
  };

  /** Une el registro global con el del proyecto (si hay). */
  const composeMcp = (global, project) => {
    if (!project) return global;
    if (!global) return project;
    return {
      definitions: [...global.definitions, ...project.definitions],
      tools: [...(global.tools ?? []), ...(project.tools ?? [])],
      sessions: [...(global.sessions ?? []), ...(project.sessions ?? [])],
      errors: [...(global.errors ?? []), ...(project.errors ?? [])],
      handles: (name) => global.handles(name) || project.handles(name),
      call: async (name, args) =>
        global.handles(name) ? global.call(name, args) : project.call(name, args),
      close: () => {
        global.close?.();
        project.close?.();
      },
    };
  };

  const getMcp = async (cwd = null) => {
    if (!loadMcp) return null;
    const [global, project] = await Promise.all([getGlobalRegistry(), getProjectRegistry(cwd)]);
    return composeMcp(global, project);
  };

  const reloadMcp = async (cwd = null) => {
    // La promesa guarda `{ registry, meta }`: hay que desenrollar para
    // llegar a `close()` (si no, el proceso MCP queda vivo).
    const close = async (entry) => {
      const built = entry?.promise ? await entry.promise.catch(() => null) : null;
      const registry = built?.registry ?? built;
      try {
        registry?.close?.();
      } catch {
        // ignore MCP shutdown errors
      }
    };
    if (cwd) {
      const key = normMcpDir(cwd);
      const entry = projectRegistries.get(key);
      projectRegistries.delete(key);
      await close(entry);
      return;
    }
    await close(globalRegistry);
    globalRegistry.promise = null;
    globalRegistry.meta = null;
    for (const [key, entry] of projectRegistries) {
      projectRegistries.delete(key);
      await close(entry);
    }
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
  // Politica de permisos: lo guardado en la base pisa lo de `tamnora.json`,
  // asi el usuario puede ajustar la politica desde la consola.
  const effectivePermissions = () => ({
    ...(config.permissions ?? {}),
    ...(store.getSetting('permissions') ?? {}),
  });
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
  const mcpText = (dir = null) => {
    const projectMeta = dir ? projectRegistries.get(normMcpDir(dir))?.meta : null;
    const tools = [...(globalRegistry.meta?.tools ?? []), ...(projectMeta?.tools ?? [])];
    if (!tools.length) return '';
    if (!useLazyMcp(effectiveMcpMode(), tools.length, MCP_AUTO_THRESHOLD)) return '';
    return buildMcpIndex(tools);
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
    jobs,
    // Auto-turno del coordinador al terminar un trabajo en segundo plano.
    // Lazy: `reportJobTurn` recibe este mismo `ctx`.
    reportJobTurn: (info) => reportJobTurn(ctx, info),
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
    effectivePermissions,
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
      for (const value of [
        app.authSecret,
        app.user?.password,
        ctx.channels?.readConfig?.().token,
        ctx.channels?.readEmailConfig?.().password,
        ctx.channels?.readWhatsAppConfig?.().token,
      ]) {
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

  // Hooks locales (opt-in explicito: solo los patrones de `config.hooks[]` o
  // los guardados por proyecto). Observan el ciclo de vida.
  ctx.hookRegistry = createHookRegistry(ctx, config.hooks ?? []);
  ctx.hooks = await ctx.hookRegistry.get(cwd);

  // Plugins locales: tools propias del usuario (`config.plugins[]` o los
  // habilitados por proyecto). Se recargan sin reiniciar el server.
  ctx.pluginRegistry = createPluginRegistry(ctx, config.plugins ?? []);
  ctx.plugins = await ctx.pluginRegistry.get(cwd);
  ctx.pluginsEnabled = (dir) => ctx.pluginRegistry.enabled(dir);
  ctx.hooksEnabled = (dir) => ctx.hookRegistry.enabled(dir);
  ctx.getPlugins = (dir) => ctx.pluginRegistry.get(dir);
  ctx.getHooks = (dir) => ctx.hookRegistry.get(dir);
  ctx.reloadPlugins = (dir) => ctx.pluginRegistry.reload(dir);
  ctx.reloadHooks = (dir) => ctx.hookRegistry.reload(dir);
  ctx.dispatchHooks = async (dir, event) => (await ctx.getHooks(dir)).dispatch(event);
  if (ctx.plugins.count) {
    process.stderr.write(`tamnora: ${ctx.plugins.count} tool(s) de plugin cargadas desde config.plugins\n`);
  }

  ctx.systemPromptFor = createPromptBuilder({
    cwd,
    files: config.instructions,
    profileText: () => profilePrompt(resolveProfile(ctx.app)),
    skillsText: (dir) => skillsBlock(ctx, dir),
    agentsText: (dir) => agentsIndexPrompt(ctx, dir),
    mcpText: (dir) => ctx.mcpText(dir),
    scopeText: () => scopeDirective(ctx.effectiveStrictScope()),
    capabilityText: () => buildCapabilitiesBlock({ mode: ctx.effectiveMode(), plugins: ctx.pluginsEnabled(ctx.cwd) }),
    ruleFiles: config.rules ?? [],
    memory: config.memory?.enabled !== false,
    dbSchema: config.dbSchema?.enabled !== false,
  });
  ctx.systemPrompt = (await ctx.systemPromptFor(cwd)) || DEFAULT_SYSTEM_PROMPT;
  ctx.agentTools = createAgentTools(ctx);

  // Canales de mensajeria (Telegram via long polling) si hay token.
  const channels = createChannelsManager(ctx, {
    enabled: telegram,
    log: (message) => process.stderr.write(`${message}\n`),
  });
  channels.load();
  ctx.channels = channels;

  // Planificador de tareas (tick cada 30 s). Arranca cuando el server escucha.
  ctx.scheduler = createScheduler(ctx, { log: (message) => process.stderr.write(`${message}\n`) });

  // Las tareas que venian corriendo dentro de una sesion de largo plazo pasan su
  // historial a `schedule_runs` una sola vez (despues borra la marca).
  try {
    importLegacyReports(ctx, { log: (message) => process.stderr.write(`tamnora: ${message}\n`) });
  } catch (error) {
    process.stderr.write(`tamnora: no se pudo importar el historial de tareas: ${error?.message ?? error}\n`);
  }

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
      instructions: {
        bytes: instructionsReport.bytes,
        tokens: instructionsReport.tokens,
        level: instructionsReport.level,
        percent: instructionsReport.percent,
        files: instructionsReport.files.map((file) => file.path),
        warning: instructionsNotice,
      },
    });
  });

  registerAuth(route, ctx);
  registerSessions(route, ctx);
  registerFolders(route, ctx);
  registerFiles(route, ctx);
  registerInstructions(route, ctx);
  registerGit(route, ctx);
  registerModels(route, ctx);
  registerProviders(route, ctx);
  registerMcp(route, ctx);
  registerSkills(route, ctx);
  registerAgents(route, ctx);
  registerMemory(route, ctx);
  registerDbSchema(route, ctx);
  registerChannels(route, ctx);
  registerProfile(route, ctx);
  registerTts(route, ctx);
  registerTranscribe(route, ctx);
  registerImageGen(route, ctx);
  registerUpdate(route, ctx);
  registerReload(route, ctx);
  registerProcs(route, ctx);
  registerStaticServer(route, ctx);
  registerShell(route, ctx);
  registerSystem(route, ctx);
  const preview = registerPreview(route, ctx);
  registerChat(route, ctx);
  registerJobs(route, ctx);
  registerEvents(route, ctx);
  registerState(route, ctx);
  registerSummary(route, ctx);
  registerPresence(route, ctx);
  registerSchedules(route, ctx);

  route('GET', '/api/hooks', async ({ res, query }) => {
    const target = query.get('cwd') || cwd;
    const hooks = await ctx.getHooks(target);
    sendJson(res, 200, { hooks: hooks.list(), patterns: ctx.hookRegistry.patternsFor(target) });
  });

  route('POST', '/api/hooks/reload', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    const target = body?.cwd || cwd;
    const hooks = await ctx.reloadHooks(target);
    sendJson(res, 200, { hooks: hooks.list(), patterns: ctx.hookRegistry.patternsFor(target) });
  });

  route('GET', '/api/plugins', async ({ res, query }) => {
    const target = query.get('cwd') || cwd;
    const plugins = await ctx.getPlugins(target);
    sendJson(res, 200, { plugins: plugins.list(), patterns: ctx.pluginRegistry.patternsFor(target) });
  });

  route('POST', '/api/plugins/reload', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    const target = body?.cwd || cwd;
    const plugins = await ctx.reloadPlugins(target);
    sendJson(res, 200, { plugins: plugins.list(), patterns: ctx.pluginRegistry.patternsFor(target) });
  });

  function matchRoute(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    for (const r of routes) {
      if (r.method !== method) continue;
      // Un `*` final captura el resto del camino (`/api/preview/:id/*`), que es lo
      // que necesita servir archivos con subcarpetas sin un segmento por nivel.
      const star = r.segments.length > 0 && r.segments[r.segments.length - 1] === '*';
      const fixed = star ? r.segments.length - 1 : r.segments.length;
      if (star ? parts.length < fixed : parts.length !== fixed) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < fixed; i++) {
        const segment = r.segments[i];
        if (segment.startsWith(':')) params[segment.slice(1)] = decodeURIComponent(parts[i]);
        else if (segment !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (star) params.rest = parts.slice(fixed).map((part) => decodeURIComponent(part)).join('/');
      return { handler: r.handler, params };
    }
    return null;
  }

  const serveStatic = createStaticHandler(staticDir ?? DEFAULT_PUBLIC_DIR);
  // Con `--static` la consola la pone el usuario: su manifest se sirve tal cual.
  const serveManifest = staticDir ? null : createManifestHandler(path.join(DEFAULT_PUBLIC_DIR, 'manifest.webmanifest'), () => ctx.app);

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
      if (authEnabled && !AUTH_OPEN.has(url.pathname) && !isPreviewAsset(url.pathname)) {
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
    if (serveManifest && url.pathname === '/manifest.webmanifest') {
      serveManifest(req, res);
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
    // Los runs se cancelan pero **terminan en otro tick**: si se cierra la base
    // antes, el run que sigue vivo escribe sobre una base cerrada
    // ("database is not open"). Se espera a que todos terminen.
    const idle = runs.cancelAll();
    // Los jobs en segundo plano tienen su propio signal: se cortan aparte y su
    // cierre se espera con el mismo tope que los runs.
    jobs.stopAll();
    const jobsIdle = jobs.waitForIdle();
    ctx.scheduler?.stop();
    channels.stop();
    preview.close();
    procs.close();
    try {
      await reloadMcp();
    } catch {
      // ignore MCP shutdown errors
    }
    // Cortar las conexiones abiertas ANTES de esperar al server, y la base
    // DESPUES: un run abortado termina en otro tick y emite `aborted`.
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise((resolve) => server.close(() => resolve()));
    // Con tope: si un run no se desenrolla, el cierre no puede quedar colgado.
    await Promise.race([
      Promise.all([...idle, jobsIdle]),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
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
