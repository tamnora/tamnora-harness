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

import { el } from './core.js';

const SVG_LANGS = new Set(['svg', 'svg+xml']);
const HTML_LANGS = new Set(['html', 'htm']);

/** Tipo de artefacto que corresponde a un lenguaje de bloque de codigo. */
export function artifactKind(lang) {
  const value = String(lang ?? '').trim().toLowerCase();
  if (SVG_LANGS.has(value)) return 'svg';
  if (HTML_LANGS.has(value)) return 'html';
  return null;
}

/**
 * Le saca al SVG lo que puede ejecutar codigo o romper la consola: scripts,
 * manejadores de evento, `foreignObject`, animaciones que escriben atributos
 * y enlaces `javascript:`.
 */
export function sanitizeSvg(source) {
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
  return count;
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

  const open = el('button', 'artifact-btn', 'abrir');
  open.type = 'button';
  open.addEventListener('click', () => {
    const url = blobUrl(safe, 'image/svg+xml');
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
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

  const open = el('button', 'artifact-btn', 'abrir');
  open.type = 'button';
  open.addEventListener('click', () => {
    const url = blobUrl(sanitizeHtml(code), 'text/html');
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  actions.appendChild(open);
  wrap.append(bar, preview, sourceDetails());
  return wrap;
}
