// Saneado de artefactos con corpus de payloads (mXSS incluido).
//
// El saneado de verdad corre en el navegador, donde hay parser: `sanitize.js`
// recorre el arbol con un allowlist en vez de mirar el texto con regex. Este test
// hace dos comprobaciones por payload:
//
// 1. **Conducta**: el payload saneado se mete en un iframe **sin sandbox** (a
//    proposito: si el saneado falla, su `onerror` corre y deja una marca en la
//    ventana de arriba). La marca nunca tiene que aparecer.
// 2. **Arbol**: el resultado se **re-parsea** y se inspecciona el DOM, no el texto.
//    Eso es lo que caza el mXSS (markup escondido como texto que el proximo parseo
//    reconstruye) y evita falsos positivos como un `onerror=` escapado dentro del
//    valor de un atributo, que no puede ejecutarse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

// La marca que dejan los payloads si llegaran a ejecutarse. En el iframe sin
// sandbox `parent` es la consola, y la marca queda en `window.__pwned`.
const MARCA = "parent.__pwned=(parent.__pwned||0)+1";

const payloads = [
  // mXSS clasicos: el parser reconstruye el arbol y el `onerror` termina en un
  // <img> real que el regex sobre el texto no ve.
  `<svg><p><style><img src=x onerror="${MARCA}">`,
  `<math><mtext><table><mglyph><style><img src=x onerror="${MARCA}">`,
  `<svg></p><style><img src=x onerror="${MARCA}">`,
  `<noscript><p title="</noscript><img src=x onerror='${MARCA}'>">`,
  `<form><math><mtext></form><form><mglyph><style></math><img src=x onerror="${MARCA}">`,
  `<svg><title><img src=x onerror="${MARCA}"></title></svg>`,
  `<template><img src=x onerror="${MARCA}"></template>`,
  // Directos.
  `<img src=x onerror="${MARCA}">`,
  `<body onload="${MARCA}">`,
  `<div onmouseover="${MARCA}">x</div>`,
  `<a href="javascript:${MARCA}">x</a>`,
  `<a href="  javas&#99;ript:${MARCA}">x</a>`,
  `<script>${MARCA}</script>`,
  `<iframe srcdoc="&lt;script&gt;${MARCA}&lt;/script&gt;"></iframe>`,
  `<object data="javascript:${MARCA}"></object>`,
  `<embed src="javascript:${MARCA}">`,
  `<form action="javascript:${MARCA}"><button>x</button></form>`,
  `<base href="javascript:${MARCA}//">`,
  // SVG con animacion que escribe un atributo peligroso.
  `<svg><set attributeName="onmouseover" to="${MARCA}" /><rect width="5" height="5"/></svg>`,
  // El atributo peligroso en la **raiz** del SVG (se colaba al recorrer solo hijos).
  `<svg xmlns="http://www.w3.org/2000/svg" onload="${MARCA}"><rect width="5" height="5"/></svg>`,
  // Caracter de control en el nombre del atributo.
  `<div on\u0001click="${MARCA}">x</div>`,
];

const GUION = `(async () => {
  const { sanitizeHtmlDom, sanitizeSvgDom } = await import('/sanitize.js');
  const payloads = ${JSON.stringify(payloads)};

  const DROP = new Set(['script','iframe','object','embed','base','meta','link','form','noscript','noembed','noframes','xmp','plaintext','foreignobject']);
  const URL_ATTRS = new Set(['href','xlink:href','src','action','formaction','srcdoc','poster']);
  const PELIGROSA = /^\\s*(javascript|vbscript|data:text\\/html)/i;
  const TEXTO_CRUDO = new Set(['style','title','textarea']);

  /** Inspecciona un arbol ya parseado y devuelve los problemas que encuentra. */
  function problemas(root) {
    const out = [];
    const walk = (node) => {
      if (!node || !node.children) return;
      for (const child of [...node.children]) {
        const tag = child.tagName.toLowerCase();
        if (DROP.has(tag)) out.push('elemento ' + tag);
        if (TEXTO_CRUDO.has(tag) && /<[a-z!/?]/i.test(child.textContent || '')) out.push(tag + ' con markup');
        for (const attr of [...child.attributes]) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on')) out.push('atributo ' + name);
          if (/[\\u0000-\\u001f\\u007f]/.test(name)) out.push('atributo con control');
          if (URL_ATTRS.has(name) && PELIGROSA.test(attr.value)) out.push('url ' + attr.value.slice(0, 30));
        }
        walk(child);
      }
    };
    walk(root);
    return out;
  }

  function inspeccionarHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return problemas(doc.body);
  }

  function inspeccionarSvg(svg) {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return [];
    return problemas(doc.documentElement);
  }

  // Un iframe sin sandbox por payload: si algo ejecuta, marca la ventana de arriba.
  function ejecutar(html) {
    return new Promise((resolve) => {
      const frame = document.createElement('iframe');
      frame.style.display = 'none';
      frame.srcdoc = html;
      frame.onload = () => setTimeout(() => {
        frame.remove();
        resolve(window.__pwned ?? 0);
      }, 120);
      document.body.appendChild(frame);
    });
  }

  const informe = [];
  for (const payload of payloads) {
    const html = sanitizeHtmlDom(payload);
    const svg = sanitizeSvgDom(payload);
    const antes = window.__pwned ?? 0;
    await ejecutar(html);
    informe.push({
      payload,
      html,
      svg,
      ejecutado: (window.__pwned ?? 0) > antes,
      problemas: [...new Set([...inspeccionarHtml(html), ...inspeccionarSvg(svg)])],
    });
  }

  // Contenido benigno: no se puede perder.
  const benignoHtml = sanitizeHtmlDom('<p class="nota">hola <b>mundo</b></p><img src="foto.png" alt="f"><style>p{color:red}</style>');
  const benignoSvg = sanitizeSvgDom('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="red"/><circle cx="5" cy="5" r="2"/></svg>');

  return { informe, benignoHtml, benignoSvg, marcaFinal: window.__pwned ?? 0 };
})()`;

test('el saneado sobre el DOM no deja ejecutar nada del corpus', async (t) => {
  if (!HAY_NAVEGADOR) return t.skip('sin navegador headless');
  const { instance, base } = await startServer();
  try {
    const shot = await captureScreenshot(base, {
      allowPrivate: true,
      width: 1280,
      height: 800,
      waitMs: 300,
      timeoutMs: 60000,
      preScript: GUION,
    });
    const r = shot.preScriptResult;
    assert.ok(r, 'el navegador no devolvió el informe');
    assert.equal(r.informe.length, payloads.length);

    for (const caso of r.informe) {
      const etiqueta = JSON.stringify(caso.payload.slice(0, 70));
      assert.equal(caso.ejecutado, false, `el payload se ejecutó: ${etiqueta}`);
      assert.deepEqual(caso.problemas, [], `el arbol saneado conserva algo peligroso en ${etiqueta}: ${JSON.stringify({ problemas: caso.problemas, html: caso.html, svg: caso.svg })}`);
    }

    // El contenido benigno no se toca.
    assert.match(r.benignoHtml, /<p class="nota">hola <b>mundo<\/b><\/p>/);
    assert.match(r.benignoHtml, /<img src="foto\.png" alt="f">/);
    assert.match(r.benignoHtml, /<style>p\{color:red\}<\/style>/, 'un CSS legítimo se conserva');
    assert.match(r.benignoSvg, /<rect width="10" height="10" fill="red"/);
    assert.match(r.benignoSvg, /<circle cx="5" cy="5" r="2"/);
    assert.equal(r.marcaFinal, 0, 'ningún payload marcó la ventana');
  } finally {
    await instance.close();
  }
});
