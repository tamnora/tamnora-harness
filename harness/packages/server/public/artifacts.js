// Artefactos del chat: el agente puede pegar un SVG o un HTML en un bloque de
// codigo y la consola lo renderiza en el mensaje, en el lugar (como hacen
// otros agentes). Sin esto el modelo tiene que escribir un archivo, levantar
// un servidor y pedirle al usuario que abra el panel de vista previa.
//
// Seguridad (el codigo del modelo es contenido, no confianza):
// - El SVG se muestra como <img> con una data URL: dentro de un <img> el SVG
//   es inerte (no ejecuta scripts) y su <style> no alcanza al resto de la
//   consola (en el DOM, si alcanzaria).
// - El HTML va en un iframe con sandbox: origen opaco, sin formularios, sin
//   navegacion superior ni popups, y con la CSP de la consola.
// - El codigo entra siempre como texto (textContent), nunca como HTML.

import { $, el } from './core.js';
import { highlight } from './markdown.js';
import { canUseDom, sanitizeHtmlDom, sanitizeSvgDom } from './sanitize.js';
import { bundleFromBlocks, bundleStyle } from './artifactBundle.js';
import { lineFromHash, renderGutter, setupCodeView } from './codeView.js';

const SVG_LANGS = new Set(['svg', 'svg+xml']);
const HTML_LANGS = new Set(['html', 'htm']);

/** Tipo de artefacto que corresponde a un lenguaje de bloque de codigo. */
export function artifactKind(lang) {
  const value = String(lang ?? '').trim().toLowerCase();
  if (SVG_LANGS.has(value)) return 'svg';
  if (HTML_LANGS.has(value)) return 'html';
  return null;
}

/** Lenguaje con el que el visor resalta el código de cada tipo de artefacto. */
export function artifactLang(kind) {
  if (kind === 'svg') return 'xml';
  if (kind === 'html') return 'html';
  return '';
}

/**
 * Le saca al SVG lo que puede ejecutar codigo o romper la consola: scripts,
 * manejadores de evento, `foreignObject`, animaciones que escriben atributos
 * y enlaces `javascript:`.
 */
export function sanitizeSvg(source) {
  // En el navegador manda el allowlist sobre el DOM (ver `sanitize.js`); el regex
  // de abajo queda para Node, donde no hay parser.
  if (canUseDom()) return sanitizeSvgDom(source);
  let out = String(source ?? '');
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  out = out.replace(/<!DOCTYPE[^>]*>/gi, '');
  out = out.replace(/<!ENTITY[\s\S]*?>/gi, '');
  out = out.replace(/<script[\s\S]*?<\/script\s*>/gi, '');
  out = out.replace(/<script[^>]*\/?>/gi, '');
  out = out.replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '');
  out = out.replace(/<foreignObject[^>]*\/?>/gi, '');
  // `<set attributeName="onload" ...>` y `<animate ...>` pueden escribir
  // atributos: si el atributo es peligroso, se va el elemento entero.
  out = out.replace(/<(set|animate|animateTransform|animateMotion)\b[^>]*>/gi, (tag) =>
    /\battributeName\s*=\s*["']?\s*(on\w+|href|xlink:href)\b/i.test(tag) ? '' : tag
  );
  out = out.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  out = out.replace(/(href|xlink:href)\s*=\s*"\s*javascript:[^"]*"/gi, '$1="#"');
  out = out.replace(/(href|xlink:href)\s*=\s*'\s*javascript:[^']*'/gi, '$1="#"');
  out = out.replace(/(href|xlink:href)\s*=\s*javascript:[^\s>]*/gi, '$1="#"');
  return out;
}

/** Data URL de un SVG (base64, UTF-8). Se muestra en un <img>: es inerte. */
export function svgDataUrl(source) {
  const bytes = new TextEncoder().encode(String(source ?? ''));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * HTML sin scripts ni manejadores: se usa en el preview y cuando el
 * artefacto se abre fuera (una pestaña nueva). El preview del chat va en un
 * iframe con sandbox, asi que este no necesita estar tan cerrado.
 */
export function sanitizeHtml(source) {
  if (canUseDom()) return sanitizeHtmlDom(source);
  let out = String(source ?? '');
  out = out.replace(/<script[\s\S]*?<\/script\s*>/gi, '');
  out = out.replace(/<script[^>]*\/?>/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
  out = out.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  out = out.replace(/(href|src|action)\s*=\s*"\s*javascript:[^"]*"/gi, '$1="#"');
  out = out.replace(/(href|src|action)\s*=\s*'\s*javascript:[^']*'/gi, '$1="#"');
  return out;
}

function blobUrl(source, type) {
  return URL.createObjectURL(new Blob([String(source ?? '')], { type }));
}

/** Escapa un texto para meterlo en un atributo HTML entre comillas dobles. */
function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Documento que se abre fuera de la consola: un envoltorio sin scripts que
 * embebe el artefacto en un iframe sandbox (opaque origin) o, para el SVG, en un
 * `<img>` (inerte). Abrir el HTML saneado como documento de origen `blob:` le
 * devolvería el origen de la consola: una evasión del saneado por regex dejaría
 * de estar contenida. El sandbox viaja con el artefacto.
 */
export function externalDocument({ kind = null, code = '' } = {}) {
  if (kind === 'svg') {
    return (
      '<!doctype html><meta charset="utf-8"><title>svg</title>' +
      '<style>html,body{margin:0;height:100%;background:#fff}img{display:block;max-width:100%;max-height:100vh;margin:auto}</style>' +
      `<img alt="svg" src="${svgDataUrl(sanitizeSvg(code))}">`
    );
  }
  if (kind === 'html') {
    return (
      '<!doctype html><meta charset="utf-8"><title>artefacto</title>' +
      '<style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style>' +
      `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${escapeAttr(sanitizeHtml(code))}"></iframe>`
    );
  }
  return null;
}

/** Abre el artefacto en una pestaña nueva, siempre detrás de un sandbox. */
function openExternal(code, kind) {
  const wrapper = externalDocument({ kind, code });
  const url = wrapper ? blobUrl(wrapper, 'text/html') : blobUrl(code, 'text/plain');
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function artifactBar(kind) {
  const bar = el('div', 'artifact-bar');
  bar.appendChild(el('span', 'artifact-tag', kind === 'svg' ? 'SVG' : 'HTML'));
  const actions = el('div', 'artifact-actions');
  bar.appendChild(actions);
  return { bar, actions };
}

function sourceDetails() {
  const details = el('details', 'artifact-source');
  details.appendChild(el('summary', '', 'ver código'));
  return details;
}

/**
 * Reemplaza los bloques de codigo `svg`/`html` por su version renderizada.
 * Devuelve cuantos artefactos dibujo (0 si no habia ninguno).
 */
export function enhanceArtifacts(container) {
  if (!container?.querySelectorAll) return 0;
  const blocks = [...container.querySelectorAll('.code-block')].filter((block) => !block.closest('.artifact'));
  // Los archivos del bundle se leen **antes** de mover el HTML a su artefacto: si
  // se leyera despues, el bloque html ya no estaria en el contenedor.
  const bundle = bundleFromBlocks(
    [...container.querySelectorAll('.code-block')].map((block) => ({
      lang: block.querySelector('.code-lang')?.textContent ?? '',
      code: block.querySelector('pre code')?.textContent ?? '',
    }))
  );
  let count = 0;
  for (const block of blocks) {
    const kind = artifactKind(block.querySelector('.code-lang')?.textContent ?? '');
    if (!kind) continue;
    const code = block.querySelector('pre code')?.textContent ?? '';
    if (!code.trim()) continue;
    const artifact = kind === 'svg' ? buildSvg(code) : buildHtml(code);
    if (!artifact) continue;
    // El artefacto va en el lugar del bloque y el bloque (el codigo) se
    // esconde adentro: primero se inserta, despues se mueve.
    block.parentNode?.insertBefore(artifact, block);
    artifact.querySelector('.artifact-source')?.appendChild(block);
    count += 1;
  }
  // Todo bloque de código (también los de un artefacto) se puede abrir en el
  // visor: ahí está el código con resaltado y, si es html/svg, la vista previa.
  for (const block of container.querySelectorAll('.code-block')) addViewerButton(block);
  // Un mensaje con html + css (+ js) suma `página`: una sola vista con el CSS
  // aplicado y una pestaña por archivo.
  if (bundle) addBundleButton(blocks[0] ?? container.querySelector('.code-block'), bundle);
  return count;
}

/** Botón `página` en la barra de un bloque: abre el bundle completo en el visor. */
export function addBundleButton(block, bundle) {
  const bar = block?.querySelector?.('.code-bar');
  if (!bar || bar.querySelector('.code-bundle')) return false;
  const actions = bar.querySelector('.code-actions') ?? bar;
  const open = el('button', 'code-bundle', 'página');
  open.type = 'button';
  open.title = `ver la página con sus ${bundle.files.length} archivos (html + css)`;
  open.setAttribute('aria-label', 'ver los archivos juntos como una página');
  open.addEventListener('click', () => openBundleViewer(bundle));
  actions.appendChild(open);
  return true;
}

/**
 * Suma el botón `ampliar` a la barra de un bloque de código. El botón `copiar`
 * se mueve a un contenedor de acciones para que `space-between` siga dejando el
 * lenguaje a la izquierda y las acciones a la derecha.
 */
export function addViewerButton(block) {
  const bar = block?.querySelector?.('.code-bar');
  if (!bar || bar.querySelector('.code-open')) return false;
  let actions = bar.querySelector('.code-actions');
  if (!actions) {
    actions = el('div', 'code-actions');
    const copy = bar.querySelector('.code-copy');
    if (copy) actions.appendChild(copy);
    bar.appendChild(actions);
  }
  const open = el('button', 'code-open', 'ampliar');
  open.type = 'button';
  open.title = 'ver el código en grande';
  open.setAttribute('aria-label', 'ver el código en grande');
  open.addEventListener('click', () => openBlockViewer(block));
  actions.appendChild(open);
  return true;
}

/** Abre el visor para un bloque de código ya renderizado en el chat. */
export function openBlockViewer(block) {
  const lang = block?.querySelector('.code-lang')?.textContent?.trim() ?? '';
  const code = block?.querySelector('pre code')?.textContent ?? '';
  const kind = artifactKind(lang);
  return openViewer({
    code,
    kind,
    lang: kind ? artifactLang(kind) : lang,
    title: kind ? kind.toUpperCase() : lang || 'código',
  });
}

function buildSvg(code) {
  const safe = sanitizeSvg(code);
  if (!/<svg[\s>]/i.test(safe)) return null;
  const wrap = el('div', 'artifact');
  wrap.dataset.kind = 'svg';
  const { bar, actions } = artifactBar('svg');
  const preview = el('div', 'artifact-preview');
  const img = el('img', 'artifact-img');
  img.alt = 'dibujo svg';
  img.loading = 'lazy';
  img.src = svgDataUrl(safe);
  preview.appendChild(img);

  const ver = el('button', 'artifact-btn', 'ver');
  ver.type = 'button';
  ver.title = 'ver el dibujo y su código en grande';
  ver.addEventListener('click', () => openViewer({ kind: 'svg', code, lang: 'xml', title: 'SVG' }));
  actions.appendChild(ver);

  const open = el('button', 'artifact-btn', 'abrir');
  open.type = 'button';
  open.addEventListener('click', () => openExternal(code, 'svg'));
  actions.appendChild(open);
  wrap.append(bar, preview, sourceDetails());
  return wrap;
}

function buildHtml(code) {
  const wrap = el('div', 'artifact');
  wrap.dataset.kind = 'html';
  const { bar, actions } = artifactBar('html');
  const preview = el('div', 'artifact-preview');
  const frame = el('iframe', 'artifact-frame');
  frame.title = 'previsualización html';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.srcdoc = sanitizeHtml(code);
  preview.appendChild(frame);

  const ver = el('button', 'artifact-btn', 'ver');
  ver.type = 'button';
  ver.title = 'ver la página y su código en grande';
  ver.addEventListener('click', () => openViewer({ kind: 'html', code, lang: 'html', title: 'HTML' }));
  actions.appendChild(ver);

  const open = el('button', 'artifact-btn', 'abrir');
  open.type = 'button';
  open.addEventListener('click', () => openExternal(code, 'html'));
  actions.appendChild(open);
  wrap.append(bar, preview, sourceDetails());
  return wrap;
}

/* --- visor en modal (código + vista previa) ------------------------------- */

// Un solo visor para todo: los artefactos del chat y cualquier bloque de código.
// El código entra como texto y el preview va saneado en un iframe sandbox, así
// que abrir en grande no relaja nada de lo que ya hace el render en el mensaje.

const VIEWER_TITLE = { svg: 'SVG', html: 'HTML' };

// `file` (opcional) es la ruta relativa cuando el artefacto es un archivo del
// workspace: con eso el visor ofrece `editar`, que delega en el visor de archivos.
const viewerState = { kind: null, code: '', lang: '', tab: 'code', file: null, bundle: null };

let viewerWired = false;

function viewerEls() {
  return {
    modal: $('#viewer-modal'),
    title: $('#viewer-title'),
    meta: $('#viewer-meta'),
    code: $('#viewer-code'),
    gutter: $('#viewer-gutter'),
    source: $('#viewer-source'),
    stage: $('#viewer-stage'),
    frame: $('#viewer-frame'),
    image: $('#viewer-image'),
    device: $('#viewer-device'),
    tabCode: $('#viewer-tab-code'),
    tabPreview: $('#viewer-tab-preview'),
    copy: $('#viewer-copy'),
    download: $('#viewer-download'),
    open: $('#viewer-open'),
    edit: $('#viewer-edit'),
    max: $('#viewer-max'),
    close: $('#viewer-close'),
    files: $('#viewer-files'),
  };
}

/** Archivo del bundle a la vista (o `null` si el visor abrió un solo artefacto). */
function activeBundleFile() {
  if (!viewerState.bundle) return null;
  return viewerState.bundle.files[viewerState.bundle.index] ?? null;
}

/**
 * Documento de la vista previa de un bundle: el CSS y el HTML saneados por
 * separado. Van por separado porque `sanitizeHtml` devuelve el `<body>`: un
 * `<style>` al principio del texto lo mandaría al `<head>` y se perdería.
 */
export function bundlePreviewHtml(bundle) {
  if (!bundle) return '';
  const estilo = bundleStyle(bundle.css);
  const cuerpo = sanitizeHtml(bundle.html ?? '');
  return `${estilo.trim() ? `<style>${estilo}</style>` : ''}${cuerpo}`;
}

/**
 * Dibuja las pestañas por archivo del bundle. Se arman una sola vez por apertura:
 * cambiar de archivo solo repinta el código y el estado activo.
 */
function renderViewerFiles() {
  const node = viewerEls().files;
  if (!node) return;
  node.textContent = '';
  node.hidden = !viewerState.bundle;
  for (const [index, file] of (viewerState.bundle?.files ?? []).entries()) {
    const tab = el('button', `btn viewer-tab${index === viewerState.bundle.index ? ' is-active' : ''}`, file.name);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(index === viewerState.bundle.index));
    tab.addEventListener('click', () => selectViewerFile(index));
    node.appendChild(tab);
  }
}

/** Cambia el archivo que muestra la pestaña `código` del bundle. */
export function selectViewerFile(index) {
  if (!viewerState.bundle) return;
  const total = viewerState.bundle.files.length;
  if (!Number.isInteger(index) || index < 0 || index >= total) return;
  viewerState.bundle.index = index;
  renderViewerFiles();
  renderViewer();
}

function viewerBytes(code) {
  return new TextEncoder().encode(code).length;
}

function viewerFileName() {
  const ext = viewerState.kind === 'svg' ? 'svg' : viewerState.kind === 'html' ? 'html' : 'txt';
  return `artefacto.${ext}`;
}

function setViewerTab(tab) {
  viewerState.tab = tab === 'preview' && viewerState.kind ? 'preview' : 'code';
  renderViewer();
}

function setViewerMax(on) {
  const els = viewerEls();
  els.modal?.classList.toggle('preview-maximized', on);
  els.max?.setAttribute('aria-pressed', String(on));
  if (els.max) els.max.title = on ? 'restaurar' : 'maximizar';
}

function renderViewer() {
  const els = viewerEls();
  if (!els.modal) return;
  const hasPreview = Boolean(viewerState.kind);
  const preview = viewerState.tab === 'preview' && hasPreview;
  // Con un bundle el código visible es el del archivo elegido; la vista previa
  // sigue siendo el documento combinado que quedó en `viewerState.code`.
  const archivo = activeBundleFile();
  const code = archivo ? archivo.code : viewerState.code;
  const lang = archivo ? archivo.lang : viewerState.lang;

  renderViewerFiles();
  els.title.textContent = viewerState.bundle
    ? 'página'
    : VIEWER_TITLE[viewerState.kind] ?? (viewerState.lang || 'código');
  const lines = code ? code.split('\n').length : 0;
  const detalle = viewerState.bundle
    ? `${viewerState.bundle.files.length} archivos · ${archivo?.name ?? ''} · ${lines} líneas`
    : `${lines} línea${lines === 1 ? '' : 's'} · ${viewerBytes(code)} bytes`;
  els.meta.textContent = detalle;

  if (els.edit) els.edit.hidden = !viewerState.file;

  els.tabCode.hidden = !hasPreview;
  els.tabPreview.hidden = !hasPreview;
  els.tabCode.classList.toggle('is-active', !preview);
  els.tabPreview.classList.toggle('is-active', preview);
  els.tabCode.setAttribute('aria-selected', String(!preview));
  els.tabPreview.setAttribute('aria-selected', String(preview));
  els.tabCode.tabIndex = preview ? -1 : 0;
  els.tabPreview.tabIndex = preview ? 0 : -1;

  // Código: gutter + resaltado. Sin lenguaje, texto crudo (nunca HTML).
  const gutterLines = code.replace(/\r\n?/g, '\n').split('\n');
  renderGutter(els.gutter, gutterLines.length);
  if (lang) els.source.innerHTML = highlight(code, lang);
  else els.source.textContent = code;
  els.code.classList.toggle('has-lang', Boolean(lang));
  els.code.hidden = preview;

  els.stage.hidden = !preview;
  els.device.hidden = viewerState.kind !== 'html';
  els.device.value = 'auto';
  els.stage.dataset.device = 'auto';
  els.frame.style.width = '100%';

  if (!preview) {
    els.frame.srcdoc = '';
    els.image.removeAttribute('src');
    setViewerMax(false);
    return;
  }

  if (viewerState.kind === 'svg') {
    els.image.src = svgDataUrl(sanitizeSvg(viewerState.code));
    els.image.alt = 'vista previa del svg';
    els.image.hidden = false;
    els.frame.hidden = true;
    els.frame.srcdoc = '';
  } else {
    // Un bundle ya viene saneado por partes (ver `bundlePreviewHtml`).
    els.frame.srcdoc = viewerState.bundle ? bundlePreviewHtml(viewerState.bundle) : sanitizeHtml(viewerState.code);
    els.frame.hidden = false;
    els.image.hidden = true;
    els.image.removeAttribute('src');
  }
}

function copyViewerCode() {
  const els = viewerEls();
  if (!navigator.clipboard) return;
  const code = activeBundleFile()?.code ?? viewerState.code;
  navigator.clipboard.writeText(code).then(() => {
    const label = els.copy.textContent;
    els.copy.textContent = 'copiado';
    setTimeout(() => (els.copy.textContent = label), 1200);
  });
}

function downloadViewerCode() {
  const archivo = activeBundleFile();
  const type = archivo
    ? archivo.type
    : viewerState.kind === 'html'
      ? 'text/html'
      : viewerState.kind === 'svg'
        ? 'image/svg+xml'
        : 'text/plain';
  const url = blobUrl(archivo ? archivo.code : viewerState.code, type);
  const link = el('a');
  link.href = url;
  link.download = archivo ? archivo.name : viewerFileName();
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function openViewerExternal() {
  if (viewerState.bundle) {
    openBundleExternal(viewerState.bundle);
    return;
  }
  openExternal(viewerState.code, viewerState.kind);
}

/**
 * Abre el bundle en una pestaña. Mismo patrón que `openExternal`: el documento va
 * dentro de un `<iframe sandbox>` y no como documento `blob:` propio, así no
 * hereda el origen de la consola.
 */
function openBundleExternal(bundle) {
  const wrapper =
    '<!doctype html><meta charset="utf-8"><title>página</title>' +
    '<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" ' +
    'style="border:0;width:100%;height:100vh" ' +
    `srcdoc="${escapeAttr(bundlePreviewHtml(bundle))}"></iframe>`;
  const url = blobUrl(wrapper, 'text/html');
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Se arma en `wireViewer()` y no al importar: en Node no hay `document` y los
// tests puros importan este archivo.
let viewerCodeView = null;

function wireViewer() {
  if (viewerWired) return;
  const els = viewerEls();
  if (!els.modal) return;
  viewerWired = true;

  // Buscar (Ctrl/Cmd+F), ajustar el ancho y lineas clickeables, igual que en el
  // visor de archivos. Aca el click no escribe el hash: el artefacto no es un
  // archivo, asi que un `#L12` apuntaria al visor equivocado.
  viewerCodeView = setupCodeView({
    modal: $('#viewer-modal'),
    codeView: $('#viewer-code'),
    gutter: $('#viewer-gutter'),
    source: $('#viewer-source'),
    searchBox: $('#viewer-search'),
    searchInput: $('#viewer-search-input'),
    searchCount: $('#viewer-search-count'),
    wrapButton: $('#viewer-wrap'),
    permalink: false,
  });

  els.close.addEventListener('click', () => els.modal.close());
  els.tabCode.addEventListener('click', () => setViewerTab('code'));
  els.tabPreview.addEventListener('click', () => setViewerTab('preview'));
  els.copy.addEventListener('click', copyViewerCode);
  els.download.addEventListener('click', downloadViewerCode);
  els.open.addEventListener('click', openViewerExternal);
  els.edit?.addEventListener('click', openViewerEdit);
  els.max.addEventListener('click', () => setViewerMax(!els.modal.classList.contains('preview-maximized')));
  els.device.addEventListener('change', () => {
    const value = els.device.value || 'auto';
    els.stage.dataset.device = value;
    els.frame.style.width = value === 'auto' ? '100%' : `${value}px`;
  });
  els.modal.addEventListener('click', (event) => {
    if (event.target === els.modal) els.modal.close();
  });
  // Al cerrar se suelta el iframe: un artefacto con audio o animación no puede
  // seguir corriendo escondido detrás del modal.
  els.modal.addEventListener('close', () => {
    setViewerMax(false);
    els.frame.srcdoc = '';
    els.image.removeAttribute('src');
    els.stage.hidden = true;
    els.device.hidden = true;
  });
}


/**
 * Abre el visor con un artefacto (`kind`: `svg` | `html`) o con código suelto.
 * Devuelve el estado que quedó a la vista (o `null` si no hay modal en la página).
 */
export function openViewer({ code = '', kind = null, lang = '', title = '', file = null } = {}) {
  const modal = $('#viewer-modal');
  if (!modal) return null;
  wireViewer();
  const normalized = kind === 'svg' || kind === 'html' ? kind : null;
  viewerState.kind = normalized;
  viewerState.file = file ? String(file) : null;
  viewerState.code = String(code ?? '');
  viewerState.lang = normalized ? artifactLang(normalized) : String(lang ?? '').trim();
  viewerState.tab = normalized ? 'preview' : 'code';
  // Cualquier otro artefacto cierra el bundle: las pestañas por archivo no aplican.
  viewerState.bundle = null;
  renderViewer();
  if (title) $('#viewer-title').textContent = title;
  if (!modal.open) modal.showModal();
  const linea = lineFromHash();
  if (linea) viewerCodeView.gotoLine(linea);
  return { ...viewerState };
}

/**
 * Abre un bundle (html + css + js) como una página: el visor arranca en la vista
 * previa, con el CSS aplicado, y cada archivo tiene su pestaña de código.
 */
export function openBundleViewer(bundle) {
  if (!bundle?.files?.length) return null;
  const state = openViewer({ code: '', kind: 'html', lang: 'html', title: 'página' });
  if (!state) return null;
  viewerState.bundle = { files: bundle.files, index: 0, html: bundle.html ?? '', css: bundle.css ?? '' };
  viewerState.tab = 'preview';
  renderViewer();
  $('#viewer-title').textContent = 'página';
  return { ...viewerState };
}

/**
 * Editar el artefacto cuando es un archivo del workspace: cierra este visor y abre
 * el de archivos (`#file-modal`) en modo edicion, que ya tiene guardar, descargar y
 * renombrar. Un artefacto del chat (sin archivo) no lo ofrece.
 */
async function openViewerEdit() {
  const relPath = viewerState.file;
  if (!relPath) return;
  const { openFilePreview, startFileEdit } = await import('./explorer.js');
  $('#viewer-modal')?.close();
  await openFilePreview(relPath, relPath.split('/').pop());
  startFileEdit();
}
