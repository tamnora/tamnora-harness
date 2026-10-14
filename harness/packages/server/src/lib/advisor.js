// Asesor tipo Jarvis: una capa de comentario sobre el run activo. Mira lo que
// el agente hizo (pedido, respuesta, herramientas y diffs), lo interpreta con
// una llamada corta al modelo y decide si vale la pena decir algo. NO lee la
// respuesta del agente: solo agrega alertas de codigo, explicaciones o consejos.
// Opcionalmente (options.summary) arranca el mensaje con un resumen breve: un
// SOLO texto continuo (resumen + alerta/consejo), como hablaria Jarvis.
//
// La salida es JSON estricto para poder decidir el silencio: si el modelo no
// tiene nada que aportar, no habla ni deja tarjeta.

import { summarizeToolCall, extractJson } from './core.js';

export const DEFAULT_ADVISOR = {
  enabled: false,
  code: true,
  explain: true,
  advice: true,
  summary: false,
  notes: '',
  maxWords: 40,
  provider: '',
  model: '',
};

const KINDS = new Set(['code', 'explain', 'advice', 'summary']);
const MAX_PROMPT_CHARS = 8000;
const MAX_DIFF_CHARS = 2500;

/** Config efectiva: lo guardado en app.json (la casa) sobre los defaults. */
export function resolveAdvisor(app) {
  const saved = app?.advisor && typeof app.advisor === 'object' ? app.advisor : {};
  const maxWords = Number(saved.maxWords);
  return {
    enabled: saved.enabled === true,
    code: saved.code !== false,
    explain: saved.explain !== false,
    advice: saved.advice !== false,
    summary: saved.summary === true,
    notes: typeof saved.notes === 'string' ? saved.notes.slice(0, 2000) : '',
    maxWords: Number.isFinite(maxWords)
      ? Math.min(Math.max(Math.round(maxWords), 10), 120)
      : DEFAULT_ADVISOR.maxWords,
    provider: typeof saved.provider === 'string' ? saved.provider.trim().slice(0, 60) : '',
    model: typeof saved.model === 'string' ? saved.model.trim().slice(0, 120) : '',
  };
}

/** Gate barato: sin herramientas ni una respuesta larga no hay nada que mirar. */
export function advisorShouldRun({ toolCalls = 0, answer = '' } = {}) {
  return Number(toolCalls) > 0 || String(answer ?? '').length > 200;
}

function parseArgs(call) {
  try {
    return JSON.parse(call?.function?.arguments ?? call?.arguments ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/** Tool-calls de los mensajes del turno como `nombre: resumen` (deduplicado, acotado). */
export function collectToolSummary(messages = [], limit = 40) {
  const out = [];
  const seen = new Set();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const call of message.tool_calls ?? []) {
      const name = call.function?.name ?? call.name ?? '';
      if (!name) continue;
      const line = `${name}: ${summarizeToolCall(name, parseArgs(call))}`;
      if (seen.has(line)) continue;
      seen.add(line);
      out.push(line);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Archivos tocados por write/edit con su diff, tal como lo devolvio la tool. */
export function collectChangedFiles(messages = []) {
  const calls = new Map();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const call of message.tool_calls ?? []) {
      const name = call.function?.name ?? call.name;
      if (name !== 'write' && name !== 'edit') continue;
      const id = call.id ?? call.tool_call_id;
      if (id) calls.set(id, { name, path: parseArgs(call).path ?? '' });
    }
  }
  const files = [];
  for (const message of messages) {
    if (message.role !== 'tool') continue;
    const call = calls.get(message.tool_call_id);
    if (!call) continue;
    const content = typeof message.content === 'string' ? message.content : '';
    files.push({ path: call.path || 'archivo', diff: content.slice(0, MAX_DIFF_CHARS) });
  }
  return files;
}

function focusLines(options) {
  const lines = [];
  if (options.code) lines.push('- alertar de un problema real en el codigo (bug, riesgo, secreto expuesto, inconsistencia)');
  if (options.explain) lines.push('- explicar un proceso o decision que quedo poco clara');
  if (options.advice) lines.push('- dar un consejo concreto y accionable');
  if (!lines.length) lines.push('- aportar algo util que el agente no haya dicho');
  return lines.join('\n');
}

/** System + user para la consulta al asesor (expuestos para test). */
export function buildAdvisorPrompt({ userInput = '', answer = '', toolSummary = [], changedFiles = [], options = {} } = {}) {
  const maxWords = options.maxWords ?? DEFAULT_ADVISOR.maxWords;
  const wantsAdvice = Boolean(options.code || options.explain || options.advice);
  const wantsSummary = options.summary === true;
  const system =
    'Sos el asesor personal del usuario dentro de Tamnora, al estilo de Jarvis.\n' +
    'Recibis lo que el agente hizo en el ultimo turno: el pedido del usuario, su respuesta\n' +
    'final, las herramientas que uso y los diffs de los archivos que toco.\n\n' +
    (wantsAdvice
      ? 'Tu trabajo NO es repetir la respuesta del agente: el usuario ya la esta viendo.\n' +
        'Solo aportas algo que el agente no dijo. Enfocate en:\n' +
        `${focusLines(options)}\n` +
        'Si no hay nada que valga la pena decir, pon "speak" en false.\n\n'
      : '') +
    (wantsSummary
      ? 'El usuario quiere UN SOLO mensaje continuo: arrancá con un resumen muy breve de\n' +
        'lo que se hizo (una o dos frases, que se pidio y que se hizo, sin copiar la respuesta)\n' +
        'y, si tenes un consejo o una alerta, continua con eso en el mismo texto.\n' +
        'Si no hay nada que alertar, limita el mensaje al resumen y usa "kind": "summary".\n\n'
      : '') +
    'Hablale al usuario en segunda persona, breve (' +
    `${maxWords} palabras como maximo), en espanol, sin markdown ni listas. Si no hay nada\n` +
    'que valga la pena decir, no hables.\n' +
    (options.notes ? `\nInstrucciones del usuario: ${options.notes}\n` : '') +
    `\nResponde SOLO con JSON: {"speak": true|false, "kind": "${
      wantsSummary ? 'code|explain|advice|summary' : 'code|explain|advice'
    }", "text": "..."}`;

  const parts = [`PEDIDO DEL USUARIO:\n${userInput || '(sin texto)'}`];
  parts.push(`RESPUESTA FINAL DEL AGENTE:\n${answer || '(sin respuesta)'}`);
  if (toolSummary.length) parts.push(`HERRAMIENTAS USADAS:\n${toolSummary.map((t) => `- ${t}`).join('\n')}`);
  if (changedFiles.length) {
    const files = changedFiles.map((f) => `### ${f.path}\n${f.diff}`).join('\n\n');
    parts.push(`ARCHIVOS MODIFICADOS (diffs):\n${files}`);
  }

  return { system, user: parts.join('\n\n').slice(0, MAX_PROMPT_CHARS) };
}

function truncateWords(text, maxWords) {
  const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}…`;
}

/**
 * Consulta unica al modelo (mismo patron que el juez de eval). Devuelve
 * `{ speak, kind, text }` o `null` si no se pudo interpretar. Nunca tira: un
 * asesor roto no debe romper el run.
 */
export async function consultAdvisor({
  provider,
  config,
  model,
  signal,
  userInput,
  answer,
  messages = [],
  options = {},
} = {}) {
  const todo = collectToolSummary(messages);
  const changedFiles = collectChangedFiles(messages);
  const { system, user } = buildAdvisorPrompt({ userInput, answer, toolSummary: todo, changedFiles, options });
  const maxWords = options.maxWords ?? DEFAULT_ADVISOR.maxWords;

  try {
    const result = await provider.streamChat(config, {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      tools: [],
      signal,
      onEvent: () => {},
    });
    const { value, error } = extractJson(result?.content ?? '');
    if (error || !value || typeof value !== 'object') return null;
    const kind = KINDS.has(value.kind) ? value.kind : 'advice';
    const text = truncateWords(value.text, maxWords);
    if (value.speak !== true || !text) return { speak: false, kind, text: '' };
    return { speak: true, kind, text };
  } catch {
    return null;
  }
}
