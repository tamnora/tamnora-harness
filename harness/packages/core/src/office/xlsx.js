// Celdas de un `.xlsx`: `xl/workbook.xml` dice las hojas, `sharedStrings.xml`
// guarda los textos, `styles.xml` dice que columnas son fecha y cada
// `xl/worksheets/sheetN.xml` trae las filas.

import path from 'node:path';
import { readZip, zipText, decodeXml, xmlAttr } from './zip.js';

// Formatos de fecha/hora incorporados de Excel (los idiomas viejos incluidos).
const BUILTIN_DATE_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

/** True si el `formatCode` es una fecha u hora. */
function isDateFormat(code) {
  const limpio = String(code ?? '')
    .trim()
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '');
  if (!limpio || /^general$/i.test(limpio)) return false;
  return /[ymdhis]/i.test(limpio);
}

/** Por indice de `cellXfs`: el `formatCode` si la celda es fecha, si no null. */
function dateStyles(entries) {
  const styles = zipText(entries, 'xl/styles.xml');
  if (!styles) return [];
  const custom = new Map();
  for (const m of styles.matchAll(/<numFmt\b[^>]*\/?>/g)) {
    custom.set(Number(xmlAttr(m[0], 'numFmtId')), xmlAttr(m[0], 'formatCode'));
  }
  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
  if (!block) return [];
  return [...block[1].matchAll(/<xf\b[^>]*\/?>/g)].map((m) => {
    const id = Number(xmlAttr(m[0], 'numFmtId')) || 0;
    const code = custom.get(id) ?? '';
    if (BUILTIN_DATE_IDS.has(id) || isDateFormat(code)) return code || 'builtin';
    return null;
  });
}

/** Un serial de Excel como texto (fecha, hora o ambas, segun el formato). */
function excelDate(serial, code) {
  const dias = Math.floor(serial);
  const frac = serial - dias;
  // Base 1899-12-30: es la que compensa el 29/02/1900 que Excel cree que existe.
  const d = new Date(Date.UTC(1899, 11, 30) + dias * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const minutos = Math.round(frac * 1440);
  const hh = String(Math.floor(minutos / 60) % 24).padStart(2, '0');
  const mi = String(minutos % 60).padStart(2, '0');
  const texto = String(code).replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
  const conHora = /[hs]/i.test(texto);
  const conFecha = /[dy]/i.test(texto) || !conHora;
  if (conFecha && conHora) return `${y}-${m}-${day} ${hh}:${mi}`;
  if (conFecha) return `${y}-${m}-${day}`;
  return `${hh}:${mi}`;
}

function parseSharedStrings(xml) {
  const out = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const inner = si[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    let text = '';
    for (const t of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) text += decodeXml(t[1]);
    out.push(text);
  }
  return out;
}

/** Texto de todos los `<t>` de un fragmento (celda inline o shared string). */
function textOf(inner) {
  let text = '';
  for (const t of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) text += decodeXml(t[1]);
  return text;
}

/** Columna 0-based de una referencia `B7`. */
function columnIndex(ref) {
  const letters = /^([A-Za-z]+)/.exec(String(ref));
  if (!letters) return 0;
  let n = 0;
  for (const ch of letters[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function cellValue(attrs, inner, shared, dates) {
  const type = xmlAttr(attrs, 't');
  if (type === 's') {
    const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
    return shared[Number(v?.[1])] ?? '';
  }
  if (type === 'inlineStr') {
    const is = /<is>([\s\S]*?)<\/is>/.exec(inner);
    return textOf(is ? is[1] : inner);
  }
  const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
  const raw = v ? decodeXml(v[1]) : '';
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  if (type === 'str' || type === 'e' || raw === '') return raw;
  const style = Number(xmlAttr(attrs, 's')) || 0;
  const numero = Number(raw);
  if (dates[style] && Number.isFinite(numero)) return excelDate(numero, dates[style]);
  return raw;
}

function parseSheet(xml, shared, dates) {
  const rows = [];
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cuerpo = row[2] ?? '';
    const celdas = [];
    for (const c of cuerpo.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const ref = xmlAttr(attrs, 'r');
      const col = ref ? columnIndex(ref) : celdas.length;
      const valor = cellValue(attrs, c[2] ?? '', shared, dates);
      if (col < 16384) celdas[col] = valor;
    }
    rows.push(Array.from(celdas, (v) => v ?? ''));
  }
  return rows;
}

function resolveTarget(target) {
  const raw = String(target ?? '');
  return raw.startsWith('/') ? raw.slice(1) : path.posix.join('xl', raw);
}

/**
 * @param {Buffer|Uint8Array} data - el .xlsx entero
 * @returns {{ sheets: Array<{ name:string, rows:string[][] }> }}
 */
export function readXlsx(data) {
  const entries = readZip(data);
  const workbook = zipText(entries, 'xl/workbook.xml');
  if (!workbook) throw new Error('no parece un .xlsx (falta xl/workbook.xml)');

  const rels = zipText(entries, 'xl/_rels/workbook.xml.rels');
  const targets = new Map();
  for (const rel of rels.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    targets.set(xmlAttr(rel[0], 'Id'), resolveTarget(xmlAttr(rel[0], 'Target')));
  }

  const shared = parseSharedStrings(zipText(entries, 'xl/sharedStrings.xml'));
  const dates = dateStyles(entries);

  const sheets = [];
  let n = 0;
  for (const sheet of workbook.matchAll(/<sheet\b[^>]*\/?>/g)) {
    n += 1;
    const name = xmlAttr(sheet[0], 'name') || `Hoja${n}`;
    const target = targets.get(xmlAttr(sheet[0], 'r:id')) ?? `xl/worksheets/sheet${n}.xml`;
    const xml = zipText(entries, target);
    sheets.push({ name, rows: xml ? parseSheet(xml, shared, dates) : [] });
  }
  return { sheets };
}
