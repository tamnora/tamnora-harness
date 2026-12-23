// Texto de un `.docx`: el cuerpo vive en `word/document.xml`. Se recorre con un
// tokenizador de etiquetas y se arma una linea por parrafo; las tablas salen
// como una fila por linea con las celdas separadas por ` | `.

import { readZip, zipText, decodeXml } from './zip.js';

const TOKEN_RE = /<(\/?)([A-Za-z0-9_:.-]+)([^>]*?)(\/?)>/g;

/** Lineas de texto del documento, en orden. */
export function docxLines(entries) {
  const xml = zipText(entries, 'word/document.xml');
  if (!xml) return null;

  const lines = [];
  let buffer = '';       // texto del parrafo (o de la celda) en curso
  let inText = false;    // dentro de <w:t>
  let tableDepth = 0;
  let cell = '';
  let cells = [];
  let index = 0;

  const flushParagraph = () => {
    const clean = buffer.replace(/[ \t]+$/g, '');
    buffer = '';
    if (tableDepth > 0) {
      if (clean.trim()) cell = cell ? `${cell} ${clean.trim()}` : clean.trim();
      return;
    }
    lines.push(clean);
  };

  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(xml))) {
    if (inText && m.index > index) buffer += decodeXml(xml.slice(index, m.index));
    index = TOKEN_RE.lastIndex;

    const closing = m[1] === '/';
    const name = m[2];
    const selfClosing = m[4] === '/';

    switch (name) {
      case 'w:t':
        inText = !closing && !selfClosing;
        break;
      case 'w:tab':
        if (!closing) buffer += '\t';
        break;
      case 'w:br':
      case 'w:cr':
        if (!closing) buffer += '\n';
        break;
      case 'w:p':
        if (closing) flushParagraph();
        break;
      case 'w:tbl':
        tableDepth += closing ? -1 : 1;
        if (tableDepth < 0) tableDepth = 0;
        break;
      case 'w:tr':
        if (closing) {
          const fila = cells.filter((c, i) => c || i < cells.length - 1).join(' | ').trimEnd();
          if (fila) lines.push(fila);
          cells = [];
        }
        break;
      case 'w:tc':
        if (closing) {
          cells.push(cell.trim());
          cell = '';
        }
        break;
      default:
        break;
    }
  }
  if (buffer.trim()) lines.push(buffer.replace(/[ \t]+$/g, ''));
  return lines;
}

/**
 * @param {Buffer|Uint8Array} data - el .docx entero
 * @returns {{ lines: string[] }}
 */
export function readDocx(data) {
  const entries = readZip(data);
  const lines = docxLines(entries);
  if (lines === null) throw new Error('no parece un .docx (falta word/document.xml)');
  return { lines };
}
