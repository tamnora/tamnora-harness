// Artefactos multiarchivo: un mensaje con `html` + `css` (+ `js`) se puede mirar
// como una sola página, con una pestaña por archivo y el CSS aplicado.
//
// El parseo y el armado del documento son puros (no tocan el DOM) para poder
// testearlos sin navegador. El `<script>` no se inyecta: la vista previa muestra
// la página con su estilo, y el JS queda como pestaña para leerlo (el saneador de
// artefactos ya dropea `script`, así que inyectarlo no tendría efecto).

const LANGS = { html: 'html', htm: 'html', css: 'css', js: 'js', javascript: 'js', mjs: 'js' };
const NAMES = { html: 'index.html', css: 'styles.css', js: 'app.js' };
const TITLES = { html: 'HTML', css: 'CSS', js: 'JS' };
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript' };

/** Lenguaje normalizado de un bloque (`htm` → `html`, `javascript` → `js`). */
export function bundleLang(lang) {
  return LANGS[String(lang ?? '').trim().toLowerCase()] ?? null;
}

/**
 * Junta los bloques de un mensaje en un bundle. Devuelve `null` si no hay al menos
 * dos archivos: un bloque solo ya se lee bien en el visor de siempre.
 */
export function bundleFromBlocks(blocks) {
  const parts = { html: [], css: [], js: [] };
  for (const block of blocks ?? []) {
    const kind = bundleLang(block?.lang);
    const code = String(block?.code ?? '');
    if (!kind || !code.trim()) continue;
    parts[kind].push(code);
  }
  const files = [];
  for (const kind of ['html', 'css', 'js']) {
    if (!parts[kind].length) continue;
    files.push({
      name: NAMES[kind],
      lang: kind,
      title: TITLES[kind],
      type: TYPES[kind],
      code: parts[kind].join('\n\n'),
    });
  }
  if (files.length < 2) return null;
  const porLenguaje = Object.fromEntries(files.map((file) => [file.lang, file.code]));
  return { files, html: porLenguaje.html ?? '', css: porLenguaje.css ?? '', js: porLenguaje.js ?? '' };
}

/**
 * CSS listo para meter en un `<style>`. `</style` se escapa para que un comentario
 * o un `content:` del CSS no pueda cerrar el bloque e inyectar markup.
 */
export function bundleStyle(css) {
  return String(css ?? '').replace(/<\/style/gi, '<\\/style');
}
