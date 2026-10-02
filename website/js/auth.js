/* =============================================================
   Tamnora Harness · auth.js
   Vista de ejemplo del login local (index.html):
   validación, mostrar/ocultar contraseña, "recordarme"
   y redirección a la consola. El login real es el del server
   local (cookie firmada + CSRF) con el usuario de `tamnora user`.
   ============================================================= */
(() => {
  "use strict";

  const form = document.getElementById("loginForm");
  if (!form) return;

  const user = document.getElementById("user");
  const password = document.getElementById("password");
  const toggle = document.getElementById("togglePassword");
  const remember = document.getElementById("remember");
  const submitBtn = form.querySelector(".login-btn");

  /* ---------- Recordarme ---------- */
  try {
    const saved = localStorage.getItem("th_user");
    if (saved) {
      user.value = saved;
      if (remember) remember.checked = true;
    }
  } catch (e) {
    /* almacenamiento no disponible */
  }

  /* ---------- Mostrar / ocultar contraseña ---------- */
  toggle?.addEventListener("click", () => {
    const visible = password.type === "text";
    password.type = visible ? "password" : "text";
    toggle.textContent = visible ? "Mostrar" : "Ocultar";
  });

  /* ---------- Utilidades de validación ---------- */
  const setError = (input, message) => {
    const field = input.closest(".field");
    if (!field) return;
    field.classList.add("has-error");
    const err = field.querySelector(".err");
    if (err && message) err.textContent = message;
  };

  const clearError = (input) => {
    input.closest(".field")?.classList.remove("has-error");
  };

  [user, password].forEach((input) => {
    input.addEventListener("input", () => clearError(input));
  });

  /* ---------- Olvidé mi contraseña ---------- */
  document.getElementById("forgot")?.addEventListener("click", (e) => {
    e.preventDefault();
    window.showToast("La contraseña se define al crear el usuario local (tamnora user).");
  });

  /* ---------- Envío ---------- */
  form.addEventListener("submit", (e) => {
    e.preventDefault();

    const username = user.value.trim();
    const pass = password.value;
    let valid = true;

    if (username.length < 3) {
      setError(user, "Ingresá un usuario de al menos 3 caracteres.");
      valid = false;
    }
    if (pass.length < 4) {
      setError(password, "La contraseña debe tener al menos 4 caracteres.");
      valid = false;
    }

    if (!valid) {
      form.classList.remove("shake");
      void form.offsetWidth; // reinicia la animación
      form.classList.add("shake");
      return;
    }

    submitBtn.disabled = true;
    const original = submitBtn.textContent;
    submitBtn.textContent = "Verificando…";

    setTimeout(() => {
      try {
        const session = JSON.stringify({
          user: username,
          since: Date.now(),
        });
        if (remember.checked) {
          localStorage.setItem("th_session", session);
          localStorage.setItem("th_user", username);
        } else {
          sessionStorage.setItem("th_session", session);
          localStorage.removeItem("th_user");
        }
      } catch (err) {
        /* seguimos igual: es una demo */
      }

      submitBtn.textContent = "¡Listo!";
      window.showToast("Bienvenido/a, " + username + " — abriendo la consola…", 2600);

      setTimeout(() => {
        window.location.href = "dashboard.html";
      }, 900);

      setTimeout(() => {
        submitBtn.disabled = false;
        submitBtn.textContent = original;
      }, 3000);
    }, 850);
  });
})();
