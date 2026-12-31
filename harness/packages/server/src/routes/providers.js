import {
  MODES,
  MODE_IDS,
  resolveMode,
  PROVIDER_META,
  testProviderConnection,
  readApp,
  writeApp,
  maskSecret,
  normalizeEffort,
} from '../lib/core.js';
import { resolveAppearance, sanitizeAppearance } from '../lib/appearance.js';
import { machineName, sanitizeAppName } from '../lib/appName.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** Topes de los trabajos en segundo plano que se editan desde Ajustes. */
const JOB_LIMIT_KEYS = [
  'maxActive',
  'maxActiveTotal',
  'maxPerTurn',
  'maxPerSession',
  'maxDurationMs',
  'maxTokensPerSession',
];

/** Merge built-in metadata with stored overrides into the provider view. */
export function providerList(ctx) {
  const stored = new Map(ctx.store.listProviders().map((p) => [p.id, p]));
  const items = [];

  for (const meta of PROVIDER_META) {
    const row = stored.get(meta.id);
    items.push({
      id: meta.id,
      label: row?.label || meta.label,
      baseUrl: row?.baseUrl || '',
      defaultBaseUrl: meta.defaultBaseUrl,
      requiresKey: row?.requiresKey ?? meta.requiresKey,
      reasoning: meta.reasoning ?? 'none',
      custom: false,
      builtin: true,
      stored: Boolean(row),
      hasKey: Boolean(row?.apiKey),
      apiKeyHint: maskSecret(row?.apiKey),
      models: row?.models ?? [],
      visibleModels: row?.visibleModels ?? [],
    });
  }

  for (const row of stored.values()) {
    if (row.custom) {
      items.push({
        id: row.id,
        label: row.label,
        baseUrl: row.baseUrl,
        defaultBaseUrl: '',
        requiresKey: row.requiresKey ?? true,
        reasoning: 'none',
        custom: true,
        builtin: false,
        stored: true,
        hasKey: Boolean(row.apiKey),
        apiKeyHint: maskSecret(row.apiKey),
        models: row.models,
        visibleModels: row.visibleModels ?? [],
      });
    }
  }

  return {
    providers: items,
    active: { provider: ctx.effectiveProviderId(), model: ctx.effectiveModel() },
  };
}

export function registerProviders(route, ctx) {
  route('GET', '/api/providers', ({ res }) => sendJson(res, 200, providerList(ctx)));

  route('GET', '/api/modes', ({ res }) => {
    sendJson(res, 200, {
      modes: MODE_IDS.map((id) => ({
        id,
        label: MODES[id].label,
        description: MODES[id].description,
      })),
    });
  });

  const settingsView = () => ({
    provider: ctx.effectiveProviderId(),
    model: ctx.effectiveModel(),
    mode: ctx.effectiveMode(),
    maxRounds: ctx.effectiveMaxRounds(),
    maxTokens: ctx.effectiveMaxTokens(),
    maxDurationMs: ctx.effectiveMaxDurationMs(),
    maxOutputTokens: ctx.effectiveMaxOutputTokens(),
    promptCaching: ctx.effectivePromptCaching(),
    effort: ctx.effectiveEffort(),
    defaultCwd: ctx.store.getSetting('defaultCwd') || '',
    strictScope: ctx.effectiveStrictScope(),
    mcpMode: ctx.effectiveMcpMode(),
    mcpPinned: ctx.effectiveMcpPinned(),
    permissions: ctx.effectivePermissions(),
    appearance: resolveAppearance(ctx.app),
    jobs: ctx.jobs ? { ...ctx.jobs.limits, report: ctx.jobs.reportMode?.() ?? 'auto' } : null,
    appName: sanitizeAppName(ctx.app?.appName),
    hostName: machineName(),
  });

  route('GET', '/api/settings', ({ res }) => {
    sendJson(res, 200, { settings: settingsView() });
  });

  route('PUT', '/api/settings', async ({ req, res }) => {
    const body = await readJson(req);
    if (body.provider !== undefined) ctx.store.setSetting('activeProvider', String(body.provider) || null);
    if (body.model !== undefined) ctx.store.setSetting('activeModel', String(body.model) || null);
    if (body.mode !== undefined) ctx.store.setSetting('activeMode', resolveMode(String(body.mode)).id);
    if (body.defaultCwd !== undefined) ctx.store.setSetting('defaultCwd', String(body.defaultCwd ?? '').trim() || null);
    if (body.strictScope !== undefined) ctx.store.setSetting('strictScope', Boolean(body.strictScope));
    if (body.effort !== undefined) {
      ctx.store.setSetting('activeEffort', normalizeEffort(body.effort) || null);
    }
    if (body.promptCaching !== undefined) ctx.store.setSetting('promptCaching', Boolean(body.promptCaching));
    if (body.mcpMode !== undefined) {
      const mode = String(body.mcpMode);
      ctx.store.setSetting('mcpMode', ['auto', 'eager', 'lazy'].includes(mode) ? mode : 'auto');
    }
    if (body.mcpPinned !== undefined) {
      const list = Array.isArray(body.mcpPinned)
        ? body.mcpPinned.map((v) => String(v).trim()).filter(Boolean)
        : String(body.mcpPinned).split(/[\s,]+/).map((v) => v.trim()).filter(Boolean);
      ctx.store.setSetting('mcpPinned', list);
    }
    if (body.jobs !== undefined) {
      // Topes de los trabajos en segundo plano (`docs/coordinador.md`): `0` = sin
      // tope. Se guardan como un objeto aparte para que `config.jobs` siga siendo
      // la base y lo de Ajustes la pise.
      const raw = body.jobs && typeof body.jobs === 'object' && !Array.isArray(body.jobs) ? body.jobs : {};
      const clean = {};
      for (const key of JOB_LIMIT_KEYS) {
        if (raw[key] === undefined) continue;
        const value = Number(raw[key]);
        clean[key] = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
      }
      if (Object.keys(clean).length) ctx.store.setSetting('jobLimits', clean);
      if (raw.report !== undefined) {
        ctx.store.setSetting('jobReport', String(raw.report) === 'manual' ? 'manual' : 'auto');
      }
    }
    for (const key of ['maxRounds', 'maxTokens', 'maxDurationMs', 'maxOutputTokens']) {
      if (body[key] === undefined) continue;
      const value = Number(body[key]);
      ctx.store.setSetting(key, Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
    }
    if (body.appearance !== undefined) {
      const app = readApp();
      app.appearance = sanitizeAppearance(body.appearance, resolveAppearance(app));
      writeApp(app);
      ctx.app = app;
    }
    if (body.appName !== undefined) {
      const app = readApp();
      app.appName = sanitizeAppName(body.appName);
      writeApp(app);
      ctx.app = app;
    }
    if (body.permissions !== undefined) {
      // Politica de permisos por tool: `allow` | `ask` | `deny`. Una clave con
      // comodin matchea el nombre de la tool (`mcp__*`). Lo guardado pisa lo de
      // `tamnora.json`.
      const raw = body.permissions;
      const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : [];
      const clean = {};
      for (const [key, value] of entries) {
        const name = String(key ?? '').trim();
        const policy = String(value ?? '').trim();
        if (!name) continue;
        // Una politica vacia ("default") saca la entrada: la tool vuelve al
        // default de `tamnora.json` o al del harness.
        if (policy === 'allow' || policy === 'ask' || policy === 'deny') clean[name] = policy;
        else if (policy && typeof value === 'object') clean[name] = value;
      }
      ctx.store.setSetting('permissions', clean);
    }
    sendJson(res, 200, { settings: settingsView() });
  });

  route('PUT', '/api/providers/:id', async ({ req, res, params }) => {
    const id = String(params.id);
    if (!ID_PATTERN.test(id)) return sendError(res, 400, 'Id de proveedor inválido.');

    const body = await readJson(req);
    const existing = ctx.store.getProvider(id) ?? {};
    const builtin = PROVIDER_META.find((p) => p.id === id);

    const record = {
      id,
      label: body.label ?? existing.label ?? builtin?.label ?? id,
      baseUrl: body.baseUrl ?? existing.baseUrl ?? '',
      apiKey: 'apiKey' in body ? String(body.apiKey ?? '') : existing.apiKey ?? '',
      models: Array.isArray(body.models)
        ? body.models.map((m) => String(m).trim()).filter(Boolean)
        : existing.models ?? [],
      visibleModels: Array.isArray(body.visibleModels)
        ? body.visibleModels.map((m) => String(m).trim()).filter(Boolean)
        : existing.visibleModels ?? [],
      requiresKey: body.requiresKey ?? existing.requiresKey ?? builtin?.requiresKey,
      custom: builtin ? Boolean(body.custom ?? existing.custom ?? false) : true,
      enabled: body.enabled ?? existing.enabled ?? true,
    };

    ctx.store.saveProvider(record);
    sendJson(res, 200, providerList(ctx));
  });

  route('DELETE', '/api/providers/:id', ({ res, params }) => {
    const id = String(params.id);
    if (!ctx.store.getProvider(id)) return sendError(res, 404, 'El proveedor no tiene configuración guardada.');
    ctx.store.deleteProvider(id);
    sendJson(res, 200, providerList(ctx));
  });

  route('POST', '/api/providers/:id/test', async ({ res, params }) => {
    const id = String(params.id);
    const settings = ctx.providerSettings(id);
    const apiKey = ctx.apiKeyFor(id);
    const result = await testProviderConnection({ ...settings, apiKey });
    sendJson(res, 200, { provider: id, ...result });
  });
}
