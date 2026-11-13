// Los medios en el chat: la imagen de una tool (screenshot / generate_image) y
// las URLs del mensaje del usuario.
//
// Es una prueba de UI: necesita un navegador de verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBrowserPath, captureScreenshot } from '../../core/src/browser/index.js';
import { startServer } from './helpers.js';

const HAY_NAVEGADOR = Boolean(findBrowserPath());

const SCRIPT = `(async () => {
  const chat = await import('/chat.js');
  const cards = await import('/cards.js');
  const pane = document.getElementById('messages');
  const wrap = document.createElement('div');
  wrap.className = 'msg assistant';
  wrap.innerHTML = '<div class="bubble"><div class="text"></div><div class="tools"></div></div>';
  pane.appendChild(wrap);
  const bubble = wrap.querySelector('.bubble');
  const message = {
    role: 'assistant',
    bubble,
    textEl: wrap.querySelector('.text'),
    tools: wrap.querySelector('.tools'),
  };

  const entry = cards.addToolCard(message, 'generate_image', { prompt: 'un gato' }, { callId: 'x' });
  cards.finishToolCard(entry, { preview: 'Imagen generada → capturas/gato.png', meta: { image: { name: 'gato.png' } } });
  const img = wrap.querySelector('img.tool-shot');
  const out = {
    hayImagen: Boolean(img),
    src: img ? img.getAttribute('src') : null,
    dentroDeLaTarjeta: Boolean(img && img.closest('details.tool-card')),
  };

  const user = document.createElement('div');
  user.className = 'msg user';
  user.innerHTML = '<div class="bubble"><div class="text"></div></div>';
  pane.appendChild(user);
  chat.setText({ role: 'user', textEl: user.querySelector('.text'), bubble: user.querySelector('.bubble') }, 'mira https://ejemplo.com/x y www.ejemplo.org.');
  const anchor = user.querySelector('a');
  out.enlaceUsuario = anchor ? anchor.getAttribute('href') : null;
  out.destinoUsuario = anchor ? anchor.getAttribute('target') : null;
  out.textoUsuario = user.querySelector('.text').textContent;

  wrap.remove();
  user.remove();
  return out;
})()`;

test(
  'la imagen del tool se ve en el chat y las URLs del usuario son clickeables',
  { skip: HAY_NAVEGADOR ? false : 'sin navegador headless', timeout: 60000 },
  async () => {
    const { instance, base } = await startServer();
    try {
      const shot = await captureScreenshot(base, {
        allowPrivate: true,
        width: 900,
        height: 700,
        waitMs: 300,
        timeoutMs: 30000,
        preScript: SCRIPT,
      });
      const r = shot.preScriptResult;
      assert.ok(r, 'el script no devolvio resultado');
      assert.ok(r.hayImagen, JSON.stringify(r));
      assert.match(r.src ?? '', /\/api\/screenshots\/gato\.png$/);
      assert.equal(r.dentroDeLaTarjeta, false, 'la imagen no puede quedar escondida en la tarjeta');
      assert.equal(r.enlaceUsuario, 'https://ejemplo.com/x');
      assert.equal(r.destinoUsuario, '_blank');
      assert.match(r.textoUsuario, /mira https:\/\/ejemplo\.com\/x y www\.ejemplo\.org\./);
    } finally {
      await instance.close();
    }
  },
);
