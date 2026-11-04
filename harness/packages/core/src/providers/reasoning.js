// Esfuerzo de razonamiento: un vocabulario comun que cada adaptador traduce al
// parametro de su proveedor. `''` significa "sin override" (default del modelo).

export const EFFORT_LEVELS = ['off', 'low', 'medium', 'high', 'max'];

export const EFFORT_LABELS = {
  off: 'Sin razonamiento',
  low: 'Bajo',
  medium: 'Medio',
  high: 'Alto',
  max: 'Máximo',
};

const ALIASES = {
  none: 'off',
  minimal: 'low',
  medium: 'medium',
  xhigh: 'max',
  ultra: 'max',
};

/** Normaliza lo que manda el usuario/proveedor al vocabulario comun. */
export function normalizeEffort(value) {
  if (value === null || value === undefined) return '';
  const raw = String(value).trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'default') return '';
  const level = ALIASES[raw] ?? raw;
  return EFFORT_LEVELS.includes(level) ? level : '';
}

/**
 * Agrega al body del request el parametro de esfuerzo que entiende el
 * proveedor. Los adaptadores que no lo soportan (`reasoning: 'none'`) no
 * reciben nada, asi un modelo sin razonamiento no rompe con un 400.
 */
export function applyReasoningEffort(body, effort, provider = {}) {
  const level = normalizeEffort(effort);
  if (!level) return body;
  const mode = provider?.reasoning ?? 'none';

  if (mode === 'think') {
    // Ollama: `think` acepta boolean o (en versiones nuevas) un nivel.
    body.think = level === 'off' ? false : level;
    return body;
  }

  if (mode === 'effort' || mode === 'openai' || mode === 'deepseek') {
    // OpenAI solo llega hasta high; DeepSeek y OpenRouter aceptan max.
    const effortValue = level === 'max' && mode === 'openai' ? 'high' : level === 'off' ? 'none' : level;
    body.reasoning_effort = effortValue;
    if (mode === 'deepseek') {
      body.thinking = { type: level === 'off' ? 'disabled' : 'enabled' };
    }
    return body;
  }

  return body;
}
