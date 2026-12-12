// Auditoria de las instrucciones del proyecto: cuanto pesa cada archivo y que
// secciones son las que lo inflan. Puro (no toca disco) para poder testearlo y
// para que el server y la consola puedan dibujar el mismo informe.
//
// No recorta nada: el corte lo decide una persona (o el modelo, con visto bueno).

import { estimateTextTokens } from '../agent/context.js';

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const LINK = /\[[^\]]*\]\([^)]*\)/g;

function section({ heading, level, startLine, endLine }, lines) {
  const body = lines.slice(startLine - 1, endLine).join('\n');
  return {
    heading,
    level,
    startLine,
    endLine,
    lines: Math.max(0, endLine - startLine + 1),
    bytes: Buffer.byteLength(body, 'utf8'),
    tokens: estimateTextTokens(body),
  };
}

function normalizeHeading(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Mide un archivo de instrucciones y lo parte por secciones.
 *
 * Se corta en el nivel de titulo mas superficial que exista (normalmente `##`),
 * asi un archivo con un solo `#` no queda como una unica seccion gigante. Los
 * titulos dentro de un bloque de codigo no cuentan: son ejemplos.
 *
 * @returns {{file: string, bytes: number, chars: number, tokens: number, lines: number,
 *   sections: object[], duplicates: string[], fences: number, links: number}}
 */
export function auditInstructions(text, { file = 'AGENTS.md' } = {}) {
  const source = String(text ?? '');
  const lines = source ? source.split(/\r?\n/) : [];
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

  const headings = [];
  let fences = 0;
  let open = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1][0];
      if (!open) {
        open = mark;
        fences += 1;
      } else if (open === mark) {
        open = null;
      }
      continue;
    }
    if (open) continue;
    const match = HEADING.exec(line);
    if (match) headings.push({ level: match[1].length, heading: match[2].trim(), line: i + 1 });
  }

  // Se corta en `##` (la convencion de estos archivos: un `#` de titulo y las
  // secciones en `##`). Si no hay `##`, en el nivel mas superficial que exista.
  const level = headings.some((h) => h.level === 2)
    ? 2
    : headings.length
      ? Math.min(...headings.map((h) => h.level))
      : 0;
  const split = headings.filter((h) => h.level === level);
  const sections = [];
  const first = split[0]?.line ?? lines.length + 1;
  if (split.length && first > 1) {
    sections.push(section({ heading: '(entrada)', level: 0, startLine: 1, endLine: first - 1 }, lines));
  }
  split.forEach((heading, index) => {
    const endLine = split[index + 1] ? split[index + 1].line - 1 : lines.length;
    sections.push(section({ ...heading, startLine: heading.line, endLine }, lines));
  });
  // Un archivo sin titulos igual se puede leer: una sola seccion con todo.
  if (!sections.length && source) {
    sections.push(section({ heading: '(sin secciones)', level: 0, startLine: 1, endLine: lines.length }, lines));
  }

  // Arbol de titulos: cada uno con el peso de SU subarbol y si tiene hijos. La
  // consola muestra las hojas (el detalle accionable) porque un `##` que
  // contiene todo el archivo no dice donde cortar.
  const tree = headings.map((heading, index) => {
    let endLine = lines.length;
    for (let next = index + 1; next < headings.length; next += 1) {
      if (headings[next].level <= heading.level) {
        endLine = headings[next].line - 1;
        break;
      }
    }
    const leaf = !headings.some(
      (other, otherIndex) =>
        otherIndex !== index && other.level > heading.level && other.line > heading.line && other.line <= endLine
    );
    return { ...section({ ...heading, startLine: heading.line, endLine }, lines), leaf };
  });

  const seen = new Map();
  const duplicates = [];
  for (const heading of split) {
    const key = normalizeHeading(heading.heading);
    if (!key) continue;
    if (seen.has(key)) {
      if (!duplicates.includes(seen.get(key))) duplicates.push(seen.get(key));
    } else {
      seen.set(key, heading.heading);
    }
  }

  return {
    file,
    bytes: Buffer.byteLength(source, 'utf8'),
    chars: source.length,
    tokens: estimateTextTokens(source),
    lines: lines.length,
    sections: sections.filter((item) => item.bytes > 0),
    tree,
    duplicates,
    fences,
    links: (source.match(LINK) ?? []).length,
  };
}
