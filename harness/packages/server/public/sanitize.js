// Saneado de artefactos con allowlist sobre el DOM.
//
// En el navegador —donde corre la consola— se parsea el documento de verdad y se
// recorre el arbol. Un regex no ve lo que ve el parser: `<svg><p><style><img
// src=x onerror=alert(1)>` (mXSS clasico) se reconstruye como un `<img>` real con
// su `onerror`, que un regex sobre el texto no encuentra.
//
// Donde no hay DOM (Node, tests puros) `artifacts.js` usa su fallback por regex;
// esta ruta es la que corre en produccion y se prueba en el navegador
// (`test/artifactsSanitize.test.js`) con un corpus de payloads.
//
// El `<iframe sandbox>` sigue siendo la segunda capa: esto acota lo que entra.

const SVG_DROP = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'handler', 'listener']);
// Los elementos de texto crudo (style/title/textarea/xmp/noscript) son el escondite
// clasico del mXSS: el parser no ve un elemento adentro, deja el markup como
// **texto**, y al re-serializar con `innerHTML` ese texto se puede reconstruir como
// elemento en el proximo parseo. Se van los que no aportan nada a un artefacto.
const HTML_DROP = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'base',
  'meta',
  'link',
  'form',
  'noscript',
  'noembed',
  'noframes',
  'xmp',
  'plaintext',
]);
const HTML_URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'srcdoc', 'poster']);
const SVG_URL_ATTRS = new Set(['href', 'xlink:href', 'src']);
const DANGEROUS_URL = /^\s*(javascript|vbscript|data:text\/html)/i;
// `<style>` y `<title>` se conservan (un artefacto puede traer su CSS), pero si su
// texto esconde markup se van: es el resto de un payload, no estilo.
const RAW_TEXT = new Set(['style', 'title', 'textarea']);
const MARKUP_SMELL = /<[a-z!/?]/i;

export function canUseDom() {
  return typeof DOMParser === 'function' && typeof XMLSerializer === 'function';
}

/** Saca los atributos peligrosos de un elemento (in place). */
function scrubAttrs(node, urlAttrs) {
  for (const attr of [...node.attributes]) {
    const name = attr.name.toLowerCase();
    // Un nombre con caracteres de control es el truco de varios mXSS.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(name) || name.startsWith('on')) {
      node.removeAttribute(attr.name);
      continue;
    }
    if (urlAttrs.has(name) && DANGEROUS_URL.test(attr.value)) node.setAttribute(attr.name, '#');
  }
}

/** Recorre el arbol y saca elementos peligrosos, limpiando los atributos de cada uno. */
function scrubDom(node, drop, urlAttrs) {
  if (!node || !node.children) return;
  for (const child of [...node.children]) {
    if (drop.has(child.tagName.toLowerCase())) {
      child.remove();
      continue;
    }
    // Texto crudo con pinta de markup: el resto de un mXSS.
    if (RAW_TEXT.has(child.tagName.toLowerCase()) && MARKUP_SMELL.test(child.textContent ?? '')) {
      child.remove();
      continue;
    }
    scrubAttrs(child, urlAttrs);
    scrubDom(child, drop, urlAttrs);
  }
}

/**
 * Pre-limpieza textual antes de parsear. Dos motivos: es una capa mas (quita
 * handlers y `<script>` aunque el arbol no los vea) y Chrome **reporta una
 * violacion de CSP** cuando el parser encuentra un `on*=` inerte en un documento
 * creado con `DOMParser`, asi que ensuciar la consola por un payload no sirve.
 */
function preClean(text) {
  return String(text ?? '')
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
}

export function sanitizeSvgDom(source) {
  const doc = new DOMParser().parseFromString(preClean(source), 'image/svg+xml');
  if (doc.querySelector('parsererror')) return '';
  // El elemento raiz es el <svg>: conservarlo, pero sin sus atributos peligrosos
  // (`<svg onload=...>` era el caso que se colaba al recorrer solo los hijos).
  scrubAttrs(doc.documentElement, SVG_URL_ATTRS);
  scrubDom(doc.documentElement, SVG_DROP, SVG_URL_ATTRS);
  return new XMLSerializer().serializeToString(doc.documentElement);
}

export function sanitizeHtmlDom(source) {
  const doc = new DOMParser().parseFromString(preClean(source), 'text/html');
  scrubDom(doc.body, HTML_DROP, HTML_URL_ATTRS);
  return doc.body.innerHTML;
}
