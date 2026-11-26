// Objetivo con criterio de aceptacion verificable: normalizar la declaracion,
// evaluar cada criterio contra el resultado de ejecutarlo y armar el informe que
// lee el modelo (y el usuario). Todo puro: sin procesos, sin red y sin store.

export const DEFAULT_MAX_ATTEMPTS = 2;
export const DEFAULT_CRITERION_TIMEOUT_MS = 120_000;

const MAX_ATTEMPTS = 10;
const MAX_TEXT = 300;
const MAX_DETAIL = 500;

const clean = (value, max = MAX_TEXT) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/** Id estable y apto para claves: sin espacios, sin acentos, sin simbolos raros. */
function slugId(value, fallback) {
  const slug = String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || fallback;
}

function normalizeExpect(raw, kind) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const expect = {};
  if (Number.isInteger(source.exitCode)) expect.exitCode = source.exitCode;
  if (Number.isInteger(source.status)) expect.status = source.status;
  const stdout = typeof source.stdout === 'string' ? source.stdout : '';
  if (stdout) expect.stdout = stdout;
  if (!Object.keys(expect).length) {
    if (kind === 'url') expect.status = 200;
    else expect.exitCode = 0;
  }
  return expect;
}

/**
 * Un criterio es `run` (comando) o `url` (GET). Ambos a la vez es ambiguo: se
 * descarta, para que nadie crea que se verifican las dos cosas cuando se corre una.
 */
export function normalizeCriterion(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const run = typeof raw.run === 'string' ? raw.run.trim() : '';
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!run && !url) return null;
  if (run && url) return null;
  const kind = run ? 'run' : 'url';
  if (kind === 'url' && !/^https?:\/\//i.test(url)) return null;
  const timeout = Number(raw.timeoutMs);
  return {
    id: slugId(raw.id, `c${index + 1}`),
    label: clean(raw.label) || clean(run) || clean(url),
    kind,
    run: kind === 'run' ? run : '',
    url: kind === 'url' ? url : '',
    expect: normalizeExpect(raw.expect, kind),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? clamp(timeout, 1000, 600_000) : DEFAULT_CRITERION_TIMEOUT_MS,
  };
}

/** Sin objetivo con al menos un criterio valido no hay bucle: devuelve null. */
export function normalizeObjective(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const goal = clean(raw.goal, 1000);
  if (!goal) return null;
  const list = Array.isArray(raw.criteria) ? raw.criteria : [];
  const criteria = [];
  const ids = new Set();
  for (const item of list) {
    const criterion = normalizeCriterion(item, criteria.length);
    if (!criterion) continue;
    let id = criterion.id;
    for (let n = 2; ids.has(id); n++) id = `${criterion.id}-${n}`;
    criterion.id = id;
    ids.add(id);
    criteria.push(criterion);
  }
  if (!criteria.length) return null;
  const attempts = Number(raw.maxAttempts);
  const tokens = Number(raw.maxTokens);
  const duration = Number(raw.maxDurationMs);
  return {
    goal,
    criteria,
    maxAttempts: Number.isInteger(attempts) && attempts > 0 ? Math.min(attempts, MAX_ATTEMPTS) : DEFAULT_MAX_ATTEMPTS,
    // Presupuesto del objetivo (no del turno): en 0 no hay tope.
    maxTokens: Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0,
    maxDurationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0,
  };
}

const observed = (criterion, result) =>
  criterion.kind === 'url' ? `status ${result.status ?? 'sin respuesta'}` : `exit ${result.exitCode ?? 'desconocido'}`;

/**
 * Evalua un criterio contra el resultado crudo de ejecutarlo. Todas las
 * expectativas declaradas deben cumplirse (AND).
 * @param {object} criterion - salida de normalizeCriterion
 * @param {{exitCode?:number,status?:number,stdout?:string,stderr?:string,error?:string}} result
 * @returns {{id:string,label:string,kind:string,ok:boolean,detail:string}}
 */
export function evaluateCriterion(criterion, result = {}) {
  if (!criterion || typeof criterion !== 'object') {
    return { id: '', label: '', kind: 'run', ok: false, detail: 'criterio invalido' };
  }
  const base = { id: criterion.id, label: criterion.label, kind: criterion.kind };
  if (result?.error) {
    return { ...base, ok: false, detail: clean(`error: ${result.error}`, MAX_DETAIL) };
  }
  const failed = [];
  const { expect = {} } = criterion;
  if ('exitCode' in expect && result.exitCode !== expect.exitCode) {
    failed.push(`exit ${result.exitCode ?? 'desconocido'} (esperaba ${expect.exitCode})`);
  }
  if ('status' in expect && result.status !== expect.status) {
    failed.push(`status ${result.status ?? 'sin respuesta'} (esperaba ${expect.status})`);
  }
  if ('stdout' in expect && !String(result.stdout ?? '').includes(expect.stdout)) {
    failed.push(`la salida no contiene «${clean(expect.stdout, 80)}»`);
  }
  if (failed.length) return { ...base, ok: false, detail: clean(failed.join(' · '), MAX_DETAIL) };
  return { ...base, ok: true, detail: observed(criterion, result) };
}

export const allPassed = (results = []) => results.length > 0 && results.every((r) => r?.ok);
export const failingResults = (results = []) => results.filter((r) => !r?.ok);

/**
 * Huella de un intento: qué criterios fallan, con qué detalle y qué archivos tocó.
 * Si dos intentos seguidos dan la misma huella, el agente está dando vueltas en el
 * mismo lugar y otro intento no lo va a resolver.
 *
 * Es deliberadamente gruesa: no incluye la salida cruda del comando (podría cambiar
 * por ruido —timestamps, duraciones— y tapar el no-progreso real).
 */
export function progressFingerprint(results = [], { files = [] } = {}) {
  const failing = failingResults(results)
    .map((r) => `${r?.id ?? '?'}=${String(r?.detail ?? '').trim()}`)
    .sort();
  const touched = [...new Set((Array.isArray(files) ? files : []).map(String))].sort();
  return JSON.stringify({ failing, touched });
}

/** Texto corto para el system prompt del intento: que tiene que lograr y como se mide. */
export function buildObjectivePrompt(objective) {
  if (!objective) return '';
  const lines = objective.criteria.map((c, i) => {
    const measure =
      c.kind === 'url'
        ? `GET ${c.url} → ${JSON.stringify(c.expect)}`
        : `\`${c.run}\` → ${JSON.stringify(c.expect)}`;
    return `${i + 1}. ${c.label}: ${measure}`;
  });
  return [
    `## Objetivo: ${objective.goal}`,
    'El turno no termina cuando vos digas que esta listo: el harness ejecuta los criterios de abajo y, si alguno falla, te devuelve el resultado y seguis. Trabajá para que pasen todos.',
    ...lines,
  ].join('\n');
}

/**
 * Mensajes extra de un intento: el objetivo con sus criterios y, del segundo en
 * adelante, el informe del intento anterior. Van como system para que el modelo los
 * lea como instruccion y no como algo que dijo el usuario.
 */
export function buildAttemptMessages(objective, { attempt, report } = {}) {
  const block = [buildObjectivePrompt(objective)];
  if (attempt > 1 && report) {
    block.push(
      [
        '## Verificacion del intento anterior',
        report,
        'No repitas lo que ya probaste: mira la salida de los criterios que fallan, diagnostica la causa y cambia la estrategia.',
      ].join('\n'),
    );
  }
  return block.filter(Boolean).map((content) => ({ role: 'system', content }));
}

/**
 * Informe de verificacion. Es lo que viaja al intento siguiente y lo que el
 * usuario ve al final, asi que dice que se midio, no si "parece" terminado.
 * @param {object} objective
 * @param {object[]} results - salida de evaluateCriterion
 * @param {{attempt?:number,attempts?:number}} [meta]
 */
export function buildReport(objective, results = [], { attempt, attempts } = {}) {
  if (!objective) return '';
  const total = objective.criteria.length;
  const passed = results.filter((r) => r?.ok).length;
  const lines = [`Objetivo: ${objective.goal}`];
  const head = [`Verificacion: ${passed}/${total} criterios`];
  if (attempt) head.push(`intento ${attempt}${attempts ? `/${attempts}` : ''}`);
  lines.push(head.join(' · '));
  for (const criterion of objective.criteria) {
    const result = results.find((r) => r?.id === criterion.id);
    const icon = result?.ok ? '[ok]' : '[falla]';
    lines.push(`- ${icon} ${criterion.label} — ${result?.detail || 'sin verificar'}`);
  }
  const failed = failingResults(results);
  lines.push(
    failed.length
      ? `Estado: objetivo NO cumplido (${failed.length} de ${total} criterios fallan).`
      : 'Estado: objetivo cumplido.',
  );
  return lines.join('\n');
}
