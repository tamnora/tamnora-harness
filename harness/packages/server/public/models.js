// Selector de modelos: buscador + seleccion de qué modelos mostrar/usar.
// La logica de busqueda vive en `modelsQuery.js` (pura, testeada); esto es el
// DOM del modal `#model-modal`. La seleccion se guarda como `visibleModels` del
// proveedor: vacio = "mostrar todo"; un subconjunto = "mostrar estos".
import { $, api, clear, el, state } from './core.js';
import { loadModels, providerSelect } from './chrome.js';
import { applyView, capabilityTags, filterModels } from './modelsQuery.js';

const picker = { catalog: [], checked: new Set(), query: '', view: 'all' };

const VIEW_BUTTONS = { all: '#model-all', free: '#model-free', selected: '#model-sel' };

function fmtPrice(n) {
  return n == null ? '?' : Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function priceEl(model) {
  if (model.free) return el('span', 'model-item-free', 'gratis');
  const p = model.pricing;
  if (!p || (p.prompt == null && p.completion == null)) return el('span', 'model-item-price', '');
  return el('span', 'model-item-price', `$${fmtPrice(p.prompt)}/$${fmtPrice(p.completion)}`);
}

function checkedCount() {
  return picker.catalog.filter((m) => picker.checked.has(m.id)).length;
}

function updateModelCount() {
  const count = $('#model-count');
  if (count) count.textContent = `${checkedCount()} / ${picker.catalog.length} seleccionados`;
}

function setModelStatus(text, cls = '') {
  const status = $('#model-status');
  if (!status) return;
  status.textContent = text;
  status.className = `summary${cls ? ` ${cls}` : ''}`;
}

/** Marca el chip de vista activo (los otros son solo vistas, no acciones). */
function syncViewButtons() {
  for (const [view, selector] of Object.entries(VIEW_BUTTONS)) {
    const btn = $(selector);
    if (!btn) continue;
    const active = view === picker.view;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function setView(view) {
  picker.view = view;
  syncViewButtons();
  renderModelPicker();
}

function renderModelPicker() {
  const list = $('#model-list');
  if (!list) return;
  clear(list);
  const shown = applyView(picker.view, filterModels(picker.query, picker.catalog), picker.checked);

  if (!shown.length) {
    const empty = picker.catalog.length
      ? picker.view === 'selected'
        ? 'sin modelos seleccionados'
        : 'sin coincidencias'
      : 'sin modelos';
    list.appendChild(el('li', 'model-empty', empty));
    updateModelCount();
    return;
  }

  for (const model of shown) {
    const li = el('li');
    const label = el('label', 'model-item');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = picker.checked.has(model.id);
    cb.addEventListener('change', () => {
      if (cb.checked) picker.checked.add(model.id);
      else picker.checked.delete(model.id);
      updateModelCount();
      // En la vista "seleccionados" un modelo sin tildar deja de pertenecer.
      if (picker.view === 'selected') renderModelPicker();
    });

    label.appendChild(cb);
    label.appendChild(
      el('span', 'model-item-name', model.label && model.label !== model.id ? model.label : model.id)
    );
    label.appendChild(el('span', 'model-item-id', model.id));
    for (const tag of capabilityTags(model.capabilities)) label.appendChild(el('span', 'model-cap', tag));
    label.appendChild(priceEl(model));
    li.appendChild(label);
    list.appendChild(li);
  }
  updateModelCount();
}

function setDisplayed(predicate) {
  for (const m of picker.catalog) {
    if (predicate(m)) picker.checked.add(m.id);
    else picker.checked.delete(m.id);
  }
  renderModelPicker();
}

export async function openModelPicker() {
  const provider = providerSelect.value;
  let catalog = state.modelCatalog;
  if (!Array.isArray(catalog) || !catalog.length) {
    const data = await api(`/api/models?provider=${encodeURIComponent(provider)}`).catch(() => null);
    catalog = data?.models ?? [];
    state.modelCatalog = catalog;
    state.visibleModels = data?.visibleModels ?? [];
  }
  picker.catalog = catalog;

  // Sin seleccion guardada = "mostrar todo": todo tildado. Con seleccion, esa.
  const selected = Array.isArray(state.visibleModels) ? state.visibleModels : [];
  picker.checked = new Set(selected.length ? selected : catalog.map((m) => m.id));
  picker.query = '';
  picker.view = 'all';

  const queryInput = $('#model-query');
  if (queryInput) queryInput.value = '';
  setModelStatus('');
  syncViewButtons();
  renderModelPicker();
  $('#model-modal')?.showModal();
}

export function closeModelPicker() {
  $('#model-modal')?.close();
}

export async function saveModelPicker() {
  const provider = providerSelect.value;
  const catalog = picker.catalog;
  const checkedIds = catalog.filter((m) => picker.checked.has(m.id)).map((m) => m.id);
  if (!checkedIds.length) {
    setModelStatus('marcá al menos un modelo', 'err');
    return;
  }
  // Todo el catálogo tildado se guarda como [] = "mostrar todo" (sin filtro).
  const visibleModels = checkedIds.length === catalog.length ? [] : checkedIds;
  setModelStatus('guardando…');
  try {
    await api(`/api/providers/${encodeURIComponent(provider)}`, { method: 'PUT', body: { visibleModels } });
    setModelStatus('guardado', 'ok');
    $('#model-modal')?.close();
    // La seleccion ya la tenemos aca: se aplica al estado y se repinta sin
    // volver a pedir el catalogo (591 KB) al server.
    state.visibleModels = visibleModels;
    await loadModels();
  } catch (error) {
    setModelStatus(error?.message ?? 'no se pudo guardar', 'err');
  }
}

export function wireModelPicker() {
  $('#model-pick')?.addEventListener('click', () => {
    openModelPicker();
  });
  $('#model-close')?.addEventListener('click', closeModelPicker);
  $('#model-cancel')?.addEventListener('click', closeModelPicker);
  $('#model-save')?.addEventListener('click', saveModelPicker);
  $('#model-query')?.addEventListener('input', (event) => {
    picker.query = event.target.value;
    renderModelPicker();
  });
  $('#model-all')?.addEventListener('click', () => setView('all'));
  $('#model-free')?.addEventListener('click', () => setView('free'));
  $('#model-sel')?.addEventListener('click', () => setView('selected'));
  $('#model-bulk-all')?.addEventListener('click', () => setDisplayed(() => true));
  $('#model-none')?.addEventListener('click', () => setDisplayed(() => false));
}
