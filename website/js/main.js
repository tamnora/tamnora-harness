/* =============================================================
   Tamnora Harness · main.js
   Comportamiento compartido por todas las páginas:
   header sticky, menú móvil, reveal, contadores, tabs,
   acordeón, toasts, botones de copiar y "volver arriba".
   ============================================================= */
(() => {
  "use strict";

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* ---------- Año dinámico en el footer ---------- */
  $$(".js-year").forEach((el) => {
    el.textContent = new Date().getFullYear();
  });

  /* ---------- Toast (notificaciones flotantes) ---------- */
  let toastEl = $("#toast");
  let toastTimer;

  window.showToast = function (msg, ms = 3200) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "toast";
      toastEl.className = "toast";
      toastEl.setAttribute("role", "status");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms);
  };

  /* ---------- Header sticky + botón volver arriba ---------- */
  const header = $("#siteHeader");

  const toTop = document.createElement("button");
  toTop.className = "to-top";
  toTop.type = "button";
  toTop.setAttribute("aria-label", "Volver arriba");
  toTop.innerHTML = "&#8593;";
  document.body.appendChild(toTop);

  const onScroll = () => {
    const y = window.scrollY;
    if (header) header.classList.toggle("is-scrolled", y > 16);
    toTop.classList.toggle("is-visible", y > 520);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  toTop.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  });

  /* ---------- Menú móvil ---------- */
  const navToggle = $("#navToggle");
  const nav = $("#siteNav");

  const closeNav = () => {
    nav?.classList.remove("is-open");
    navToggle?.classList.remove("is-open");
    navToggle?.setAttribute("aria-expanded", "false");
  };

  navToggle?.addEventListener("click", () => {
    const open = nav.classList.toggle("is-open");
    navToggle.classList.toggle("is-open", open);
    navToggle.setAttribute("aria-expanded", String(open));
  });

  nav?.addEventListener("click", (e) => {
    if (e.target.closest("a")) closeNav();
  });

  document.addEventListener("click", (e) => {
    if (!nav?.classList.contains("is-open")) return;
    if (!e.target.closest("#siteNav, #navToggle")) closeNav();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeNav();
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth > 900) closeNav();
  });

  /* ---------- Link activo según la página ---------- */
  const page = document.body.dataset.page || "index";
  $$(`.nav a[data-nav="${page}"]`).forEach((a) => a.classList.add("is-active"));

  /* ---------- Reveal al hacer scroll ---------- */
  const revealIO = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        const delay = parseInt(el.dataset.delay || "0", 10);
        if (delay) el.style.transitionDelay = delay + "ms";
        el.classList.add("is-visible");
        revealIO.unobserve(el);
      });
    },
    { threshold: 0.12, rootMargin: "0px 0px -50px 0px" }
  );

  const observeReveals = (root = document) => {
    $$("[data-reveal]", root).forEach((el) => {
      if (!el.classList.contains("is-visible")) revealIO.observe(el);
    });
  };
  observeReveals();
  window.observeReveals = observeReveals;

  /* ---------- Contadores animados ---------- */
  const formatNumber = (value, decimals) =>
    value.toLocaleString("es-AR", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });

  const animateCount = (el) => {
    const target = parseFloat(el.dataset.count);
    const decimals = parseInt(el.dataset.decimals || "0", 10);
    const prefix = el.dataset.prefix || "";
    const suffix = el.dataset.suffix || "";

    if (reduced || isNaN(target)) {
      el.textContent = prefix + formatNumber(target, decimals) + suffix;
      return;
    }

    const duration = 1500;
    const start = performance.now();

    const tick = (now) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = prefix + formatNumber(target * eased, decimals) + suffix;
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = prefix + formatNumber(target, decimals) + suffix;
    };
    requestAnimationFrame(tick);
  };

  const countIO = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        animateCount(entry.target);
        countIO.unobserve(entry.target);
      });
    },
    { threshold: 0.4 }
  );
  $$("[data-count]").forEach((el) => countIO.observe(el));

  /* ---------- Tabs genéricos ---------- */
  $$("[data-tabs]").forEach((group) => {
    const btns = $$("[data-tab]", group);
    const panels = $$("[data-panel]", group);

    btns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.tab;
        btns.forEach((b) => b.classList.toggle("is-active", b === btn));
        panels.forEach((p) => {
          const active = p.dataset.panel === id;
          p.classList.toggle("is-active", active);
          if (active) {
            // los reveals dentro del panel oculto nunca intersectan
            $$("[data-reveal]", p).forEach((el) => el.classList.add("is-visible"));
            window.dispatchEvent(new CustomEvent("th:tab", { detail: { panel: p, id } }));
          }
        });
      });
    });
  });

  /* ---------- Acordeón genérico ---------- */
  $$("[data-accordion]").forEach((acc) => {
    const items = $$(".acc-item", acc);

    const setHeight = (item, open) => {
      const panel = $(".acc-panel", item);
      if (!panel) return;
      item.classList.toggle("is-open", open);
      panel.style.maxHeight = open ? panel.scrollHeight + "px" : "0px";
      const btn = $(".acc-btn", item);
      if (btn) btn.setAttribute("aria-expanded", String(open));
    };

    items.forEach((item) => {
      const btn = $(".acc-btn", item);
      const startsOpen = item.classList.contains("is-open");
      setHeight(item, startsOpen);

      btn?.addEventListener("click", () => {
        const open = !item.classList.contains("is-open");
        setHeight(item, open);
      });
    });

    window.addEventListener("resize", () => {
      items.forEach((item) => {
        if (item.classList.contains("is-open")) setHeight(item, true);
      });
    });
  });

  /* ---------- Botones "copiar código" ---------- */
  $$("pre.code").forEach((pre) => {
    const code = $("code", pre);
    if (!code || $(".copy-btn", pre)) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-btn";
    btn.textContent = "Copiar";
    pre.appendChild(btn);

    btn.addEventListener("click", async () => {
      const text = code.innerText;
      try {
        await navigator.clipboard.writeText(text);
      } catch (err) {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
        } catch (e) {
          /* sin soporte */
        }
        ta.remove();
      }
      btn.textContent = "Copiado ✓";
      btn.classList.add("copied");
      window.showToast && window.showToast("Código copiado al portapapeles.");
      setTimeout(() => {
        btn.textContent = "Copiar";
        btn.classList.remove("copied");
      }, 2200);
    });
  });
})();
