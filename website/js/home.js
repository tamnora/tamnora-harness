/* =============================================================
   Tamnora Harness · home.js
   Efectos del inicio: parallax sutil con el puntero.
   ============================================================= */
(() => {
  "use strict";

  const hero = document.querySelector(".hero");
  if (!hero) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  if (reduced || noHover) return;

  const layers = Array.from(hero.querySelectorAll("[data-parallax]"));
  if (!layers.length) return;

  let frame = null;
  let targetX = 0;
  let targetY = 0;

  const render = () => {
    layers.forEach((layer) => {
      const depth = parseFloat(layer.dataset.parallax) || 8;
      layer.style.transform =
        "translate3d(" + (-targetX * depth).toFixed(2) + "px," + (-targetY * depth).toFixed(2) + "px,0)";
    });
    frame = null;
  };

  hero.addEventListener("pointermove", (e) => {
    const rect = hero.getBoundingClientRect();
    targetX = (e.clientX - rect.left) / rect.width - 0.5;
    targetY = (e.clientY - rect.top) / rect.height - 0.5;
    if (!frame) frame = requestAnimationFrame(render);
  });

  hero.addEventListener("pointerleave", () => {
    targetX = 0;
    targetY = 0;
    if (!frame) frame = requestAnimationFrame(render);
  });

  // Si el puntero se queda quieto, se vuelve al centro con transición suave
  const settle = document.createElement("style");
  settle.textContent =
    ".hero [data-parallax]{transition:transform .5s cubic-bezier(.22,.61,.36,1)}" +
    ".hero [data-parallax]:active{transition:none}";
  document.head.appendChild(settle);
})();
