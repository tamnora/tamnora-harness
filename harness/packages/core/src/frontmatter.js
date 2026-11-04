/**
 * Frontmatter simple compartido por skills, subagentes y reglas: un bloque
 * `--- clave: valor ---` (una clave por linea) y el resto del documento.
 */

const FRONTMATTER = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/;

export function parseFrontmatter(text) {
  const source = String(text ?? '');
  const fields = {};
  let body = source.trim();
  const match = source.match(FRONTMATTER);
  if (!match) return { fields, body };
  body = match[2].trim();
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    fields[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { fields, body };
}

/** Lista por comas: `tools: read, grep` o `paths: [a, b]`. */
export function parseListValue(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  const inner = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  return inner
    .split(',')
    .map((item) => item.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}
