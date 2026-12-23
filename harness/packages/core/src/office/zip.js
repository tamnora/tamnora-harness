// Lector de ZIP minimo, con `node:zlib` nomas. Los `.docx` y `.xlsx` son ZIP
// con XML adentro: alcanza con recorrer el directorio central y desinflar las
// entradas. No valida CRC ni soporta ZIP64 (un documento de oficina no llega a
// 4 GB ni a 65.535 entradas; si aparece, se avisa en vez de devolver basura).

import { inflateRawSync } from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const MAX_COMMENT = 0xffff;

function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - MAX_COMMENT);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/**
 * Entradas del ZIP, por nombre.
 * @param {Buffer|Uint8Array} data
 * @returns {Map<string, Buffer>}
 */
export function readZip(data) {
  const buf = Buffer.from(data);
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error('no es un ZIP valido (no encontre el directorio central)');

  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdOffset === 0xffffffff) throw new Error('ZIP64 no soportado');

  const entries = new Map();
  let pos = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CENTRAL_SIG) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name || name.endsWith('/')) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) continue;

    // Los tamanios que valen son los del directorio central: con data descriptor
    // (flag bit 3) el header local los deja en cero.
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    try {
      if (method === 0) entries.set(name, raw);
      else if (method === 8) entries.set(name, inflateRawSync(raw));
    } catch {
      /* entrada ilegible: se saltea, no rompe el resto */
    }
  }
  return entries;
}

/** Texto de una entrada del ZIP, o '' si no esta. */
export function zipText(entries, name) {
  const raw = entries.get(name);
  return raw ? raw.toString('utf8') : '';
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Desescapa las entidades XML (las nombradas y las numericas). */
export function decodeXml(text) {
  return String(text).replace(/&(#[xX]?[0-9A-Fa-f]+|[a-z]+);/g, (match, ent) => {
    if (ent[0] === '#') {
      const hex = ent[1] === 'x' || ent[1] === 'X';
      const code = parseInt(hex ? ent.slice(2) : ent.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return Object.prototype.hasOwnProperty.call(XML_ENTITIES, ent) ? XML_ENTITIES[ent] : match;
  });
}

/** Valor de un atributo dentro de una etiqueta (`name="..."`), o ''. */
export function xmlAttr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decodeXml(m[2] ?? m[3] ?? '') : '';
}
