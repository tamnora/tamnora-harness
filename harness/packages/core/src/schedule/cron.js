// Especificaciones de programación (puro, sin dependencias): `every N m|h`,
// `hourly`, `daily HH:MM`, `HH:MM` y un subconjunto de cron (5 campos:
// minuto hora dia-mes mes dia-semana) con `*`, listas, rangos y pasos.

const MINUTE = 60_000;

function parseField(text, min, max) {
  const out = new Set();
  for (const part of String(text).split(',')) {
    const token = part.trim();
    if (!token) return null;
    const [rangePart, stepPart] = token.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step <= 0) return null;
    let start;
    let end;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else {
      const range = rangePart.split('-');
      start = Number(range[0]);
      end = range.length > 1 ? Number(range[1]) : start;
      if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    }
    if (start < min || end > max || start > end) return null;
    for (let v = start; v <= end; v += step) out.add(v);
  }
  return out;
}

/** Parsea los 5 campos de cron. Devuelve null si es inválido. */
export function parseCronFields(parts) {
  const [minute, hour, dom, month, dow] = parts;
  const fields = {
    minute: parseField(minute, 0, 59),
    hour: parseField(hour, 0, 23),
    dom: parseField(dom, 1, 31),
    month: parseField(month, 1, 12),
    dow: parseField(dow, 0, 6),
  };
  if (Object.values(fields).some((set) => !set)) return null;
  fields.domStar = dom.trim() === '*';
  fields.dowStar = dow.trim() === '*';
  return fields;
}

/**
 * Normaliza una especificación a `{ type, ... }` o null:
 *  - `{ type: 'every', minutes }`
 *  - `{ type: 'daily', hour, minute }`
 *  - `{ type: 'cron', fields }`
 */
export function parseScheduleSpec(spec) {
  const text = String(spec ?? '').trim().toLowerCase();
  if (!text) return null;

  const every = text.match(/^every\s+(\d+)\s*(m|min|mins|minute|minutes|h|hr|hour|hours)$/);
  if (every) {
    const n = Number(every[1]);
    if (n <= 0) return null;
    return { type: 'every', minutes: every[2].startsWith('h') ? n * 60 : n, spec: text };
  }
  if (/^(every\s+hour|hourly)$/.test(text)) return { type: 'every', minutes: 60, spec: text };

  const time = text.match(/^(?:daily\s+)?(\d{1,2}):(\d{2})$/);
  if (time) {
    const hour = Number(time[1]);
    const minute = Number(time[2]);
    if (hour > 23 || minute > 59) return null;
    return { type: 'daily', hour, minute, spec: text };
  }

  const parts = text.split(/\s+/);
  if (parts.length === 5) {
    const fields = parseCronFields(parts);
    if (!fields) return null;
    return { type: 'cron', fields, spec: text };
  }
  return null;
}

function cronMatches(fields, date) {
  if (!fields.minute.has(date.getMinutes())) return false;
  if (!fields.hour.has(date.getHours())) return false;
  if (!fields.month.has(date.getMonth() + 1)) return false;
  const domMatch = fields.dom.has(date.getDate());
  const dowMatch = fields.dow.has(date.getDay());
  if (fields.domStar && fields.dowStar) return true;
  if (fields.domStar) return dowMatch;
  if (fields.dowStar) return domMatch;
  return domMatch || dowMatch;
}

/** Próximo instante (ms) en que corre, estrictamente después de `from`. */
export function nextRun(parsed, from = Date.now()) {
  if (!parsed) return null;
  if (parsed.type === 'every') {
    const ms = parsed.minutes * MINUTE;
    return Math.floor(from / ms) * ms + ms;
  }
  if (parsed.type === 'daily') {
    const next = new Date(from);
    next.setSeconds(0, 0);
    next.setHours(parsed.hour, parsed.minute, 0, 0);
    if (next.getTime() <= from) next.setDate(next.getDate() + 1);
    return next.getTime();
  }
  const limit = from + 366 * 24 * 60 * MINUTE;
  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  while (cursor.getTime() <= limit) {
    if (cronMatches(parsed.fields, cursor)) return cursor.getTime();
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

/** `parse + nextRun` en un paso. */
export function nextRunFor(spec, from = Date.now()) {
  const parsed = parseScheduleSpec(spec);
  return parsed ? nextRun(parsed, from) : null;
}
