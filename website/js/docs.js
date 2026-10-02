/* =============================================================
   Tamnora Harness · docs.js
   Documentación: resaltado de sintaxis, buscador y menú lateral
   sincronizado con la sección visible.
   ============================================================= */
(() => {
  "use strict";

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* ---------- Resaltado de sintaxis (ligero, sin dependencias) ---------- */
  const escapeHtml = (s) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const KEYWORDS =
    "const|let|var|function|return|await|async|import|from|export|new|if|else|for|of|in|try|catch|throw|class|def|print|self|true|false|null|None";

  const highlight = (code, lang) => {
    const escaped = escapeHtml(code);
    const commentRule =
      lang === "python" || lang === "bash" || lang === "shell"
        ? "([\\s]|^)(#[^\\n]*)"
        : "([\\s]|^)(\\/\\/[^\\n]*)";

    const re = new RegExp(
      commentRule +
        "|(\"(?:[^\"\\\\\\n]|\\\\.)*\"|'(?:[^'\\\\\\n]|\\\\.)*')" +
        "|\\b(" + KEYWORDS + ")\\b" +
        "|\\b(\\d+(?:\\.\\d+)?)\\b",
      "g"
    );

    return escaped.replace(re, (match, ws, com, str, kw, num) => {
      if (com !== undefined) return (ws || "") + '<span class="tok-com">' + com + "</span>";
      if (str) return '<span class="tok-str">' + str + "</span>";
      if (kw) return '<span class="tok-kw">' + kw + "</span>";
      if (num) return '<span class="tok-num">' + num + "</span>";
      return match;
    });
  };

  $$("pre.code code[data-lang]").forEach((code) => {
    const lang = code.dataset.lang || "js";
    code.innerHTML = highlight(code.textContent, lang);
  });

  /* ---------- Buscador de secciones ---------- */
  const search = $(".docs-search");
  const sections = $$(".doc-section");
  const empty = $(".docs-empty");

  if (search && sections.length) {
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      let visible = 0;

      sections.forEach((section) => {
        const hit = !q || section.textContent.toLowerCase().includes(q);
        section.classList.toggle("doc-hidden", !hit);
        if (hit) {
          visible++;
          section.classList.add("is-visible");
          $$("[data-reveal]", section).forEach((el) => el.classList.add("is-visible"));
        }
      });

      empty?.classList.toggle("show", visible === 0);
    });
  }

  /* ---------- Menú lateral activo ---------- */
  const sideLinks = $$(".docs-side a[href^='#']");

  if (sideLinks.length && sections.length) {
    const setActive = (id) => {
      sideLinks.forEach((a) =>
        a.classList.toggle("is-active", a.getAttribute("href") === "#" + id)
      );
    };

    const sideIO = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: "-120px 0px -60% 0px", threshold: 0 }
    );

    sections.forEach((s) => sideIO.observe(s));

    sideLinks.forEach((a) =>
      a.addEventListener("click", () => setActive(a.getAttribute("href").slice(1)))
    );
  }
})();
