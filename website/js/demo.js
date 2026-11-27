/* =============================================================
   Tamnora Harness · demo.js
   Reproduce la secuencia real de la TUI (frames generados con el
   renderer del producto) y arma el QR del bridge.
   ============================================================= */
import { DEMO } from './demo-data.js';

(() => {
  "use strict";

  const term = document.querySelector("[data-demo-term]");
  if (!term) return;

  const frames = DEMO.frames;
  const stepEls = Array.from(document.querySelectorAll("[data-demo-step]"));
  const playBtn = document.querySelector("[data-demo-play]");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Duracion de cada frame: el permiso y el cierre se leen mas despacio.
  const HOLD = { pedido: 1200, lee: 1500, permiso: 2800, listo: 2800 };

  let index = -1;
  let timer = null;
  let started = false;

  const show = (i) => {
    const frame = frames[i];
    if (!frame) return;
    index = i;
    term.innerHTML = frame.html;
    term.dataset.frame = frame.label;
    stepEls.forEach((el, n) => {
      el.classList.toggle("is-active", n === i);
      el.classList.toggle("is-done", n < i);
    });
  };

  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const next = () => {
    if (index >= frames.length - 1) {
      timer = null;
      if (playBtn) playBtn.textContent = "volver a ver";
      return;
    }
    show(index + 1);
    timer = setTimeout(next, HOLD[frames[index].label] ?? 1600);
  };

  const play = () => {
    stop();
    if (playBtn) playBtn.textContent = "reproduciendo…";
    show(0);
    timer = setTimeout(next, HOLD[frames[0].label]);
  };

  // Estado inicial: el frame del permiso (el momento que importa). La animacion
  // arranca de cero recien cuando la seccion entra en pantalla, asi quien no
  // scrollea igual ve el punto interesante y no una consola vacia.
  const KEY = Math.max(0, frames.findIndex((frame) => frame.label === "permiso"));
  show(KEY);

  if (reduced) {
    show(frames.length - 1);
    stepEls.forEach((el) => el.classList.add("is-done"));
    if (playBtn) playBtn.hidden = true;
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || started) continue;
          started = true;
          play();
        }
      },
      { threshold: 0.35 }
    );
    observer.observe(term);
    playBtn?.addEventListener("click", () => {
      started = true;
      play();
    });
  }

  // QR real del bridge (qrTerminal del producto).
  const qr = document.querySelector("[data-demo-qr]");
  if (qr && DEMO.qr) qr.innerHTML = DEMO.qr;
  const url = document.querySelector("[data-demo-url]");
  if (url) url.textContent = DEMO.bridgeUrl;
})();
