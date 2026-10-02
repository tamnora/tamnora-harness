/* =============================================================
   Tamnora Harness · dashboard.js
   Consola (vista de ejemplo): sesión simulada, gráfico SVG animado
   con tooltip, eventos del agente, filtros de sesiones y creación
   de sesiones.
   ============================================================= */
(() => {
  "use strict";

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* =========================================================
     1) Sesión simulada
     ========================================================= */
  const readSession = () => {
    try {
      const raw = localStorage.getItem("th_session") || sessionStorage.getItem("th_session");
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  };

  const modal = $("#authModal");
  const banner = $("#demoBanner");
  let session = readSession();
  let demoMode = false;

  const applyUser = (name) => {
    const initials = name.trim().charAt(0).toUpperCase() || "T";
    const avatar = $("#avatar");
    const badge = $("#userBadge");
    if (avatar) avatar.textContent = initials;
    if (badge) badge.textContent = name;
  };

  if (session) {
    applyUser(session.user);
    modal?.classList.remove("is-open");
  } else {
    applyUser("Invitado demo");
    modal?.classList.add("is-open");
  }

  const enterDemo = () => {
    demoMode = true;
    modal?.classList.remove("is-open");
    if (banner) banner.hidden = false;
    window.showToast && window.showToast("Modo demo activado: datos de ejemplo.", 2800);
  };

  $("#demoBtn")?.addEventListener("click", enterDemo);
  $("#goLogin")?.addEventListener("click", () => {
    window.location.href = "index.html#acceso";
  });

  $("#logoutBtn")?.addEventListener("click", () => {
    try {
      localStorage.removeItem("th_session");
      sessionStorage.removeItem("th_session");
    } catch (e) { /* noop */ }
    window.showToast && window.showToast("Sesión cerrada. ¡Hasta la próxima!");
    setTimeout(() => {
      window.location.href = "index.html";
    }, 700);
  });

  /* =========================================================
     2) Gráfico SVG: ejecuciones de los últimos 14 días
     ========================================================= */
  const chartWrap = $("#chart");

  const VALUES = [820, 905, 872, 1040, 1175, 995, 760, 884, 1215, 1342, 1148, 1290, 1418, 1284];

  const dayLabels = (() => {
    const out = [];
    const now = new Date();
    for (let i = VALUES.length - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      out.push(
        String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0")
      );
    }
    return out;
  })();

  const buildChart = () => {
    if (!chartWrap) return;

    const W = Math.max(chartWrap.clientWidth, 320);
    const H = 250;
    const pad = { t: 18, r: 16, b: 30, l: 46 };
    const max = Math.max(...VALUES) * 1.12;
    const min = 0;
    const stepX = (W - pad.l - pad.r) / (VALUES.length - 1);

    const xAt = (i) => pad.l + i * stepX;
    const yAt = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);

    const pts = VALUES.map((v, i) => ({ x: xAt(i), y: yAt(v) }));

    // Curva suave (Catmull-Rom → Bézier cúbica)
    let line = "M " + pts[0].x.toFixed(1) + " " + pts[0].y.toFixed(1);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      line +=
        " C " + c1x.toFixed(1) + " " + c1y.toFixed(1) +
        ", " + c2x.toFixed(1) + " " + c2y.toFixed(1) +
        ", " + p2.x.toFixed(1) + " " + p2.y.toFixed(1);
    }

    const area =
      line +
      " L " + pts[pts.length - 1].x.toFixed(1) + " " + (H - pad.b) +
      " L " + pts[0].x.toFixed(1) + " " + (H - pad.b) + " Z";

    // Líneas guía horizontales + escala
    let grid = "";
    const ticks = 4;
    for (let t = 0; t <= ticks; t++) {
      const value = min + ((max - min) / ticks) * t;
      const y = yAt(value);
      grid +=
        '<line class="grid-line" x1="' + pad.l + '" y1="' + y.toFixed(1) +
        '" x2="' + (W - pad.r) + '" y2="' + y.toFixed(1) + '"></line>' +
        '<text class="axis-label" x="6" y="' + (y + 3.5).toFixed(1) + '">' +
        Math.round(value) + "</text>";
    }

    // Etiquetas del eje X (cada 2 días)
    let xLabels = "";
    dayLabels.forEach((label, i) => {
      if (i % 2 !== 0 && i !== dayLabels.length - 1) return;
      xLabels +=
        '<text class="axis-label" text-anchor="middle" x="' + xAt(i).toFixed(1) +
        '" y="' + (H - 8) + '">' + label + "</text>";
    });

    const dots = pts
      .map(
        (p, i) =>
          '<circle class="dot" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) +
          '" r="4" style="animation-delay:' + (1.1 + i * 0.05).toFixed(2) + 's"></circle>'
      )
      .join("");

    chartWrap.innerHTML =
      '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" width="100%" height="' + H +
      '" role="img" aria-label="Gráfico de ejecuciones de los últimos 14 días">' +
      "<defs>" +
      '<linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#bd542f" stop-opacity="0.30"></stop>' +
      '<stop offset="100%" stop-color="#bd542f" stop-opacity="0"></stop>' +
      "</linearGradient>" +
      "</defs>" +
      grid +
      xLabels +
      '<path class="area" d="' + area + '" fill="url(#areaGrad)"></path>' +
      '<line class="guide" id="chartGuide" y1="' + pad.t + '" y2="' + (H - pad.b) + '"></line>' +
      '<path class="line' + (reduced ? "" : " animate") + '" id="chartLine" d="' + line + '"></path>' +
      dots +
      '<rect id="chartHit" x="' + pad.l + '" y="0" width="' + (W - pad.l - pad.r) +
      '" height="' + H + '" fill="transparent"></rect>' +
      "</svg>" +
      '<div class="chart-tip" id="chartTip"></div>';

    // Longitud del trazo para la animación de dibujo
    const linePath = $("#chartLine");
    if (linePath && !reduced) {
      const len = linePath.getTotalLength();
      linePath.style.setProperty("--len", len);
    }

    // Tooltip + guía
    const hit = $("#chartHit");
    const tip = $("#chartTip");
    const guide = $("#chartGuide");

    const onMove = (e) => {
      const rect = hit.getBoundingClientRect();
      const rel = ((e.clientX - rect.left) / rect.width) * (W - pad.l - pad.r);
      let index = Math.round(rel / stepX);
      index = Math.max(0, Math.min(VALUES.length - 1, index));

      const p = pts[index];
      if (guide) {
        guide.setAttribute("x1", p.x);
        guide.setAttribute("x2", p.x);
        guide.classList.add("show");
      }
      if (tip) {
        tip.innerHTML = dayLabels[index] + "<br><b>" + VALUES[index] + "</b> ejecuciones";
        tip.style.left = p.x + "px";
        tip.style.top = p.y + "px";
        tip.classList.add("show");
      }
    };

    hit?.addEventListener("pointermove", onMove);
    hit?.addEventListener("pointerdown", onMove);
    hit?.addEventListener("pointerleave", () => {
      guide?.classList.remove("show");
      tip?.classList.remove("show");
    });
  };

  if (chartWrap) {
    buildChart();
    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(buildChart, 180);
    });
  }

  /* =========================================================
     3) Eventos del agente
     ========================================================= */
  const logEl = $("#log");
  const logToggle = $("#btnLog");

  const SESSIONS = ["tamnora-harness", "tamnora-chat", "infra-scripts", "parser-json", "qa-docs"];
  const LOG_TEMPLATES = [
    { cls: "l-info", text: () => "start · sesión " + pick(SESSIONS) },
    { cls: "", text: () => "text · " + (12 + Math.floor(Math.random() * 60)) + " tokens de la respuesta" },
    { cls: "l-info", text: () => "tool_call · read({ path: \"src/index.js\" })" },
    { cls: "l-ok", text: () => "tool_result · read en " + (4 + Math.floor(Math.random() * 40)) + "ms" },
    { cls: "l-info", text: () => "tool_call · bash({ command: \"pnpm test\" })" },
    { cls: "l-warn", text: () => "retry 1/3 por 429 rate limit (backoff " + (200 + Math.floor(Math.random() * 600)) + "ms)" },
    { cls: "l-warn", text: () => "trim · se recortaron tool-results viejos del contexto" },
    { cls: "l-err", text: () => "tool_result · bash salió con código 1" },
    { cls: "l-ok", text: () => "done · " + (0.6 + Math.random() * 2).toFixed(1) + "s · stop: end_turn" },
  ];

  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  const stamp = () => {
    const d = new Date();
    return (
      String(d.getHours()).padStart(2, "0") + ":" +
      String(d.getMinutes()).padStart(2, "0") + ":" +
      String(d.getSeconds()).padStart(2, "0")
    );
  };

  const pushLog = (cls, text) => {
    if (!logEl) return;
    const nearBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 60;
    const line = document.createElement("div");
    line.className = "log-line";
    line.innerHTML = '<span class="l-time">[' + stamp() + "]</span> " +
      '<span class="' + cls + '"></span>';
    line.lastElementChild.textContent = text;
    logEl.appendChild(line);
    while (logEl.children.length > 60) logEl.removeChild(logEl.firstChild);
    if (nearBottom) logEl.scrollTop = logEl.scrollHeight;
  };

  let logTimer = null;

  const startLog = () => {
    if (logTimer) return;
    pushLog("l-info", "conectado a la consola · SSE /api/chat");
    logTimer = setInterval(() => {
      const tpl = pick(LOG_TEMPLATES);
      pushLog(tpl.cls, tpl.text());
    }, 1700);
  };

  const stopLog = () => {
    clearInterval(logTimer);
    logTimer = null;
    pushLog("l-warn", "stream pausado por el usuario");
  };

  if (logToggle) {
    logToggle.addEventListener("click", () => {
      if (logTimer) {
        stopLog();
        logToggle.textContent = "Reanudar";
      } else {
        startLog();
        logToggle.textContent = "Pausar";
      }
    });
  }

  startLog();

  /* =========================================================
     4) Filtros de la tabla de sesiones
     ========================================================= */
  const filters = $("#runFilters");
  const rows = () => $$("#runsBody tr");

  filters?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    $$("[data-filter]", filters).forEach((b) => b.classList.toggle("is-active", b === btn));
    const value = btn.dataset.filter;
    rows().forEach((tr) => {
      const match = value === "todos" || tr.dataset.status === value;
      tr.classList.toggle("row-hidden", !match);
    });
  });

  /* =========================================================
     5) Nueva sesión (demo)
     ========================================================= */
  const newRunBtn = $("#btnNewRun");

  newRunBtn?.addEventListener("click", () => {
    const body = $("#runsBody");
    if (!body) return;

    newRunBtn.disabled = true;
    const project = pick(SESSIONS);
    const id = "ses_" + Math.random().toString(36).slice(2, 8);
    const time = stamp().slice(0, 5);

    const tr = document.createElement("tr");
    tr.dataset.status = "curso";
    tr.className = "row-new";
    tr.innerHTML =
      '<td class="mono-cell"></td>' +
      "<td></td>" +
      '<td><span class="chip chip--run">En curso</span></td>' +
      '<td class="mono-cell">—</td>' +
      '<td class="mono-cell"></td>';
    tr.children[0].textContent = id;
    tr.children[1].textContent = project;
    tr.children[4].textContent = time;
    body.prepend(tr);

    pushLog("l-info", id + " creada · proyecto " + project);
    window.showToast && window.showToast("Sesión " + id + " iniciada.");

    setTimeout(() => {
      tr.dataset.status = "completado";
      tr.children[2].innerHTML = '<span class="chip chip--ok">Al día</span>';
      tr.children[3].textContent = 1 + Math.floor(Math.random() * 30);
      pushLog("l-ok", id + " lista ✓");
      window.showToast && window.showToast("Sesión " + id + " completada.");
      newRunBtn.disabled = false;

      // Respetar el filtro activo
      const active = filters?.querySelector("[data-filter].is-active");
      if (active && active.dataset.filter !== "todos" && active.dataset.filter !== "completado") {
        tr.classList.add("row-hidden");
      }
    }, 3200);
  });

  /* =========================================================
     6) Ajustes (demo)
     ========================================================= */
  $("#settingsForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    window.showToast && window.showToast("Cambios guardados en esta sesión.");
  });
})();
