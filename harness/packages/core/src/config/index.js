import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ATTEMPT_BACKOFF_MS, VERIFY_BACKOFF_MS } from '../agent/runObjective.js';
import { databaseFile } from './home.js';
import { DEFAULT_INSTRUCTION_WARN } from './instructions.js';

export const DEFAULT_CONFIG = {
  provider: 'openrouter',
  model: '',
  instructions: ['AGENTS.md'],
  instructionsWarn: DEFAULT_INSTRUCTION_WARN,
  maxRounds: 0,
  maxTokens: 0,
  maxDurationMs: 0,
  maxOutputTokens: 0,
  promptCaching: false,
  effort: '',
  skills: { mode: 'lazy' },
  compact: { enabled: true, threshold: 0.75, keepLast: 8 },
  rules: ['.tamnora/rules/*.md'],
  memory: { enabled: true },
  dbSchema: { enabled: true },
  hooks: [],
  plugins: [],
  tools: [],
  permissions: {},
  mcp: [],
  mcpMode: 'auto',
  mcpPinned: [],
  server: { host: '127.0.0.1', port: 4517 },
  processes: { enabled: true, allow: [] },
  preview: { provider: 'tailscale', tailscalePort: 8443, tailscalePorts: [8443, 10000] },
  telegram: { token: '', allowedChatIds: [] },
  agents: { maxRounds: 6 },
  // Trabajos en segundo plano (coordina mientras otros agentes trabajan). Los
  // topes son la baranda contra la multiplicacion de agentes: `0` = sin tope.
  jobs: {
    maxActive: 2,
    maxActiveTotal: 4,
    maxPerTurn: 3,
    maxPerSession: 20,
    maxDurationMs: 15 * 60 * 1000,
    maxTokensPerSession: 0,
    // Al terminar un trabajo: `auto` = el agente avisa solo en la conversacion;
    // `manual` = el resumen queda en el hilo y lo lee cuando le escribas.
    report: 'auto',
  },
  objective: { attemptBackoffMs: ATTEMPT_BACKOFF_MS, verifyBackoffMs: VERIFY_BACKOFF_MS },
};

/**
 * Absolute path to the SQLite database. Es **global** (casa de Tamnora) para
 * que proveedores y claves no se dupliquen entre proyectos. `TAMNORA_DB` lo
 * sobrescribe.
 */
export function databasePath() {
  return process.env.TAMNORA_DB || databaseFile();
}

/**
 * Load `tamnora.json` from `cwd` (if present) merged over defaults.
 * @param {string} [cwd]
 */
export async function loadConfig(cwd = process.cwd()) {
  const file = path.join(cwd, 'tamnora.json');
  let user = {};
  if (existsSync(file)) {
    try {
      user = JSON.parse(await readFile(file, 'utf8'));
    } catch (err) {
      throw new Error(`tamnora.json inválido: ${err.message}`);
    }
  }
  return { ...DEFAULT_CONFIG, ...user, cwd };
}

/**
 * Read instruction files (AGENTS.md by default) and concatenate them.
 * @param {string} cwd
 * @param {string[]} files
 */
export async function loadInstructions(cwd = process.cwd(), files = DEFAULT_CONFIG.instructions) {
  const parts = [];
  for (const relative of files) {
    const file = path.join(cwd, relative);
    if (existsSync(file)) {
      parts.push((await readFile(file, 'utf8')).trim());
    }
  }
  return parts.join('\n\n---\n\n');
}

/** Resolve the effective model string from config/env, honoring overrides. */
export function resolveModel(config, override) {
  return override || config.model || '';
}

export function resolveProvider(config, override) {
  return override || config.provider || 'openrouter';
}
