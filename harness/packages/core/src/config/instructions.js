import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { estimateTextTokens } from '../agent/context.js';

/**
 * Aviso de tamano de las instrucciones del proyecto.
 *
 * No recorta nada: mide y avisa. El problema de los presupuestos silenciosos
 * (como el de 64 KiB de algunos runtimes) no es que existan, sino que el agente
 * siga trabajando con la mitad del archivo sin que nadie lo sepa.
 */
export const DEFAULT_INSTRUCTION_WARN = {
  tokens: 8000,
  hardTokens: 16000,
  contextPercent: 10,
};

function positive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function normalizeInstructionWarn(value = {}) {
  const tokens = positive(value.tokens, DEFAULT_INSTRUCTION_WARN.tokens);
  const hardTokens = Math.max(tokens, positive(value.hardTokens, DEFAULT_INSTRUCTION_WARN.hardTokens));
  const contextPercent = Math.min(100, positive(value.contextPercent, DEFAULT_INSTRUCTION_WARN.contextPercent));
  return { tokens, hardTokens, contextPercent };
}

/**
 * Nivel del aviso: `ok`, `warn` o `strong`.
 *
 * Mira dos cosas a la vez: un umbral absoluto de tokens y el porcentaje de la
 * ventana del modelo (cuando se conoce). Un `AGENTS.md` de 20k tokens es enorme
 * para un modelo de 32k y anecdótico para uno de 1M; las dos señales evitan
 * falsos positivos y falsos "esta todo bien".
 */
export function instructionLevel({ tokens = 0 } = {}, { contextTokens = 0, warn } = {}) {
  const limits = normalizeInstructionWarn(warn);
  const ratio = contextTokens > 0 ? tokens / contextTokens : 0;
  if (tokens >= limits.hardTokens || ratio >= (limits.contextPercent * 2) / 100) return 'strong';
  if (tokens >= limits.tokens || ratio >= limits.contextPercent / 100) return 'warn';
  return 'ok';
}

/**
 * Lee las instrucciones configuradas y devuelve el reporte (sin concatenarlas).
 *
 * `files` puede ser `['AGENTS.md']` o cualquier lista de `config.instructions`.
 * Los que no existen se informan en `missing`, no rompen.
 */
export async function inspectInstructions(cwd, files = ['AGENTS.md'], { contextTokens = 0, warn } = {}) {
  const limits = normalizeInstructionWarn(warn);
  const entries = [];
  const missing = [];
  for (const relative of files ?? []) {
    const file = path.join(cwd, relative);
    if (!existsSync(file)) {
      missing.push(relative);
      continue;
    }
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch {
      missing.push(relative);
      continue;
    }
    entries.push({
      path: relative,
      bytes: Buffer.byteLength(text, 'utf8'),
      chars: text.length,
      tokens: estimateTextTokens(text),
    });
  }
  const bytes = entries.reduce((sum, file) => sum + file.bytes, 0);
  const chars = entries.reduce((sum, file) => sum + file.chars, 0);
  const tokens = entries.reduce((sum, file) => sum + file.tokens, 0);
  const level = instructionLevel({ tokens }, { contextTokens, warn: limits });
  return {
    files: entries,
    missing,
    bytes,
    chars,
    tokens,
    level,
    contextTokens: contextTokens || 0,
    percent: contextTokens > 0 ? Math.round((tokens / contextTokens) * 1000) / 10 : null,
    limits,
  };
}

/** Texto del aviso (o `null` si esta todo bien). */
export function instructionWarning(report) {
  if (!report || report.level === 'ok' || !report.files?.length) return null;
  const names = report.files.map((file) => file.path).join(', ');
  const kb = report.bytes >= 10240 ? Math.round(report.bytes / 1024) : Math.round((report.bytes / 1024) * 10) / 10;
  const percent = report.percent ? `, ${report.percent}% de la ventana` : '';
  const suggestion =
    report.level === 'strong'
      ? 'Partí el archivo: dejá un índice corto y mové el detalle a docs/ o a reglas por path.'
      : 'Revisá si todo se necesita en cada turno: las skills y las reglas por path se cargan solo cuando hacen falta.';
  return `Instrucciones (${names}): ${kb} KB, ~${report.tokens} tokens${percent}. ${suggestion}`;
}
