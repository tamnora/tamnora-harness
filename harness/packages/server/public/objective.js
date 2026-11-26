// Objetivo con criterios verificables: el formulario (chip del composer) y la
// tarjeta que muestra la verificacion en el hilo. La logica de que criterios son
// validos vive en el server/core; aca solo se arma y se lee.

import { el, button, clear } from './core.js';

const KINDS = [
  { value: 'run', label: 'comando' },
  { value: 'url', label: 'URL' },
];

/** Texto corto del chip: que objetivo hay y cuanto se va a verificar. */
export function objectiveLabel(objective) {
  if (!objective?.goal) return 'sin objetivo';
  const count = Array.isArray(objective.criteria) ? objective.criteria.length : 0;
  return count === 1 ? '1 criterio' : `${count} criterios`;
}

/** Un criterio tal como se escribe en el formulario (una fila). */
function criterionRow(criterion = {}) {
  const row = el('div', 'objective-row');
  const kind = el('select', 'prompt-input objective-kind');
  kind.setAttribute('aria-label', 'tipo de criterio');
  for (const option of KINDS) {
    const node = el('option', '', option.label);
    node.value = option.value;
    kind.appendChild(node);
  }
  kind.value = criterion.url ? 'url' : 'run';

  const value = el('input', 'prompt-input objective-value');
  value.type = 'text';
  value.autocomplete = 'off';
  value.spellcheck = false;
  value.placeholder = 'pnpm test  ·  http://127.0.0.1:4517/api/health';
  value.setAttribute('aria-label', 'criterio');
  value.value = criterion.url || criterion.run || '';

  const label = el('input', 'prompt-input objective-label');
  label.type = 'text';
  label.autocomplete = 'off';
  label.placeholder = 'qué verifica (opcional)';
  label.setAttribute('aria-label', 'descripción del criterio');
  label.value = criterion.label || '';

  const remove = button('✕', () => row.remove(), 'btn objective-remove');
  remove.setAttribute('aria-label', 'quitar criterio');

  row.append(kind, value, label, remove);
  row.read = () => {
    const text = value.value.trim();
    if (!text) return null;
    const item = kind.value === 'url' ? { url: text } : { run: text };
    if (label.value.trim()) item.label = label.value.trim();
    return item;
  };
  return row;
}

/**
 * Formulario del objetivo. Resuelve con el objetivo armado, `null` si se cancela
 * y `'clear'` si el usuario lo borra.
 */
export function showObjectiveDialog(current = null) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'modal confirm-modal objective-modal';
    dialog.setAttribute('aria-label', 'Objetivo del agente');
    const card = el('div', 'modal-card objective-form');
    card.append(
      el('h3', '', 'Objetivo verificable'),
      el(
        'p',
        'confirm-text',
        'El agente no termina cuando dice que terminó: el harness corre estos criterios después de cada intento y sigue hasta que pasan.',
      ),
    );

    const goal = el('input', 'prompt-input');
    goal.type = 'text';
    goal.autocomplete = 'off';
    goal.placeholder = 'migrar la base sin romper /api/health';
    goal.setAttribute('aria-label', 'objetivo');
    goal.value = current?.goal || '';

    const rows = el('div', 'objective-rows');
    const seed = Array.isArray(current?.criteria) && current.criteria.length ? current.criteria : [{}];
    for (const criterion of seed) rows.appendChild(criterionRow(criterion));

    const addRow = button('+ criterio', () => rows.appendChild(criterionRow({})), 'btn');
    // Frenos del loop: vacio = default del server (0 en presupuesto = sin tope).
    const limits = el('div', 'objective-limits');
    const numberField = (label, value, placeholder, field) => {
      const wrap = el('label', 'objective-limit');
      wrap.appendChild(el('span', '', label));
      const input = el('input', 'prompt-input');
      input.type = 'number';
      input.min = '0';
      input.placeholder = placeholder;
      input.value = value ? String(value) : '';
      input.dataset.field = field;
      wrap.appendChild(input);
      return wrap;
    };
    limits.append(
      numberField('intentos', current?.maxAttempts, '2', 'maxAttempts'),
      numberField('tokens', current?.maxTokens, 'sin tope', 'maxTokens'),
      numberField('minutos', Math.round((current?.maxDurationMs ?? 0) / 60000) || '', 'sin tope', 'maxDurationMs'),
    );
    const actions = el('div', 'confirm-actions');
    const cancel = button('cancelar', () => dialog.close('cancel'), 'btn');
    // Un solo handler: el `button()` de core ya lo engancha, asi que validar aca
    // adentro es lo que impide cerrar el diálogo con datos incompletos.
    const save = button(
      'guardar',
      () => {
        const criteria = [...rows.children].map((row) => row.read()).filter(Boolean);
        if (!goal.value.trim() || !criteria.length) {
          goal.setAttribute('aria-invalid', 'true');
          goal.focus();
          return;
        }
        goal.removeAttribute('aria-invalid');
        dialog.close('save');
      },
      'btn primary',
    );
    const removeAll = current ? button('quitar objetivo', () => dialog.close('clear'), 'btn danger') : null;

    actions.append(cancel);
    if (removeAll) actions.append(removeAll);
    actions.append(save);
    card.append(goal, rows, addRow, limits, actions);
    dialog.append(card);

    dialog.addEventListener('close', () => {
      const action = dialog.returnValue;
      dialog.remove();
      if (action === 'clear') {
        resolve('clear');
        return;
      }
      if (action !== 'save') {
        resolve(null);
        return;
      }
      const criteria = [...rows.children].map((row) => row.read()).filter(Boolean);
      const objective = { goal: goal.value.trim(), criteria };
      for (const input of limits.querySelectorAll('input[data-field]')) {
        const n = Number(input.value);
        if (!Number.isFinite(n) || n <= 0) continue;
        if (input.dataset.field === 'maxDurationMs') objective.maxDurationMs = Math.round(n * 60000);
        else objective[input.dataset.field] = Math.round(n);
      }
      resolve(objective);
    });

    document.body.append(dialog);
    dialog.showModal();
    goal.focus();
  });
}

/** Tarjeta de la verificación: un renglón por criterio con su estado. */
export function renderObjectiveCard(container, { goal, results = [], attempts = 0 } = {}) {
  if (!container) return null;
  const card = el('div', 'objective-card');
  const head = el('div', 'objective-head');
  head.append(el('span', 'objective-title', goal ? `objetivo · ${goal}` : 'objetivo'));
  const attemptsEl = el('span', 'objective-attempts');
  head.appendChild(attemptsEl);
  const setAttempts = (n) => {
    const total = Number(n) || 0;
    attemptsEl.textContent = total > 0 ? `${total} intento${total === 1 ? '' : 's'}` : '';
  };
  setAttempts(attempts);
  const rows = el('div', 'objective-results');
  const render = (items) => {
    clear(rows);
    for (const result of items) {
      const row = el('div', `objective-result ${result.ok ? 'ok' : 'fail'}`);
      row.append(
        el('span', 'objective-glyph', result.ok ? '✓' : '✗'),
        el('span', 'objective-label-text', result.label || result.id || ''),
        el('span', 'objective-detail', result.detail || ''),
      );
      rows.appendChild(row);
    }
  };
  render(results);
  card.append(head, rows);
  container.appendChild(card);
  return {
    card,
    update: (data) => {
      render(data?.results ?? []);
      setAttempts(data?.attempts);
    },
  };
}
