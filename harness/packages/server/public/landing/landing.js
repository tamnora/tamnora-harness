// Tamnora Harness landing: login real contra el server local.

import { nextTheme } from '../appearance.js';

const userInput = document.getElementById('user');
const passwordInput = document.getElementById('password');
const toggle = document.getElementById('toggle-password');
const form = document.getElementById('login-form');
const toast = document.getElementById('toast');
const forgot = document.getElementById('forgot');
const enterDirect = document.getElementById('enter-direct');
const themeToggle = document.getElementById('theme-toggle');

if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const next = nextTheme(document.documentElement.dataset.theme);
    document.documentElement.dataset.theme = next;
    document.documentElement.dataset.scheme = next;
    try {
      localStorage.setItem('tamnora-console-theme', next);
    } catch {
      // storage unavailable
    }
  });
}

function showToast(text) {
  toast.textContent = text;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2600);
}

async function authState() {
  try {
    const res = await fetch('/api/auth/me');
    return await res.json();
  } catch {
    return null;
  }
}

// Sin login configurado (o ya autenticado), vamos directo a la consola.
(async function init() {
  const state = await authState();
  if (state && (!state.enabled || state.authenticated)) location.replace('/');
})();

toggle.addEventListener('click', () => {
  const visible = passwordInput.type === 'text';
  passwordInput.type = visible ? 'password' : 'text';
  toggle.textContent = visible ? 'Mostrar' : 'Ocultar';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = userInput.value.trim();
  const password = passwordInput.value;
  if (!username || !password) {
    showToast('Completa usuario y contraseña.');
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (res.ok) {
      showToast('Entrando a la consola.');
      setTimeout(() => {
        location.href = '/';
      }, 350);
      return;
    }
    const data = await res.json().catch(() => ({}));
    showToast(data.error || 'Usuario o contraseña incorrectos.');
  } catch {
    showToast('No se pudo contactar el server.');
  } finally {
    if (button) button.disabled = false;
  }
});

enterDirect.addEventListener('click', (event) => {
  event.preventDefault();
  location.href = '/';
});

forgot.addEventListener('click', (event) => {
  event.preventDefault();
  showToast('Reajustá la clave en el server: tamnora user --name <n> --password <p>');
});
