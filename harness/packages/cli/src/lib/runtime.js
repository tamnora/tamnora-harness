import { runAgent, resolveProviderRuntime, composeProviderSettings, resolveApiKey, useLazyMcp, buildMcpIndex, MCP_AUTO_THRESHOLD } from './core.js';

const MCP_MODES = new Set(['auto', 'eager', 'lazy']);

/** Modo y tools fijadas de MCP (setting de la base, con fallback a tamnora.json). */
export function mcpSettings(store, config = {}) {
  const raw = String(store.getSetting('mcpMode') ?? config.mcpMode ?? 'auto');
  const mode = MCP_MODES.has(raw) ? raw : 'auto';
  const stored = store.getSetting('mcpPinned');
  const pinned = Array.isArray(stored)
    ? stored.map(String)
    : Array.isArray(config.mcpPinned)
      ? config.mcpPinned.map(String)
      : [];
  return { mode, pinned };
}

/** Bloque de indice de MCP para el prompt (vacio si el modo es completo). */
export function mcpIndexBlock(mcp, { mode = 'auto' } = {}) {
  const total = mcp?.definitions?.length ?? 0;
  if (!total || !useLazyMcp(mode, total, MCP_AUTO_THRESHOLD)) return '';
  return buildMcpIndex(mcp.tools ?? []);
}

/**
 * Resolve provider/model/apiKey/baseUrl for CLI commands, merging the active
 * settings and stored providers (SQLite) over `tamnora.json`.
 */
export function resolveCliProvider(store, config, { provider, model } = {}) {
  const providerId = provider || store.getSetting('activeProvider') || config.provider;
  const activeModel = model || store.getSetting('activeModel') || config.model;
  const customProviders = store
    .listProviders()
    .filter((p) => p.custom)
    .map((p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, models: p.models }));
  const settings = composeProviderSettings({
    providerId,
    stored: store.getProvider(providerId) ?? {},
    config,
    customProviders,
  });
  return {
    providerId,
    model: activeModel,
    baseUrl: settings.baseUrl,
    apiKey: resolveApiKey(settings.apiKey, process.env),
    customProviders,
    settings,
  };
}

/**
 * Build the system prompt from instruction files plus an optional extra block.
 */
export function buildSystemPrompt(instructions, extra) {
  const parts = [];
  if (instructions?.trim()) parts.push(instructions.trim());
  if (extra?.trim()) parts.push(extra.trim());
  return parts.join('\n\n') || 'Eres un asistente útil. Responde en el idioma del usuario.';
}

/**
 * Run a single agent turn over a history.
 * Returns the agent result plus only the newly produced messages (user + assistant/tool),
 * so callers can persist them without duplicating prior history.
 */
export async function runTurn({
  providerId,
  model,
  baseUrl,
  apiKey,
  customProviders = [],
  systemPrompt,
  history = [],
  input,
  maxRounds,
  maxTokens,
  maxDurationMs,
  maxOutputTokens,
  promptCaching,
  reasoningEffort,
  stallWarnMs,
  signal,
  execute,
  tools = [],
  toolContext = {},
  onEvent,
  channel = 'cli',
}) {
  const { provider, config } = resolveProviderRuntime({ providerId, apiKey, baseUrl, customProviders });

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history,
    { role: 'user', content: input, channel },
  ];

  const result = await runAgent({
    provider,
    config,
    model,
    messages,
    tools,
    execute,
    toolContext,
    maxRounds,
    maxTokens,
    maxDurationMs,
    maxOutputTokens,
    promptCaching,
    reasoningEffort,
    stallWarnMs,
    signal,
    onEvent,
  });

  const newMessages = result.messages.slice(1 + history.length);
  return { result, newMessages, providerId: provider.id };
}

/**
 * Streaming printer for the CLI. Suppressed when `json` is true so stdout
 * stays machine-readable.
 */
export function createPrinter({ json = false } = {}) {
  let wroteText = false;
  return {
    onEvent(event) {
      if (json) return;
      if (event.type === 'text') {
        process.stdout.write(event.delta);
        wroteText = true;
      } else if (event.type === 'stall') {
        process.stderr.write(`\n[aviso] ${event.seconds} s sin respuesta del modelo (proveedor caído o muy lento). Sigo esperando...\n`);
      } else if (event.type === 'tool_call') {
        process.stderr.write(`\n[tool] ${event.name} ${JSON.stringify(event.args)}\n`);
      } else if (event.type === 'tool_result') {
        process.stderr.write(`[tool] → ${String(event.result).slice(0, 300)}\n`);
      }
    },
    finish() {
      if (!json && wroteText) process.stdout.write('\n');
    },
  };
}
