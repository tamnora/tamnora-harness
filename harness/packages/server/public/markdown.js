// Dependency-free Markdown -> HTML for the console chat, mirroring the SPA's
// react-markdown + rehype-highlight behaviour. Every raw text is HTML-escaped
// before any tag is inserted, so model output cannot inject markup.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

const KEYWORDS = {
  js: 'const let var function return if else for while do break continue new class extends super import export from default async await try catch finally throw typeof instanceof delete void yield switch case this null undefined true false of in',
  jsx: 'const let var function return if else for while new class import export default async await try catch finally throw typeof this null undefined true false',
  ts: 'const let var function return if else for while do break continue new class extends implements interface type enum import export from default async await try catch finally throw public private protected readonly as switch case this null undefined true false of in',
  json: 'true false null',
  bash: 'if then else elif fi for while do done case esac function in echo cd ls cat grep sed awk export source return exit sudo rm mkdir touch pwd curl wget git npm pnpm node',
  sh: 'if then else elif fi for while do done case esac function in echo cd ls cat grep sed awk export source return exit sudo rm mkdir touch pwd',
  php: 'function return if else elseif endif foreach as echo print class extends implements public private protected static new use namespace try catch finally throw match fn true false null isset unset array',
  python: 'def return if elif else for while import from as class try except finally raise with lambda yield pass break continue in is not and or None True False self',
};

function normalizeLang(lang) {
  const value = String(lang ?? '').toLowerCase();
  if (value === 'tsx' || value === 'typescript') return 'ts';
  if (value === 'javascript' || value === 'mjs' || value === 'cjs') return 'js';
  if (value === 'shell' || value === 'zsh' || value === 'console') return 'bash';
  if (value === 'yml' || value === 'yaml') return 'yaml';
  if (value === 'htm') return 'html';
  if (value === 'svg') return 'xml';
  if (value === 'scss' || value === 'less') return 'css';
  return value;
}

function wrap(cls, text) {
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

/** Tokenizer generico: comentarios, strings, numeros y keywords. Best effort. */
function highlightCode(code, language) {
  const keywords = new Set((KEYWORDS[language] ?? '').split(/\s+/).filter(Boolean));
  const pattern =
    /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d[\d._]*\b)|([A-Za-z_$][\w$]*)/g;

  let out = '';
  let last = 0;
  let match;
  while ((match = pattern.exec(code))) {
    out += escapeHtml(code.slice(last, match.index));
    const [full, comment, str, num, word] = match;
    if (comment) out += wrap('tok-comment', full);
    else if (str) out += wrap('tok-string', full);
    else if (num) out += wrap('tok-number', full);
    else if (word && keywords.has(word)) out += wrap('tok-keyword', full);
    else out += escapeHtml(full);
    last = match.index + full.length;
  }
  return out + escapeHtml(code.slice(last));
}

/** Resaltado de HTML/XML: comentarios, tags, atributos y strings. */
function highlightMarkup(code) {
  const pattern =
    /(<!--[\s\S]*?-->)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(<\/?)([A-Za-z][\w:.-]*)|([A-Za-z_:][-A-Za-z0-9_:.]*)(?=\s*=)|(\/?>)/g;
  let out = '';
  let last = 0;
  let match;
  while ((match = pattern.exec(code))) {
    out += escapeHtml(code.slice(last, match.index));
    const [full, comment, str, bracket, tag, attr, close] = match;
    if (comment) out += wrap('tok-comment', comment);
    else if (str) out += wrap('tok-string', str);
    else if (bracket) out += wrap('tok-punct', bracket) + (tag ? wrap('tok-tag', tag) : '');
    else if (attr) out += wrap('tok-attr', attr);
    else if (close) out += wrap('tok-punct', close);
    else out += escapeHtml(full);
    last = match.index + full.length;
  }
  return out + escapeHtml(code.slice(last));
}

/** Resaltado de CSS: comentarios, selectores, propiedades, at-rules y valores. */
function highlightCss(code) {
  const pattern =
    /(\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(@[A-Za-z-]+)|(#[0-9a-fA-F]{3,8}\b)|(\b-?\d[\d.]*(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|fr|deg|ch|pt|ex)?\b)|([.#][A-Za-z_][\w-]*)|([-\w]+)(?=\s*:)/g;
  let out = '';
  let last = 0;
  let match;
  while ((match = pattern.exec(code))) {
    out += escapeHtml(code.slice(last, match.index));
    const [full, comment, str, at, color, num, selector, prop] = match;
    if (comment) out += wrap('tok-comment', full);
    else if (str) out += wrap('tok-string', full);
    else if (at) out += wrap('tok-tag', full);
    else if (color) out += wrap('tok-number', full);
    else if (num) out += wrap('tok-number', full);
    else if (selector) out += wrap('tok-selector', full);
    else if (prop) out += wrap('tok-attr', full);
    else out += escapeHtml(full);
    last = match.index + full.length;
  }
  return out + escapeHtml(code.slice(last));
}

/** Minimal highlighter: best effort, always HTML-escaped. */
export function highlight(code, lang) {
  const language = normalizeLang(lang);
  if (language === 'html' || language === 'xml') return highlightMarkup(code);
  if (language === 'css') return highlightCss(code);
  return highlightCode(code, language);
}

const IMAGE_FILE_RE = /^[^\s()]+\.(png|jpe?g|gif|webp|avif|svg)$/i;
const HOME_IMAGE_RE = /^capturas\/([a-z0-9][a-z0-9-]*\.(?:png|jpe?g|webp|gif))$/i;

/** Ruta relativa de imagen del workspace (sin `..`, sin absolutos ni backslashes). */
export function isWorkspaceImage(value) {
  const text = String(value ?? '').trim();
  if (!IMAGE_FILE_RE.test(text)) return false;
  return !text.includes('..') && !text.startsWith('/') && !text.includes('\\');
}

function joinPrefix(prefix, value) {
  const head = String(prefix ?? '').replace(/\/+$/, '');
  return head ? `${head}/${value}` : value;
}

/**
 * Fuentes de imagen seguras para `![alt](src)`: URLs http(s), data-URLs de
 * imagen y rutas del propio server (`/api/screenshots/...`, `/api/files/raw?...`,
 * `capturas/<nombre>` — reescrito al endpoint de la casa — y rutas relativas del
 * workspace, reescritas a `/api/files/raw` cuando hay `rawBase`). Todo lo
 * demas (javascript:, data:text/html, ...) no se renderiza como imagen.
 */
export function safeImageSrc(url, { rawBase = '', imagePrefix = '' } = {}) {
  const value = String(url ?? '').trim();
  if (/^https?:\/\/[^\s)]+$/i.test(value)) return value;
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(value)) return value;
  if (/^\/(?!\/)[^\s)]+$/.test(value)) return value;
  if (HOME_IMAGE_RE.test(value)) {
    return `/api/screenshots/${HOME_IMAGE_RE.exec(value)[1]}`;
  }
  if (rawBase && isWorkspaceImage(value)) {
    return `${rawBase}${encodeURIComponent(joinPrefix(imagePrefix, value))}`;
  }
  return null;
}

/**
 * Miniatura automatica para un span de codigo que sea solo un nombre de imagen
 * (`captura-desktop.png`, `capturas/x.png`): el modelo cita los archivos asi y
 * el usuario espera ver la captura en el chat, no un renglon de texto.
 */
function autoImageSrc(code, opts) {
  const value = String(code ?? '');
  if (value !== value.trim()) return null;
  if (!isWorkspaceImage(value) && !HOME_IMAGE_RE.test(value)) return null;
  return safeImageSrc(value, opts);
}

const ENTITIES = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };

/** Deshace las entidades que aplico `escapeHtml` (para volver a la URL real). */
function decodeEntities(text) {
  return String(text ?? '').replace(/&(amp|quot|#39|lt|gt);/g, (match, name) => ENTITIES[`&${name};`] ?? match);
}

/** Solo http(s): ningun otro esquema (javascript:, data:, file:) se vuelve enlace. */
export function isSafeLinkUrl(url) {
  return /^https?:\/\/[^\s<>]+$/i.test(String(url ?? '').trim());
}

/**
 * Quita la puntuacion que en realidad es del texto y no de la URL: el punto
 * final de una frase, el parentesis que cierra la enumeracion, la coma, etc.
 * Los parentesis balanceados se conservan (las URLs de Wikipedia los tienen).
 */
function trimUrl(url) {
  let out = String(url ?? '');
  for (;;) {
    const last = out[out.length - 1];
    if (!last) break;
    if ('.,;:!?\'"<>'.includes(last)) {
      out = out.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (out.match(/\(/g) ?? []).length;
      const closes = (out.match(/\)/g) ?? []).length;
      if (closes > opens) {
        out = out.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return out;
}

/** Enlace para una URL suelta: `target=_blank` para que no se vaya la conversacion. */
function linkHtml(url, label) {
  const raw = trimUrl(decodeEntities(url).trim());
  const href = /^www\./i.test(raw) ? `https://${raw}` : raw;
  if (!isSafeLinkUrl(href)) return null;
  const text = label ?? raw;
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
}

// URL suelta en texto plano: `http(s)://…` o `www.…`.
export const BARE_URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

/**
 * Convierte las URLs sueltas en enlaces. Solo toca el texto fuera de las
 * etiquetas: los `href` que ya construimos no se vuelven a procesar.
 */
function autolink(html) {
  return html
    .split(/(<[^>]*>)/g)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(BARE_URL_RE, (match) => linkHtml(match) ?? match)))
    .join('');
}

/**
 * Vuelve clickeables las URLs de un texto ya pintado (los mensajes del
 * usuario van como texto plano, sin markdown). Arma nodos, nunca HTML: el
 * texto del usuario no puede meter etiquetas.
 */
export function linkifyElement(node) {
  if (!node?.childNodes) return;
  for (const child of [...node.childNodes]) {
    if (child.nodeType !== 3) continue;
    const text = child.nodeValue ?? '';
    if (!/(?:https?:\/\/|www\.)/i.test(text)) continue;
    const fragment = document.createDocumentFragment();
    let last = 0;
    for (const match of text.matchAll(BARE_URL_RE)) {
      const raw = trimUrl(match[0]);
      const href = /^www\./i.test(raw) ? `https://${raw}` : raw;
      if (!isSafeLinkUrl(href)) continue;
      const start = match.index;
      if (start > last) fragment.appendChild(document.createTextNode(text.slice(last, start)));
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = raw;
      fragment.appendChild(anchor);
      last = start + raw.length;
    }
    if (!fragment.childNodes.length) continue;
    if (last < text.length) fragment.appendChild(document.createTextNode(text.slice(last)));
    child.replaceWith(fragment);
  }
}

function inline(text, opts = {}) {
  // Los marcadores internos se borran del texto: si no, el modelo podria
  // forjarlos y meter HTML en el chat.
  let out = escapeHtml(text).replace(/[\uE000\uE001]/g, '');
  const codes = [];
  const links = [];
  out = out.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code);
    return `\uE000${codes.length - 1}\uE000`;
  });
  out = out
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/!\[([^\]]*)\]\(([^\s)]+)\)/g, (match, alt, src) => {
      const safe = safeImageSrc(src, opts);
      if (!safe) return match;
      // El alt puede traer marcadores de codigo inline: se restauran a texto
      // plano para no meter markup dentro del atributo.
      const altText = alt.replace(/\uE000(\d+)\uE000/g, (_, idx) => codes[Number(idx)] ?? '');
      return `<img class="md-img" src="${escapeHtml(safe)}" alt="${altText}" loading="lazy" referrerpolicy="no-referrer">`;
    });
  // Los enlaces del markdown pasan por un marcador: asi el texto del enlace no
  // vuelve al autolink (que lo convertiria en un enlace dentro del enlace).
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) => {
    links.push(`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return `\uE001${links.length - 1}\uE001`;
  });
  out = autolink(out);
  out = out.replace(/\uE001(\d+)\uE001/g, (_, idx) => links[Number(idx)] ?? '');
  return out.replace(/\uE000(\d+)\uE000/g, (_, idx) => {
    const code = codes[Number(idx)];
    const src = autoImageSrc(code, opts);
    if (src) {
      return `<img class="md-img md-img-auto" src="${escapeHtml(src)}" alt="${code}" loading="lazy" referrerpolicy="no-referrer">`;
    }
    // Una URL escrita entre comillas simples tambien es clickeable.
    const link = linkHtml(code);
    if (link) return link;
    return `<code>${code}</code>`;
  });
}

const CELL_PIPE = '';

function splitRow(line) {
  const masked = line.trim().replace(/\\\|/g, CELL_PIPE);
  const inner = masked.replace(/^\s*\|/, '').replace(/\|\s*$/, '');
  return inner.split('|').map((cell) => cell.trim().split(CELL_PIPE).join('|'));
}

function isDelimiterRow(line) {
  if (!line.includes('|')) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

function cellAlign(cell) {
  if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
  if (cell.endsWith(':')) return 'right';
  if (cell.startsWith(':')) return 'left';
  return '';
}

/** Render a Markdown string to safe HTML. */
export function renderMarkdown(text, opts = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let paragraph = [];
  let i = 0;

  const flush = () => {
    if (paragraph.length) {
      out.push(`<p>${inline(paragraph.join(' '), opts)}</p>`);
      paragraph = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(/^\s*```\s*([\w+#.-]*)\s*$/);
    if (fence) {
      flush();
      const lang = fence[1] || '';
      const body = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      const code = body.join('\n');
      out.push(
        `<div class="code-block"><div class="code-bar"><span class="code-lang">${escapeHtml(
          lang || 'texto'
        )}</span><button type="button" class="code-copy">copiar</button></div>` +
          `<pre class="code"><code>${highlight(code, lang)}</code></pre></div>`
      );
      continue;
    }

    if (/^\s*$/.test(line)) {
      flush();
      i += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2], opts)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push('<hr />');
      i += 1;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isDelimiterRow(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map(cellAlign);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      const cols = Math.max(header.length, aligns.length);
      const attr = (idx) => (aligns[idx] ? ` style="text-align:${aligns[idx]}"` : '');
      const cells = (row, tag) =>
        Array.from({ length: cols }, (_, idx) => `<${tag}${attr(idx)}>${inline(row[idx] ?? '', opts)}</${tag}>`).join('');
      out.push(
        `<div class="table-wrap"><table><thead><tr>${cells(header, 'th')}</tr></thead><tbody>` +
          rows.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('') +
          '</tbody></table></div>'
      );
      continue;
    }

    if (/^\s*>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'), opts)}</blockquote>`);
      continue;
    }

    if (/^\s*([-*+])\s+/.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && /^\s*([-*+])\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+])\s+/, ''));
        i += 1;
      }
      out.push(`<ul>${items.map((item) => `<li>${inline(item, opts)}</li>`).join('')}</ul>`);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i += 1;
      }
      out.push(`<ol>${items.map((item) => `<li>${inline(item, opts)}</li>`).join('')}</ol>`);
      continue;
    }

    paragraph.push(line.trim());
    i += 1;
  }
  flush();
  return out.join('\n');
}

/**
 * Adjunta el fallback de las imagenes del markdown: si el archivo no existe (o
 * la URL no carga), el `<img>` se reemplaza por su texto de referencia en vez
 * de dejar un icono roto. CSP no permite handlers inline: se enganchan aca.
 */
export function enhanceImages(container) {
  for (const img of container.querySelectorAll?.('img.md-img') ?? []) {
    if (img.dataset.enhanced) continue;
    img.dataset.enhanced = '1';
    img.addEventListener('error', () => {
      const code = document.createElement('code');
      code.textContent = img.alt || '';
      img.replaceWith(code);
    });
  }
}

/** Render + fallback de imagenes en un nodo (el camino corto para los callers). */
export function setMarkdown(node, text, opts = {}) {
  node.innerHTML = renderMarkdown(text, opts);
  enhanceImages(node);
}

function cleanSpeechLine(line) {
  return line
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[^_\w])_([^_\n]+)_/g, '$1$2');
}

/**
 * Version hablada de una respuesta: deja el texto corrido y saca lo que no se
 * lee bien (bloques de codigo, tablas, marcas de markdown). Recorta a `maxChars`
 * cortando en un limite de oracion, para no mandar una sintesis gigante al TTS.
 */
export function speechText(text, { maxChars = 1500 } = {}) {
  const stripped = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ');
  const lines = stripped.replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.includes('|') && i + 1 < lines.length && isDelimiterRow(lines[i + 1])) {
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) i += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      i += 1;
      continue;
    }
    kept.push(cleanSpeechLine(line));
    i += 1;
  }
  let out = kept.join('\n').replace(/\s+/g, ' ').trim();
  if (out.length > maxChars) {
    const slice = out.slice(0, maxChars);
    const cut = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('; ')
    );
    out = `${(cut > maxChars * 0.5 ? slice.slice(0, cut + 1) : slice).trim()}…`;
  }
  return out;
}
