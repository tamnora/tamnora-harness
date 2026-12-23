// Texto de un PDF, sin dependencias: infla los streams con zlib, mapea los
// glifos con la CMap /ToUnicode de cada fuente y rearma el texto siguiendo las
// posiciones (Tm/Td) para poner espacios y saltos de linea donde corresponden.
//
// Es lo que hace falta para PDFs de oficina (Chrome, Word, bancos): fuentes
// Type0/Identity-H con ToUnicode. No hace OCR: un PDF escaneado (solo imagen)
// devuelve las paginas vacias, y la tool lo avisa.

import { inflateSync } from 'node:zlib';

/** Objetos del PDF: `num -> { dict, stream }` (`stream` ya inflado, en latin1). */
function parseObjects(src) {
  const objs = new Map();
  const re = /(\d+)\s+\d+\s+obj\b/g;
  let m;
  while ((m = re.exec(src))) {
    const num = Number(m[1]);
    const start = re.lastIndex;
    const sIdx = src.indexOf('stream', start);
    const eIdx = src.indexOf('endobj', start);
    if (sIdx >= 0 && (eIdx < 0 || sIdx < eIdx)) {
      const dict = src.slice(start, sIdx);
      const endStream = src.indexOf('endstream', sIdx + 6);
      let dataStart = sIdx + 6;
      if (src[dataStart] === '\r') dataStart += 1;
      if (src[dataStart] === '\n') dataStart += 1;
      const crudo = endStream >= 0 ? src.slice(dataStart, endStream) : '';
      const stream = /\/FlateDecode/.test(dict) ? inflar(crudo) : crudo;
      const objEnd = src.indexOf('endobj', endStream >= 0 ? endStream : dataStart);
      objs.set(num, { num, dict, stream });
      re.lastIndex = objEnd >= 0 ? objEnd + 6 : (endStream >= 0 ? endStream + 9 : dataStart);
    } else {
      const cuerpo = eIdx >= 0 ? src.slice(start, eIdx) : src.slice(start);
      objs.set(num, { num, dict: cuerpo, stream: null });
      re.lastIndex = eIdx >= 0 ? eIdx + 6 : src.length;
    }
  }
  return objs;
}

function inflar(textoLatin1) {
  const buf = Buffer.from(textoLatin1, 'latin1');
  try {
    return inflateSync(buf).toString('latin1');
  } catch {
    try {
      return inflateSync(buf, { finishFlush: 2 /* Z_SYNC_FLUSH */ }).toString('latin1');
    } catch {
      return '';
    }
  }
}

/** UTF-16BE hex (`0048006F006C0061`) como texto. */
function hexToText(hex) {
  const bytes = Buffer.from(hex, 'hex');
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i));
  if (bytes.length % 2) out += String.fromCharCode(bytes[bytes.length - 1]);
  return out;
}

/** CMap /ToUnicode -> Map(codigo -> texto). */
function parseCMap(text) {
  const map = new Map();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(parseInt(m[1], 16), hexToText(m[2]));
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      const base = parseInt(m[3], 16);
      for (let code = lo; code <= hi && code - lo <= 0xffff; code += 1) {
        map.set(code, String.fromCodePoint(base + (code - lo)));
      }
    }
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g)) {
      const lo = parseInt(m[1], 16);
      [...m[3].matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((x, i) => map.set(lo + i, hexToText(x[1])));
    }
  }
  return map;
}

/** Anchos declarados en `/W [ c [w...] cFirst cLast w ]` (CIDFont). */
function parseW(text) {
  const idx = text.indexOf('/W');
  if (idx < 0) return new Map();
  const desde = text.indexOf('[', idx);
  if (desde < 0) return new Map();
  let fin = desde + 1;
  let nivel = 1;
  while (fin < text.length && nivel > 0) {
    if (text[fin] === '[') nivel += 1;
    else if (text[fin] === ']') nivel -= 1;
    fin += 1;
  }
  const cuerpo = text.slice(desde + 1, fin - 1);
  const widths = new Map();
  const tokens = [...cuerpo.matchAll(/-?\d+(?:\.\d+)?|\[|\]/g)].map((t) => t[0]);
  let i = 0;
  while (i < tokens.length) {
    const first = Number(tokens[i]);
    i += 1;
    if (tokens[i] === '[') {
      i += 1;
      let code = first;
      while (i < tokens.length && tokens[i] !== ']') {
        widths.set(code, Number(tokens[i]));
        code += 1;
        i += 1;
      }
      i += 1;
    } else {
      // cFirst cLast w: un solo ancho para todo el rango
      const last = Number(tokens[i]);
      const w = Number(tokens[i + 1]);
      i += 2;
      for (let code = first; code <= last && code - first <= 0xffff; code += 1) widths.set(code, w);
    }
  }
  return widths;
}

/** Lo que hace falta para leer los strings de una fuente. */
function fontInfo(objs, num, cache) {
  if (cache.has(num)) return cache.get(num);
  const obj = objs.get(num);
  const dict = obj?.dict ?? '';
  const info = {
    cmap: null,
    anchoCodigo: /\/Subtype\s*\/Type0/.test(dict) || /\/Identity-[HV]/.test(dict) ? 2 : 1,
    widths: null,
    defaultWidth: 500,
  };
  const toUnicode = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(dict);
  if (toUnicode) {
    const cmap = objs.get(Number(toUnicode[1]))?.stream;
    if (cmap && cmap.includes('begincmap')) info.cmap = parseCMap(cmap);
  }
  if (info.anchoCodigo === 2) {
    info.defaultWidth = 1000;
    const desc = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(dict);
    const cid = desc ? objs.get(Number(desc[1]))?.dict ?? '' : dict;
    const dw = /\/DW\s+(-?\d+(?:\.\d+)?)/.exec(cid);
    if (dw) info.defaultWidth = Number(dw[1]);
    if (cid.includes('/W')) info.widths = parseW(cid);
  } else {
    const first = /\/FirstChar\s+(\d+)/.exec(dict);
    const lista = /\/Widths\s*\[([\s\S]*?)\]/.exec(dict);
    if (first && lista) {
      const desde = Number(first[1]);
      info.widths = new Map();
      [...lista[1].matchAll(/-?\d+(?:\.\d+)?/g)].forEach((w, i) => info.widths.set(desde + i, Number(w[0])));
    }
    const missing = /\/MissingWidth\s+(-?\d+(?:\.\d+)?)/.exec(dict);
    if (missing) info.defaultWidth = Number(missing[1]);
  }
  cache.set(num, info);
  return info;
}

/** Glifos de un string: `[{ texto, ancho }]` (ancho en milesimas de em). */
function decodeString(raw, info) {
  const glifos = [];
  const ancho = info.anchoCodigo;
  if (info.cmap) {
    for (let i = 0; i + ancho <= raw.length; i += ancho) {
      const code = ancho === 2 ? raw.readUInt16BE(i) : raw[i];
      glifos.push({
        texto: info.cmap.get(code) ?? '',
        ancho: info.widths?.get(code) ?? info.defaultWidth,
      });
    }
    return glifos;
  }
  // sin CMap: se toma el byte como Latin-1 (las fuentes simples de oficina)
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw[i];
    glifos.push({
      texto: String.fromCharCode(code),
      ancho: info.widths?.get(code) ?? info.defaultWidth,
    });
  }
  return glifos;
}

/** El string de un literal `(...)` de PDF (escapes y parens balanceados). */
function unescapeLiteral(texto) {
  return Buffer.from(
    texto.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (match, esc) => {
      if (esc === 'n') return '\n';
      if (esc === 'r') return '\r';
      if (esc === 't') return '\t';
      if (esc === 'b') return '\b';
      if (esc === 'f') return '\f';
      if (esc === '(' || esc === ')' || esc === '\\') return esc;
      if (/^[0-7]+$/.test(esc)) return String.fromCharCode(parseInt(esc, 8));
      return match;
    }),
    'latin1'
  );
}

const TOKEN_RE = /\/([^\s/<>[\](){}]+)|<([0-9A-Fa-f\s]*)>|\(((?:\\.|[^\\()])*)\)|(\[)|(\])|([+-]?\d*\.?\d+)|([A-Za-z*'"]+)/g;

/** Texto de un content stream, ya con espacios y saltos de linea. */
function contentText(contenido, fuentes) {
  const lineas = [];
  let linea = '';
  let x = 0;
  let y = 0;
  // La linea de texto (Tlm): `Tm` la fija y `Td` la desplaza; el punto de
  // escritura vuelve a ella en cada movimiento (no sigue al ultimo glifo).
  let lx = 0;
  let ly = 0;
  let ultimaY = null;
  let esperadoX = null;
  let tam = 12;
  let info = null;

  const cerrarLinea = () => {
    const clean = linea.replace(/\s+$/g, '');
    if (clean.trim()) lineas.push(clean);
    linea = '';
    esperadoX = null;
  };

  const mostrar = (raw, esHex) => {
    const datos = esHex ? Buffer.from(raw.replace(/\s/g, ''), 'hex') : raw;
    const glifos = decodeString(datos, info ?? { cmap: null, anchoCodigo: 1, defaultWidth: 500 });
    if (ultimaY !== null && Math.abs(y - ultimaY) > tam * 0.4) cerrarLinea();
    if (esperadoX !== null && x - esperadoX > tam * 0.22 && !/\s$/.test(linea)) linea += ' ';
    for (const g of glifos) {
      linea += g.texto;
      x += (g.ancho / 1000) * tam;
    }
    esperadoX = x;
    ultimaY = y;
  };

  const operandos = [];
  let m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(contenido))) {
    if (m[1] !== undefined) {
      operandos.push({ t: 'name', v: m[1] });
      continue;
    }
    if (m[2] !== undefined) {
      operandos.push({ t: 'hex', v: m[2] });
      continue;
    }
    if (m[3] !== undefined) {
      operandos.push({ t: 'lit', v: m[3] });
      continue;
    }
    if (m[4] === '[') {
      operandos.push({ t: 'arrStart' });
      continue;
    }
    if (m[6] !== undefined) {
      operandos.push({ t: 'num', v: Number(m[6]) });
      continue;
    }
    if (m[7] === undefined) continue;

    const op = m[7];
    if (op === 'Tf') {
      const nombre = operandos.filter((o) => o.t === 'name').pop();
      const size = operandos.filter((o) => o.t === 'num').pop();
      if (size) tam = Math.abs(size.v) || 12;
      info = (nombre && fuentes.get(nombre.v)) || null;
    } else if (op === 'Td' || op === 'TD') {
      const nums = operandos.filter((o) => o.t === 'num');
      if (nums.length >= 2) {
        lx += nums[nums.length - 2].v;
        ly += nums[nums.length - 1].v;
        x = lx;
        y = ly;
      }
    } else if (op === 'Tm') {
      const nums = operandos.filter((o) => o.t === 'num');
      if (nums.length >= 6) {
        lx = nums[nums.length - 2].v;
        ly = nums[nums.length - 1].v;
        x = lx;
        y = ly;
      }
    } else if (op === 'T*') {
      cerrarLinea();
    } else if (op === 'Tj' || op === "'" || op === '"') {
      if (op !== 'Tj') cerrarLinea();
      const lit = operandos.filter((o) => o.t === 'lit').pop();
      const hex = operandos.filter((o) => o.t === 'hex').pop();
      if (hex) mostrar(hex.v, true);
      else if (lit) mostrar(unescapeLiteral(lit.v), false);
    } else if (op === 'TJ') {
      // array de strings y ajustes: los negativos grandes separan palabras
      const planos = operandos.filter((o) => o.t === 'lit' || o.t === 'hex' || o.t === 'num');
      for (const item of planos) {
        if (item.t === 'num') {
          if (item.v < -120) {
            if (!/\s$/.test(linea)) linea += ' ';
            esperadoX = x;
          }
          continue;
        }
        if (item.t === 'hex') mostrar((item.v ?? '').replace(/\s/g, ''), true);
        else mostrar(unescapeLiteral(item.v), false);
      }
    }
    operandos.length = 0;
  }
  cerrarLinea();
  return lineas.join('\n');
}

/** Nombre de recurso -> numero de objeto de la fuente (`/F1 5 0 R`). */
function fontMap(objs, resources) {
  const out = new Map();
  let texto = resources;
  // `/Font 8 0 R`: el diccionario de fuentes puede vivir en otro objeto.
  const ref = /\/Font\s+(\d+)\s+\d+\s+R/.exec(texto);
  if (ref) {
    const obj = objs.get(Number(ref[1]));
    if (obj) texto = obj.dict + (obj.stream ? `\n${obj.stream}` : '');
  }
  const bloque =
    /\/Font\s*<<([\s\S]*?)>>/.exec(texto) ??
    (ref ? /<<([\s\S]*?)>>/.exec(texto) : null);
  if (!bloque) return out;
  for (const m of bloque[1].matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    out.set(m[1], Number(m[2]));
  }
  return out;
}

function resourcesOf(objs, dict) {
  let actual = dict;
  for (let saltos = 0; saltos < 8; saltos += 1) {
    const ref = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(actual);
    if (ref) {
      const obj = objs.get(Number(ref[1]));
      if (obj) return obj.dict + (obj.stream ? `\n${obj.stream}` : '');
    }
    const inline = /\/Resources\s*<</.exec(actual);
    if (inline) return actual.slice(inline.index);
    const parent = /\/Parent\s+(\d+)\s+\d+\s+R/.exec(actual);
    if (!parent) break;
    actual = objs.get(Number(parent[1]))?.dict ?? '';
  }
  return '';
}

/**
 * @param {Buffer|Uint8Array} data
 * @returns {{ pages: Array<{ number:number, text:string }> }}
 */
export function readPdf(data) {
  const buf = Buffer.from(data);
  if (!buf.subarray(0, 5).toString('latin1').startsWith('%PDF')) {
    throw new Error('no parece un PDF (no empieza con %PDF)');
  }
  const src = buf.toString('latin1');
  const objs = parseObjects(src);
  const cache = new Map();
  const fuentesDe = (recursos) => {
    const map = new Map();
    for (const [nombre, num] of fontMap(objs, recursos)) map.set(nombre, fontInfo(objs, num, cache));
    return map;
  };

  const paginas = [];
  for (const obj of objs.values()) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict) || /\/Type\s*\/Pages\b/.test(obj.dict)) continue;
    paginas.push(obj);
  }
  paginas.sort((a, b) => a.num - b.num);

  const salida = [];
  if (paginas.length) {
    const global = fuentesDe(src);
    paginas.forEach((pagina, i) => {
      const refs = [];
      const arr = /\/Contents\s*\[([^\]]*)\]/.exec(pagina.dict);
      if (arr) {
        for (const m of arr[1].matchAll(/(\d+)\s+\d+\s+R/g)) refs.push(Number(m[1]));
      } else {
        const uno = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(pagina.dict);
        if (uno) refs.push(Number(uno[1]));
        else if (pagina.stream) refs.push(pagina.num);
      }
      const contenido = refs
        .map((n) => objs.get(n)?.stream ?? '')
        .filter(Boolean)
        .join('\n');
      const propias = fuentesDe(resourcesOf(objs, pagina.dict));
      const fuentes = new Map([...global, ...propias]);
      salida.push({ number: i + 1, text: contentText(contenido, fuentes) });
    });
  } else {
    // sin paginas legibles: se procesan todos los streams que tengan texto
    const fuentes = fuentesDe(src);
    let n = 0;
    for (const obj of objs.values()) {
      if (!obj.stream || !/\bBT\b/.test(obj.stream)) continue;
      const text = contentText(obj.stream, fuentes);
      if (!text.trim()) continue;
      n += 1;
      salida.push({ number: n, text });
    }
  }
  return { pages: salida };
}
