import { restorePreviewMax } from './app.js';
import { panels, setStatusText } from './chrome.js';
import { refreshDbSchema, refreshXpConfig } from './settings.js';
import { $, api, button, clear, el, emptyState, getCsrfToken, icon, showConfirm, showPrompt, state, storage } from './core.js';
import { fileIconMeta } from './fileIcons.js';
import { renderGutter } from './codeView.js';
import { mdImageOpts } from './chatFormat.js';
import { escapeHtml, highlight, renderMarkdown } from './markdown.js';
import { defaultDiffView, parseUnifiedDiff, renderSideBySide } from './diffView.js';
import { ansiRuns, ansiText, hasAnsi } from './ansi.js';

/* --- explorer (right panel) ----------------------------------------------- */

export const explorer = $('#explorer');
export const explorerTree = $('#explorer-tree');
export const explorerRoot = $('#explorer-root');
export const explorerFilter = $('#explorer-filter');
export const explorerStatus = $('#explorer-status');

export function setExplorerStatus(text, isError = false) {
  setStatusText(explorerStatus, text, isError);
}

export function setExplorerOpen(open) {
  state.explorerOpen = open;
  explorer.hidden = !open;
  panels.explorer.resizer.hidden = !open;
  if (!open) restorePreviewMax?.();
  const handle = $('#explorer-handle');
  if (handle) {
    handle.hidden = open;
    handle.setAttribute('aria-pressed', String(open));
  }
  storage.set('tamnora-explorer-open', open ? '1' : '0');
  if (open) refreshExplorerMode();
}

export function fileListUrl(relPath) {
  const params = new URLSearchParams({ root: state.cwd, path: relPath });
  return `/api/files?${params}`;
}

export async function loadTreeDir(relPath, container) {
  clear(container);
  const placeholder = el('li', 'tree-empty muted', 'cargando…');
  container.appendChild(placeholder);
  const data = await api(fileListUrl(relPath)).catch((error) => {
    placeholder.textContent = error.message;
    return null;
  });
  if (!data) return;
  clear(container);
  if (!data.entries.length) {
    container.appendChild(el('li', 'tree-empty muted', '(vacío)'));
    return;
  }
  for (const entry of data.entries) container.appendChild(treeRow(entry, relPath));
  applyTreeFilter();
}

export function joinPath(base, name) {
  return base ? `${base}/${name}` : name;
}

export function treeRow(entry, parentPath) {
  const full = joinPath(parentPath, entry.name);
  const li = el('li');
  const row = el('div', `tree-row ${entry.type}`);
  const twisty = el('span', 'tw');
  const glyph = entry.type === 'dir' ? { icon: 'folder', kind: '' } : fileIconMeta(entry.name);
  const iconClass = glyph.kind ? `fi kind-${glyph.kind}` : 'fi';
  row.append(twisty, icon(glyph.icon, 15, iconClass), el('span', 'tree-name', entry.name));
  li.appendChild(row);

  if (entry.type === 'dir') {
    twisty.appendChild(icon('chevron-right', 14));
    let children = null;
    row.addEventListener('click', async () => {
      const open = !li.classList.contains('open');
      li.classList.toggle('open', open);
      clear(twisty);
      twisty.appendChild(icon(open ? 'chevron-down' : 'chevron-right', 14));
      if (open && !children) {
        children = el('ul', 'tree');
        li.appendChild(children);
        await loadTreeDir(full, children);
      }
    });
    row.appendChild(dirActionsButton(full, entry.name));
  } else {
    row.addEventListener('click', () => openFilePreview(full, entry.name, entry.size));
  }
  return li;
}

/** Botón `⋮` de una carpeta: crear/subir adentro, renombrar y borrar. */
function dirActionsButton(full, name) {
  const actions = el('button', 'tree-actions');
  actions.type = 'button';
  actions.title = 'acciones de la carpeta';
  actions.setAttribute('aria-label', `acciones de ${name}`);
  actions.appendChild(icon('dots-vertical', 15));
  actions.addEventListener('click', (event) => {
    event.stopPropagation();
    showRowMenu(actions, [
      { label: 'nuevo archivo aquí', onClick: () => createEntry(full, 'file') },
      { label: 'nueva carpeta aquí', onClick: () => createEntry(full, 'dir') },
      { label: 'subir aquí', onClick: () => pickUpload(full) },
      { label: 'renombrar', onClick: () => renameEntry(full, name) },
      { label: 'eliminar', danger: true, onClick: () => deleteEntry(full, name, true) },
    ]);
  });
  return actions;
}

/* --- menu contextual de filas -------------------------------------------- */

let rowMenuEl = null;

function onRowMenuDocEvent(event) {
  if (event.type === 'keydown' && event.key !== 'Escape') return;
  if (event.type === 'click' && rowMenuEl?.contains(event.target)) return;
  closeRowMenu();
}

export function closeRowMenu() {
  if (!rowMenuEl) return;
  rowMenuEl.remove();
  rowMenuEl = null;
  document.removeEventListener('click', onRowMenuDocEvent);
  document.removeEventListener('keydown', onRowMenuDocEvent);
}

export function showRowMenu(anchor, items) {
  closeRowMenu();
  const menu = el('div', 'row-menu');
  for (const item of items) {
    const btn = button(item.label, () => {
      closeRowMenu();
      item.onClick();
    }, item.danger ? 'row-menu-item danger' : 'row-menu-item');
    menu.appendChild(btn);
  }
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  menu.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  rowMenuEl = menu;
  // El click que abre el menu sigue propagandose: los listeners se enganchan
  // recien cuando ese evento terminó.
  setTimeout(() => {
    document.addEventListener('click', onRowMenuDocEvent);
    document.addEventListener('keydown', onRowMenuDocEvent);
  }, 0);
}

/* --- CRUD de archivos ----------------------------------------------------- */

export function rawFileUrl(relPath, { download = false } = {}) {
  const params = new URLSearchParams({ root: state.cwd, path: relPath });
  if (download) params.set('download', '1');
  return `/api/files/raw?${params}`;
}

function fileApiError(error) {
  setExplorerStatus(error.message, true);
  return null;
}

export async function createEntry(dirPath, type) {
  const label = type === 'dir' ? 'Nombre de la carpeta' : 'Nombre del archivo';
  const name = await showPrompt(label, { title: type === 'dir' ? 'nueva carpeta' : 'nuevo archivo', placeholder: type === 'dir' ? 'docs' : 'notas.md' });
  if (!name) return;
  const data = await api('/api/files/create', {
    method: 'POST',
    body: { root: state.cwd, path: joinPath(dirPath, name), type },
  }).catch(fileApiError);
  if (!data) return;
  setExplorerStatus(`creado ${data.path}`);
  refreshExplorer();
}

export async function renameEntry(relPath, name) {
  const next = await showPrompt('Nuevo nombre', { title: 'renombrar', value: name, confirmLabel: 'renombrar' });
  if (!next || next === name) return;
  const data = await api('/api/files/rename', {
    method: 'POST',
    body: { root: state.cwd, path: relPath, name: next },
  }).catch(fileApiError);
  if (!data) return;
  setExplorerStatus(`renombrado a ${data.path}`);
  refreshExplorerMode();
  if (filePreviewState.current?.relPath === relPath) $('#file-modal').close();
}

export async function deleteEntry(relPath, name, isDir = false) {
  const what = isDir ? 'la carpeta' : 'el archivo';
  const ok = await showConfirm(
    `Se va a eliminar ${what} «${name}»${isDir ? ' y todo su contenido' : ''}. Escribí «eliminar» para confirmar.`,
    {
      title: `eliminar ${isDir ? 'carpeta' : 'archivo'}`,
      confirmLabel: 'eliminar',
      danger: true,
      confirmPhrase: 'eliminar',
    }
  );
  if (!ok) return;
  const data = await api('/api/files', { method: 'DELETE', body: { root: state.cwd, path: relPath } }).catch(fileApiError);
  if (!data) return;
  setExplorerStatus(`eliminado ${data.deleted}`);
  if (filePreviewState.current?.relPath === relPath) $('#file-modal').close();
  refreshExplorerMode();
}

/* subir archivos: el input vive en index.html; `uploadTarget` es la carpeta. */

let uploadTarget = '';

export function pickUpload(dirPath = '') {
  uploadTarget = dirPath;
  $('#files-upload-input').click();
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.readAsDataURL(file);
  });
}

export async function uploadFiles(files, dirPath = uploadTarget) {
  for (const file of files) {
    const data = await fileToBase64(file).catch((error) => ({ error }));
    if (data?.error) {
      setExplorerStatus(`error leyendo ${file.name}`, true);
      continue;
    }
    const done = await api('/api/files/upload', {
      method: 'POST',
      body: { root: state.cwd, path: joinPath(dirPath, file.name), data },
    }).catch(fileApiError);
    if (done) setExplorerStatus(`subido ${done.path}`);
  }
  refreshExplorer();
}

export async function refreshExplorer() {
  if (!state.explorerOpen) return;
  explorerRoot.textContent = state.cwd || '—';
  explorerRoot.title = state.cwd || '';
  explorerFilter.value = '';
  if (!state.cwd) {
    clear(explorerTree);
    setExplorerStatus('sin carpeta de trabajo', true);
    return;
  }
  setExplorerStatus('cargando…');
  const data = await api(fileListUrl('')).catch((error) => {
    setExplorerStatus(error.message, true);
    return null;
  });
  if (!data) return;
  clear(explorerTree);
  if (!data.entries.length) explorerTree.appendChild(el('li', 'tree-empty muted', '(vacío)'));
  for (const entry of data.entries) explorerTree.appendChild(treeRow(entry, ''));
  const dirs = data.entries.filter((e) => e.type === 'dir').length;
  const files = data.entries.length - dirs;
  setExplorerStatus(`${files} archivos · ${dirs} carpetas`);
}

export function matchesFilter(name, query) {
  return name.toLowerCase().includes(query);
}

export function applyTreeFilter() {
  const query = explorerFilter.value.trim().toLowerCase();
  const walk = (ul) => {
    let visible = false;
    for (const li of ul.children) {
      if (!li.querySelector(':scope > .tree-row')) continue;
      const name = li.querySelector(':scope > .tree-row .tree-name')?.textContent ?? '';
      const childUl = li.querySelector(':scope > .tree');
      const childVisible = childUl ? walk(childUl) : false;
      const show = !query || matchesFilter(name, query) || childVisible;
      li.hidden = !show;
      if (show && query && childUl && childVisible && !li.classList.contains('open')) {
        li.classList.add('open');
        refreshTwisty(li, true);
      }
      visible = visible || show;
    }
    return visible;
  };
  walk(explorerTree);
}

export function refreshTwisty(li, open) {
  const twisty = li.querySelector(':scope > .tree-row .tw');
  if (!twisty) return;
  clear(twisty);
  twisty.appendChild(icon(open ? 'chevron-down' : 'chevron-right', 14));
}

export const filePreviewState = { current: null, kind: null, lang: null, loaded: false, open: false, content: '', truncated: false };

export const filePreviewTools = setupPreviewTools({
  container: $('#file-modal'),
  stage: $('#file-stage'),
  frame: $('#file-frame'),
  select: $('#file-device'),
  maxButton: $('#file-max'),
});

export function filePreviewKind(name) {
  if (/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(name)) return 'image';
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.(html?)$/i.test(name)) return 'frame';
  if (/\.(md|markdown)$/i.test(name)) return 'markdown';
  return null;
}

/** Marca la pestaña activa del visor de archivos (`code` | `preview`). */
export function setFileTabUi(tab) {
  const preview = tab === 'preview';
  const codeTab = $('#file-tab-code');
  const previewTab = $('#file-tab-preview');
  codeTab?.classList.toggle('is-active', !preview);
  previewTab?.classList.toggle('is-active', preview);
  codeTab?.setAttribute('aria-selected', String(!preview));
  previewTab?.setAttribute('aria-selected', String(preview));
  if (codeTab) codeTab.tabIndex = preview ? -1 : 0;
  if (previewTab) previewTab.tabIndex = preview ? 0 : -1;
}


export const CODE_LANGS = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'ts', tsx: 'ts',
  json: 'json',
  css: 'css',
  html: 'html', htm: 'html',
  xml: 'xml', svg: 'xml',
  yml: 'yaml', yaml: 'yaml',
  sh: 'bash', bash: 'bash',
  py: 'python',
};

export function filePreviewLang(name) {
  const ext = String(name ?? '').split('.').pop().toLowerCase();
  return CODE_LANGS[ext] || null;
}

export function renderCodeView(content, lang) {
  const gutter = $('#file-gutter');
  const node = $('#file-content');
  if (!lang) {
    node.textContent = content;
    if (gutter) renderGutter(gutter, 0);
    return;
  }
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  renderGutter(gutter, lines.length);
  node.innerHTML = highlight(content, lang);
}

/** Estado de los botones de acción del visor (`editable`: el archivo es texto). */
function setFileActions(editable) {
  // Imprimir y PDF necesitan una vista previa: un .js o un binario no la tienen.
  // Un pdf ya es un pdf: no se imprime ni se exporta a si mismo.
  const printable = Boolean(filePreviewState.kind) && filePreviewState.kind !== 'pdf';
  $('#file-edit').hidden = !editable;
  $('#file-save').hidden = true;
  $('#file-print').hidden = !printable;
  $('#file-pdf').hidden = !printable;
  $('#file-download').hidden = false;
  $('#file-rename').hidden = false;
  $('#file-delete').hidden = false;
}

/** Las imágenes que además son texto (svg): se ven como imagen y se editan. */
export function isEditableImage(name) {
  return /\.svg$/i.test(String(name ?? ''));
}

export async function openFilePreview(relPath, name, size = 0) {
  const kind = filePreviewKind(name);
  if (kind === 'image' && !isEditableImage(name)) return openImagePreview(relPath, name, size, '');
  if (kind === 'pdf') return openPdfPreview(relPath, name, size);
  const params = new URLSearchParams({ root: state.cwd, path: relPath });
  const data = await api(`/api/files/content?${params}`).catch((error) => ({ error }));
  if (data?.error) {
    // Binario (xlsx, pdf, zip…): no hay vista previa, pero el visor abre igual
    // para poder descargarlo, renombrarlo o eliminarlo.
    if (data.error.status === 415) return openBinaryPreview(relPath, name, size, data.error.message);
    setExplorerStatus(data.error.message, true);
    return;
  }
  if (kind === 'image') return openImagePreview(relPath, name, size, data.content);
  const code = $('#file-code');
  const lang = filePreviewLang(name);
  filePreviewState.current = { relPath, name };
  filePreviewState.kind = kind;
  filePreviewState.lang = lang;
  filePreviewState.loaded = false;
  filePreviewState.open = false;
  filePreviewState.content = data.content;
  filePreviewState.truncated = Boolean(data.truncated);

  $('#file-title').textContent = name;
  $('#file-meta').textContent = lang ? `${data.size} bytes · ${lang}` : `${data.size} bytes`;
  // Un archivo cortado se dice: si no, parece que el archivo termina ahi.
  if (data.truncated) {
    $('#file-meta').textContent += ' · vista parcial (primeros 200 KB)';
    setExplorerStatus('archivo grande: se muestran los primeros 200 KB; no se puede editar desde aca', true);
  }
  renderCodeView(data.content, lang);
  code.classList.toggle('has-lang', Boolean(lang));

  const tabs = $('#file-tabs');
  const device = $('#file-device');
  const maxButton = $('#file-max');
  const modal = $('#file-modal');

  if (tabs) tabs.hidden = !filePreviewState.kind;
  setFileTabUi('code');
  device.hidden = true;
  device.value = 'auto';
  maxButton.hidden = false;
  $('#file-frame').src = 'about:blank';
  resetPdfStage();
  $('#file-stage').hidden = true;
  $('#file-render').hidden = true;
  $('#file-render').innerHTML = '';
  $('#file-image').hidden = true;
  $('#file-editor').hidden = true;
  code.hidden = false;
  setFileActions(!filePreviewState.truncated);
  filePreviewTools.setMax(false);
  filePreviewTools.applyDevice();

  modal.showModal();
  // Un enlace `#L12` se aplica al abrir (lo escucha app.js).
  document.dispatchEvent(new CustomEvent('tamnora:file-opened', { detail: { path: relPath } }));
}

/**
 * Imagen del workspace: se sirve en crudo desde `/api/files/raw`, contenida y
 * sin scrollbars. El preview de texto la rechazaba (binaria o "demasiado
 * grande") y no habia forma de verla. El svg además es texto: queda editable y
 * con su código a un click.
 */
export function openImagePreview(relPath, name, size = 0, content = '') {
  const modal = $('#file-modal');
  const img = $('#file-image');
  const editable = isEditableImage(name);
  filePreviewState.current = { relPath, name };
  filePreviewState.kind = 'image';
  filePreviewState.lang = editable ? filePreviewLang(name) : null;
  filePreviewState.loaded = true;
  filePreviewState.open = false;
  filePreviewState.content = content;

  $('#file-title').textContent = name;
  $('#file-meta').textContent = `${size ? `${size} bytes · ` : ''}${editable ? 'svg' : 'imagen'}`;
  img.src = rawFileUrl(relPath);
  img.alt = name;
  $('#file-code').classList.toggle('has-lang', Boolean(filePreviewState.lang));

  const tabs = $('#file-tabs');
  if (tabs) tabs.hidden = false;
  setFileTabUi('preview');
  $('#file-device').hidden = true;
  $('#file-max').hidden = false;
  $('#file-frame').src = 'about:blank';
  resetPdfStage();
  $('#file-stage').hidden = true;
  $('#file-render').hidden = true;
  $('#file-render').innerHTML = '';
  $('#file-editor').hidden = true;
  $('#file-code').hidden = true;
  img.hidden = false;
  setFileActions(editable);
  filePreviewTools.setMax(false);
  filePreviewTools.applyDevice();
  modal.showModal();
}

/**
 * Archivo binario: no se puede mostrar como texto, asi que el visor abre con el
 * aviso del server y el boton de descargar a mano. Antes el click en un .xlsx
 * solo dejaba el error en el pie del explorador y no habia forma de bajarlo.
 */
export function openBinaryPreview(relPath, name, size = 0, message = '') {
  const modal = $('#file-modal');
  filePreviewState.current = { relPath, name };
  filePreviewState.kind = null;
  filePreviewState.lang = null;
  filePreviewState.loaded = false;
  filePreviewState.open = false;
  filePreviewState.content = '';
  filePreviewState.truncated = false;

  $('#file-title').textContent = name;
  $('#file-meta').textContent = `${size ? `${size} bytes · ` : ''}sin vista previa`;
  renderCodeView(message || 'Vista previa no disponible para archivos binarios.', null);
  const code = $('#file-code');
  code.classList.remove('has-lang');
  code.hidden = false;

  const tabs = $('#file-tabs');
  if (tabs) tabs.hidden = true;
  setFileTabUi('code');
  $('#file-device').hidden = true;
  $('#file-max').hidden = false;
  $('#file-frame').src = 'about:blank';
  resetPdfStage();
  $('#file-stage').hidden = true;
  $('#file-render').hidden = true;
  $('#file-render').innerHTML = '';
  $('#file-image').hidden = true;
  $('#file-editor').hidden = true;
  setFileActions(false);
  filePreviewTools.setMax(false);
  filePreviewTools.applyDevice();
  modal.showModal();
}

/* visor de PDF: pdf.js vendorizado en /vendor/pdfjs -------------------------- */

const pdfState = { doc: null, page: 1, pages: 0, token: 0 };
let pdfjsListo = null;

/**
 * pdf.js vendorizado (no es dependencia de `package.json`): se importa la primera
 * vez que se abre un PDF. El worker se sirve del mismo origen (la CSP lo permite).
 */
function loadPdfJs() {
  if (!pdfjsListo) {
    pdfjsListo = import('/vendor/pdfjs/pdf.min.mjs').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
      return pdfjs;
    });
  }
  return pdfjsListo;
}

/** Apaga el visor de PDF y suelta el documento: al abrir otro archivo no queda pegado. */
function resetPdfStage() {
  const stage = $('#file-pdf-stage');
  if (stage) stage.hidden = true;
  // Un render en vuelo (getPage/render son asincronicos) ya no toca el canvas.
  pdfState.token += 1;
  const doc = pdfState.doc;
  pdfState.doc = null;
  pdfState.page = 1;
  pdfState.pages = 0;
  if (doc) Promise.resolve(doc.destroy?.()).catch(() => {});
  const canvas = $('#pdf-canvas');
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  const status = $('#pdf-status');
  if (status) status.textContent = '';
}

/** Dibuja la pagina en el canvas, al ancho del visor (con la densidad de la pantalla). */
async function renderPdfPage(pageNo) {
  const doc = pdfState.doc;
  if (!doc) return;
  const token = pdfState.token;
  const scroll = $('#pdf-scroll');
  const canvas = $('#pdf-canvas');
  const status = $('#pdf-status');
  if (status) status.textContent = 'dibujando…';
  try {
    const page = await doc.getPage(pageNo);
    if (token !== pdfState.token) return;
    const ancho = Math.max(280, (scroll?.clientWidth ?? 640) - 24);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (ancho / base.width) * dpr });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    if (token !== pdfState.token) return;
    pdfState.page = pageNo;
    $('#pdf-page').textContent = `${pageNo} / ${pdfState.pages}`;
    $('#pdf-prev').disabled = pageNo <= 1;
    $('#pdf-next').disabled = pageNo >= pdfState.pages;
    if (status) status.textContent = '';
    if (scroll) scroll.scrollTop = 0;
  } catch (error) {
    if (status) status.textContent = `no se pudo dibujar la pagina: ${error.message}`;
  }
}

/** Baja el PDF y lo abre con pdf.js (el fetch es del mismo origen: lleva la cookie). */
async function loadPdfDocument(relPath) {
  const token = pdfState.token;
  const status = $('#pdf-status');
  if (status) status.textContent = 'cargando…';
  try {
    const res = await fetch(rawFileUrl(relPath));
    if (!res.ok) throw new Error(`el server respondio ${res.status}`);
    const data = new Uint8Array(await res.arrayBuffer());
    const pdfjs = await loadPdfJs();
    const doc = await pdfjs.getDocument({ data }).promise;
    if (token !== pdfState.token) {
      Promise.resolve(doc.destroy?.()).catch(() => {});
      return;
    }
    pdfState.doc = doc;
    pdfState.pages = doc.numPages;
    $('#pdf-page').textContent = `1 / ${doc.numPages}`;
    await renderPdfPage(1);
  } catch (error) {
    if (status) status.textContent = `no se pudo abrir el PDF: ${error.message}`;
  }
}

/**
 * PDF del workspace: lo dibuja pdf.js en un `<canvas>` dentro del visor. No se usa
 * el visor del navegador porque **Chrome en Android no tiene**: un `<iframe>` con
 * `application/pdf` queda en "este contenido esta bloqueado". El archivo lo sirve
 * `/api/files/raw` (el preview de texto responde 415).
 */
export function openPdfPreview(relPath, name, size = 0) {
  const modal = $('#file-modal');
  resetPdfStage();
  filePreviewState.current = { relPath, name };
  filePreviewState.kind = 'pdf';
  filePreviewState.lang = null;
  filePreviewState.loaded = true;
  filePreviewState.open = false;
  filePreviewState.content = '';
  filePreviewState.truncated = false;

  $('#file-title').textContent = name;
  $('#file-meta').textContent = `${size ? `${size} bytes · ` : ''}pdf`;
  $('#pdf-page').textContent = '1 / 1';

  const tabs = $('#file-tabs');
  if (tabs) tabs.hidden = true;
  setFileTabUi('preview');
  $('#file-device').hidden = true;
  $('#file-max').hidden = false;
  $('#file-frame').src = 'about:blank';
  $('#file-stage').hidden = true;
  $('#file-pdf-stage').hidden = false;
  $('#file-render').hidden = true;
  $('#file-render').innerHTML = '';
  $('#file-image').hidden = true;
  $('#file-code').hidden = true;
  $('#file-editor').hidden = true;
  setFileActions(false);
  filePreviewTools.setMax(false);
  filePreviewTools.applyDevice();
  modal.showModal();
  void loadPdfDocument(relPath);
}

$('#pdf-prev')?.addEventListener('click', () => {
  if (pdfState.page > 1) void renderPdfPage(pdfState.page - 1);
});
$('#pdf-next')?.addEventListener('click', () => {
  if (pdfState.page < pdfState.pages) void renderPdfPage(pdfState.page + 1);
});
$('#file-modal')?.addEventListener('close', () => resetPdfStage());

/* editar / guardar / descargar desde el visor */

export function startFileEdit() {
  const editor = $('#file-editor');
  editor.value = filePreviewState.content ?? '';
  $('#file-code').hidden = true;
  $('#file-image').hidden = true;
  editor.hidden = false;
  $('#file-edit').hidden = true;
  $('#file-save').hidden = false;
  editor.focus();
}

export function cancelFileEdit() {
  const isImage = filePreviewState.kind === 'image';
  $('#file-editor').hidden = true;
  $('#file-image').hidden = !isImage;
  $('#file-code').hidden = isImage;
  $('#file-edit').hidden = false;
  $('#file-save').hidden = true;
}

export async function saveFileEdit() {
  const current = filePreviewState.current;
  if (!current) return;
  // Guardar un archivo que se mostro cortado escribiria solo el fragmento.
  if (filePreviewState.truncated) {
    setExplorerStatus('archivo grande: se muestra parcial, no se guarda desde aca', true);
    return;
  }
  const content = $('#file-editor').value;
  const data = await api('/api/files/content', {
    method: 'PUT',
    body: { root: state.cwd, path: current.relPath, content },
  }).catch(fileApiError);
  if (!data) return;
  filePreviewState.content = content;
  renderCodeView(content, filePreviewState.lang);
  if (filePreviewState.kind === 'image') $('#file-image').src = rawFileUrl(current.relPath);
  cancelFileEdit();
  setExplorerStatus(`guardado ${data.path} (${data.size} bytes)`);
  // Las pestañas del visor (app.js) refrescan la vista previa abierta sin cerrar
  // el modal: el HTML se reabre con un id nuevo y markdown/imagen se redibujan.
  document.dispatchEvent(new CustomEvent('tamnora:file-saved', { detail: { path: data.path } }));
  refreshExplorer();
}

export function downloadFile() {
  const current = filePreviewState.current;
  if (!current) return;
  window.open(rawFileUrl(current.relPath, { download: true }), '_blank');
}

/* imprimir y exportar a PDF la vista previa */

// Papel blanco y texto negro: la consola puede estar en tema oscuro y las
// tablas del markdown no traen borde propio (en pantalla lo pone el CSS).
const PRINT_CSS = [
  '@page { margin: 14mm; }',
  'body { margin: 0; background: #fff; color: #111; font: 12pt/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; }',
  'h1, h2, h3 { line-height: 1.25; }',
  'img { max-width: 100%; height: auto; }',
  'table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 10pt; }',
  'th, td { border: 1px solid #999; padding: 4px 6px; text-align: left; vertical-align: top; }',
  'th { background: #eee; }',
  'thead { display: table-header-group; }',
  'tr, img, pre { break-inside: avoid; page-break-inside: avoid; }',
  'pre, code { font-family: ui-monospace, Consolas, monospace; font-size: 10pt; }',
  'pre { white-space: pre-wrap; overflow-wrap: anywhere; }',
  'blockquote { margin: 8px 0; padding-left: 10px; border-left: 3px solid #bbb; color: #333; }',
].join(' ');

let printFrame = null;

/**
 * Documento imprimible de la vista previa abierta: `{ title, base, body }` o,
 * para el HTML, `{ title, base, raw }` con la página tal cual la sirve el server.
 */
export async function filePreviewPrintSource() {
  const current = filePreviewState.current;
  const kind = filePreviewState.kind;
  if (!current || !kind) return null;
  const title = escapeHtml(current.name.replace(/\.[^.]+$/, '') || current.name);
  if (kind === 'image') {
    return { title, base: `${location.origin}/`, body: `<img src="${rawFileUrl(current.relPath)}" alt="">` };
  }
  if (kind === 'markdown') {
    // Se renderiza desde el contenido guardado y no desde `#file-render`: el
    // que mira el código (o acaba de editar) tiene la vista previa sin dibujar.
    const dir = String(current.relPath ?? '').split('/').slice(0, -1).join('/');
    return {
      title,
      base: `${location.origin}/`,
      body: renderMarkdown(filePreviewState.content ?? '', mdImageOpts(state.cwd, dir)),
    };
  }
  // El HTML corre en un origen opaco (`sandbox`): su documento no se puede leer,
  // asi que se pide por HTTP y se imprime con la base de la vista previa para que
  // resuelvan sus rutas relativas (./css/app.css, img/x.png).
  const src = $('#file-frame')?.getAttribute('src') ?? '';
  if (!src || src === 'about:blank') return null;
  const res = await fetch(src).catch(() => null);
  if (!res?.ok) return null;
  return { title, base: new URL(src, location.origin).href, raw: await res.text() };
}

/** Documento completo para el marco de impresion (con script-src none). */
export function printDocumentHtml(source) {
  const head = [
    '<meta charset="utf-8">',
    // El marco es del mismo origen que la consola: sin esto, el JS de la pagina
    // previsualizada correria con sus cookies al imprimir.
    '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'">',
    `<base href="${source.base}">`,
    `<title>${source.title}</title>`,
    `<style>${PRINT_CSS}</style>`,
  ].join('');
  if (!source.raw) {
    return `<!doctype html><html><head>${head}</head><body>${source.body}</body></html>`;
  }
  const openHead = source.raw.match(/<head\b[^>]*>/i);
  if (openHead) return source.raw.replace(openHead[0], () => `${openHead[0]}${head}`);
  const openHtml = source.raw.match(/<html\b[^>]*>/i);
  if (openHtml) return source.raw.replace(openHtml[0], () => `${openHtml[0]}<head>${head}</head>`);
  return `<!doctype html><html><head>${head}</head><body>${source.raw}</body></html>`;
}

/** Las imagenes del markdown se piden al server: sin esperarlas salen huecos. */
function waitForImages(doc) {
  const pending = [...(doc?.images ?? [])].filter((img) => !img.complete);
  if (!pending.length) return Promise.resolve();
  const loaded = Promise.all(
    pending.map(
      (img) =>
        new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
        })
    )
  );
  return Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 4000))]);
}

/**
 * Imprime la vista previa abierta con el diálogo del sistema. El nombre del
 * archivo va en el título del documento, que es el nombre que propone el
 * navegador. Se imprime en un marco oculto y no en una ventana emergente: en
 * móvil y en la PWA el navegador las bloquea.
 */
export async function printFilePreview() {
  const source = filePreviewState.current ? await filePreviewPrintSource() : null;
  if (!source) return setExplorerStatus('esta vista no se puede imprimir', true);
  printFrame?.remove();
  const frame = el('iframe', 'print-frame');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.appendChild(frame);
  printFrame = frame;
  const doc = frame.contentDocument;
  doc.open();
  doc.write(printDocumentHtml(source));
  doc.close();
  await waitForImages(doc);
  const win = frame.contentWindow;
  win.focus();
  win.print();
  const cleanup = () => {
    if (printFrame !== frame) return;
    printFrame = null;
    frame.remove();
  };
  win.addEventListener('afterprint', cleanup, { once: true });
  // Si el navegador no avisa `afterprint`, el marco no queda colgado.
  setTimeout(cleanup, 180000);
}

/**
 * Exporta la vista previa abierta a un PDF A4: la consola manda el mismo
 * documento imprimible al server (`POST /api/files/pdf`), que lo imprime con el
 * navegador headless y lo devuelve como archivo, y se baja con el nombre del
 * archivo abierto. Antes el botón solo abría el diálogo de imprimir.
 */
export async function exportFilePreviewPdf() {
  const current = filePreviewState.current;
  const source = current ? await filePreviewPrintSource() : null;
  if (!source) {
    setExplorerStatus('esta vista no se puede exportar a PDF', true);
    return null;
  }
  const nombre = `${String(current.name).replace(/\.[^.]+$/, '') || current.name}.pdf`;
  setExplorerStatus('generando el PDF…');
  const csrf = getCsrfToken();
  const res = await fetch('/api/files/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(csrf ? { 'x-csrf': csrf } : {}) },
    body: JSON.stringify({ html: printDocumentHtml(source), name: nombre }),
  }).catch(() => null);
  if (!res?.ok) {
    const message = await res?.json().then((data) => data?.error).catch(() => null);
    setExplorerStatus(message || 'no se pudo generar el PDF', true);
    return null;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = el('a', '');
  link.href = url;
  link.download = nombre;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  setExplorerStatus(`PDF descargado: ${nombre} (${blob.size} bytes)`);
  return { name: nombre, size: blob.size };
}

$('#file-print')?.addEventListener('click', () => printFilePreview());
$('#file-pdf')?.addEventListener('click', () => exportFilePreviewPdf());

export function renameCurrentFile() {
  const current = filePreviewState.current;
  if (!current) return;
  renameEntry(current.relPath, current.name);
}

export function deleteCurrentFile() {
  const current = filePreviewState.current;
  if (!current) return;
  deleteEntry(current.relPath, current.name, false);
}

/* --- explorer panes: estructura / preview / procs ------------------------- */

export const xpPanes = {
  files: $('#xp-files'),
  preview: $('#xp-preview'),
  procs: $('#xp-procs'),
  git: $('#xp-git'),
  schema: $('#xp-schema'),
  config: $('#xp-config'),
};
export let explorerMode = 'files';

export function setExplorerMode(mode) {
  explorerMode = xpPanes[mode] ? mode : 'files';
  for (const [name, pane] of Object.entries(xpPanes)) pane.hidden = name !== explorerMode;
  document.querySelectorAll('.xtab').forEach((b) => b.classList.toggle('is-active', b.dataset.xp === explorerMode));
  refreshExplorerMode();
}

export function refreshExplorerMode() {
  if (!state.explorerOpen) return;
  if (explorerMode === 'files') refreshExplorer();
  else if (explorerMode === 'procs') loadProcChips();
  else if (explorerMode === 'git') refreshGit();
  else if (explorerMode === 'preview') syncPreviewTunnel();
  else if (explorerMode === 'schema') refreshDbSchema();
  else if (explorerMode === 'config') refreshXpConfig();
}

/* preview: iframe del dev server (local o por tunel) */

export const previewFrame = $('#preview-frame');
export const previewUrlInput = $('#preview-url');
export const previewStatusEl = $('#preview-status');

export function setPreviewStatus(text, isError = false) {
  setStatusText(previewStatusEl, text, isError);
}

/* Ancho por dispositivo + maximizar, compartido por preview y visor de archivos. */
export function setupPreviewTools({ container, stage, frame, select, maxButton, teleport = false }) {
  const applyDevice = () => {
    const value = select?.value || 'auto';
    if (stage) stage.dataset.device = value;
    frame.style.width = value === 'auto' ? '100%' : `${value}px`;
  };
  select?.addEventListener('change', applyDevice);
  // El panel del explorador usa `backdrop-filter`, que crea un containing block
  // y dejaria el `position: fixed` encerrado en la barra. Al maximizar movemos
  // el contenedor a `body` y lo devolvemos a su lugar al restaurar.
  const home = teleport ? container?.parentNode : null;
  const homeAfter = teleport ? container?.nextSibling : null;
  const setMax = (on) => {
    if (teleport && container && home) {
      if (on) document.body.appendChild(container);
      else if (!home.contains(container)) home.insertBefore(container, homeAfter ?? null);
    }
    container?.classList.toggle('preview-maximized', on);
    maxButton?.setAttribute('aria-pressed', String(on));
    if (maxButton) maxButton.title = on ? 'restaurar' : 'maximizar';
  };
  maxButton?.addEventListener('click', () => setMax(!container?.classList.contains('preview-maximized')));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && container?.classList.contains('preview-maximized')) setMax(false);
  });
  return { applyDevice, setMax };
}

export const previewTools = setupPreviewTools({
  container: $('#xp-preview'),
  stage: $('#preview-stage'),
  frame: previewFrame,
  select: $('#preview-device'),
  maxButton: $('#preview-max'),
  teleport: true,
});

export const PREVIEW_URL_KEY = 'tamnora-preview-url';
export const PREVIEW_DEVICE_KEY = 'tamnora-preview-device';

/** True si la consola corre en la misma maquina que el server (loopback). */
export function isLocalHost() {
  const host = String(location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost');
}

/** Puerto si la URL apunta a loopback (127.0.0.1/localhost/::1). */
export function localPortOf(url) {
  const match = String(url ?? '').match(/^https?:\/\/(?:localhost|127(?:\.\d+){3}|\[::1\]):(\d+)/i);
  return match ? Number(match[1]) : 0;
}

export function setTunnelUi(tunnels) {
  const list = Array.isArray(tunnels) ? tunnels : tunnelList(tunnels ? { tunnel: tunnels } : null);
  const closeBtn = $('#preview-close');
  if (closeBtn) closeBtn.hidden = list.length === 0;
  const chips = $('#preview-tunnels');
  if (chips) {
    clear(chips);
    chips.hidden = list.length === 0;
    for (const tunnel of list) {
      const chip = button(tunnelChipLabel(tunnel), () => loadPreview(tunnel.url), 'xchip');
      chip.title = tunnel.url;
      chips.appendChild(chip);
      const kill = button('×', () => closeTunnel(tunnel.port), 'xchip');
      kill.title = `cerrar el túnel del puerto ${tunnel.port}`;
      kill.setAttribute('aria-label', kill.title);
      chips.appendChild(kill);
    }
  }
  if (!list.length) return;
  const why = list[0].provider === 'tailscale' ? 'privado (tailscale)' : list[0].provider || '';
  setPreviewStatus(
    list.length === 1
      ? `acceso remoto activo: ${list[0].url}${why ? ` · ${why}` : ''}`
      : `${list.length} accesos remotos activos${why ? ` · ${why}` : ''}`
  );
}

/** Etiqueta corta de un tunel: `:8443 → 5173`. */
export function tunnelChipLabel(tunnel) {
  const https = tunnel?.httpsPort ? `:${tunnel.httpsPort}` : '';
  return `${https} → ${tunnel?.port ?? '?'}`;
}

/** Tuneles de una respuesta de `/api/preview` (acepta el `tunnel` suelto viejo). */
export function tunnelList(data) {
  if (Array.isArray(data?.tunnels)) return data.tunnels;
  return data?.tunnel ? [data.tunnel] : [];
}

export async function syncPreviewTunnel({ load = false } = {}) {
  const data = await api('/api/preview').catch(() => null);
  const tunnels = tunnelList(data);
  setTunnelUi(tunnels);
  if (load && tunnels[0]?.url) loadPreview(tunnels[0].url);
  return tunnels[0] ?? null;
}

/** Cierra el tunel de un puerto (o todos si no se pasa puerto). */
export async function closeTunnel(port) {
  const query = port ? `?port=${encodeURIComponent(port)}` : '';
  const data = await api(`/api/preview/tunnel${query}`, { method: 'DELETE' }).catch(() => null);
  if (data?.tunnels) setTunnelUi(data.tunnels);
  return data;
}

/** Espera a que el server confirme el tunel si la respuesta del POST se corto. */
export async function pollPreviewTunnel(tries = 5, delayMs = 1200) {
  for (let i = 0; i < tries; i++) {
    const data = await api('/api/preview').catch(() => null);
    const tunnels = tunnelList(data);
    if (tunnels.length) {
      setTunnelUi(tunnels);
      return tunnels[0];
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}

export function loadPreview(url) {
  const value = String(url ?? '').trim();
  if (!value) return setPreviewStatus('Poné una URL (p. ej. http://127.0.0.1:5173).', true);
  previewUrlInput.value = value;
  previewFrame.src = value;
  storage.set(PREVIEW_URL_KEY, value);
  setPreviewStatus(`cargando ${value} …`);
}

/** Abre acceso remoto al puerto en el tailnet (privado). */
export async function openRemoteTunnel(port) {
  const provider = 'tailscale';
  setPreviewStatus(`abriendo acceso remoto (${provider})…`);
  const data = await api('/api/preview/tunnel', { method: 'POST', body: { port, provider } }).catch((e) => ({ error: e.message }));
  if (data?.error) {
    // La respuesta pudo cortarse (p. ej. la tablet en background): el server pudo
    // haber abierto igual el tunel, asi que lo confirmamos antes de fallar.
    const tunnel = await pollPreviewTunnel();
    if (!tunnel) return setPreviewStatus(`error: ${data.error}`, true);
    return loadPreview(tunnel.url);
  }
  setTunnelUi(tunnelList(data));
  loadPreview(data.tunnel.url);
}

/* procs: dev servers declarados por el proyecto */

export const procsListEl = $('#procs-list');
export const procsChipsEl = $('#procs-chips');
export const procsCwdEl = $('#procs-cwd');
export const procsAlertEl = $('#procs-alert');

const ALERT_ICONS = { ok: '✓', err: '✕', warn: '⚠', info: 'i' };

/**
 * Aviso del panel de procesos (puerto liberado u ocupado, errores al arrancar).
 *
 * Vive arriba de las cards y no en el span del cwd: ahi pisaba la ruta del
 * proyecto y, al competir con los botones en la misma fila, un mensaje largo se
 * cortaba ("puerto 8000 liberado …").
 */
export function setProcsAlert(kind, text) {
  if (!procsAlertEl) return;
  procsAlertEl.className = `procs-alert ${kind || 'info'}`;
  clear(procsAlertEl);
  procsAlertEl.append(
    el('span', 'procs-alert-icon', ALERT_ICONS[kind] || ALERT_ICONS.info),
    el('span', 'procs-alert-text', text)
  );
  procsAlertEl.hidden = false;
}

export function clearProcsAlert() {
  if (!procsAlertEl) return;
  procsAlertEl.hidden = true;
  clear(procsAlertEl);
}

/** Texto del estado: el color es la señal, pero el texto dice qué pasa. */
export const PROC_STATE_LABELS = {
  starting: 'iniciando…',
  ready: 'puerto abierto',
  stopped: 'detenido',
  failed: 'error',
};

export function procStateOf(proc) {
  return proc?.state || (proc?.running ? 'ready' : 'stopped');
}

export function procStateLabel(proc) {
  const state = procStateOf(proc);
  if (state === 'ready' && !proc?.port) return 'corriendo (sin puerto)';
  return PROC_STATE_LABELS[state] || state;
}

/** Nombre del proyecto de un proceso: el ultimo segmento de su `cwd`. */
export function projectName(cwd) {
  const parts = String(cwd ?? '').split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || String(cwd ?? '') || '(sin carpeta)';
}

// Mientras algo arranca se refresca solo (amarillo -> verde) sin intervención.
let startingTicks = 0;

function scheduleStateRefresh(procs) {
  if (!procs.some((proc) => procStateOf(proc) === 'starting')) {
    startingTicks = 0;
    return;
  }
  if (startingTicks >= 40) return;
  startingTicks += 1;
  setTimeout(() => {
    if (explorerMode === 'procs') refreshProcs();
  }, 1200);
}

let lastProcsCwd = null;

export async function loadProcChips() {
  clear(procsChipsEl);
  const cwd = state.cwd || '';
  // Al cambiar de proyecto el aviso anterior ya no aplica.
  if (cwd !== lastProcsCwd) {
    lastProcsCwd = cwd;
    clearProcsAlert();
  }
  procsCwdEl.textContent = cwd ? `cwd: ${cwd}` : 'sin carpeta';
  const data = await api(`/api/procs/detect?cwd=${encodeURIComponent(cwd)}`).catch(() => null);
  if (!data) return;
  for (const chip of data.chips) {
    const node = button(chip.label, () => startProc(chip), 'xchip');
    node.title = 'definido en .tamnora/procs.json';
    if (chip.allowed === false) {
      node.disabled = true;
      node.title = `"${chip.command}" no está en processes.allow`;
    }
    procsChipsEl.appendChild(node);
  }
  if (!data.chips.length) {
    procsChipsEl.appendChild(el('span', 'muted', 'no hay procesos definidos en .tamnora/procs.json'));
  }
  await refreshProcs();
}

export async function refreshProcs() {
  const data = await api('/api/procs').catch(() => null);
  if (!data) return;
  clear(procsListEl);
  if (!data.enabled) {
    procsListEl.appendChild(el('li', 'muted', 'procesos deshabilitados (processes.enabled = false)'));
    return;
  }
  if (!data.procs.length) {
    procsListEl.appendChild(
      emptyState('sin procesos corriendo', 'definí tus dev servers con /procs-init o con el botón configurar')
    );
    await renderTunnelRow();
    return;
  }
  for (const proc of data.procs) {
    const state = procStateOf(proc);
    const li = el('li', `proc-item ${proc.running ? `active st-${state}` : `st-${state}`}`);
    li.appendChild(el('span', `pdot st-${state}`));
    const main = el('div', 'grow');
    const meta = el('div', `pmeta procs-state ${state}`);
    meta.appendChild(el('span', 'st-label', procStateLabel(proc)));
    if (proc.port) meta.appendChild(el('span', 'procs-hint', ` · puerto ${proc.port}`));
    main.append(el('div', 'procs-cmd', `${proc.command} ${(proc.args || []).join(' ')}`.trim()));
    // Los procesos del panel pueden ser de otra carpeta (se arrancan con un cwd
    // explicito): mostrar el proyecto evita confundir "mi dev server" con el de
    // otra sesion abierta.
    if (proc.cwd) {
      const project = el('div', 'procs-project-line', '');
      project.title = proc.cwd;
      project.append(icon('folder', 12), el('span', 'procs-project', projectName(proc.cwd)));
      main.appendChild(project);
    }
    main.appendChild(meta);
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button('logs', () => openProcLogs(proc)));
    if (proc.port) actions.appendChild(button('preview', () => openProcPreview(proc.port)));
    if (proc.running) actions.appendChild(button('detener', () => stopProc(proc.id), 'btn danger'));
    else actions.appendChild(button('quitar', () => removeProc(proc.id)));
    li.appendChild(actions);
    procsListEl.appendChild(li);
  }
  await renderTunnelRow();
  scheduleStateRefresh(data.procs);
}

/** Fila del tunel activo: no es un proc (lo maneja la ruta preview), pero
 * conviene verlo y poder cerrarlo aca. */
export async function renderTunnelRow() {
  const data = await api('/api/preview').catch(() => null);
  for (const tunnel of tunnelList(data)) {
    if (!tunnel?.url) continue;
    const li = el('li', 'active');
    const main = el('div', 'grow');
    main.append(
      el('div', '', `túnel ${tunnelChipLabel(tunnel)}`),
      el('div', 'pmeta', `${tunnel.provider || ''} · ${tunnel.url}`)
    );
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button('preview', () => { setExplorerMode('preview'); loadPreview(tunnel.url); }));
    actions.appendChild(
      button('detener', async () => { await closeTunnel(tunnel.port); refreshProcs(); }, 'btn danger')
    );
    li.appendChild(actions);
    procsListEl.appendChild(li);
  }
}

/** Preview de un proc: local si la consola corre en la misma maquina, remoto
 * (tailscale/tunel) si se accede desde otro dispositivo. */
export async function openProcPreview(port) {
  setExplorerMode('preview');
  if (isLocalHost()) return loadPreview(`http://127.0.0.1:${port}`);
  return openRemoteTunnel(port);
}

export async function startProc(chip) {
  const data = await api('/api/procs/start', {
    method: 'POST',
    body: { cwd: chip.cwd || state.cwd, command: chip.command, args: chip.args, port: chip.port },
  }).catch((e) => ({ error: e.message }));
  if (data?.error) {
    setProcsAlert('err', data.error);
    return;
  }
  clearProcsAlert();
  await refreshProcs();
}

export async function stopProc(id) {
  const data = await api(`/api/procs/${id}/stop`, { method: 'POST' }).catch(() => null);
  await refreshProcs();
  if (procsLogsProc?.id === id) closeProcLogs();
  // El server libera el puerto declarado: si mato el proceso que lo tenia, se ve.
  if (data?.port && data.freed?.length) {
    setProcsAlert('ok', `puerto ${data.port} liberado (PID ${data.freed.join(', ')})`);
  }
}

/** Saca de la lista un proceso que ya no corre (las muertas se acumulaban). */
export async function removeProc(id) {
  const data = await api(`/api/procs/${id}`, { method: 'DELETE' }).catch((error) => ({ error: error.message }));
  if (data?.error) {
    setProcsAlert('err', data.error);
    return;
  }
  await refreshProcs();
}

/** Limpia de una todas las filas que ya no estan corriendo. */
export async function removeStoppedProcs() {
  const data = await api('/api/procs').catch(() => null);
  const stopped = (data?.procs ?? []).filter((proc) => !proc.running);
  for (const proc of stopped) {
    await api(`/api/procs/${proc.id}`, { method: 'DELETE' }).catch(() => null);
  }
  await refreshProcs();
}

/* logs en un modal: la caja chica del panel no dejaba leer nada */

export const procsLogsModal = $('#procs-logs-modal');
const procsLogsTitle = $('#procs-logs-title');
const procsLogsMeta = $('#procs-logs-meta');
const procsLogsBody = $('#procs-logs-body');
const procsLogsFollow = $('#procs-logs-follow');
const procsLogsState = $('#procs-logs-state');
let procsLogsProc = null;
let procsLogsTimer = null;

export function openProcLogs(proc) {
  if (!procsLogsModal || !proc) return;
  procsLogsProc = proc;
  procsLogsTitle.textContent = `${proc.command} ${(proc.args || []).join(' ')}`.trim();
  procsLogsMeta.textContent = proc.port ? `puerto ${proc.port}` : '';
  procsLogsBody.textContent = 'cargando…';
  procsLogsState.textContent = '';
  procsLogsModal.showModal();
  pollProcLogs();
  clearInterval(procsLogsTimer);
  procsLogsTimer = setInterval(pollProcLogs, 1500);
}

export function closeProcLogs() {
  clearInterval(procsLogsTimer);
  procsLogsTimer = null;
  procsLogsProc = null;
  procsLogsModal?.close();
}

async function pollProcLogs() {
  if (!procsLogsProc) return;
  const data = await api(`/api/procs/${procsLogsProc.id}/logs`).catch(() => null);
  if (!data) return;
  const box = procsLogsBody;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const text = (data.logs || []).map((line) => line.text).join('');
  const clean = text.trim() ? text : '(sin salida)';
  // Se compara contra el texto ya sin secuencias: es lo que queda en textContent.
  if (box.textContent !== ansiText(clean)) renderProcLog(box, clean);
  procsLogsState.textContent = `${data.running ? 'corriendo' : 'detenido'} · ${data.status}`;
  if (procsLogsFollow.checked && atBottom) box.scrollTop = box.scrollHeight;
}

function renderProcLog(box, text) {
  if (!hasAnsi(text)) {
    box.textContent = text;
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const run of ansiRuns(text)) {
    if (!run.classes.length && !run.fg && !run.bg) {
      fragment.append(run.text);
      continue;
    }
    const span = document.createElement('span');
    if (run.classes.length) span.className = run.classes.join(' ');
    if (run.fg) span.style.color = run.fg;
    if (run.bg) span.style.background = run.bg;
    span.textContent = run.text;
    fragment.append(span);
  }
  box.replaceChildren(fragment);
}

procsLogsModal?.addEventListener('close', () => {
  clearInterval(procsLogsTimer);
  procsLogsTimer = null;
  procsLogsProc = null;
});

$('#procs-logs-close')?.addEventListener('click', closeProcLogs);
$('#procs-logs-preview')?.addEventListener('click', () => {
  if (procsLogsProc?.port) openProcPreview(procsLogsProc.port);
});
$('#procs-logs-stop')?.addEventListener('click', async () => {
  if (procsLogsProc) await stopProc(procsLogsProc.id);
});

/* /procs-init: alta y edicion de .tamnora/procs.json sin tocar el JSON */

export const procsConfigModal = $('#procs-config-modal');
const procsConfigForm = $('#procs-config-form');
const procsConfigRows = $('#procs-config-rows');
const procsConfigStatus = $('#procs-config-status');
const procsConfigHint = $('#procs-config-hint');
let procsConfigCwd = '';
let procsConfigSuggestions = [];

function setProcsConfigStatus(text, isError = false) {
  procsConfigStatus.textContent = text;
  procsConfigStatus.classList.toggle('err', Boolean(isError));
}

function procConfigField(name, label, { value = '', placeholder = '', type = 'text' } = {}) {
  const wrap = el('label');
  wrap.appendChild(el('span', '', label));
  const input = el('input');
  input.name = name;
  input.value = value ?? '';
  input.placeholder = placeholder;
  input.type = type;
  input.spellcheck = false;
  input.setAttribute('aria-label', label);
  wrap.appendChild(input);
  return wrap;
}

export function procConfigRow(entry = {}) {
  const row = el('div', 'proc-row');
  row.appendChild(procConfigField('label', 'nombre', { value: entry.label, placeholder: 'luma-web' }));
  row.appendChild(procConfigField('dir', 'carpeta', { value: entry.dir ?? '.', placeholder: 'apps/web' }));
  row.appendChild(procConfigField('command', 'comando', { value: entry.command, placeholder: 'pnpm' }));
  row.appendChild(
    procConfigField('args', 'argumentos', { value: (entry.args ?? []).join(' '), placeholder: 'dev' })
  );
  row.appendChild(
    procConfigField('port', 'puerto', { value: entry.port ?? '', placeholder: '5173', type: 'number' })
  );
  const remove = button('×', () => row.remove(), 'btn danger icon');
  remove.title = 'quitar este proceso';
  remove.setAttribute('aria-label', 'quitar este proceso');
  row.appendChild(remove);
  return row;
}

export function readProcRows() {
  return [...procsConfigRows.querySelectorAll('.proc-row')]
    .map((row) => {
      const value = (name) => row.querySelector(`input[name="${name}"]`)?.value.trim() ?? '';
      const args = value('args');
      const port = value('port');
      return {
        label: value('label'),
        dir: value('dir') || '.',
        command: value('command'),
        args: args ? args.split(/\s+/) : [],
        ...(port ? { port: Number(port) } : {}),
      };
    })
    .filter((entry) => entry.command);
}

export async function openProcsConfig() {
  if (!procsConfigModal) return;
  procsConfigCwd = state.cwd || '';
  clear(procsConfigRows);
  procsConfigHint.textContent = '';
  setProcsConfigStatus('cargando…');
  procsConfigModal.showModal();
  const data = await api(`/api/procs/config?cwd=${encodeURIComponent(procsConfigCwd)}`).catch((error) => ({
    error: error.message,
  }));
  if (data?.error) return setProcsConfigStatus(data.error, true);
  procsConfigCwd = data.cwd || procsConfigCwd;
  const current = data.processes ?? [];
  procsConfigSuggestions = data.suggestions ?? [];
  for (const entry of current.length ? current : procsConfigSuggestions) {
    procsConfigRows.appendChild(procConfigRow(entry));
  }
  if (!current.length && !procsConfigSuggestions.length) procsConfigRows.appendChild(procConfigRow());
  procsConfigHint.textContent = procsConfigSuggestions.length ? `${procsConfigSuggestions.length} detectado(s)` : '';
  setProcsConfigStatus(current.length ? 'configuración actual' : 'sin configuración todavía');
}

function addProcSuggestions() {
  const present = new Set(
    readProcRows().map((entry) => `${entry.dir === '.' ? '.' : entry.dir}|${entry.command}`)
  );
  for (const entry of procsConfigSuggestions) {
    if (present.has(`${entry.dir}|${entry.command}`)) continue;
    procsConfigRows.appendChild(procConfigRow(entry));
  }
  setProcsConfigStatus('sugerencias agregadas: revisá los puertos');
}

$('#procs-config-open')?.addEventListener('click', () => openProcsConfig());
$('#procs-config-close')?.addEventListener('click', () => procsConfigModal?.close());
$('#procs-config-cancel')?.addEventListener('click', () => procsConfigModal?.close());
$('#procs-config-add')?.addEventListener('click', () => {
  procsConfigRows.appendChild(procConfigRow());
  procsConfigRows.lastChild.querySelector('input')?.focus();
});
$('#procs-config-suggest')?.addEventListener('click', addProcSuggestions);

procsConfigForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const processes = readProcRows();
  setProcsConfigStatus('guardando…');
  const data = await api('/api/procs/config', {
    method: 'PUT',
    body: { cwd: procsConfigCwd, processes },
  }).catch((error) => ({ error: error.message }));
  if (data?.error) return setProcsConfigStatus(data.error, true);
  setProcsConfigStatus(`guardado · ${data.processes.length} proceso(s)`);
  await loadProcChips();
});

/* git: estado del árbol de trabajo y diffs */

export const gitListEl = $('#git-list');
export const gitBranchEl = $('#git-branch');
export const gitSyncEl = $('#git-sync');
export const gitStatusEl = $('#git-status');
export const gitFilterEl = $('#git-filter');
export const gitModalEl = $('#git-modal');
export const gitDiffEl = $('#git-diff');
export const gitTitleEl = $('#git-title');
export const gitMetaEl = $('#git-meta');
export let gitEntries = [];

export const GIT_BADGES = {
  modified: { letter: 'M', cls: 'mod' },
  added: { letter: 'A', cls: 'add' },
  deleted: { letter: 'D', cls: 'del' },
  renamed: { letter: 'R', cls: 'ren' },
  untracked: { letter: 'U', cls: 'new' },
  conflicted: { letter: 'C', cls: 'conf' },
  ignored: { letter: 'I', cls: 'ign' },
};

export function setGitStatus(text, isError = false) {
  setStatusText(gitStatusEl, text, isError);
}

export function gitGroup(entry) {
  const staged = entry.index !== ' ' && entry.index !== '?' && entry.index !== '!';
  const changed =
    entry.status === 'untracked' ||
    (entry.worktree !== ' ' && entry.worktree !== '?' && entry.worktree !== '!');
  return { staged, changed };
}

export async function refreshGit() {
  clear(gitListEl);
  gitBranchEl.textContent = '…';
  gitSyncEl.textContent = '';
  if (!state.cwd) return setGitStatus('sin carpeta de trabajo', true);
  setGitStatus('cargando…');
  const data = await api(`/api/git/status?cwd=${encodeURIComponent(state.cwd)}`).catch((error) => {
    setGitStatus(error.message, true);
    return null;
  });
  if (!data) return;
  gitEntries = data.isRepo ? data.entries : [];
  if (!data.isRepo) {
    gitBranchEl.textContent = 'git';
    gitListEl.appendChild(el('li', 'tree-empty muted', 'no es un repositorio git'));
    setGitStatus('sin repositorio');
    return;
  }
  gitBranchEl.textContent = data.branch ?? '(sin rama)';
  gitSyncEl.textContent = [data.ahead ? `↑${data.ahead}` : '', data.behind ? `↓${data.behind}` : '']
    .filter(Boolean)
    .join(' ');
  renderGitList();
}

export function renderGitList() {
  clear(gitListEl);
  const query = gitFilterEl.value.trim().toLowerCase();
  const entries = gitEntries.filter(
    (entry) =>
      !query ||
      entry.path.toLowerCase().includes(query) ||
      (entry.origPath ?? '').toLowerCase().includes(query)
  );
  const staged = entries.filter((entry) => gitGroup(entry).staged);
  const changed = entries.filter((entry) => gitGroup(entry).changed);
  if (!entries.length) {
    gitListEl.appendChild(el('li', 'tree-empty muted', gitEntries.length ? 'sin coincidencias' : 'sin cambios'));
  } else {
    renderGitGroup('Preparados', staged, true);
    renderGitGroup('Cambios', changed, false);
  }
  const files = new Set(entries.map((entry) => entry.path)).size;
  setGitStatus(
    entries.length ? `${files} archivo(s) · ${staged.length} preparado(s) · ${changed.length} cambio(s)` : 'sin cambios'
  );
}

export function renderGitGroup(title, entries, staged) {
  if (!entries.length) return;
  gitListEl.appendChild(el('li', 'git-group', `${title} (${entries.length})`));
  for (const entry of entries) gitListEl.appendChild(gitRow(entry, staged));
}

export function gitRow(entry, staged) {
  const li = el('li', 'git-item');
  const row = el('div', 'git-row');
  const badge = GIT_BADGES[entry.status] ?? GIT_BADGES.modified;
  row.append(
    el('span', `git-badge ${badge.cls}`, badge.letter),
    el('span', 'git-path', entry.origPath ? `${entry.origPath} → ${entry.path}` : entry.path)
  );
  row.addEventListener('click', () => openGitDiff(entry, staged));
  li.appendChild(row);
  return li;
}

export async function openGitDiff(entry, staged) {
  if (!gitModalEl) return;
  gitTitleEl.textContent = entry.origPath ? `${entry.origPath} → ${entry.path}` : entry.path;
  gitMetaEl.textContent =
    entry.status === 'untracked' ? 'sin seguimiento' : staged ? 'preparado' : 'cambios';
  gitDiffEl.classList.remove('err');
  gitDiffEl.textContent = 'cargando…';
  gitModalEl.showModal();
  const params = new URLSearchParams({ cwd: state.cwd, path: entry.path });
  if (staged) params.set('staged', '1');
  const data = await api(`/api/git/diff?${params}`).catch((error) => ({ error: error.message }));
  if (data?.error) {
    gitDiffEl.classList.add('err');
    gitDiffEl.textContent = data.error;
    setGitStatus(data.error, true);
    return;
  }
  renderGitDiff(gitDiffEl, data.diff);
  // Las dos vistas se dibujan juntas: alternar no vuelve a pedir el diff.
  renderSideBySide($('#git-diff-sides'), parseUnifiedDiff(data.diff).rows);
  setGitDiffView(defaultDiffView(window.innerWidth));
}

export function renderGitDiff(node, text) {
  const content = String(text ?? '').trimEnd();
  node.textContent = '';
  if (!content) {
    node.textContent = '(sin cambios)';
    return;
  }
  for (const line of content.split('\n')) {
    let cls = 'diff-eq';
    if (line.startsWith('@@')) cls = 'diff-sep';
    else if (/^(diff |index |new file|deleted file|rename |similarity |old mode|new mode|\+\+\+|---)/.test(line)) cls = 'diff-meta';
    else if (line.startsWith('+')) cls = 'diff-add';
    else if (line.startsWith('-')) cls = 'diff-del';
    node.appendChild(el('span', `diff-line ${cls}`, line));
  }
}

/**
 * Cambia entre lado a lado y unificado sin volver a pedir el diff: las dos vistas
 * ya estan dibujadas al abrir el modal.
 */
export function setGitDiffView(mode) {
  const sides = mode !== 'unified';
  const sidesEl = $('#git-diff-sides');
  const unifiedEl = $('#git-diff');
  if (sidesEl) sidesEl.hidden = !sides;
  if (unifiedEl) unifiedEl.hidden = sides;
  $('#git-view-sides')?.classList.toggle('is-active', sides);
  $('#git-view-unified')?.classList.toggle('is-active', !sides);
  $('#git-view-sides')?.setAttribute('aria-selected', String(sides));
  $('#git-view-unified')?.setAttribute('aria-selected', String(!sides));
}

export function currentGitDiffView() {
  return $('#git-diff')?.hidden ? 'sides' : 'unified';
}
