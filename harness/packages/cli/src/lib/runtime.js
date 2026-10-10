import { runAgent, resolveProviderRuntime, composeProviderSettings, resolveApiKey } from './core.js';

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
  stallWarnMs,
  signal,
  execute,
  tools = [],
  toolContext = {},
  onEvent,
}) {
  const { provider, config } = resolveProviderRuntime({ providerId, apiKey, baseUrl, customProviders });

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history,
    { role: 'user', content: input },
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
