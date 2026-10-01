// Tamnora Harness landing (visual only — no real authentication).

const password = document.getElementById('password');
const toggle = document.getElementById('toggle-password');
const form = document.getElementById('login-form');
const toast = document.getElementById('toast');
const forgot = document.getElementById('forgot');
const enterDirect = document.getElementById('enter-direct');
const themeToggle = document.getElementById('theme-toggle');

themeToggle.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'paper' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('tamnora-console-theme', next);
  } catch {
    // storage unavailable
  }
});

function enter() {
  try {
    localStorage.setItem('tamnora-console-entered', '1');
  } catch {
    // storage bloqueado: entramos igual
  }
  toast.classList.add('show');
  setTimeout(() => {
    location.href = '/?entered=1';
  }, 450);
}

toggle.addEventListener('click', () => {
  const visible = password.type === 'text';
  password.type = visible ? 'password' : 'text';
  toggle.textContent = visible ? 'Mostrar' : 'Ocultar';
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  enter();
});

enterDirect.addEventListener('click', (event) => {
  event.preventDefault();
  enter();
});

forgot.addEventListener('click', (event) => {
  event.preventDefault();
  toast.textContent = 'Demo: cualquier credencial entra al sistema.';
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2600);
});
