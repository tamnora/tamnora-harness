/* =============================================================
   Tamnora Harness · contacto.js
   Validación del formulario de contacto + contador de caracteres.
   ============================================================= */
(() => {
  "use strict";

  const form = document.getElementById("contactForm");
  if (!form) return;

  const message = document.getElementById("mensaje");
  const counter = document.getElementById("msgCounter");

  /* ---------- Contador de caracteres ---------- */
  const MAX = 800;
  const updateCounter = () => {
    if (!message || !counter) return;
    counter.textContent = message.value.length + " / " + MAX;
    counter.style.color = message.value.length > MAX ? "var(--bad)" : "";
  };
  message?.addEventListener("input", updateCounter);
  updateCounter();

  /* ---------- Validación ---------- */
  const validators = {
    nombre: (v) => (v.trim().length >= 3 ? "" : "Ingresá tu nombre completo."),
    email: (v) =>
      /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) ? "" : "Ingresá un correo válido.",
    asunto: (v) => (v ? "" : "Elegí un asunto."),
    mensaje: (v) =>
      v.trim().length >= 15 ? "" : "Contanos un poco más (mínimo 15 caracteres).",
    mensajeMax: (v) => (v.length <= MAX ? "" : "El mensaje supera los " + MAX + " caracteres."),
  };

  const validateField = (input) => {
    const name = input.name;
    if (!name || !validators[name]) return true;

    let error = validators[name](input.value);
    if (!error && name === "mensaje") error = validators.mensajeMax(input.value);

    const field = input.closest(".field");
    if (error) {
      field.classList.add("has-error");
      const err = field.querySelector(".err");
      if (err) err.textContent = error;
      return false;
    }
    field.classList.remove("has-error");
    return true;
  };

  const inputs = Array.from(form.querySelectorAll("[name]"));

  inputs.forEach((input) => {
    input.addEventListener("blur", () => validateField(input));
    input.addEventListener("input", () => {
      const field = input.closest(".field");
      if (field?.classList.contains("has-error")) validateField(input);
    });
  });

  /* ---------- Envío ---------- */
  const btn = form.querySelector('button[type="submit"]');

  form.addEventListener("submit", (e) => {
    e.preventDefault();

    const results = inputs.map(validateField);
    const valid = results.every(Boolean);

    if (!valid) {
      form.classList.remove("shake");
      void form.offsetWidth;
      form.classList.add("shake");
      window.showToast("Revisá los campos marcados e intentá de nuevo.");
      return;
    }

    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = "Enviando…";

    setTimeout(() => {
      btn.textContent = "Mensaje enviado ✓";
      window.showToast("¡Gracias! Te respondemos dentro de las 24 h hábiles.", 4200);
      form.reset();
      updateCounter();

      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = original;
      }, 2600);
    }, 1100);
  });
})();
