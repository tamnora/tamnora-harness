// Tamnora console — dependency-free client for the harness server (terminal theme).

import { renderMarkdown, speechText, highlight } from './markdown.js';
import { streamSse, followRun } from './runStream.js';
import { diffState, pollDelayMs, localState, summarizeArgs } from './reconcile.js';
import {
  THEMES,
  FONT_PRESETS,
  DEFAULTS,
  normalizeAppearance,
  nextTheme,
  readLocalAppearance,
  applyAppearance,
  clampChatFont,
  clampScale,
} from './appearance.js';

const $ = (sel) => document.querySelector(sel);
let csrfToken = '';
const state = {
  sessionId: null,
  streaming: false,
  providers: [],
  active: { provider: '', model: '' },
  pendingInput: null,
  permissionCards: new Map(),
  questionCards: new Map(),
  attachments: [],
  home: null,
  cwd: '',
  explorerOpen: false,
  sidebarOpen: true,
  panes: new Map(),
  tabOrder: [],
  activeTab: null,
  queues: new Map(),
  // Grupos de sesiones abiertos a mano. Arranca vacio y NO se persiste: el
  // sidebar siempre empieza con todas las carpetas sin expandir.
  expandedGroups: new Set(),
  // Sesiones con un run vivo segun el canal global de eventos. El sidebar lo
  // usa para el punto de actividad antes de abrir la sesion.
  remoteActive: new Set(),
  // Permisos esperando decision: askId -> { sessionId, name, args }. Vive fuera
  // del stream a proposito: un cliente sin stream abierto igual tiene que poder
  // ver que la IA esta esperando una autorizacion suya.
  pendingAsks: new Map(),
  // Formularios interactivos (`ask_user`) esperando respuesta: askId -> { sessionId }.
  pendingQuestions: new Map(),
  // Ponerlo en cola para reconciliar apenas termine la que esta en curso.
  reconcileAgain: false,
};

function setCwd(value) {
  if (!value) return;
  state.cwd = value;
  $('#rail-cwd').textContent = value;
  renderCwdPill();
  if (state.explorerOpen) refreshExplorerMode();
}

/* --- DOM helpers --------------------------------------------------------- */

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, onClick, className = 'btn') {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function clear(node) {
  node.replaceChildren();
}

const ICON_PATHS = {
  x: ['M18 6 6 18', 'm6 6 12 12'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-down': ['m6 9 6 6 6-6'],
  folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  'folder-open': ['m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2'],
  file: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  'refresh-cw': ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  undo: ['M3 7v6h6', 'M3 13a9 9 0 1 1 2.64 6.36'],
  trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  'dots-vertical': ['M12 5h.01', 'M12 12h.01', 'M12 19h.01'],
  'dots-horizontal': ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  play: ['m6 4 14 8-14 8z'],
  pause: ['M8 5v14', 'M16 5v14'],
  square: ['M6 6h12v12H6z'],
  copy: ['M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3', 'M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z'],
  pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4'],
};

function icon(name, size = 16, className = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  if (className) svg.setAttribute('class', className);
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', width: String(size), height: String(size), 'aria-hidden': 'true' })) {
    svg.setAttribute(key, value);
  }
  for (const d of ICON_PATHS[name] ?? []) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    node.setAttribute('d', d);
    svg.appendChild(node);
  }
  return svg;
}

/* --- HTTP / SSE ---------------------------------------------------------- */

async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const init = {};
  if (body) init['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) init['x-csrf'] = csrfToken;
  const res = await fetch(path, {
    method,
    headers: { ...init, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      // keep statusText
    }
    const error = new Error(message);
    // El status importa: un 409 significa que otro cliente tiene el turno.
    error.status = res.status;
    throw error;
  }
  return res.json();
}

const streamPost = (url, body, onEvent, signal) =>
  streamSse(url, { method: 'POST', body, csrf: csrfToken, signal }, onEvent);

/** SSE GET de la consola (/api/sessions/:id/stream, /api/events). */
const openStream = (url, opts, onEvent) => streamSse(url, opts, onEvent);

/* --- localStorage (todas las lecturas/escrituras pasan por aca) ------------ */

const storage = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : raw;
    } catch {
      return fallback;
    }
  },
  getJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // storage unavailable
    }
  },
  setJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage unavailable
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // storage unavailable
    }
  },
};

/* --- tabs ---------------------------------------------------------------- */

const moreTab = $('#more-tab');
const moreMenu = $('#more-menu');
const moreTabLabel = $('#more-tab-label');
const topbarSection = $('#topbar-section');

const TAB_LABELS = { chat: 'chat', providers: 'proveedores', ajustes: 'ajustes', eval: 'eval', runs: 'runs' };

function hideMoreMenu() {
  moreMenu.hidden = true;
  moreTab.setAttribute('aria-expanded', 'false');
}

function activateTab(name) {
  document
    .querySelectorAll('.tab[data-tab], #more-menu button[data-tab]')
    .forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  if (moreTabLabel) moreTabLabel.textContent = TAB_LABELS[name] || name;
  if (topbarSection) topbarSection.textContent = TAB_LABELS[name] || name;
  moreTab.classList.toggle('active', name === 'eval' || name === 'runs');
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  hideMoreMenu();
  if (name === 'runs') refreshRuns();
  if (name === 'providers') refreshProviders();
  if (name === 'ajustes') { refreshMcp(); refreshMcpCatalog(); refreshSkills(); refreshSkillCatalog(); refreshMemory(); refreshSchedules(); refreshChannels(); refreshLimits(); refreshVoz(); refreshAsesor(); refreshTranscribe(); refreshProfile(); }
}

document.querySelectorAll('.tab[data-tab]').forEach((t) =>
  t.addEventListener('click', () => activateTab(t.dataset.tab))
);
moreTab.addEventListener('click', (event) => {
  event.stopPropagation();
  const open = moreMenu.hidden;
  moreMenu.hidden = !open;
  moreTab.setAttribute('aria-expanded', String(open));
});
document.querySelectorAll('#more-menu button').forEach((item) =>
  item.addEventListener('click', () => activateTab(item.dataset.tab))
);
document.addEventListener('click', (event) => {
  if (!moreMenu.hidden && !event.target.closest('.menu')) hideMoreMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !moreMenu.hidden) hideMoreMenu();
});

/* --- settings modal (modo / proveedor / modelo / auto) -------------------- */

const settingsModal = $('#settings-modal');
const agentControls = $('#agent-settings-controls');
const agentControlsSlot = $('#agent-controls-slot');
const settingsControlsSlot = $('#settings-controls-slot');

/** Los controles modo/proveedor/modelo/auto se comparten entre el tab Agente
 *  y el modal: se mueven de un slot al otro para no duplicar IDs ni estado. */
function moveAgentControls(target) {
  if (agentControls && target) target.appendChild(agentControls);
}

function openSettingsModal() {
  if (!settingsModal) return;
  moveAgentControls(settingsControlsSlot);
  syncDefaultCwd();
  settingsModal.showModal();
}

function closeSettingsModal() {
  moveAgentControls(agentControlsSlot);
  settingsModal?.close();
}

if (settingsModal) {
  $('#settings-toggle')?.addEventListener('click', openSettingsModal);
  $('#settings-close')?.addEventListener('click', closeSettingsModal);
  $('#settings-done')?.addEventListener('click', closeSettingsModal);
  $('#settings-providers')?.addEventListener('click', () => {
    closeSettingsModal();
    activateTab('providers');
  });
  $('#agent-settings-open')?.addEventListener('click', openSettingsModal);
  $('#agent-providers')?.addEventListener('click', () => activateTab('providers'));
  $('#default-cwd-pick')?.addEventListener('click', () => openFolderPicker('default'));
  $('#default-cwd-clear')?.addEventListener('click', () => {
    writeDefaultCwd('');
    syncDefaultCwd();
  });
  settingsModal.addEventListener('click', (event) => {
    if (event.target === settingsModal) closeSettingsModal();
  });
  settingsModal.addEventListener('close', () => moveAgentControls(agentControlsSlot));
}

// El footer (modo · proveedor · modelo · estado) abre el modal de ajustes.
const statusbarEl = $('#statusbar');
if (statusbarEl) {
  statusbarEl.addEventListener('click', (event) => {
    if (event.target.closest('#sb-context')) return;
    openSettingsModal();
  });
  statusbarEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openSettingsModal();
    }
  });
}

/* --- command palette (Ctrl/Cmd+K) ----------------------------------------- */

const PALETTE_COMMANDS = [
  { id: 'new', label: 'Nueva sesión en otra carpeta', hint: '/new', run: () => openFolderPicker() },
  { id: 'init', label: 'Analizar el proyecto y crear AGENTS.md', hint: '/init', run: () => runSlash('init') },
  { id: 'resumen', label: 'Resumir la conversación', hint: '/resumen', run: () => runSlash('resumen') },
  { id: 'audioresumen', label: 'Resumen como audio', hint: '/audioresumen', run: () => runSlash('audioresumen') },
  { id: 'compact', label: 'Compactar la conversación', hint: '/compact', run: () => runSlash('compact') },
  { id: 'clear', label: 'Limpiar la conversación', hint: '/clear', run: () => runSlash('clear') },
  { id: 'mode', label: 'Cambiar Plan / Build', hint: 'Ctrl+.', run: () => toggleMode() },
  { id: 'settings', label: 'Ajustes del agente (modelo, modo, auto)', run: () => openSettingsModal() },
  { id: 'providers', label: 'Gestionar proveedores', run: () => activateTab('providers') },
  { id: 'ajustes', label: 'MCP y Skills (ajustes)', run: () => activateTab('ajustes') },
  { id: 'explorer', label: 'Mostrar u ocultar archivos', run: () => setExplorerOpen(!state.explorerOpen) },
  { id: 'sidebar', label: 'Mostrar u ocultar sesiones', run: () => setSidebarOpen(!state.sidebarOpen) },
  { id: 'theme', label: 'Cambiar tema', run: () => cycleTheme() },
  { id: 'apariencia', label: 'Apariencia (tema, tipografía, tamaño)', run: () => openAppearance() },
];

const palette = {
  modal: $('#palette-modal'),
  input: $('#palette-input'),
  list: $('#palette-list'),
  items: [],
  index: 0,
  timer: null,
  results: { sessions: [], messages: [] },
};

function runSlash(name) {
  chatInput.value = `/${name}`;
  sendMessage();
}

function paletteItems(query) {
  const q = query.trim().toLowerCase();
  const items = PALETTE_COMMANDS.filter(
    (c) => !q || c.label.toLowerCase().includes(q) || c.id.includes(q) || (c.hint ?? '').toLowerCase().includes(q)
  ).map((c) => ({ label: c.label, hint: c.hint || 'comando', run: c.run }));

  for (const session of palette.results.sessions) {
    items.push({
      label: session.title || '(sin título)',
      hint: session.cwd ? basename(session.cwd) : 'sesión',
      run: () => openTab(session.id),
    });
  }
  for (const message of palette.results.messages) {
    items.push({
      label: message.snippet || '(mensaje)',
      hint: `${message.role} · ${message.title || ''}`,
      run: () => {
        openTab(message.sessionId);
        setTimeout(() => document.getElementById(message.id)?.scrollIntoView({ block: 'center' }), 450);
      },
    });
  }
  return items;
}

function setPaletteIndex(index) {
  const count = palette.items.length;
  if (!count) {
    palette.index = 0;
    return;
  }
  palette.index = ((index % count) + count) % count;
  [...palette.list.children].forEach((child, i) => child.classList.toggle('active', i === palette.index));
  palette.list.children[palette.index]?.scrollIntoView({ block: 'nearest' });
}

function renderPalette(query) {
  palette.items = paletteItems(query);
  palette.list.replaceChildren();
  if (!palette.items.length) {
    palette.list.appendChild(el('li', 'palette-empty', 'sin resultados'));
    return;
  }
  palette.items.forEach((item, i) => {
    const li = el('li', 'palette-item');
    const main = el('div', 'palette-item-main');
    main.appendChild(el('span', 'palette-item-label', item.label));
    if (item.hint) main.appendChild(el('span', 'palette-item-hint', item.hint));
    li.appendChild(main);
    li.addEventListener('mousemove', () => setPaletteIndex(i));
    li.addEventListener('click', () => runPaletteItem(item));
    palette.list.appendChild(li);
  });
  setPaletteIndex(0);
}

function runPaletteItem(item) {
  palette.modal?.close();
  setTimeout(() => item.run(), 0);
}

function openPalette() {
  if (!palette.modal) return;
  palette.input.value = '';
  palette.results = { sessions: [], messages: [] };
  renderPalette('');
  palette.modal.showModal();
  palette.input.focus();
}

if (palette.modal) {
  palette.input.addEventListener('input', () => {
    const q = palette.input.value;
    renderPalette(q);
    clearTimeout(palette.timer);
    palette.timer = setTimeout(async () => {
      if (q.trim().length < 2) {
        palette.results = { sessions: [], messages: [] };
        renderPalette(q);
        return;
      }
      const data = await api(`/api/search?q=${encodeURIComponent(q)}&limit=15`).catch(() => null);
      if (data) {
        palette.results = { sessions: data.sessions || [], messages: data.messages || [] };
        renderPalette(q);
      }
    }, 180);
  });
  palette.input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setPaletteIndex(palette.index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setPaletteIndex(palette.index - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = palette.items[palette.index];
      if (item) runPaletteItem(item);
    }
  });
  palette.modal.addEventListener('click', (event) => {
    if (event.target === palette.modal) palette.modal.close();
  });
  $('#search-toggle')?.addEventListener('click', openPalette);
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openPalette();
    }
  });
}

/* --- topbar: provider + model + status ----------------------------------- */

const providerSelect = $('#provider');
const modelSelect = $('#model');
const modeSelect = $('#mode');
const yesInput = $('#yes');
const strictInput = $('#strict-scope');

async function loadModes() {
  const data = await api('/api/modes').catch(() => ({ modes: [] }));
  clear(modeSelect);
  for (const mode of data.modes) {
    const option = document.createElement('option');
    option.value = mode.id;
    option.textContent = mode.label;
    option.title = mode.description ?? '';
    modeSelect.appendChild(option);
  }
  const settings = await api('/api/settings').catch(() => null);
  const active = settings?.settings?.mode || 'agent';
  if ([...modeSelect.options].some((o) => o.value === active)) modeSelect.value = active;
  if (strictInput) strictInput.checked = settings?.settings?.strictScope === true;
  defaultCwdCache = settings?.settings?.defaultCwd || '';
  if (!defaultCwdCache) {
    // Migración: la carpeta predeterminada vivía en localStorage; la subimos al
    // server una vez para que Telegram también la vea.
    const legacy = storage.get('tamnora-default-cwd', '');
    if (legacy) writeDefaultCwd(legacy);
  }
  syncDefaultCwd();
  if (settings?.settings?.appearance) {
    appearance = normalizeAppearance(settings.settings.appearance);
    applyAppearance(appearance, { persist: true });
    renderAppearanceControls();
  }
  updateStatus();
}

async function setMode(id, { persist = true } = {}) {
  if (![...modeSelect.options].some((o) => o.value === id)) return;
  modeSelect.value = id;
  if (persist) await persistAgent({ mode: id });
  // Modo Voz = manos libres (conversación); al salir, se apaga.
  setHandsFree(id === 'voice');
  updateStatus();
}

async function toggleMode() {
  const next = modeSelect.value === 'plan' ? 'agent' : 'plan';
  await setMode(next);
}

modeSelect.addEventListener('change', () => setMode(modeSelect.value));

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === '.') {
    event.preventDefault();
    toggleMode();
  }
});

/* --- pills del composer (carpeta, permisos, modelo) ----------------------- */

const cwdPill = $('#cwd-pill');
const cwdPillLabel = $('#cwd-pill-label');
const modePill = $('#mode-pill');
const modePillLabel = $('#mode-pill-label');
const modeMenu = $('#mode-menu');
const modelPill = $('#model-pill');
const modelPillLabel = $('#model-pill-label');

function renderCwdPill() {
  if (!cwdPillLabel) return;
  cwdPillLabel.textContent = state.cwd ? basename(state.cwd) : 'sin carpeta';
  if (cwdPill) cwdPill.title = state.cwd || 'sin carpeta de trabajo';
}

// El pill de permisos resume modo + auto-aprobación en un control estilo Codex:
// Read Only, Workspace Write, Full access y Voz (notas .md/.json).
function renderModePill() {
  const plan = modeSelect.value === 'plan';
  const voice = modeSelect.value === 'voice';
  const full = !plan && !voice && Boolean(yesInput?.checked);
  if (modePillLabel) {
    modePillLabel.textContent = voice ? 'Voz' : plan ? 'Read Only' : full ? 'Full access' : 'Workspace Write';
  }
  if (!modeMenu) return;
  for (const item of modeMenu.querySelectorAll('.ctrl-menu-item')) {
    const kind = item.dataset.kind;
    const active =
      kind === 'read'
        ? plan
        : kind === 'voice'
          ? voice
          : kind === 'full'
            ? full
            : !plan && !voice && !full;
    item.classList.toggle('active', active);
    item.setAttribute('aria-checked', active ? 'true' : 'false');
  }
}

function renderModelPill() {
  if (!modelPillLabel) return;
  const record = state.panes.get(state.sessionId);
  const provider = record?.provider || state.active.provider;
  const model = record?.model || state.active.model;
  modelPillLabel.textContent = model || 'elegí un modelo';
  if (modelPill) modelPill.title = `${provider || '—'} / ${model || '—'}`;
}

function closeModeMenu() {
  if (!modeMenu || modeMenu.hidden) return;
  modeMenu.hidden = true;
  modePill?.setAttribute('aria-expanded', 'false');
}

cwdPill?.addEventListener('click', () => openFolderPicker('session'));
modePill?.addEventListener('click', (event) => {
  event.stopPropagation();
  if (!modeMenu) return;
  modeMenu.hidden = !modeMenu.hidden;
  modePill.setAttribute('aria-expanded', modeMenu.hidden ? 'false' : 'true');
});
modeMenu?.addEventListener('click', async (event) => {
  const item = event.target.closest('.ctrl-menu-item');
  if (!item) return;
  const kind = item.dataset.kind;
  closeModeMenu();
  if (kind === 'full') {
    await setMode('agent');
    if (yesInput) yesInput.checked = true;
  } else {
    if (yesInput) yesInput.checked = false;
    await setMode(kind === 'read' ? 'plan' : kind === 'voice' ? 'voice' : 'agent');
  }
  renderModePill();
});
document.addEventListener('click', (event) => {
  if (modeMenu && !modeMenu.hidden && !event.target.closest('.ctrl-wrap')) closeModeMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeModeMenu();
});
modelPill?.addEventListener('click', () => openSettingsModal());
yesInput?.addEventListener('change', renderModePill);
strictInput?.addEventListener('change', () =>
  api('/api/settings', { method: 'PUT', body: { strictScope: strictInput.checked } }).catch(() => null)
);

function updateStatus(extra = {}) {
  renderModePill();
  renderModelPill();
  if (extra.rounds !== undefined) $('#sb-rounds').textContent = `${extra.rounds} rondas`;
  if (extra.stopReason) $('#sb-rounds').textContent = extra.stopReason;
  if (extra.running) $('#sb-rounds').textContent = 'pensando…';
}

/* --- apariencia (tema, tipografía, tamaño) -------------------------------- */

let appearance = normalizeAppearance(readLocalAppearance());
const themeToggle = $('#theme-toggle');
const themeGrid = $('#apariencia-themes');
const fontSelect = $('#apariencia-font');
const chatFontRange = $('#apariencia-chat-font');
const chatFontOut = $('#apariencia-chat-font-out');
const scaleRange = $('#apariencia-scale');
const scaleOut = $('#apariencia-scale-out');

function renderAppearanceControls() {
  if (themeGrid) {
    themeGrid
      .querySelectorAll('.theme-swatch')
      .forEach((btn) => btn.classList.toggle('active', btn.dataset.themePick === appearance.theme));
  }
  if (fontSelect) fontSelect.value = appearance.font;
  if (chatFontRange) chatFontRange.value = appearance.chatFont;
  if (chatFontOut) chatFontOut.textContent = `${appearance.chatFont}px`;
  if (scaleRange) scaleRange.value = Math.round(appearance.scale * 100);
  if (scaleOut) scaleOut.textContent = `${Math.round(appearance.scale * 100)}%`;
  if (themeToggle) {
    const label = THEMES.find((t) => t.id === appearance.theme)?.label ?? appearance.theme;
    themeToggle.title = `tema: ${label}`;
  }
}

function persistAppearance() {
  applyAppearance(appearance, { persist: true });
  renderAppearanceControls();
  api('/api/settings', { method: 'PUT', body: { appearance } }).catch(() => null);
}

function buildAppearanceControls() {
  if (themeGrid) {
    themeGrid.replaceChildren();
    for (const theme of THEMES) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'theme-swatch';
      swatch.dataset.themePick = theme.id;
      swatch.title = theme.label;
      swatch.setAttribute('aria-label', `tema ${theme.label}`);
      const dot = document.createElement('span');
      dot.className = 'theme-swatch-dot';
      dot.style.background = theme.metaColor;
      const label = document.createElement('span');
      label.className = 'theme-swatch-label';
      label.textContent = theme.label;
      swatch.append(dot, label);
      swatch.addEventListener('click', () => {
        appearance.theme = theme.id;
        persistAppearance();
      });
      themeGrid.appendChild(swatch);
    }
  }
  if (fontSelect) {
    fontSelect.replaceChildren();
    for (const font of FONT_PRESETS) {
      const option = document.createElement('option');
      option.value = font.id;
      option.textContent = font.label;
      fontSelect.appendChild(option);
    }
    fontSelect.addEventListener('change', () => {
      appearance.font = fontSelect.value;
      persistAppearance();
    });
  }
  chatFontRange?.addEventListener('input', () => {
    appearance.chatFont = clampChatFont(Number(chatFontRange.value));
    applyAppearance(appearance, { persist: false });
    if (chatFontOut) chatFontOut.textContent = `${appearance.chatFont}px`;
  });
  chatFontRange?.addEventListener('change', persistAppearance);
  scaleRange?.addEventListener('input', () => {
    appearance.scale = clampScale(Number(scaleRange.value) / 100);
    applyAppearance(appearance, { persist: false });
    if (scaleOut) scaleOut.textContent = `${Math.round(appearance.scale * 100)}%`;
  });
  scaleRange?.addEventListener('change', persistAppearance);
  $('#apariencia-reset')?.addEventListener('click', () => {
    appearance = normalizeAppearance(DEFAULTS);
    persistAppearance();
    setStatus('#apariencia-msg', 'restablecido', 'ok');
  });
  renderAppearanceControls();
}

function cycleTheme() {
  appearance.theme = nextTheme(appearance.theme);
  persistAppearance();
}

function openAppearance() {
  activateTab('ajustes');
  activateAjustesPanel('apariencia');
}

themeToggle?.addEventListener('click', cycleTheme);
appearance = applyAppearance(appearance, { persist: false });
buildAppearanceControls();

const logout = $('#logout');
if (logout) {
  logout.addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // igual salimos
    }
    location.href = '/landing';
  });
}

/* --- layout: resizable + collapsible panels ------------------------------- */

const panels = {
  sidebar: { el: $('#sidebar'), resizer: $('#resizer-sidebar'), min: 180, max: 460, width: 260, side: 'left' },
  explorer: { el: $('#explorer'), resizer: $('#resizer-explorer'), min: 200, max: 560, width: 300, side: 'right' },
};
const sidebarBackdrop = $('#sidebar-backdrop');
const mobileQuery = window.matchMedia('(max-width: 820px)');

function isMobile() {
  return mobileQuery.matches;
}

function readSidebarPref() {
  return storage.get('tamnora-sidebar-open', '0') !== '0';
}

function persistLayout() {
  storage.setJson('tamnora-panel-widths', {
    sidebar: panels.sidebar.width,
    explorer: panels.explorer.width,
  });
  scheduleScrollNav();
}

function applyPanelWidths() {
  panels.sidebar.el.style.width = `${panels.sidebar.width}px`;
  panels.explorer.el.style.width = `${panels.explorer.width}px`;
  scheduleScrollNav();
}

function attachResizer(panel) {
  panel.resizer.addEventListener('pointerdown', (event) => {
    if (panel.resizer.hidden) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panel.width;
    panel.resizer.classList.add('dragging');
    document.body.classList.add('resizing');
    panel.resizer.setPointerCapture(event.pointerId);
    const move = (moveEvent) => {
      const delta = panel.side === 'left' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      panel.width = Math.min(panel.max, Math.max(panel.min, startWidth + delta));
      panel.el.style.width = `${panel.width}px`;
    };
    const up = () => {
      panel.resizer.classList.remove('dragging');
      document.body.classList.remove('resizing');
      panel.resizer.removeEventListener('pointermove', move);
      panel.resizer.removeEventListener('pointerup', up);
      persistLayout();
    };
    panel.resizer.addEventListener('pointermove', move);
    panel.resizer.addEventListener('pointerup', up);
  });
}

function setSidebarOpen(open) {
  state.sidebarOpen = open;
  if (isMobile()) {
    // Drawer: siempre en el DOM; la visibilidad la maneja la clase + backdrop.
    panels.sidebar.el.hidden = false;
    panels.sidebar.el.classList.toggle('open', open);
    panels.sidebar.resizer.hidden = true;
    if (sidebarBackdrop) sidebarBackdrop.hidden = !open;
  } else {
    panels.sidebar.el.classList.remove('open');
    panels.sidebar.el.hidden = !open;
    panels.sidebar.resizer.hidden = !open;
    if (sidebarBackdrop) sidebarBackdrop.hidden = true;
  }
  const handle = $('#sidebar-handle');
  if (handle) {
    handle.hidden = open;
    handle.setAttribute('aria-pressed', String(open));
  }
  if (!isMobile()) {
    storage.set('tamnora-sidebar-open', open ? '1' : '0');
  }
}

function initLayout() {
  const widths = storage.getJson('tamnora-panel-widths', {}) || {};
  if (Number(widths.sidebar)) panels.sidebar.width = Math.min(panels.sidebar.max, Math.max(panels.sidebar.min, widths.sidebar));
  if (Number(widths.explorer)) panels.explorer.width = Math.min(panels.explorer.max, Math.max(panels.explorer.min, widths.explorer));
  // En movil el panel arranca cerrado (drawer); en desktop, la preferencia guardada.
  applyPanelWidths();
  attachResizer(panels.sidebar);
  attachResizer(panels.explorer);
  setSidebarOpen(isMobile() ? false : readSidebarPref());
  $('#sidebar-collapse')?.addEventListener('click', () => setSidebarOpen(false));
  $('#sidebar-handle')?.addEventListener('click', () => setSidebarOpen(true));
  if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', () => setSidebarOpen(false));
  mobileQuery.addEventListener('change', () => setSidebarOpen(isMobile() ? false : readSidebarPref()));
}

// `scrollNavFrame` debe existir antes de `initLayout()`: `applyPanelWidths`
// llama a `scheduleScrollNav()` durante el arranque (evita el TDZ).
let scrollNavFrame = 0;

initLayout();

function formatK(n) {
  const value = Number(n) || 0;
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

function renderTokens() {
  const wrap = $('#sb-context');
  const node = $('#sb-tokens');
  const fill = $('#sb-context-fill');
  const record = state.panes.get(state.sessionId);
  const tokens = record?.tokens ?? { in: 0, out: 0 };
  const lastTurn = record?.lastTurn ?? { prompt: 0, completion: 0 };
  const total = tokens.in + tokens.out;
  const context = Number(modelSelect.selectedOptions[0]?.dataset.context) || 0;
  // El contexto es la ultima ronda (prompt+completion), no el acumulado del run.
  const used = lastTurn.prompt + lastTurn.completion;
  const hasContext = context > 0 && used > 0;
  const pct = hasContext ? Math.min(100, Math.round((used / context) * 100)) : 0;
  const tone = pct >= 75 ? 'ctx-danger' : pct >= 50 ? 'ctx-warn' : pct >= 25 ? 'ctx-mid' : 'ctx-ok';

  if (!total && !used) {
    if (wrap) wrap.className = 'ctx muted';
    node.textContent = 'tokens —';
    node.title = '';
    if (fill) fill.style.width = '0%';
    return;
  }
  const parts =
    `entrada ${formatK(tokens.in)} · salida ${formatK(tokens.out)}` +
    (hasContext ? ` · contexto ${formatK(used)}/${formatK(context)}` : '');
  if (hasContext) {
    node.textContent = `contexto ${pct}% · ${formatK(used)}/${formatK(context)}`;
    if (wrap) wrap.className = `ctx ${tone}`;
  } else if (context) {
    node.textContent = `contexto — · ${formatK(context)}`;
    if (wrap) wrap.className = 'ctx muted';
  } else {
    node.textContent = `tokens ${formatK(total)}`;
    if (wrap) wrap.className = 'ctx muted';
  }
  node.title = parts;
  if (fill) fill.style.width = `${hasContext ? pct : 0}%`;
}

function setContextUsage(tokens) {
  const record = state.panes.get(state.sessionId);
  if (record && tokens) {
    record.lastTurn = {
      prompt: tokens.last_prompt_tokens ?? 0,
      completion: tokens.last_completion_tokens ?? 0,
    };
    renderTokens();
  }
}

function addTokens(tokens) {
  const record = state.panes.get(state.sessionId);
  if (record && tokens) {
    record.tokens.in += tokens.prompt_tokens ?? 0;
    record.tokens.out += tokens.completion_tokens ?? 0;
    record.lastTurn = {
      prompt: tokens.last_prompt_tokens ?? 0,
      completion: tokens.last_completion_tokens ?? 0,
    };
  }
  renderTokens();
}

async function saveSettings(patch) {
  const out = await api('/api/settings', { method: 'PUT', body: patch }).catch(() => null);
  if (out?.settings) {
    state.active.provider = out.settings.provider;
    state.active.model = out.settings.model;
  }
  if (patch.provider) providerSelect.value = patch.provider;
  updateStatus();
}

/**
 * Persiste el tipo de agente elegido. Con una sesion abierta, ese tipo es de la
 * sesion (asi dos pestañas pueden correr con proveedor/modelo/modo distintos);
 * ademas se actualiza el default global para que las sesiones nuevas hereden.
 */
async function persistAgent(patch) {
  const record = state.panes.get(state.sessionId);
  if (record) {
    if (patch.provider) record.provider = patch.provider;
    if (patch.model) record.model = patch.model;
    if (patch.mode) record.mode = patch.mode;
    api(`/api/sessions/${record.id}`, { method: 'PUT', body: patch }).catch(() => null);
  }
  await saveSettings(patch);
}

/** Aplica a los controles compartidos el tipo de agente guardado en una sesion. */
async function applySessionAgent(record) {
  if (!record) return;
  const id = record.id;
  const provider = record.provider || state.active.provider;
  if (provider && [...providerSelect.options].some((o) => o.value === provider)) {
    providerSelect.value = provider;
  }
  await loadModels({ prefer: record.model || null });
  if (state.sessionId !== id) return;
  const model = record.model || state.active.model;
  if (model && [...modelSelect.options].some((o) => o.value === model)) modelSelect.value = model;
  const mode = record.mode || modeSelect.value || 'agent';
  if ([...modeSelect.options].some((o) => o.value === mode)) modeSelect.value = mode;
  // No auto-encendemos manos libres al abrir (evita pedir el micro al recargar);
  // si la sesión no es de voz, sí apagamos.
  if (mode !== 'voice') setHandsFree(false);
  updateStatus();
  renderModePill();
  renderModelPill();
}

async function loadModels({ save = false, prefer = null } = {}) {
  const provider = providerSelect.value;
  modelSelect.disabled = true;
  const data = await api(`/api/models?provider=${encodeURIComponent(provider)}`).catch((error) => ({
    models: [],
    error: error.message,
  }));
  const models = data?.models ?? [];
  clear(modelSelect);

  if (!models.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = data?.error ? `sin modelos — ${data.error}` : 'sin modelos (configurá el proveedor)';
    modelSelect.appendChild(option);
    updateStatus();
    renderTokens();
    return;
  }

  for (const model of models) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = model.label && model.label !== model.id ? model.label : model.id;
    if (model.vision) option.textContent += ' · visión';
    if (model.context) option.dataset.context = String(model.context);
    modelSelect.appendChild(option);
  }
  const wanted = prefer || state.active.model;
  if (wanted && models.some((m) => m.id === wanted)) {
    modelSelect.value = wanted;
  } else {
    modelSelect.value = models[0].id;
    if (save) await saveSettings({ model: modelSelect.value });
  }
  modelSelect.disabled = false;
  updateStatus();
  renderTokens();
}

providerSelect.addEventListener('change', async () => {
  await loadModels({ save: false });
  await persistAgent({ provider: providerSelect.value, model: modelSelect.value || undefined });
});
modelSelect.addEventListener('change', () => persistAgent({ model: modelSelect.value }));

/* --- chat ---------------------------------------------------------------- */

const blankPane = $('#messages');
const panesEl = $('#panes');
const tabbarEl = $('#tabbar');
const chatForm = $('#chat-form');
const chatInput = $('#chat-input');
const submitBtn = chatForm.querySelector('button[type="submit"]');
const stopBtn = $('#stop-btn');
const interruptBtn = $('#interrupt-btn');
const controllers = new Map();
// `whenIdle` espera a que el turno de una sesion termine (lo usa "interrumpir").
const idleWaiters = new Map();
// Sesiones donde el turno actual se esta cortando a proposito: `drainQueue` no
// debe arrancar un mensaje al final de ese turno (lo arranca el interruptor).
const interrupting = new Set();
const sessionsEl = $('#sessions');

let activePane = blankPane;
let restorePreviewMax = null;
const paneOf = (message) => message?.bubble?.closest('.messages') ?? activePane;

const scrollMessages = (pane = activePane) => {
  if (pane) pane.scrollTop = pane.scrollHeight;
};

const scrollNav = $('#scroll-nav');
const scrollTopBtn = $('#scroll-top');
const scrollDownBtn = $('#scroll-down');

/** Muestra/oculta los saltos de scroll según el pane activo. */
function updateScrollNav() {
  const pane = activePane;
  if (!pane) return;
  const max = pane.scrollHeight - pane.clientHeight;
  const visible = max > 40;
  scrollNav.hidden = !visible;
  if (!visible) return;
  scrollTopBtn.disabled = pane.scrollTop < 40;
  scrollDownBtn.disabled = max - pane.scrollTop < 40;
}

function scheduleScrollNav() {
  if (scrollNavFrame) return;
  scrollNavFrame = requestAnimationFrame(() => {
    scrollNavFrame = 0;
    updateScrollNav();
  });
}

scrollTopBtn.addEventListener('click', () => activePane?.scrollTo({ top: 0, behavior: 'smooth' }));
scrollDownBtn.addEventListener('click', () =>
  activePane?.scrollTo({ top: activePane.scrollHeight, behavior: 'smooth' })
);
// `scroll` no burbujea: se escucha en captura desde el contenedor de los panes.
panesEl.addEventListener('scroll', scheduleScrollNav, true);
window.addEventListener('resize', scheduleScrollNav);
new MutationObserver(scheduleScrollNav).observe(panesEl, {
  childList: true,
  characterData: true,
  subtree: true,
});

function addMessage(role, text = '', pane = activePane) {
  pane.querySelector('.empty')?.remove();
  const wrap = el('div', `msg ${role}`);
  const label = el('div', 'msg-label');
  let modeEl = null;
  if (role === 'user') {
    label.textContent = '❯ vos';
  } else {
    label.appendChild(el('span', 'msg-name', 'tamnora'));
    modeEl = el('span', 'msg-mode');
    modeEl.hidden = true;
    label.appendChild(modeEl);
  }
  const bubble = el('div', 'bubble');
  const textEl = el('div', 'text');
  const tools = el('div', 'tools');
  bubble.append(textEl, tools);
  wrap.append(label, bubble);
  pane.appendChild(wrap);
  const message = { role, wrap, bubble, label, modeEl, textEl, tools, reasoningEl: null, id: null };
  addMessageActions(message);
  if (text) setText(message, text);
  scrollMessages(pane);
  return message;
}

function setMessageMode(message, modeId) {
  if (!message?.modeEl) return;
  const mode = modeId === 'plan' ? 'plan' : 'build';
  message.modeEl.textContent = mode === 'plan' ? 'Plan' : 'Build';
  message.modeEl.dataset.mode = mode;
  message.modeEl.hidden = false;
}

let openMessageMenu = null;

/** El menu flota (position: fixed) para no quedar recortado por el scroll. */
function positionMessageMenu() {
  if (!openMessageMenu) return;
  const { menu, trigger } = openMessageMenu;
  const rect = trigger.getBoundingClientRect();
  const size = menu.getBoundingClientRect();
  let top = rect.bottom + 4;
  if (top + size.height > window.innerHeight - 8) top = Math.max(8, rect.top - size.height - 4);
  let left = rect.left;
  if (left + size.width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - size.width - 8);
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

function closeMessageMenus() {
  if (!openMessageMenu) return;
  const current = openMessageMenu;
  openMessageMenu = null;
  current.menu.hidden = true;
  current.trigger.setAttribute('aria-expanded', 'false');
  current.actions?.appendChild(current.menu);
}

function toggleMessageMenu(message) {
  const wasOpen = openMessageMenu === message;
  closeMessageMenus();
  if (wasOpen) return;
  document.body.appendChild(message.menu);
  message.menu.hidden = false;
  message.trigger.setAttribute('aria-expanded', 'true');
  openMessageMenu = message;
  positionMessageMenu();
}

document.addEventListener('click', (event) => {
  if (!openMessageMenu) return;
  if (event.target.closest('.msg-menu') || event.target.closest('.msg-menu-btn')) return;
  closeMessageMenus();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMessageMenus();
});
window.addEventListener('resize', positionMessageMenu);
document.addEventListener('scroll', positionMessageMenu, true);

function addMessageActions(message) {
  const actions = el('div', 'msg-actions');
  const trigger = el('button', 'msg-menu-btn');
  trigger.type = 'button';
  trigger.appendChild(icon(window.matchMedia('(min-width: 821px)').matches ? 'dots-horizontal' : 'dots-vertical', 16));
  trigger.title = 'opciones del mensaje';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', 'opciones del mensaje');
  trigger.addEventListener('click', () => toggleMessageMenu(message));

  const menu = el('div', 'msg-menu');
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  const addItem = (label, run, iconName, cls = 'msg-act') => {
    const item = el('button', cls);
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    if (iconName) item.appendChild(icon(iconName, 15, 'mi'));
    item.appendChild(el('span', 'mlabel', label));
    item.addEventListener('click', () => {
      closeMessageMenus();
      run();
    });
    menu.appendChild(item);
  };
  addItem('copiar', () => copyMessage(message), 'copy');
  if (message.role === 'assistant') addItem('regenerar', () => regenerate(message), 'refresh-cw');
  if (message.role === 'assistant') addItem('deshacer cambios', () => undoTurn(message), 'undo');
  if (message.role === 'user') addItem('editar', () => editMessage(message), 'pencil');
  menu.appendChild(el('div', 'msg-menu-sep'));
  addItem('borrar desde acá', () => deleteFrom(message), 'trash', 'msg-act danger');

  actions.append(trigger, menu);
  message.bubble.appendChild(actions);
  message.actions = actions;
  message.menu = menu;
  message.trigger = trigger;
}

function messageId(message) {
  return message.wrap?.dataset.messageId || message.id || null;
}

function copyMessage(message) {
  const text = message.role === 'assistant' ? message.textEl.innerText : message.textEl.textContent;
  const write = navigator.clipboard?.writeText(text);
  if (write?.catch) write.catch(() => {});
}

async function renderPane(id) {
  const record = state.panes.get(id);
  if (!record) return null;
  const detail = await api(`/api/sessions/${id}`).catch(() => null);
  if (!detail) return null;
  record.el.replaceChildren();
  renderStoredMessages(detail.messages, record.el);
  if (!detail.messages.length) record.el.appendChild(el('div', 'empty', 'Sesión vacía.'));
  // Los permisos pendientes no son mensajes, asi que `replaceChildren` los
  // borra. Hay que repintarlos aca: sin esto una tarjeta de permiso se ve y
  // al primer re-render (run_start, sweep, reconexion) desaparece para siempre.
  for (const ask of detail.permissions ?? []) showStandalonePermission(record, ask);
  for (const ask of detail.questions ?? []) showStandaloneQuestion(record, ask);
  return detail;
}

async function reloadPane(id) {
  const detail = await renderPane(id);
  const record = state.panes.get(id);
  if (detail?.running && record && !record.working) await attachRun(id, record.el);
}

async function regenerate(message) {
  const id = message?.wrap?.closest('.messages')?.dataset.session || state.sessionId;
  if (!id || state.panes.get(id)?.working) return;
  const detail = await api(`/api/sessions/${id}`).catch(() => null);
  if (!detail) return;
  const messages = detail.messages || [];
  let lastUser = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUser = messages[i];
      break;
    }
  }
  if (!lastUser) return;
  await api(`/api/sessions/${id}/truncate`, { method: 'POST', body: { fromId: lastUser.id } }).catch(() => {});
  await reloadPane(id);
  chatInput.value = userText(lastUser.content);
  await sendMessage();
}

async function undoTurn(message) {
  const id = message?.wrap?.closest('.messages')?.dataset.session || state.sessionId;
  if (!id || state.panes.get(id)?.working) return;
  const detail = await api(`/api/sessions/${id}`).catch(() => null);
  if (!detail) return;
  const messages = detail.messages || [];
  const at = messages.findIndex((m) => m.id === messageId(message));
  let turn = null;
  for (let i = at >= 0 ? at : messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      turn = messages[i];
      break;
    }
  }
  if (!turn) return;
  if (!window.confirm('¿Deshacer este turno? Se restauran los archivos a como estaban y se borra el turno del historial.')) return;
  await api(`/api/sessions/${id}/rewind`, { method: 'POST', body: { turn: turn.id } }).catch(() => {});
  await reloadPane(id);
}

function editMessage(message) {  const id = messageId(message);
  chatInput.value = message.textEl.textContent;
  chatInput.focus();
  state.pendingEdit = id ? { fromId: id } : null;
}

async function deleteFrom(message) {
  const id = messageId(message);
  if (!id || !window.confirm('¿Borrar este mensaje y todo lo posterior?')) return;
  const sessionKey = state.sessionId;
  await api(`/api/sessions/${sessionKey}/truncate`, { method: 'POST', body: { fromId: id } }).catch(() => {});
  await reloadPane(sessionKey);
}

const ACTIVITY = {
  thinking: { cls: 'loader-thinking', label: 'pensando…' },
  working: { cls: 'loader-working', label: 'trabajando…' },
  listening: { cls: 'loader-working', label: 'escuchando…' },
  reconnecting: { cls: 'loader-working', label: 'reconectando…' },
  stopping: { cls: 'loader-working', label: 'deteniendo…' },
};

const footerActivityEl = $('#sb-activity');

/** El indicador de "pensando/trabajando" vive en el footer (una sola vez). */
function renderFooterActivity(kind) {
  if (!footerActivityEl) return;
  if (!kind) {
    footerActivityEl.hidden = true;
    footerActivityEl.replaceChildren();
    return;
  }
  const def = ACTIVITY[kind] ?? ACTIVITY.thinking;
  footerActivityEl.hidden = false;
  footerActivityEl.replaceChildren(el('span', `loader ${def.cls}`), el('span', 'activity-label', def.label));
}

function setActivity(message, kind) {
  // Solo el turno de la sesion activa refleja su actividad en el footer.
  if (paneOf(message) !== activePane) return;
  renderFooterActivity(kind);
}

function setText(message, text) {
  const value = String(text ?? '');
  if (message.role === 'assistant') message.textEl.innerHTML = renderMarkdown(value);
  else message.textEl.textContent = value;
  scrollMessages(paneOf(message));
}

function appendImages(message, urls) {
  if (!urls.length) return;
  const wrap = el('div', 'msg-images');
  for (const url of urls) {
    const img = el('img', 'msg-image');
    img.src = url;
    img.alt = 'imagen adjunta';
    wrap.appendChild(img);
  }
  message.bubble.insertBefore(wrap, message.tools);
}

panesEl.addEventListener('click', (event) => {
  const button = event.target.closest('.code-copy');
  if (!button) return;
  const pre = button.closest('.code-block')?.querySelector('pre');
  if (!pre || !navigator.clipboard) return;
  navigator.clipboard.writeText(pre.textContent).then(() => {
    button.textContent = 'copiado';
    setTimeout(() => (button.textContent = 'copiar'), 1200);
  });
});

function ensureReasoning(message) {
  if (message.reasoningEl) return message.reasoningEl;
  const details = el('details', 'reasoning');
  details.appendChild(el('summary', '', 'razonamiento'));
  const body = el('div', 'body');
  details.appendChild(body);
  message.bubble.insertBefore(details, message.tools);
  message.reasoningEl = body;
  return body;
}

function renderToolOut(node, text) {
  const content = String(text ?? '');
  const lines = content.split('\n');
  const adds = lines.filter((line) => line.startsWith('+ ')).length;
  const dels = lines.filter((line) => line.startsWith('- ')).length;
  if (adds === 0 || dels === 0) {
    node.textContent = content;
    return;
  }
  node.textContent = '';
  for (const line of lines) {
    const cls = line.startsWith('+ ')
      ? 'diff-add'
      : line.startsWith('- ')
        ? 'diff-del'
        : /^ {2}…/.test(line)
          ? 'diff-sep'
          : 'diff-eq';
    node.appendChild(el('span', `diff-line ${cls}`, line));
  }
}

const READ_ONLY_TOOLS = new Set([
  'read',
  'list',
  'glob',
  'grep',
  'fetch_url',
  'git_status',
  'git_diff',
  'git_log',
  'task',
  'spawn_agent',
]);
const toolCardIndex = new Map();

function isReadOnlyTool(name) {
  const value = String(name ?? '');
  if (READ_ONLY_TOOLS.has(value)) return true;
  return /^mcp__.+__(read|list|search|get|fetch|query)/i.test(value);
}

function shortText(value, max = 80) {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

function toolSummary(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'read': {
      const base = a.path ? shortText(a.path, 60) : '.';
      const offset = Number(a.offset) || 0;
      const limit = Number(a.limit) || 0;
      if (offset && limit) return `${base}:${offset}-${offset + limit - 1}`;
      if (offset) return `${base}:${offset}+`;
      return base;
    }
    case 'write':
    case 'edit':
      return a.path ? shortText(a.path, 60) : 'archivo';
    case 'list':
      return a.path ? shortText(a.path, 60) : '.';
    case 'glob':
      return [a.pattern ? `"${shortText(a.pattern, 50)}"` : '', a.path ? `en ${shortText(a.path, 40)}` : '']
        .filter(Boolean)
        .join(' ');
    case 'grep':
      return [
        a.pattern ? `"${shortText(a.pattern, 50)}"` : '',
        a.include ? shortText(a.include, 30) : '',
        a.path ? `en ${shortText(a.path, 40)}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    case 'bash':
      return shortText(String(a.command ?? '').split('\n')[0], 90);
    case 'fetch_url':
      return shortText(a.url, 90);
    case 'speak':
      return shortText(a.texto, 90);
    case 'screenshot':
    case 'console_errors':
    case 'preview_url':
      return shortText(a.url, 90);
    case 'git_diff':
      return [a.ref ? `vs ${shortText(a.ref, 30)}` : a.staged ? 'staged' : 'unstaged', a.path ? shortText(a.path, 40) : '']
        .filter(Boolean)
        .join(' ');
    case 'git_log':
      return a.limit ? `${a.limit} commits` : '';
    case 'git_commit':
      return shortText(a.message, 70);
    case 'task':
    case 'spawn_agent':
      return shortText(a.description || a.prompt, 80);
    default:
      return '';
  }
}

function parseToolArgs(call) {
  const raw = call?.function?.arguments ?? call?.arguments;
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function isFailedToolText(text) {
  return /^Error|^Permiso denegado/i.test(String(text ?? ''));
}

/** Nombre de archivo de una captura, del meta o del texto del resultado. */
function screenshotName(data, text) {
  const fromMeta = data?.meta?.screenshot?.name;
  if (fromMeta) return String(fromMeta);
  const match = /capturas\/([a-z0-9][a-z0-9-]*\.png)/i.exec(String(text ?? ''));
  return match ? match[1] : null;
}

/** Muestra la captura del tool `screenshot` en su tarjeta (clic para ampliar). */
function showScreenshot(entry, name) {
  if (!entry || !name || entry.shot) return;
  entry.shot = true;
  const img = el('img', 'tool-shot');
  img.loading = 'lazy';
  img.alt = 'captura de pantalla';
  img.src = `/api/screenshots/${encodeURIComponent(name)}`;
  img.addEventListener('click', () => window.open(img.src, '_blank'));
  entry.card.appendChild(img);
}

/** Cierra la tarjeta de un tool-call (evento tool_result o mensaje persistido). */
function finishToolCard(entry, data) {
  if (!entry) return;
  const preview = data?.preview ?? data?.result ?? '';
  const failed = data?.failed ?? isFailedToolText(preview);
  renderToolOut(entry.out, preview);
  entry.card.classList.remove('running');
  entry.card.classList.toggle('failed', failed);
  if (!failed) entry.card.classList.add('done');
  entry.glyph.textContent = failed ? '✗' : '✓';
  if (data?.truncated) {
    entry.truncated = true;
    entry.more.hidden = false;
  }
  if (!failed) showScreenshot(entry, screenshotName(data, preview));
}

function previewText(value, maxLines = 24, maxChars = 4000) {
  const content = typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2) ?? '';
  const lines = content.split('\n');
  let preview = lines.slice(0, maxLines).join('\n');
  let truncated = lines.length > maxLines;
  if (preview.length > maxChars) {
    preview = preview.slice(0, maxChars);
    truncated = true;
  }
  return { preview, truncated };
}

function ensureToolsToggle(message) {
  if (!message.toolsToggle) {
    const bar = el('div', 'tools-actions');
    const label = el('span', 'tools-count');
    const toggle = button('colapsar todo', () => {
      const details = [...message.tools.querySelectorAll('details.tool-card')];
      const anyOpen = details.some((node) => node.open);
      for (const node of details) node.open = !anyOpen;
      toggle.textContent = anyOpen ? 'expandir todo' : 'colapsar todo';
    }, 'tools-toggle');
    bar.append(label, toggle);
    message.tools.prepend(bar);
    message.toolsToggle = bar;
    message.toolsCount = label;
    message.toolsToggleBtn = toggle;
  }
  const total = message.tools.querySelectorAll('details.tool-card').length;
  const groups = new Set([...message.tools.querySelectorAll('details.tool-card')].map((n) => n.dataset.round ?? ''));
  message.toolsToggle.hidden = total < 2;
  message.toolsCount.textContent = groups.size > 1 ? `${total} pasos` : `${total} herramientas`;
}

async function loadFullToolResult(entry, message) {
  if (entry.full || !entry.callId) return;
  const sessionId = paneOf(message)?.dataset.session;
  if (!sessionId) return;
  entry.more.disabled = true;
  entry.more.textContent = 'cargando…';
  const data = await api(
    `/api/sessions/${sessionId}/tool-result?callId=${encodeURIComponent(entry.callId)}`
  ).catch(() => null);
  entry.more.disabled = false;
  if (data?.content != null) {
    renderToolOut(entry.out, data.content);
    entry.full = true;
    entry.more.hidden = true;
  } else {
    entry.more.textContent = 'ver completo';
  }
}

/** Botón del tool `speak`: encola el audio pedido en el reproductor global. */
function speakControl(args) {
  const texto = String(args?.texto ?? '').trim();
  if (!texto) return null;
  const btn = button('', () => reproducirVoz(texto, { voice: args?.voice, rate: args?.rate, pitch: args?.pitch, label: 'voz' }).catch(() => {}), 'tool-audio-btn');
  btn.append(icon('play', 13), el('span', '', 'escuchar'));
  return btn;
}

/** Texto de la tarjeta: el server ya manda `summary` calculado; esto es el fallback. */
function addToolCard(message, name, args, { callId = null, open = null, round = null, summary = null } = {}) {
  const collapsed = open === null ? isReadOnlyTool(name) : !open;
  const card = el('details', 'tool-card running');
  card.open = !collapsed;
  if (round != null) card.dataset.round = String(round);
  const head = el('summary', 'tool-head');
  const glyph = el('span', 'tool-glyph', '⏺');
  const argsEl = el('span', 'tool-args', summary ?? toolSummary(name, args));
  head.append(glyph, el('span', 'tool-name', name), argsEl);
  const out = el('div', 'tool-out');
  const speak = name === 'speak' ? speakControl(args) : null;
  const more = button('ver completo', () => loadFullToolResult(entry, message), 'tool-more');
  more.hidden = true;
  card.append(head, out);
  if (speak) card.appendChild(speak);
  card.appendChild(more);
  message.tools.appendChild(card);
  ensureToolsToggle(message);
  scrollMessages(paneOf(message));

  const entry = { card, out, glyph, argsEl, more, callId, full: false, truncated: false };
  card.addEventListener('toggle', () => {
    if (card.open && entry.truncated && !entry.full) loadFullToolResult(entry, message);
  });
  return entry;
}

/**
 * La tarjeta de un permiso que sigue en el DOM, o null si ya no esta (la
 * borraron, p. ej. un re-render del pane). Evita dibujar dos tarjetas por el
 * mismo permiso sin dejar entradas huerfanas.
 */
function livePermission(askId) {
  const entry = state.permissionCards.get(askId);
  return entry && entry.card.isConnected ? entry : null;
}

function addPermissionCard(message, data) {
  // Llega por el stream de la sesion y por el canal global: sin esta guarda se
  // dibujan dos tarjetas por el mismo permiso. Pero `renderPane` borra el pane,
  // asi que si la tarjeta vieja quedo desconectada hay que rehacerla en vez de
  // dejar el mapa apuntando a algo que ya no esta en el DOM.
  const previous = state.permissionCards.get(data.askId);
  if (previous && previous.card.isConnected) return previous.card;
  const card = el('div', 'perm-card');
  const head = el('div', 'perm-head');
  head.append(
    el('span', 'perm-icon', '⚠'),
    el('span', 'perm-title', `permiso para ${data.name}${repeatedToolNotice(data.name)}`)
  );
  const args = el('div', 'perm-args', summarizeArgs(data.name, data.args, 300));
  const actions = el('div', 'perm-actions');
  const verdict = el('span', 'muted', 'requiere aprobación');
  const buttons = {
    deny: button('denegar', () => decide(false, 'once'), 'btn'),
    once: button('permitir una vez', () => decide(true, 'once'), 'btn primary'),
    always: button('autorizar todo', () => decide(true, 'session'), 'btn'),
  };
  actions.append(verdict, el('span', 'spacer'), buttons.deny, buttons.once, buttons.always);
  card.append(head, args, actions);
  // Una vez resuelta queda minima, pero se puede reabrir para leer que se pidio.
  // Sin esto la tarjeta es info muerta: nunca se puede volver a desplegar.
  head.addEventListener('click', () => {
    if (!card.classList.contains('approved') && !card.classList.contains('denied')) return;
    card.classList.toggle('collapsed');
  });
  message.tools.appendChild(card);
  scrollMessages(paneOf(message));
  state.permissionCards.set(data.askId, { card, verdict, buttons, message });

  async function decide(allow, scope) {
    for (const btn of Object.values(buttons)) btn.disabled = true;
    card.classList.remove('pending');
    card.classList.add('collapsed', allow ? 'approved' : 'denied');
    card.querySelector('.perm-icon').textContent = allow ? '✓' : '✗';
    verdict.textContent =
      allow && scope === 'session' ? 'autorizado para toda la sesión' : allow ? 'aprobado' : 'denegado';
    if (allow && scope === 'session') yesInput.checked = true;
    try {
      await api(`/api/permissions/${encodeURIComponent(data.askId)}`, {
        method: 'POST',
        body: { allow, scope },
      });
    } catch (error) {
      // Esto se tragaba el error. La UI se cerraba igual, se borraba el permiso
      // local y el siguiente reconcile lo volvia a traer porque el server
      // seguia tenerlo pendiente: el permiso reaparecia una y otra vez sin
      // decir por que.
      if (error?.status === 404) {
        // El server ya no tiene ese permiso (expiro o lo resolvio otra
        // ventana): la tarjeta era vieja, no hay nada que decidir.
        card.classList.remove('pending');
        card.classList.add('collapsed', 'denied');
        verdict.textContent = 'ya no aplica';
        state.pendingAsks.delete(data.askId);
        toast('Ese permiso ya no estaba esperando decisión.');
        reconcile({ immediate: true });
        return;
      }
      for (const btn of Object.values(buttons)) btn.disabled = false;
      card.classList.remove('approved', 'denied');
      card.classList.add('pending');
      card.querySelector('.perm-icon').textContent = '⚠';
      verdict.textContent = 'requiere aprobación';
      toast(`No se pudo resolver el permiso: ${error.message}`);
      reconcile({ immediate: true });
      return;
    }
    rememberDecision(data.name);
    // El permiso dejo de existir en el server: que el proximo snapshot no lo
    // vuelva a marcar como pendiente ni lo vuelva a pintar.
    state.pendingAsks.delete(data.askId);
    reconcile({ immediate: true });
  }
  card.classList.add('pending');
  return card;
}

/** Tool -> momento en que se aprobo por ultima vez. */
state.recentDecisions = new Map();

function rememberDecision(name) {
  state.recentDecisions.set(name, Date.now());
  // No crecer sin limite: solo interesa "lo acabo de aprobar".
  for (const [tool, at] of state.recentDecisions) {
    if (Date.now() - at > 120000) state.recentDecisions.delete(tool);
  }
}

/**
 * Si la misma tool vuelve a pedir permiso segundos despues de que la
 * aprobaste, es una peticion **nueva** (otro `askId`), no la misma que vuelve:
 * la tarjeta lo dice, asi que el agente reintentando no parece un bug.
 */
function repeatedToolNotice(name) {
  const at = state.recentDecisions.get(name);
  if (!at) return '';
  const seconds = Math.round((Date.now() - at) / 1000);
  return seconds < 120 ? ` · lo pidió de nuevo (aprobaste hace ${seconds} s)` : '';
}

/** Resuelve una tarjeta desde aca (banner o `permission_resolved` de otro). */
function resolvePermissionCard(entry, allow) {
  if (!entry) return;
  for (const btn of Object.values(entry.buttons)) btn.disabled = true;
  entry.card.classList.remove('pending');
  if (allow === null) return;
  entry.card.classList.add('collapsed', allow ? 'approved' : 'denied');
  entry.card.querySelector('.perm-icon').textContent = allow ? '✓' : '✗';
  entry.verdict.textContent = allow ? 'aprobado desde otra ventana' : 'denegado desde otra ventana';
}

/* --- formularios interactivos (ask_user) ---------------------------------- */

function liveQuestion(askId) {
  const entry = state.questionCards.get(askId);
  return entry && entry.card.isConnected ? entry : null;
}

/**
 * Formulario que el modelo pide con `ask_user`: en vez de preguntas numeradas en
 * el texto, la consola renderiza los campos y el usuario los contesta de una.
 */
function addQuestionCard(container, data) {
  const previous = state.questionCards.get(data.askId);
  if (previous && previous.card.isConnected) return previous.card;
  const card = el('div', 'question-card');
  if (data.title) card.appendChild(el('div', 'question-title', data.title));
  const form = el('form', 'question-form');
  const fields = [];
  for (const q of data.questions ?? []) {
    const field = el('label', 'question-field');
    field.appendChild(el('span', 'question-label', q.label));
    let input;
    if (q.type === 'textarea') {
      input = document.createElement('textarea');
      input.rows = 3;
    } else if (q.type === 'select' || q.type === 'confirm') {
      input = document.createElement('select');
      const options = q.type === 'confirm' ? ['sí', 'no'] : q.options ?? [];
      for (const opt of options) {
        const option = document.createElement('option');
        option.value = opt;
        option.textContent = opt;
        input.appendChild(option);
      }
    } else {
      input = document.createElement('input');
      input.type = 'text';
    }
    if (q.placeholder && 'placeholder' in input) input.placeholder = q.placeholder;
    input.name = q.id;
    input.className = 'question-input';
    field.appendChild(input);
    form.appendChild(field);
    fields.push({ q, input });
  }
  const actions = el('div', 'question-actions');
  const status = el('span', 'muted', '');
  const submit = button('enviar', () => {});
  submit.type = 'submit';
  submit.classList.add('btn', 'primary');
  actions.append(status, el('span', 'spacer'), submit);
  form.appendChild(actions);
  card.appendChild(form);
  (container.tools ?? container).appendChild(card);
  scrollMessages(paneOf(container));
  state.questionCards.set(data.askId, { card, fields, status });

  const settle = (text, klass) => {
    card.classList.add(klass);
    status.textContent = text;
    submit.disabled = true;
    for (const { input } of fields) input.disabled = true;
    state.pendingQuestions.delete(data.askId);
    renderAlertSignals();
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const answers = {};
    for (const { q, input } of fields) {
      answers[q.id] = q.type === 'confirm' ? input.value === 'sí' : input.value;
    }
    submit.disabled = true;
    try {
      await api(`/api/questions/${encodeURIComponent(data.askId)}`, { method: 'POST', body: { answers } });
      settle('enviado', 'answered');
    } catch (error) {
      if (error?.status === 404) {
        settle('ya no aplica', 'answered');
        reconcile({ immediate: true });
        return;
      }
      submit.disabled = false;
      status.textContent = `no se pudo enviar: ${error.message}`;
    }
  });
  return card;
}

/** Formulario pendiente recreado tras un reload (no se reconstruye de mensajes). */
function showStandaloneQuestion(record, ask) {
  if (liveQuestion(ask.askId)) return;
  record.el.querySelector('.empty')?.remove();
  const holder = addMessage('assistant', '', record.el);
  holder.textEl.remove();
  addQuestionCard(holder, { askId: ask.askId, title: ask.title, questions: ask.questions });
  state.pendingQuestions.set(ask.askId, { sessionId: record.id });
  renderAlertSignals();
}

/* --- botones de opcion (offer_choices) ------------------------------------ */

function sendChoice(label) {
  chatInput.value = label;
  sendMessage();
}

/** Botones tappables: al tocar uno se manda como mensaje del usuario. */
function addChoiceCard(container, { question, options } = {}) {
  const items = Array.isArray(options) ? options.map((o) => String(o).trim()).filter(Boolean).slice(0, 6) : [];
  if (!items.length || !container) return null;
  const card = el('div', 'choice-card');
  if (question) card.appendChild(el('div', 'choice-question', question));
  const row = el('div', 'choice-options');
  for (const label of items) row.appendChild(button(label, () => sendChoice(label), 'btn choice-btn'));
  card.appendChild(row);
  (container.tools ?? container).appendChild(card);
  scrollMessages(paneOf(container));
  return card;
}

/* --- plan/checklist (show_plan) ------------------------------------------- */

const PLAN_MARKS = { done: '✓', active: '◐', pending: '○' };

/** Checklist interactivo: el modelo lo reemite para actualizar el estado. */
function addPlanCard(container, { title, steps } = {}) {
  const items = Array.isArray(steps)
    ? steps.filter((s) => s && String(s.text ?? '').trim()).slice(0, 20)
    : [];
  if (!items.length || !container) return null;
  const card = el('div', 'plan-card');
  if (title) card.appendChild(el('div', 'plan-title', String(title)));
  const list = el('ul', 'plan-steps');
  for (const step of items) {
    const status = ['done', 'active', 'pending'].includes(step.status) ? step.status : 'pending';
    const li = el('li', `plan-step ${status}`);
    li.append(el('span', 'plan-mark', PLAN_MARKS[status]), el('span', 'plan-text', String(step.text)));
    list.appendChild(li);
  }
  card.appendChild(list);
  (container.tools ?? container).appendChild(card);
  scrollMessages(paneOf(container));
  return card;
}

function userText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part?.type === 'text')
      .map((part) => part.text)
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content);
}

function userImages(content) {
  if (!Array.isArray(content)) return [];
  return content
    .filter((part) => part?.type === 'image_url')
    .map((part) => part.image_url?.url)
    .filter(Boolean);
}

const ADVISOR_KINDS = {
  code: { label: 'Cuidado!', glyph: '⚠' },
  explain: { label: 'Importante!', glyph: 'ℹ' },
  advice: { label: 'Consejo', glyph: '✦' },
  summary: { label: 'Resumen', glyph: '✎' },
};

function advisorMeta(kind) {
  return ADVISOR_KINDS[kind] || { label: 'Asesor', glyph: '✦' };
}

/** Tarjeta del asesor: una capa de comentario, no un mensaje del agente. */
function addAdvisorCard(container, { text, kind } = {}) {
  const clean = String(text ?? '').trim();
  if (!clean || !container) return null;
  const exists = [...container.querySelectorAll('.advisor-text')].some((node) => node.textContent === clean);
  if (exists) return null;
  const meta = advisorMeta(kind);
  const klass = ADVISOR_KINDS[kind] ? ` advisor-${kind}` : '';
  const card = el('div', `advisor-card${klass}`);
  const head = el('div', 'advisor-head');
  head.append(
    el('span', 'advisor-glyph', meta.glyph),
    el('span', 'advisor-title', 'asesor'),
    el('span', `advisor-badge advisor-badge-${kind || 'advice'}`, meta.label)
  );
  card.append(head, el('div', 'advisor-text', clean));
  container.appendChild(card);
  return card;
}

/**
 * Marca del punto de compactación: una línea que corta el historial y, debajo,
 * el resumen que pasa a ser el contexto del modelo. Lo de arriba sigue visible
 * como histórico; al modelo solo le llega lo de abajo (más los mensajes nuevos).
 */
function addCompactCard(container, { text, label, running = false } = {}) {
  if (!container) return null;
  const card = el('div', `compact-card${running ? ' running' : ''}`);
  const rule = el('div', 'compact-rule', label ?? (running ? 'compactando…' : 'contexto compactado'));
  card.append(rule);
  if (running) {
    // La compactación puede tardar (el modelo resume el historial): mostramos el
    // corte con un loader animado hasta que el resumen llegue.
    rule.append(el('span', 'loader loader-thinking'));
  } else {
    const clean = String(text ?? '').trim();
    if (clean) {
      const body = el('div', 'compact-text text');
      body.innerHTML = renderMarkdown(clean);
      card.append(body);
    }
  }
  container.appendChild(card);
  return card;
}

/** Completa la tarjeta de compactación en curso con el resumen del modelo. */
function finishCompactCard(card, text) {
  if (!card) return;
  card.classList.remove('running');
  const rule = card.querySelector('.compact-rule');
  if (rule) rule.textContent = 'contexto compactado';
  const clean = String(text ?? '').trim();
  if (clean && !card.querySelector('.compact-text')) {
    const body = el('div', 'compact-text text');
    body.innerHTML = renderMarkdown(clean);
    card.append(body);
  }
}

function renderStored(message, pane) {
  if (message.agent_id) return;
  if (message.name === 'compact') {
    addCompactCard(pane, { text: typeof message.content === 'string' ? message.content : '' });
    return;
  }
  if (message.role === 'assistant' && message.name === 'advisor') {
    addAdvisorCard(pane, {
      text: typeof message.content === 'string' ? message.content : '',
      kind: message.mode,
    });
    return;
  }
  if (message.role === 'user') {
    const bubble = addMessage('user', userText(message.content), pane);
    if (message.id) {
      bubble.id = message.id;
      bubble.wrap.dataset.messageId = message.id;
    }
    appendImages(bubble, userImages(message.content));
  } else if (message.role === 'assistant') {
    const bubble = addMessage('assistant', typeof message.content === 'string' ? message.content : '', pane);
    if (message.mode) setMessageMode(bubble, message.mode);
    if (message.id) {
      bubble.id = message.id;
      bubble.wrap.dataset.messageId = message.id;
    }
    for (const call of message.tool_calls ?? []) {
      const name = call.function?.name ?? call.name;
      const args = parseToolArgs(call);
      const tool = addToolCard(bubble, name, args, { callId: call.id, open: false });
      tool.card.classList.remove('running');
      tool.card.classList.add('done');
      tool.glyph.textContent = '✓';
      if (call.id) toolCardIndex.set(call.id, tool);
      if (name === 'offer_choices') addChoiceCard(bubble, { question: args.question, options: args.options });
      if (name === 'show_plan') addPlanCard(bubble, { title: args.title, steps: args.steps });
    }
  } else if (message.role === 'tool') {
    const tool = toolCardIndex.get(message.tool_call_id);
    if (!tool) return;
    const { preview, truncated } = previewText(message.content);
    finishToolCard(tool, { preview, truncated, failed: isFailedToolText(message.content) });
  }
}

function renderStoredMessages(messages, pane) {
  toolCardIndex.clear();
  for (const message of messages) renderStored(message, pane);
}

function basename(p) {
  const text = String(p ?? '').replace(/[\\/]+$/, '');
  return text.split(/[\\/]/).pop() || text;
}

// Pestañas cerradas desde el último reporte: para que el server las olvide ya,
// sin esperar el TTL de presencia.
const presenceClosed = new Set();

/** Reporta al server qué pestañas están abiertas (proyectos "habilitados"). */
function sendPresence() {
  const closed = [...presenceClosed];
  presenceClosed.clear();
  return api('/api/presence', { method: 'POST', body: { sessions: state.tabOrder, closed } }).catch(() => {});
}

function persistTabs() {
  storage.setJson('tamnora-open-tabs', { ids: state.tabOrder, active: state.activeTab });
  sendPresence();
}

/**
 * Dibuja el sidebar desde el ultimo snapshot.
 *
 * Antes hacia su propio `GET /api/sessions`: dos caminos de datos que se
 * contradician. Ahora el unico que habla con el server es `reconcile`.
 */
function renderSessions(sessions) {
  const list = sessions ?? [];
  clear(sessionsEl);
  const groups = new Map();
  for (const session of list) {
    const key = session.cwd || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(session);
  }
  for (const [key, items] of groups) {
    const groupLi = el('li', 'session-group');
    const head = el('div', 'group-head');
    const open = state.expandedGroups.has(key);
    head.classList.toggle('open', open);
    const twisty = el('span', 'tw');
    twisty.appendChild(icon(open ? 'chevron-down' : 'chevron-right', 14));
    head.append(twisty, icon('folder', 15, 'fi'), el('span', 'gname', key ? basename(key) : 'sin carpeta'), el('span', 'gcount', String(items.length)));
    head.title = key || 'sesiones sin carpeta';
    const delGroup = el('button', 'group-del');
    delGroup.type = 'button';
    delGroup.title = 'eliminar proyecto (borra sus sesiones, no los archivos)';
    delGroup.setAttribute('aria-label', 'eliminar proyecto');
    delGroup.appendChild(icon('trash', 13));
    delGroup.addEventListener('click', (event) => {
      event.stopPropagation();
      removeProject(key, items.length);
    });
    head.appendChild(delGroup);
    const list = el('ul', 'group-sessions');
    list.hidden = !open;
    head.addEventListener('click', () => {
      const nowOpen = !state.expandedGroups.has(key);
      if (nowOpen) state.expandedGroups.add(key);
      else state.expandedGroups.delete(key);
      head.classList.toggle('open', nowOpen);
      list.hidden = !nowOpen;
      clear(twisty);
      twisty.appendChild(icon(nowOpen ? 'chevron-down' : 'chevron-right', 14));
    });
    for (const session of items) {
      const li = el('li', `session-item${session.id === state.sessionId ? ' active' : ''}`);
      const main = el('div', 'session-main');
      main.appendChild(el('span', 'session-title', session.title || '(sin título)'));
      const meta = [session.provider, session.model].filter(Boolean).join(' / ');
      if (meta) main.appendChild(el('span', 'session-sub', meta));
      li.appendChild(main);
      // Punto de actividad: el server lo dice en el listado, y el reconciliador
      // lo mantiene al dia si el run arranca despues de este render. El estado
      // "esperandote a vos" tiene su propio color: un run trabajando en otra
      // pestana no necesita tu atencion, un permiso si.
      const awaiting = session.awaiting || [...state.pendingAsks.values()].filter((ask) => ask.sessionId === session.id).length;
      if (awaiting) {
        const dot = el('span', 'session-await');
        dot.title = `${awaiting} permiso(s) esperando tu decision`;
        li.appendChild(dot);
      }
      if (session.running || state.remoteActive.has(session.id)) {
        const dot = el('span', 'session-live');
        dot.title = 'el agente está trabajando en esta sesión';
        li.appendChild(dot);
      }
      li.title = `${session.provider ?? ''}/${session.model ?? ''}${session.cwd ? ` · ${session.cwd}` : ''}`;
      const del = el('button', 'session-del');
      del.type = 'button';
      del.title = 'eliminar sesión';
      del.setAttribute('aria-label', `eliminar sesión ${session.title || ''}`);
      del.appendChild(icon('trash', 13));
      del.addEventListener('click', (event) => {
        event.stopPropagation();
        removeSession(session);
      });
      li.appendChild(del);
      li.addEventListener('click', () => {
  if (isMobile()) setSidebarOpen(false);
  openTab(session.id);
});
      list.appendChild(li);
    }
    groupLi.append(head, list);
    sessionsEl.appendChild(groupLi);
  }
  if (!list.length) sessionsEl.appendChild(el('li', 'muted', 'sin sesiones'));
}

/**
 * Pedir el estado fresco. Es un alias de `reconcile` que queda para los ~20
 * call sites que ya existian (despues de mandar un mensaje, borrar, etc.).
 */
function refreshSessions() {
  reconcile({ immediate: true });
}

function closeSessionsOf(cwd) {
  for (const [id, record] of [...state.panes]) {
    if ((record.cwd || '') === (cwd || '')) closeTab(id);
  }
}

/** confirm + DELETE + notify + refresh: patron repetido en todo el panel. */
async function deleteEntity(url, { confirmText, label = 'eliminar', after = null, refresh = null }) {
  if (!window.confirm(confirmText)) return;
  const error = await api(url, { method: 'DELETE' }).then(() => null).catch((e) => e);
  if (error) return notify(`No se pudo ${label}: ${error.message}`, 'notice err');
  await after?.();
  await refresh?.();
}

/** Import en un input de texto + status + refresh (MCP y skills). */
async function importEntity({ url, body, input, statusSel, refresh, okMessage }) {
  setStatus(statusSel, 'importando…');
  const data = await api(url, { method: 'POST', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus(statusSel, data.error, 'err');
  input.value = '';
  setStatus(statusSel, okMessage(data), 'ok');
  await refresh?.();
}

/** Cambia el estado enabled de una entidad (PUT de cuerpo completo o POST toggle). */
async function toggleEntity(url, { method = 'PUT', body = undefined, errorLabel, refresh }) {
  await api(url, { method, body }).catch((error) =>
    notify(`No se pudo ${errorLabel}: ${error.message}`, 'notice err')
  );
  await refresh?.();
}

async function removeSession(session) {
  const name = session.title || '(sin título)';
  await deleteEntity(`/api/sessions/${session.id}`, {
    confirmText: `¿Eliminar la sesión "${name}"? No se puede deshacer.`,
    after: () => {
      if (state.panes.has(session.id)) closeTab(session.id);
    },
    refresh: refreshSessions,
  });
}

async function removeProject(cwd, count) {
  const label = cwd ? basename(cwd) : 'sin carpeta';
  await deleteEntity(`/api/projects?cwd=${encodeURIComponent(cwd ?? '')}`, {
    confirmText: `¿Eliminar ${count} sesión(es) del proyecto "${label}"? No se tocan los archivos del disco.`,
    label: 'eliminar el proyecto',
    after: () => closeSessionsOf(cwd),
    refresh: refreshSessions,
  });
}

/* --- session tabs --------------------------------------------------------- */

function registerSession(session, messages = [], tokens = { in: 0, out: 0 }, running = false, permissions = [], questions = []) {
  const id = session.id;
  if (state.panes.has(id)) return state.panes.get(id);
  const pane = document.createElement('div');
  pane.className = 'messages';
  pane.dataset.session = id;
  panesEl.appendChild(pane);
  const record = {
    id,
    el: pane,
    title: session.title || '(sin título)',
    cwd: session.cwd || '',
    // Tipo de agente de la sesion: se aplica a los controles al abrirla y se
    // persiste al cambiarlos. Cada pestaña puede correr con uno distinto.
    provider: session.provider || '',
    model: session.model || '',
    mode: session.mode || '',
    working: false,
    tokens,
    lastTurn: { prompt: 0, completion: 0 },
  };
  state.panes.set(id, record);
  state.tabOrder.push(id);
  renderStoredMessages(messages, pane);
  if (!messages.length) {
    pane.appendChild(el('div', 'empty', `Sesión vacía${session.cwd ? ` en ${basename(session.cwd)}` : ''}.`));
  }
  if (running) attachRun(id, pane);
  // Los permisos pendientes no son mensajes: vienen aparte en el detalle de la
  // sesion. Sin esto, recargar con un permiso en el aire dejaba el run
  // bloqueado esperando una decision que no se podia tomar.
  for (const ask of permissions) showStandalonePermission(record, ask);
  for (const ask of questions) showStandaloneQuestion(record, ask);
  return record;
}

/**
 * Un permiso que sigue esperando, recreado desde `/api/state` o del detalle de
 * la sesion. Va en una tarjeta propia al final del pane (no hay mensaje al que
 * colgarse todavia).
 */
function showStandalonePermission(record, ask) {
  if (livePermission(ask.askId)) return;
  record.el.querySelector('.empty')?.remove();
  const holder = addMessage('assistant', '', record.el);
  holder.textEl.remove();
  addPermissionCard(holder, { askId: ask.askId, name: ask.name, args: ask.args });
  state.pendingAsks.set(ask.askId, { sessionId: record.id, name: ask.name ?? '', args: ask.args ?? {} });
  renderAlertSignals();
}

function showPane(id) {
  const record = id ? state.panes.get(id) : null;
  for (const item of state.panes.values()) item.el.hidden = item.id !== id;
  blankPane.hidden = Boolean(record);
  activePane = record ? record.el : blankPane;
  renderFooterActivity(record?.working ? 'thinking' : null);
  scheduleScrollNav();
}

function renderTabs() {
  clear(tabbarEl);
  tabbarEl.hidden = !state.tabOrder.length;
  for (const id of state.tabOrder) {
    const record = state.panes.get(id);
    if (!record) continue;
    const tab = el('button', `session-tab${id === state.activeTab ? ' active' : ''}`);
    tab.type = 'button';
    tab.title = `${record.title}${record.cwd ? ` · ${record.cwd}` : ''}`;
    if (record.working) tab.appendChild(el('span', 'tab-spinner'));
    tab.appendChild(el('span', 'tab-title', record.title || '(sin título)'));
    const close = el('span', 'tab-close');
    close.title = 'cerrar';
    close.appendChild(icon('x', 12));
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      closeTab(id);
    });
    tab.appendChild(close);
    tab.addEventListener('click', () => openTab(id));
    tabbarEl.appendChild(tab);
  }
}

async function openTab(id) {
  if (state.panes.has(id)) {
    activateSession(id);
    return;
  }
  const data = await api(`/api/sessions/${id}`).catch((error) => {
    notify(`No se pudo abrir la sesión: ${error.message}`, 'notice err');
    return null;
  });
  if (!data) return;
  registerSession(data.session, data.messages, data.tokens, data.running, data.permissions, data.questions);
  activateSession(id);
}

function activateSession(id) {
  const record = state.panes.get(id);
  if (!record) return;
  state.sessionId = id;
  state.activeTab = id;
  showPane(id);
  if (record.cwd) setCwd(record.cwd);
  if (stopBtn) stopBtn.hidden = !record.working;
  syncInterruptBtn();
  auditStatus(record);
  updateStatus();
  renderTokens();
  applySessionAgent(record);
  renderQueue(id);
  renderTabs();
  refreshSessions();
  persistTabs();
  chatInput.focus();
}

function updateSubmitLabel(working) {
  if (!submitBtn) return;
  submitBtn.dataset.working = working ? '1' : '0';
  submitBtn.setAttribute('aria-label', working ? 'encolar' : 'enviar');
  submitBtn.title = working ? 'El agente está trabajando: se envía al terminar' : 'enviar';
}

/** El boton de interrumpir solo tiene sentido con un turno en curso y texto que mandar. */
function syncInterruptBtn() {
  if (!interruptBtn) return;
  const record = state.panes.get(state.sessionId);
  const working = Boolean(record?.working);
  const hasInput = Boolean(chatInput.value.trim()) || state.attachments.length > 0;
  interruptBtn.hidden = !working;
  interruptBtn.disabled = !working || !hasInput;
}

/** Promesa que resuelve cuando el turno de la sesion deja de estar activo. */
function whenIdle(sessionKey, timeoutMs = 8000) {
  const record = state.panes.get(sessionKey);
  if (!record?.working) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = null;
    const settle = () => {
      if (timer) clearTimeout(timer);
      const list = idleWaiters.get(sessionKey);
      if (list) {
        const index = list.indexOf(settle);
        if (index >= 0) list.splice(index, 1);
        if (!list.length) idleWaiters.delete(sessionKey);
      }
      resolve();
    };
    timer = setTimeout(settle, timeoutMs);
    const list = idleWaiters.get(sessionKey) ?? [];
    list.push(settle);
    idleWaiters.set(sessionKey, list);
  });
}

function auditStatus(record) {
  submitBtn.disabled = false;
  updateSubmitLabel(record.working);
  $('#sb-rounds').textContent = record.working ? '' : 'listo';
  $('#sb-rounds').classList.toggle('running', record.working);
  renderFooterActivity(record.working ? 'thinking' : null);
}

function closeTab(id) {
  const record = state.panes.get(id);
  if (!record) return;
  record.el.remove();
  state.panes.delete(id);
  state.queues.delete(id);
  state.tabOrder = state.tabOrder.filter((item) => item !== id);
  presenceClosed.add(id);
  if (state.activeTab === id) {
    const next = state.tabOrder[state.tabOrder.length - 1] ?? null;
    if (next) {
      activateSession(next);
    } else {
      state.sessionId = null;
      state.activeTab = null;
      showPane(null);
      renderTabs();
      renderTokens();
      refreshTokensDefaults();
      refreshSessions();
    }
  } else {
    renderTabs();
  }
  persistTabs();
}

function refreshTokensDefaults() {
  $('#sb-rounds').textContent = 'listo';
  $('#sb-rounds').classList.remove('running');
  submitBtn.disabled = false;
  updateSubmitLabel(false);
}

function setWorking(id, working) {
  const record = state.panes.get(id);
  // `attached` tiene que acompanar a `working`: mientras el pane sigue un run
  // (tiene un controller vivo) el reconciliador NO debe recrearlo, o el
  // `replaceChildren` de `renderPane` borra lo que el agente viene haciendo y
  // solo se recupera recargando.
  if (record) record.working = record.attached = working;
  renderTabs();
  if (!working) {
    const waiters = idleWaiters.get(id);
    if (waiters) {
      idleWaiters.delete(id);
      for (const settle of [...waiters]) settle();
    }
  }
  if (id === state.sessionId) {
    submitBtn.disabled = false;
    updateSubmitLabel(working);
    if (stopBtn) stopBtn.hidden = !working;
    syncInterruptBtn();
    $('#sb-rounds').textContent = working ? '' : 'listo';
    $('#sb-rounds').classList.toggle('running', working);
    renderFooterActivity(working ? 'thinking' : null);
  }
}

async function restoreTabs() {
  const saved = storage.getJson('tamnora-open-tabs', null);
  const ids = Array.isArray(saved?.ids) ? saved.ids : [];
  for (const id of ids) {
    if (state.panes.has(id)) continue;
    const data = await api(`/api/sessions/${id}`).catch(() => null);
    if (data) registerSession(data.session, data.messages, data.tokens, data.running, data.permissions, data.questions);
  }
  const active = saved?.active && state.panes.has(saved.active) ? saved.active : state.tabOrder[state.tabOrder.length - 1];
  if (active) activateSession(active);
  else renderTabs();
}

// El mismo handler para el boton del sidebar y el del topbar: en movil el
// sidebar es un drawer, asi que sin el del topbar crear una sesion eran dos
// toques y un menu escondido.
function startNewSession() {
  if (isMobile()) setSidebarOpen(false);
  openFolderPicker();
}
$('#new-session').addEventListener('click', startNewSession);
$('#new-session-top').addEventListener('click', startNewSession);

const INIT_PROMPT =
  'Analizá este proyecto (estructura, stack, convenciones, comandos de build/test) y creá o actualizá un archivo AGENTS.md en la raíz con instrucciones claras para futuros agentes. Inspeccioná archivos reales antes de escribir.';

function createChatTurn(pane, sessionKey) {
  const turn = {
    pane,
    sessionKey,
    // Turno iniciado desde esta consola: solo los turnos propios hablan (el
    // replay de una reconexion o de otra pestaña no narran el pasado).
    live: false,
    active: null,
    sawText: false,
    // Cursor del log del run (`id:` del ultimo frame): reanuda desde aca.
    cursor: 0,
    // Si esta consola ya dibujo el mensaje del usuario de este turno.
    sawUser: false,
    lastTool: null,
    startNewOnText: false,
    agents: new Map(),
    turnMode: modeSelect.value || 'agent',
    assistant() {
      if (!turn.active) {
        turn.active = addMessage('assistant', '', turn.pane);
        setMessageMode(turn.active, turn.turnMode);
      }
      return turn.active;
    },
    flowTarget() {
      if (turn.startNewOnText) {
        turn.active = addMessage('assistant', '', turn.pane);
        setMessageMode(turn.active, turn.turnMode);
        turn.startNewOnText = false;
        setActivity(turn.active, 'thinking');
      }
      return turn.assistant();
    },
  };
  return turn;
}

function addAgentCard(message, data) {
  const card = el('details', 'agent-card running');
  const head = el('summary', 'agent-head');
  const glyph = el('span', 'agent-glyph', '⏺');
  const title = el('span', 'agent-title', `subagente · ${data.description ?? 'tarea'}`);
  const status = el('span', 'agent-status', data.mode === 'plan' ? 'solo lectura' : 'agente');
  head.append(glyph, title, status);
  const body = el('div', 'agent-body');
  const reasoning = el('details', 'reasoning');
  reasoning.appendChild(el('summary', '', 'razonamiento'));
  const reasoningEl = el('div', 'body');
  reasoning.appendChild(reasoningEl);
  reasoning.hidden = true;
  const textEl = el('div', 'agent-text');
  const toolsEl = el('div', 'agent-tools');
  body.append(reasoning, textEl, toolsEl);
  card.append(head, body);
  message.tools.appendChild(card);
  ensureToolsToggle(message);
  scrollMessages(paneOf(message));
  const pseudo = { tools: toolsEl, bubble: card, toolsToggle: null };
  return {
    card,
    glyph,
    statusEl: status,
    textEl,
    reasoning,
    reasoningEl,
    toolsEl,
    message: pseudo,
    lastTool: null,
    sawText: false,
  };
}

function handleAgentEvent(event, data, turn) {
  if (!data?.agentId) return false;
  const agent = turn.agents.get(data.agentId);
  if (!agent) return false;
  if (event === 'text') {
    agent.sawText = true;
    agent.textEl.innerHTML = renderMarkdown(data.full);
    scrollMessages(paneOf(agent.message));
  } else if (event === 'reasoning') {
    agent.reasoning.hidden = false;
    if (!agent.sawText) agent.reasoningEl.textContent = data.full;
  } else if (event === 'tool_call') {
    agent.lastTool = addToolCard(agent.message, data.name, data.args, { callId: data.id, summary: data.summary });
  } else if (event === 'tool_result') {
    finishToolCard(agent.lastTool, data);
  } else {
    return false;
  }
  return true;
}

function formatDuration(ms) {
  const value = Number(ms) || 0;
  if (value <= 0) return '';
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value}ms`;
}

/** Cierre del turno: siempre deja un resumen visible (rondas, tools, tiempo). */
function renderCompletion(message, data) {
  const tools = Number(data.toolCalls) || 0;
  const parts = [`${data.rounds ?? '?'} ronda${data.rounds === 1 ? '' : 's'}`];
  if (tools) parts.push(`${tools} herramienta${tools === 1 ? '' : 's'}`);
  const duration = formatDuration(data.durationMs);
  if (duration) parts.push(duration);
  if (data.tokens?.total_tokens) parts.push(`${Number(data.tokens.total_tokens).toLocaleString('es')} tokens`);
  const cut = ['max_rounds', 'no_progress', 'budget'].includes(data.stopReason);
  const label = cut ? (data.wrappedUp ? '⚠ corte de seguridad · resumen' : '⚠ corte de seguridad') : '✓ terminado';
  message.tools.appendChild(el('div', cut ? 'chip warn' : 'chip ok', `${label} · ${parts.join(' · ')}`));
  scrollMessages(paneOf(message));
}

/** Retoma un turno cortado por límite/bucle sin tener que escribir "continúa". */
function addContinueButton(turn, data) {
  const btn = el('button', 'continue-btn', data.wrappedUp ? '↻ Continuar el trabajo' : '↻ Continuar');
  btn.type = 'button';
  btn.addEventListener('click', () => {
    if (state.panes.get(turn.sessionKey)?.working) return;
    chatInput.value = 'Continuá donde quedaste.';
    sendMessage();
  });
  turn.assistant().tools.appendChild(btn);
  scrollMessages(paneOf(turn.assistant()));
}

function handleChatEvent(event, data, turn) {
  if (handleAgentEvent(event, data, turn)) return;
  narrar(event, data, turn);
  if (event === 'advice') {
    addAdvisorCard(turn.pane, { text: data?.text, kind: data?.kind });
    scrollMessages(turn.pane);
    return;
  }
  if (event === 'agent_start') {
    turn.agents.set(data.agentId, addAgentCard(turn.assistant(), data));
  } else if (event === 'agent_end') {
    const agent = turn.agents.get(data.agentId);
    if (agent) {
      agent.card.classList.remove('running');
      agent.card.classList.add(data.status === 'error' ? 'failed' : 'done');
      agent.glyph.textContent = data.status === 'error' ? '✗' : '✓';
      agent.statusEl.textContent = data.status;
      if (data.content && !agent.sawText) agent.textEl.textContent = data.content;
    }
  } else if (event === 'start') {
    if (data.cwd) setCwd(data.cwd);
    if (data.mode) turn.turnMode = data.mode;
    if (turn.active) setMessageMode(turn.active, turn.turnMode);
  } else if (event === 'user') {
    // Otro cliente (el celular, Telegram) mando esto: hay que dibujarlo, pero
    // sin duplicar lo que esta consola ya renderizo o lo que vino de SQLite.
    const content = String(data?.content ?? '');
    if (turn.sawUser || !content) return;
    if (lastMessageMatches(turn.pane, 'user', content)) {
      turn.sawUser = true;
      return;
    }
    addMessage('user', content, turn.pane);
    turn.sawUser = true;
  } else if (event === 'text') {
    turn.sawText = true;
    const target = turn.flowTarget();
    setText(target, data.full);
    setActivity(target, 'thinking');
  } else if (event === 'reasoning') {
    const target = turn.flowTarget();
    if (!turn.sawText) ensureReasoning(target).textContent = data.full;
    setActivity(target, 'thinking');
  } else if (event === 'tools') {
    turn.startNewOnText = true;
  } else if (event === 'tool_call') {
    const target = turn.assistant();
    setActivity(target, 'working');
    turn.lastTool = addToolCard(target, data.name, data.args, { callId: data.id, summary: data.summary });
    if (turn.live && data.name === 'speak') {
      const texto = String(data.args?.texto ?? '').trim();
      if (texto) reproducirVoz(texto, { voice: data.args?.voice, rate: data.args?.rate, pitch: data.args?.pitch, label: 'voz' }).catch(() => {});
    }
    if (turn.live && data.name === 'preview_url' && data.args?.url) {
      setExplorerMode('preview');
      // Desde otro dispositivo, 127.0.0.1 apunta al dispositivo: si el agente
      // pidio una URL local, la publicamos por tailscale/tunel.
      const port = isLocalHost() ? 0 : localPortOf(data.args.url);
      if (port) openRemoteTunnel(port);
      else loadPreview(data.args.url);
    }
    if (turn.live && data.name === 'offer_choices') {
      addChoiceCard(target, { question: data.args?.question, options: data.args?.options });
    }
    if (turn.live && data.name === 'show_plan') {
      addPlanCard(target, { title: data.args?.title, steps: data.args?.steps });
    }
  } else if (event === 'tool_result') {
    setActivity(turn.assistant(), 'thinking');
    finishToolCard(turn.lastTool, data);
  } else if (event === 'question') {
    if (!liveQuestion(data.askId)) addQuestionCard(turn.assistant(), data);
    state.pendingQuestions.set(data.askId, { sessionId: data.sessionId ?? turn.sessionKey });
    renderAlertSignals();
    if (paneOf(turn.active) !== activePane) toast('Formulario pendiente en otra pestaña.');
  } else if (event === 'question_answered') {
    state.pendingQuestions.delete(data?.askId);
    renderAlertSignals();
    const entry = state.questionCards.get(data.askId);
    if (entry && !entry.card.classList.contains('answered')) {
      entry.card.classList.add('answered');
      entry.status.textContent = data?.cancelled ? 'cancelado' : 'respondido en otra ventana';
      for (const { input } of entry.fields) input.disabled = true;
    }
  } else if (event === 'permission') {
    // Si la tarjeta ya esta en el DOM (la creo `renderPane` antes del replay, o
    // llego por el canal global) no hay que crear OTRO mensaje del asistente
    // vacio para colgarla.
    const existing = livePermission(data.askId);
    const target = existing ? existing.message : turn.assistant();
    if (!existing) addPermissionCard(target, data);
    state.pendingAsks.set(data.askId, {
      sessionId: data.sessionId ?? turn.sessionKey,
      name: data.name ?? '',
      args: data.args ?? {},
    });
    renderAlertSignals();
    // La tarjeta vive solo en el chat de esta sesion. Si el permiso cae en otra
    // pestaña, sin este aviso la tarjeta queda enterrada y el run bloqueado
    // esperando una decision que nadie ve.
    if (paneOf(turn.active) !== activePane) {
      toast(`Permiso pendiente: ${data.name} en otra pestaña.`);
    }
  } else if (event === 'permission_resolved') {
    setActivity(turn.assistant(), 'thinking');
    state.pendingAsks.delete(data?.askId);
    renderAlertSignals();
    const entry = state.permissionCards.get(data.askId);
    // Solo entra aca si el veredicto sigue pendiente, o sea que **otra** ventana
    // (la PC, otro celular, Telegram) lo resolvio: decirlo evita que el celular
    // muestre "aprobado" como si hubiera sido su decision.
    if (entry && entry.verdict.textContent === 'requiere aprobación') {
      resolvePermissionCard(entry, data.allow);
      if (paneOf(turn.assistant()) === activePane) {
        toast(`Permiso ${data.allow ? 'aprobado' : 'denegado'} desde otra ventana.`);
      }
    }
  } else if (event === 'stall') {
    if (!turn.sawText) setText(turn.assistant(), `⚠ ${data.seconds} s sin respuesta del modelo (proveedor caído o muy lento). Sigo esperando...`);
  } else if (event === 'retry') {
    if (!turn.sawText) setText(turn.assistant(), `↻ reintentando (${data.attempt}) en ${Math.round((data.delayMs || 0) / 1000)} s...`);
  } else if (event === 'trim') {
    turn.assistant().tools.appendChild(el('div', 'chip', `✂ contexto recortado (${data.trimmed} resultados, ${data.dropped} mensajes)`));
  } else if (event === 'repeat') {
    turn.assistant().tools.appendChild(el('div', 'chip warn', `↻ ${data.name} repetida sin cambios`));
  } else if (event === 'usage') {
    setContextUsage(data.tokens);
  } else if (event === 'warning') {
    turn.assistant().tools.appendChild(el('div', 'chip', `⚠ ${data.message}`));
  } else if (event === 'error') {
    setActivity(turn.active, null);
    turn.assistant().tools.appendChild(el('div', 'chip err', `✗ ${data.message}`));
  } else if (event === 'done') {
    setActivity(turn.active, null);
    const finalText = (turn.active?.textEl?.textContent ?? '').trim();
    const tools = Number(data.toolCalls) || 0;
    if (!finalText) {
      if (data.stopReason === 'no_progress') {
        setText(turn.assistant(), '⚠ El agente se quedó repitiendo las mismas herramientas sin avanzar.');
      } else if (data.stopReason === 'budget') {
        setText(turn.assistant(), '⚠ El agente alcanzó el presupuesto de tokens/tiempo sin respuesta final.');
      } else if (data.stopReason === 'max_rounds') {
        setText(
          turn.assistant(),
          `⚠ El agente alcanzó el máximo de rondas (${data.rounds ?? '?'}) sin dejar una respuesta final.${
            tools ? ` Hizo ${tools} llamadas a herramientas.` : ''
          }`
        );
      } else if (tools) {
        setText(turn.assistant(), '✓ El agente terminó sus herramientas, pero no devolvió un mensaje final.');
      } else {
        setText(turn.assistant(), '(sin texto)');
      }
    }
    renderCompletion(turn.active, data);
    if (data.continuable) addContinueButton(turn, data);
    updateStatus({ rounds: data.rounds, stopReason: data.stopReason });
    addTokens(data.tokens);
  } else if (event === 'aborted') {
    setActivity(turn.active, null);
    setText(turn.assistant(), '⏹ cancelado.');
  } else if (event === 'resumed') {
    // Reconexion al stream de la sesion: el server dice hasta donde replayo.
    turn.cursor = Number(data.cursor) || turn.cursor;
    if (data.active === false) closeTurn(turn, 'El turno ya había terminado.');
  } else if (event === 'idle') {
    // El server cerro el stream porque no hay nada corriendo.
    closeTurn(turn, '');
  }
}

/**
 * Cierra un turno cuyo stream se agoto sin `done`: deja el mensaje en un estado
 * coherente en vez de colgado en "pensando...".
 */
function closeTurn(turn, text) {
  setActivity(turn.active, null);
  const message = turn.assistant();
  if (!text) return;
  if ((message.textEl?.textContent ?? '').trim()) return;
  setText(message, text);
}

/**
 * El mensaje del usuario se emite antes de persistirse (routes/chat.js), asi que
 * un cliente que se engancha a mitad de run no lo tiene todavia. Y al reconectar
 * el mismo evento se vuelve a reproducir, cuando `renderPane` ya lo dibujo desde
 * SQLite: por eso la doble guarda.
 */
function lastMessageMatches(pane, role, text) {
  const nodes = pane.querySelectorAll(':scope > .msg');
  const last = nodes[nodes.length - 1];
  if (!last || !last.classList.contains(role)) return false;
  return last.textContent.trim() === String(text ?? '').trim();
}

/**
 * Dueña de un run: mantiene el stream vivo hasta que el turno termina.
 *
 * Un corte del tunel (4G, pantalla bloqueada, proxy) deja el `fetch` colgado
 * sin error, asi que reconectamos con backoff desde el ultimo cursor en vez de
 * dejar la UI en "pensando..." para siempre. El server honra `?from=`, asi que
 * reanudar no duplica eventos.
 *
 * `rerender` solo aplica al primer intento: al reconectar NO hay que volver a
 * pintar el pane, porque borraria el mensaje del asistente en vuelo y sus
 * tarjetas de tools.
 */
async function followRunSession(sessionKey, turn, { from = 0, rerender = false, attempts = 6 } = {}) {
  const record = state.panes.get(sessionKey);
  const controller = new AbortController();
  controllers.set(sessionKey, controller);
  if (record) setWorking(sessionKey, true);
  let needsRerender = rerender;
  let chip = null;

  try {
    await followRun({
      attempts,
      from,
      signal: controller.signal,
      open: async (cursor) => {
        if (needsRerender) {
          needsRerender = false;
          await renderPane(sessionKey);
        }
        await openStream(
          `/api/sessions/${sessionKey}/stream?from=${cursor}`,
          { signal: controller.signal },
          (event, data, id) => {
            if (id !== null) turn.cursor = Number(id) || turn.cursor;
            handleChatEvent(event, data, turn);
          }
        );
        return { finished: true, cursor: turn.cursor };
      },
      onRetry: ({ attempt, delay }) => {
        setActivity(turn.active, 'reconnecting');
        if (!chip) {
          chip = el('div', 'chip warn', '⟳ reconectando…');
          turn.assistant().tools.appendChild(chip);
        }
        chip.textContent = `⟳ reconectando (intento ${attempt}, en ${Math.round(delay / 1000)} s)…`;
      },
    });
  } catch (error) {
    // Un error del handler (no del transporte) no reintenta: es un bug de la
    // consola y dejarlo pasar deja un "reconectando" que no dice nada.
    if (error?.eventHandler) {
      setActivity(turn.active, null);
      toast(`Error de la consola al procesar el stream: ${error.message}`);
    }
    throw error;
  } finally {
    controllers.delete(sessionKey);
    if (chip) chip.remove();
    if (state.panes.get(sessionKey) === record) setWorking(sessionKey, false);
    setActivity(turn.active, null);
    renderAlertSignals();
    reconcile({ immediate: true });
  }
}

/**
 * Se engancha a un run en curso: re-renderiza el historial persistido y
 * reproduce los eventos del turno actual (asi el progreso no se pierde si el
 * telefono bloqueo la pantalla o se corto la red).
 */
async function attachRun(sessionKey, pane) {
  const record = state.panes.get(sessionKey);
  if (record?.working) return;
  // `reconcile` puede pedirlo dos veces seguidas (sweep + canal global).
  if (controllers.has(sessionKey)) return;
  const turn = createChatTurn(pane, sessionKey);
  await followRunSession(sessionKey, turn, { from: 0, rerender: true });
}

function contextTokensForRequest() {
  const context = Number(modelSelect.selectedOptions[0]?.dataset.context) || 0;
  return context ? Math.floor(context * 0.8) : undefined;
}

async function startTurn(sessionKey, pane, input, images, opts = {}) {
  const user = addMessage('user', input || `(${images.length} imagen${images.length > 1 ? 'es' : ''})`, pane);
  appendImages(user, images);
  const turn = createChatTurn(pane, sessionKey);
  // Lo dibujamos nosotros, asi que el evento `user` del server no lo repite.
  turn.sawUser = true;
  turn.live = true;
  turn.active = addMessage('assistant', '', pane);
  setMessageMode(turn.active, turn.turnMode);
  const controller = new AbortController();
  controllers.set(sessionKey, controller);
  setWorking(sessionKey, true);

  // El tipo de agente lo manda la sesion (no los controles globales): asi dos
  // pestañas con modelos distintos no se pisan.
  const owner = state.panes.get(sessionKey);
  try {
    await streamPost(
      '/api/chat',
      {
        input: input || '(imagen adjunta)',
        images: images.length ? images : undefined,
        sessionId: sessionKey,
        provider: owner?.provider || providerSelect.value || undefined,
        model: owner?.model || modelSelect.value || undefined,
        mode: owner?.mode || modeSelect.value || undefined,
        yes: yesInput.checked ? true : undefined,
        contextTokens: contextTokensForRequest(),
        interrupt: opts.interrupt ? true : undefined,
      },
      (event, data, id) => {
        if (id !== null) turn.cursor = Number(id) || turn.cursor;
        handleChatEvent(event, data, turn);
      },
      controller.signal
    );
  } catch (error) {
    if (error.name === 'AbortError') {
      setActivity(turn.active, null);
      setText(turn.assistant(), '⏹ cancelado.');
    } else if (error.status === 409) {
      // Otro cliente (celular, Telegram) tiene el turno: este mensaje no se
      // guardo, asi que sacamos lo que se dibujo y va a la cola visible.
      const bubble = turn.active;
      turn.active = null;
      user.wrap.remove();
      bubble?.wrap.remove();
      enqueueMessage(sessionKey, input, images);
      toast('La sesión ya tiene una respuesta en curso; tu mensaje quedó en la cola.');
    } else {
      // El POST se cayo pero el run puede seguir vivo: seguimos el turno con el
      // mismo `turn` para no perder las tools ya dibujadas.
      setActivity(turn.active, 'reconnecting');
      await followRunSession(sessionKey, turn, { from: turn.cursor, rerender: false });
    }
  } finally {
    if (controllers.get(sessionKey) === controller) controllers.delete(sessionKey);
    setActivity(turn.active, null);
    setWorking(sessionKey, false);
    renderAlertSignals();
    drainQueue(sessionKey);
  }
}

/* --- cola de mensajes (enviar mientras el agente trabaja) ----------------- */

function queueFor(sessionKey, create = false) {
  if (!state.queues.has(sessionKey)) {
    if (!create) return [];
    state.queues.set(sessionKey, []);
  }
  return state.queues.get(sessionKey);
}

function enqueueMessage(sessionKey, input, images) {
  queueFor(sessionKey, true).push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, input, images });
  renderQueue(sessionKey);
}

function renderQueue(sessionKey = state.sessionId) {
  const queueEl = $('#chat-queue');
  if (!queueEl || sessionKey !== state.sessionId) return;
  clear(queueEl);
  const items = queueFor(sessionKey);
  queueEl.hidden = !items.length;
  if (!items.length) return;
  queueEl.appendChild(el('div', 'queue-label', `en cola (${items.length})`));
  for (const item of items) {
    const row = el('div', 'queue-item');
    const text = item.input || `(${item.images.length} imagen${item.images.length > 1 ? 'es' : ''})`;
    row.append(el('span', 'queue-text', text));
    row.appendChild(
      button('✕', () => {
        const list = queueFor(sessionKey);
        const index = list.findIndex((entry) => entry.id === item.id);
        if (index >= 0) list.splice(index, 1);
        renderQueue(sessionKey);
      }, 'queue-remove')
    );
    queueEl.appendChild(row);
  }
}

function drainQueue(sessionKey) {
  const record = state.panes.get(sessionKey);
  if (!record || record.working) return;
  // Mientras se interrumpe, el mensaje que manda el usuario lo arranca
  // `interruptAndSend`, no la cola.
  if (interrupting.has(sessionKey)) return;
  const list = queueFor(sessionKey);
  if (!list.length) return;
  const next = list.shift();
  renderQueue(sessionKey);
  startTurn(sessionKey, record.el, next.input, next.images);
}

/* --- shell directo con "!" ------------------------------------------------ */

async function runShell(command) {
  const record = state.panes.get(state.sessionId);
  const pane = activePane ?? record?.el;
  if (!pane) return;
  addMessage('user', `! ${command}`, pane);
  const message = addMessage('assistant', '', pane);
  message.textEl.appendChild(el('pre', 'shell-out', 'ejecutando…'));
  const data = await api('/api/shell', {
    method: 'POST',
    body: { command, cwd: record?.cwd || state.cwd || undefined },
  }).catch((error) => ({ error: error.message }));
  if (data?.error) {
    message.textEl.textContent = '';
    message.textEl.classList.add('notice', 'err');
    message.textEl.textContent = data.error;
    return;
  }
  message.textEl.textContent = '';
  const pre = el('pre', 'shell-out');
  pre.textContent = (data.output || '').trim() || '(sin salida)';
  message.textEl.appendChild(pre);
  scheduleScrollNav();
}

async function sendMessage() {
  const current = state.panes.get(state.sessionId);
  hideSlashMenu();
  let input = chatInput.value.trim();
  const images = state.attachments.slice();

  // "!" ejecuta un comando de shell directo, sin pasar por el modelo.
  if (input.startsWith('!')) {
    const command = input.slice(1).trim();
    chatInput.value = '';
    state.attachments = [];
    renderAttachments();
    if (command) runShell(command);
    return;
  }

  if (input.startsWith('/') && !images.length) {
    const name = input.slice(1).split(/\s+/)[0].toLowerCase();
    const arg = input.slice(1 + name.length).trim();
    // Limpiamos el input de una: hay comandos lentos (compactar, resumir) y no
    // queremos dejar el comando escrito mientras corren.
    chatInput.value = '';
    onChatInputChanged();
    const outcome = await runCommand(name, arg);
    if (!outcome || outcome.handled) return;
    input = outcome.input ?? input;
  }
  if (!input && !images.length) return;
  if (!state.sessionId) {
    state.pendingInput = input;
    openFolderPicker();
    return;
  }

  // Si el agente está trabajando, el mensaje queda en cola y se envía solo.
  // Para cortarlo y mandar el mensaje ya, está el botón/atajo de interrumpir.
  if (current?.working) {
    enqueueMessage(state.sessionId, input, images);
    chatInput.value = '';
    state.attachments = [];
    renderAttachments();
    syncInterruptBtn();
    return;
  }

  if (state.pendingEdit) {
    await api(`/api/sessions/${state.sessionId}/truncate`, {
      method: 'POST',
      body: { fromId: state.pendingEdit.fromId },
    }).catch(() => {});
    await reloadPane(state.sessionId);
    state.pendingEdit = null;
  }

  chatInput.value = '';
  state.attachments = [];
  renderAttachments();
  await startTurn(state.sessionId, activePane, input, images);
}

if (stopBtn) {
  stopBtn.addEventListener('click', async () => {
    const id = state.sessionId;
    if (!id || stopBtn.disabled) return;
    stopBtn.disabled = true;
    renderFooterActivity('stopping');
    // Abortamos el stream local (corta el seguimiento ya) y pedimos al server que
    // aborte el run: sin esto el run es durable y seguiria generando.
    controllers.get(id)?.abort();
    try {
      await api(`/api/sessions/${id}/stop`, { method: 'POST' });
    } catch (error) {
      toast(`No se pudo detener el run: ${error.message}`);
    } finally {
      stopBtn.disabled = false;
    }
  });
}

/**
 * Interrumpe el turno en curso y manda `input`/`images` ya mismo.
 *
 * Marcamos la sesion en `interrupting` para que el `finally` del turno viejo no
 * dispare la cola (lo arrancamos nosotros). Esperamos a que el turno anterior se
 * desenrolle antes de empezar el nuevo; el server, por su lado, cancela el run y
 * espera a que termine antes de aceptar el POST con `interrupt: true`.
 */
async function interruptAndSend(sessionKey, input, images) {
  const record = state.panes.get(sessionKey);
  if (!record) return;
  interrupting.add(sessionKey);
  controllers.get(sessionKey)?.abort();
  await whenIdle(sessionKey);
  const promise = startTurn(sessionKey, record.el, input, images, { interrupt: true });
  // startTurn ya arranco (working=true y controller nuevo); soltamos el guardia
  // para que SU finally pueda drenar la cola.
  interrupting.delete(sessionKey);
  await promise;
}

function sendInterrupt() {
  const record = state.panes.get(state.sessionId);
  if (!record?.working) return;
  const input = chatInput.value.trim();
  // Los comandos (`/…`, `!…`) se resuelven por su camino normal, no interrumpen.
  if (input.startsWith('/') || input.startsWith('!')) return sendMessage();
  const images = state.attachments.slice();
  if (!input && !images.length) return;
  chatInput.value = '';
  state.attachments = [];
  renderAttachments();
  syncInterruptBtn();
  interruptAndSend(state.sessionId, input, images);
}

if (interruptBtn) interruptBtn.addEventListener('click', sendInterrupt);

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage();
});
chatInput.addEventListener('keydown', (event) => {
  if (handleSlashKey(event)) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    sendInterrupt();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});
chatInput.addEventListener('input', onChatInputChanged);

/* --- voz de entrada (dictado) --------------------------------------------- */

const micBtn = $('#mic-btn');

// La cuenta 3-2-1 le da tiempo al micro a arrancar (si hablás apenas tocás se
// pierden las primeras palabras); la cola al cortar evita perder el final.
const REC_COUNT = [3, 2, 1, 0];
const REC_COUNT_STEP_MS = 500;
const REC_TAIL_MS = 500;

/** Estado visual del botón de dictado: cuenta regresiva, grabando (verde) o transcribiendo. */
function micVisual(button, { live = false, count = null, busy = false } = {}) {
  if (!button) return;
  button.classList.toggle('recording', live);
  button.classList.toggle('busy', busy);
  button.classList.toggle('mic-counting', count !== null);
  const span = button.querySelector('.mic-count');
  if (span) {
    span.hidden = count === null;
    span.textContent = count === null ? '' : String(count);
  }
}

/** Cuenta regresiva antes de que empieces a hablar. Devuelve false si se canceló. */
async function micCountdown(button, isCancelled) {
  for (const count of REC_COUNT) {
    if (isCancelled()) return false;
    micVisual(button, { live: true, count });
    await new Promise((resolve) => setTimeout(resolve, REC_COUNT_STEP_MS));
  }
  if (isCancelled()) return false;
  micVisual(button, { live: true });
  return true;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el audio'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
}

async function transcribirBlob(blob) {
  const audio = await blobToDataUrl(blob);
  const data = await api('/api/transcribe', { method: 'POST', body: { audio } });
  return String(data?.text ?? '').trim();
}

/** Une los bloques de muestras Float32 en uno solo. */
function mergeFloat32(chunks) {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const out = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Remuestrea a 16 kHz mono con OfflineAudioContext (sin dependencias). */
async function resampleTo16k(samples, inputRate) {
  if (!samples.length || Math.round(inputRate) === 16000) return samples;
  const targetLength = Math.max(1, Math.round((samples.length * 16000) / inputRate));
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const off = new Ctx(1, targetLength, 16000);
  const buffer = off.createBuffer(1, samples.length, inputRate);
  buffer.copyToChannel(samples, 0);
  const source = off.createBufferSource();
  source.buffer = buffer;
  source.connect(off.destination);
  source.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

/** Codifica muestras Float32 (-1..1) como WAV PCM 16-bit (lo acepta cualquier proveedor). */
function encodeWav(samples, rate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
}

/**
 * Una grabación de micrófono (motor del servidor). Graba con Web Audio y devuelve
 * un **WAV** (no WebM): así el proveedor no depende del contenedor que produce
 * `MediaRecorder`. `start()` abre el micro (la cuenta 3-2-1 la maneja el que llama);
 * `stop()` espera la cola antes de cortar. La usan el micrófono del chat y el
 * "probar" de Ajustes.
 */
function createRecording({ silenceMs = 0, noSpeechMs = 0, maxMs = 0, speechThreshold = 0.02 } = {}) {
  let resolveBlob;
  const done = new Promise((resolve) => {
    resolveBlob = resolve;
  });
  let stream = null;
  let audioCtx = null;
  let processor = null;
  let source = null;
  let sink = null;
  let stopping = false;
  let started = false;
  let startedAt = 0;
  let hasSpeech = false;
  let lastLoudAt = 0;
  let watchdog = null;
  const chunks = [];

  async function cleanup() {
    if (watchdog) clearInterval(watchdog);
    watchdog = null;
    try {
      processor?.disconnect();
    } catch {
      // ya desconectado
    }
    try {
      source?.disconnect();
    } catch {
      // ya desconectado
    }
    try {
      sink?.disconnect();
    } catch {
      // ya desconectado
    }
    try {
      await audioCtx?.close();
    } catch {
      // contexto ya cerrado
    }
    stream?.getTracks?.().forEach((track) => track.stop());
  }

  function stopRecording() {
    if (stopping || !started) return;
    stopping = true;
    if (watchdog) clearInterval(watchdog);
    watchdog = null;
    setTimeout(async () => {
      const rate = audioCtx?.sampleRate || 48000;
      const merged = mergeFloat32(chunks);
      await cleanup();
      const resampled = await resampleTo16k(merged, rate);
      resolveBlob(encodeWav(resampled, 16000));
    }, REC_TAIL_MS);
  }

  // Manos libres: corta solo por silencio (tras haber hablado), si no hubo voz en
  // `noSpeechMs` o al llegar a `maxMs`. Sin estas opciones no interviene.
  function startWatchdog() {
    if (!silenceMs && !noSpeechMs && !maxMs) return;
    watchdog = setInterval(() => {
      if (stopping || !started) return;
      const now = Date.now();
      if (maxMs && now - startedAt >= maxMs) return stopRecording();
      if (!silenceMs) return;
      if (!hasSpeech) {
        if (noSpeechMs && now - startedAt >= noSpeechMs) stopRecording();
        return;
      }
      if (now - lastLoudAt >= silenceMs) stopRecording();
    }, 150);
  }

  return {
    async start() {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices?.getUserMedia || !Ctx) {
        throw new Error('Este navegador no soporta dictado por voz.');
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      source = audioCtx.createMediaStreamSource(stream);
      processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        const frame = event.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(frame));
        if (!silenceMs) return;
        let sum = 0;
        for (let i = 0; i < frame.length; i += 2) sum += frame[i] * frame[i];
        const rms = Math.sqrt(sum / (frame.length / 2));
        if (rms >= speechThreshold) {
          hasSpeech = true;
          lastLoudAt = Date.now();
        }
      };
      // El procesador solo corre si llega al destination: un gain en 0 evita el eco.
      sink = audioCtx.createGain();
      sink.gain.value = 0;
      source.connect(processor);
      processor.connect(sink);
      sink.connect(audioCtx.destination);
      started = true;
      startedAt = Date.now();
      startWatchdog();
    },
    get stopping() {
      return stopping;
    },
    stop: stopRecording,
    done,
  };
}

const ERRORES_DICTADO = {
  network:
    'el dictado del navegador necesita el servicio de voz de Google y no respondió (pasa en Brave o sin internet). Probá el motor «Servidor» en Ajustes → Transcripción.',
  'not-allowed': 'permiso de micrófono denegado.',
  'service-not-allowed': 'el navegador bloqueó el servicio de dictado.',
  aborted: 'dictado cancelado.',
  'audio-capture': 'no encontré micrófono.',
  'no-speech': 'no escuché nada.',
};
const DICTADO_FATAL = new Set(['network', 'not-allowed', 'service-not-allowed', 'audio-capture']);

/**
 * Dictado nativo del navegador (Web Speech API). `start()`/`stop()` controlan el
 * ciclo. Los cortes por silencio (`no-speech`) se reconectan solos para no perder
 * el hilo; los errores fatales (p. ej. `network`) se informan y se cortan.
 */
function createBrowserDictation({ language, onText, onEnd, onError } = {}) {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) throw new Error('Este navegador no soporta dictado nativo (probá Chrome/Edge).');
  const rec = new Ctor();
  rec.lang = language || 'es-AR';
  rec.continuous = true;
  rec.interimResults = true;
  let finalText = '';
  let wanted = false;
  let fatal = false;
  let restarts = 0;

  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    onText?.(finalText, finalText + interim);
  };
  rec.onerror = (event) => {
    const code = event.error || 'unknown';
    if (DICTADO_FATAL.has(code)) {
      fatal = true;
      wanted = false;
      onError?.(new Error(ERRORES_DICTADO[code] || `error de dictado (${code}).`));
    } else if (code !== 'no-speech' && code !== 'aborted') {
      onError?.(new Error(ERRORES_DICTADO[code] || `error de dictado (${code}).`));
    }
  };
  rec.onend = () => {
    // Chrome corta tras una pausa: si seguimos "escuchando", reconectamos.
    if (wanted && !fatal && restarts < 30) {
      restarts += 1;
      setTimeout(() => {
        if (!wanted || fatal) return;
        try {
          rec.start();
        } catch {
          // se reintenta en el proximo onend
        }
      }, 300);
      return;
    }
    wanted = false;
    onEnd?.();
  };

  return {
    start() {
      wanted = true;
      fatal = false;
      restarts = 0;
      rec.start();
    },
    stop() {
      wanted = false;
      try {
        rec.stop();
      } catch {
        // ya estaba detenido
      }
    },
  };
}

let composerRecording = null;
let browserDictation = null;

function startBrowserMic() {
  const base = chatInput.value.trim();
  let dictation;
  try {
    dictation = createBrowserDictation({
      language: transcribeConfig.language,
      onText: (_final, combined) => {
        chatInput.value = [base, combined.trim()].filter(Boolean).join(' ');
        onChatInputChanged();
      },
      onEnd: () => {
        if (browserDictation === dictation) browserDictation = null;
        micVisual(micBtn);
      },
      onError: (error) => toast(`Dictado: ${error.message}`),
    });
  } catch (error) {
    return toast(error.message);
  }
  browserDictation = dictation;
  micVisual(micBtn, { live: true });
  try {
    dictation.start();
  } catch (error) {
    browserDictation = null;
    micVisual(micBtn);
    return toast(`Dictado: ${error.message}`);
  }
}

async function toggleMic() {
  if (!micBtn) return;
  // Con manos libres el micro lo maneja el loop: no dejamos que se pisen.
  if (handsFree.active) return;
  if (browserDictation) {
    browserDictation.stop();
    return;
  }
  if (composerRecording) {
    composerRecording.stop();
    return;
  }
  if (micBtn.disabled) return;
  if (transcribeConfig.mode === 'browser') return startBrowserMic();

  const rec = createRecording();
  micBtn.disabled = true;
  try {
    await rec.start();
  } catch (error) {
    micBtn.disabled = false;
    micVisual(micBtn);
    return toast(`No pude acceder al micrófono: ${error.message}`);
  }
  micBtn.disabled = false;
  composerRecording = rec;

  // El manejo va antes de la cuenta: si cortás durante el 3-2-1, igual transcribe.
  rec.done.then(async (blob) => {
    if (composerRecording === rec) composerRecording = null;
    if (!blob.size) {
      micVisual(micBtn);
      return;
    }
    micVisual(micBtn, { busy: true });
    try {
      const text = await transcribirBlob(blob);
      if (!text) return toast('No se entendió el audio.');
      chatInput.value = chatInput.value.trim() ? `${chatInput.value.trim()} ${text}` : text;
      onChatInputChanged();
      chatInput.focus();
    } catch (error) {
      toast(`No pude transcribir: ${error.message}`);
    } finally {
      micVisual(micBtn);
    }
  });

  await micCountdown(micBtn, () => rec.stopping);
}

micBtn?.addEventListener('click', toggleMic);

/* --- manos libres: conversación por voz ----------------------------------- */

const HANDS_FREE_SILENCE_MS = 1400; // silencio que cierra tu turno
const HANDS_FREE_NOSPEECH_MS = 8000; // si no hablás, vuelve a intentar
const HANDS_FREE_MAX_MS = 45000; // tope duro de una intervención

const handsFreeBtn = $('#hands-free-btn');
const handsFree = { active: false, phase: 'idle', token: 0 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function renderHandsFree() {
  if (handsFreeBtn) {
    handsFreeBtn.classList.toggle('hands-free-active', handsFree.active);
    handsFreeBtn.classList.toggle('listening', handsFree.active && handsFree.phase === 'listening');
    handsFreeBtn.setAttribute('aria-pressed', handsFree.active ? 'true' : 'false');
    handsFreeBtn.title = handsFree.active
      ? 'manos libres: activado (tocá para desactivar)'
      : 'manos libres: conversación por voz';
  }
  if (handsFree.active && handsFree.phase === 'listening') renderFooterActivity('listening');
  else if (handsFree.active && handsFree.phase === 'thinking') renderFooterActivity('thinking');
  else renderFooterActivity(null);
}

function setHandsFreePhase(phase) {
  handsFree.phase = phase;
  renderHandsFree();
}

function setHandsFree(on) {
  const next = Boolean(on);
  if (handsFree.active === next) return;
  handsFree.active = next;
  handsFree.token += 1;
  if (next) {
    // Cortamos un dictado manual en curso para no pisarlo.
    composerRecording?.stop();
    setHandsFreePhase('idle');
    renderHandsFree();
    runHandsFree(handsFree.token).catch(() => {});
  } else {
    // Cortamos lo que esté grabando para no dejar el micro abierto.
    handsFree.recording?.stop();
    handsFree.recording = null;
    browserDictation?.stop();
    setHandsFreePhase('idle');
    renderHandsFree();
  }
}

function toggleHandsFree() {
  setHandsFree(!handsFree.active);
}

handsFreeBtn?.addEventListener('click', toggleHandsFree);

/** Una escucha de manos libres: graba hasta el silencio y devuelve el texto. */
async function handsFreeListen(token) {
  if (transcribeConfig.mode === 'browser') {
    const text = await new Promise((resolve, reject) => {
      let combined = '';
      let dictation;
      const finish = () => {
        if (browserDictation === dictation) browserDictation = null;
        resolve(combined.trim());
      };
      try {
        dictation = createBrowserDictation({
          language: transcribeConfig.language,
          onText: (_final, all) => {
            combined = all;
          },
          onEnd: finish,
          onError: reject,
        });
      } catch (error) {
        reject(error);
        return;
      }
      browserDictation = dictation;
      dictation.start();
      setTimeout(() => {
        if (browserDictation === dictation) dictation.stop();
      }, HANDS_FREE_MAX_MS);
    });
    return token === handsFree.token ? text : '';
  }

  const rec = createRecording({
    silenceMs: HANDS_FREE_SILENCE_MS,
    noSpeechMs: HANDS_FREE_NOSPEECH_MS,
    maxMs: HANDS_FREE_MAX_MS,
  });
  await rec.start();
  if (token !== handsFree.token) {
    rec.stop();
    return '';
  }
  handsFree.recording = rec;
  setHandsFreePhase('listening');
  const blob = await rec.done;
  handsFree.recording = null;
  if (token !== handsFree.token || !blob.size) return '';
  setHandsFreePhase('thinking');
  try {
    return await transcribirBlob(blob);
  } catch (error) {
    toast(`No pude transcribir: ${error.message}`);
    return '';
  }
}

/** Loop conversacional: escuchar → enviar → esperar la voz → repetir. */
async function runHandsFree(token) {
  while (handsFree.active && token === handsFree.token) {
    if (!state.sessionId) {
      toast('Manos libres necesita una sesión abierta.');
      setHandsFree(false);
      return;
    }
    if (state.panes.get(state.sessionId)?.working) {
      await sleep(400);
      continue;
    }

    let text = '';
    try {
      text = await handsFreeListen(token);
    } catch (error) {
      if (token !== handsFree.token) return;
      toast(`Manos libres: ${error.message}`);
      setHandsFree(false);
      return;
    }
    if (!handsFree.active || token !== handsFree.token) return;
    if (!text) continue; // silencio o no se entendió: otra vuelta

    chatInput.value = text;
    onChatInputChanged();
    setHandsFreePhase('thinking');
    await sendMessage();
    if (!handsFree.active || token !== handsFree.token) return;
    // Esperamos a que termine de hablar antes de volver a escuchar (evita el eco).
    await whenAudioIdle();
    await sleep(250);
  }
}

/* --- image attachments ---------------------------------------------------- */

const attachInput = $('#image-input');
const attachPreview = $('#attach-preview');

function renderAttachments() {
  clear(attachPreview);
  attachPreview.hidden = !state.attachments.length;
  state.attachments.forEach((url, index) => {
    const thumb = el('div', 'attach-thumb');
    const img = el('img');
    img.src = url;
    img.alt = `adjunto ${index + 1}`;
    const remove = button('', () => {
      state.attachments.splice(index, 1);
      renderAttachments();
    }, 'attach-remove');
    remove.appendChild(icon('x', 12));
    thumb.append(img, remove);
    attachPreview.appendChild(thumb);
  });
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

async function fileToDataUrl(file) {
  if (file.type === 'image/gif' || file.size <= 256 * 1024) return readAsDataUrl(file);
  const url = await readAsDataUrl(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(url);
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.src = url;
  });
}

async function addImageFiles(files) {
  for (const file of files) {
    if (!file?.type?.startsWith('image/')) continue;
    try {
      state.attachments.push(await fileToDataUrl(file));
    } catch {
      // skip unreadable files
    }
  }
  renderAttachments();
}

$('#attach-image').addEventListener('click', () => attachInput.click());
attachInput.addEventListener('change', () => {
  addImageFiles([...attachInput.files]);
  attachInput.value = '';
});
chatInput.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  event.preventDefault();
  addImageFiles(files);
});
chatForm.addEventListener('dragover', (event) => {
  event.preventDefault();
  chatForm.classList.add('dragging');
});
chatForm.addEventListener('dragleave', () => chatForm.classList.remove('dragging'));
chatForm.addEventListener('drop', (event) => {
  const files = [...(event.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  event.preventDefault();
  chatForm.classList.remove('dragging');
  addImageFiles(files);
});

/* --- slash commands ------------------------------------------------------- */

const COMMANDS = [
  ['/new', 'nueva sesión (elegís carpeta)'],
  ['/init', 'analizar el proyecto y crear/actualizar AGENTS.md'],
  ['/goal <texto>', 'fijar el objetivo de la sesión'],
  ['/resumen', 'resumir la conversación (sin borrarla)'],
  ['/audioresumen', 'el resumen como audio'],
  ['/compact', 'resumir la conversación y liberar contexto'],
  ['/clear', 'borrar los mensajes de esta sesión'],
  ['/cwd', 'mostrar la carpeta de trabajo'],
  ['/port <puerto>', 'ver si un puerto está activo (y qué PID lo usa)'],
  ['/portkill <puerto>', 'matar el proceso que escucha en un puerto'],
  ['/help', 'mostrar esta ayuda'],
];

function notify(markdown, kind = 'notice') {
  const message = addMessage('assistant', '');
  // `kind` puede traer varias clases ("notice err"): classList.add no acepta
  // espacios, asi que se agregan una por una.
  for (const cls of String(kind).split(/\s+/).filter(Boolean)) message.textEl.classList.add(cls);
  message.textEl.innerHTML = renderMarkdown(markdown);
  scrollMessages();
  return message;
}

/**
 * Aviso flotante para eventos de fondo (un permiso en otra pestana, un run que
 * arranco desde el celular).
 *
 * NO usar `notify` para esto: esa escribe un mensaje en la conversacion del pane
 * activo, asi que un permiso caido en otra pestana terminaba-chatrandeando en
 * el chat que estabas leyendo.
 */
function toast(text) {
  const host = $('#toasts');
  if (!host) return;
  const item = el('div', 'toast', text);
  host.appendChild(item);
  const timer = setTimeout(() => item.remove(), 6000);
  item.addEventListener('click', () => {
    clearTimeout(timer);
    item.remove();
  });
}

function needSession() {
  notify('Abrí o creá una sesión primero (`/new`).', 'notice err');
  return { handled: true };
}

async function runCommand(name, arg) {
  switch (name) {
    case 'help':
    case 'ayuda':
      notify(`### Comandos\n${COMMANDS.map(([cmd, desc]) => `- \`${cmd}\` — ${desc}`).join('\n')}`);
      return { handled: true };
    case 'new':
    case 'nueva': {
      const cwd = state.sessionId ? state.cwd : '';
      if (cwd) {
        const created = await createSessionIn(cwd);
        if (created?.error) notify(`No se pudo crear la sesión: ${created.error}`, 'notice err');
      } else {
        openFolderPicker();
      }
      return { handled: true };
    }
    case 'init':
      return { handled: false, input: INIT_PROMPT };
    case 'cwd': {
      const cwd = $('#rail-cwd').textContent;
      notify(`Carpeta de trabajo: \`${cwd}\``);
      return { handled: true };
    }
    case 'portkill':
    case 'kill': {
      const port = Number(arg);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        notify('Uso: `/portkill <puerto>`, por ejemplo `/portkill 3000`.', 'notice err');
        return { handled: true };
      }
      const out = await api('/api/ports/kill', { method: 'POST', body: { port } }).catch((error) => ({
        error: error.message,
      }));
      if (out.error) notify(`No se pudo matar el puerto ${port}: ${out.error}`, 'notice err');
      else if (!out.pids.length) notify(`No hay ningún proceso escuchando en el puerto ${port}.`);
      else if (out.killed.length) notify(`Puerto ${port}: maté el PID ${out.killed.join(', ')}.`);
      else notify(`Puerto ${port}: no se pudo matar (PID ${out.errors.join(', ')}).`, 'notice err');
      return { handled: true };
    }
    case 'port': {
      const port = Number(arg);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        notify('Uso: `/port <puerto>`, por ejemplo `/port 3000`.', 'notice err');
        return { handled: true };
      }
      const out = await api(`/api/ports/${port}`).catch((error) => ({ error: error.message }));
      if (out.error) notify(`No se pudo consultar el puerto ${port}: ${out.error}`, 'notice err');
      else if (out.listening) notify(`Puerto ${port}: **activo** (PID ${out.pids.join(', ')}).`);
      else notify(`Puerto ${port}: nada escuchando.`);
      return { handled: true };
    }
    case 'clear':
    case 'limpiar': {
      if (!state.sessionId) return needSession();
      await api(`/api/sessions/${state.sessionId}/messages`, { method: 'DELETE' }).catch(() => null);
      clear(activePane);
      activePane.appendChild(el('div', 'empty', 'Sesión vacía.'));
      return { handled: true };
    }
    case 'goal': {
      if (!state.sessionId) return needSession();
      if (!arg) {
        const data = await api(`/api/sessions/${state.sessionId}`).catch(() => null);
        notify(data?.session?.goal ? `Objetivo actual: **${data.session.goal}**` : 'No hay objetivo fijado.');
        return { handled: true };
      }
      await api(`/api/sessions/${state.sessionId}`, { method: 'PUT', body: { goal: arg } }).catch(() => null);
      notify(`Objetivo de la sesión: **${arg}**`);
      return { handled: true };
    }
    case 'resumen':
    case 'resume': {
      if (!state.sessionId) return needSession();
      notify('Resumiendo la conversación…');
      const out = await api(`/api/sessions/${state.sessionId}/summary`, { method: 'POST' }).catch((error) => ({
        error: error.message,
      }));
      if (out.error) notify(`No se pudo resumir: ${out.error}`, 'notice err');
      else notify(`**Resumen**\n\n${out.summary}`);
      return { handled: true };
    }
    case 'audioresumen':
    case 'audio-resumen': {
      if (!state.sessionId) return needSession();
      notify('Preparando el resumen…');
      const out = await api(`/api/sessions/${state.sessionId}/summary`, { method: 'POST' }).catch((error) => ({
        error: error.message,
      }));
      if (out.error) {
        notify(`No se pudo resumir: ${out.error}`, 'notice err');
        return { handled: true };
      }
      notify(`**Resumen**\n\n${out.summary}`);
      reproducirVoz(out.summary, { label: 'resumen' }).catch((error) => notify(`No se pudo reproducir el audio: ${error.message}`, 'notice err'));
      return { handled: true };
    }
    case 'compact': {
      if (!state.sessionId) return needSession();
      // Animación en el pane: el corte queda a la vista con un loader mientras
      // el modelo resume (puede tardar), y se completa con el resumen.
      const card = addCompactCard(activePane, { running: true });
      scrollMessages();
      const out = await api(`/api/sessions/${state.sessionId}/compact`, { method: 'POST' }).catch((error) => ({
        error: error.message,
      }));
      if (out.error) {
        card?.remove();
        notify(`No se pudo compactar: ${out.error}`, 'notice err');
        return { handled: true };
      }
      // No borramos el pane: el historial queda a la vista y marcamos el corte
      // con la línea + el resumen que ahora ve el modelo.
      finishCompactCard(card, out.summary);
      scrollMessages();
      refreshSessions();
      return { handled: true };
    }
    default:
      notify(`Comando desconocido: \`/${name}\`. Probá \`/help\`.`, 'notice err');
      return { handled: true };
  }
}

/* --- menú de comandos "/" ------------------------------------------------- */

const slashMenuEl = $('#slash-menu');
let slashMatches = [];
let slashIndex = 0;

function slashCommandEntries() {
  return COMMANDS.map(([cmd, desc]) => {
    const name = cmd.split(' ')[0];
    const takesArgs = cmd.includes(' ');
    return { name, desc, insert: takesArgs ? `${name} ` : name, takesArgs };
  });
}

function hideSlashMenu() {
  if (!slashMenuEl) return;
  slashMenuEl.hidden = true;
  slashMenuEl.replaceChildren();
  slashMatches = [];
  slashIndex = 0;
}

function renderSlashMenu() {
  if (!slashMenuEl) return;
  slashMenuEl.replaceChildren();
  slashMatches.forEach((entry, index) => {
    const item = el('button', `slash-item${index === slashIndex ? ' active' : ''}`);
    item.type = 'button';
    item.append(el('span', 'slash-cmd', entry.name), el('span', 'slash-desc', entry.desc));
    // mousedown (no click) para no perder el foco del textarea antes de elegir.
    item.addEventListener('mousedown', (event) => {
      event.preventDefault();
      chooseSlash(index);
    });
    slashMenuEl.appendChild(item);
  });
  slashMenuEl.hidden = false;
}

function updateSlashMenu() {
  if (!slashMenuEl) return;
  const value = chatInput.value;
  if (!value.startsWith('/') || /\s/.test(value)) return hideSlashMenu();
  const query = value.slice(1).toLowerCase();
  slashMatches = slashCommandEntries().filter(
    (entry) =>
      entry.name.slice(1).toLowerCase().startsWith(query) || entry.desc.toLowerCase().includes(query)
  );
  if (!slashMatches.length) return hideSlashMenu();
  if (slashIndex >= slashMatches.length) slashIndex = 0;
  renderSlashMenu();
}

function chooseSlash(index) {
  const entry = slashMatches[index];
  if (!entry) return;
  chatInput.value = entry.insert;
  chatInput.focus();
  hideSlashMenu();
  if (!entry.takesArgs) sendMessage();
}

function handleSlashKey(event) {
  if (!slashMenuEl || slashMenuEl.hidden || !slashMatches.length) return false;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    slashIndex = (slashIndex + 1) % slashMatches.length;
    renderSlashMenu();
    return true;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    slashIndex = (slashIndex - 1 + slashMatches.length) % slashMatches.length;
    renderSlashMenu();
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    hideSlashMenu();
    return true;
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    chooseSlash(slashIndex);
    return true;
  }
  return false;
}

function onChatInputChanged() {
  slashIndex = 0;
  updateSlashMenu();
  syncInterruptBtn();
}

chatInput.addEventListener('blur', () => setTimeout(hideSlashMenu, 120));

/* --- folder picker -------------------------------------------------------- */

const folderModal = $('#folder-modal');
const folderList = $('#folder-list');
const folderCrumbs = $('#folder-crumbs');
const folderStatusEl = $('#folder-status');
const folderGoto = $('#folder-goto');
const folderCreate = $('#folder-create');
const folderNewName = $('#folder-new-name');
const folderUseBtn = $('#folder-use');
let folderListPath = null;
let folderParent = null;
let folderDirs = [];

let folderPickerMode = 'session';
// La carpeta predeterminada vive en el server (la usan la consola y Telegram),
// no en localStorage; acá se cachea para poder leerla sin await.
let defaultCwdCache = '';

function readDefaultCwd() {
  return defaultCwdCache || '';
}

function writeDefaultCwd(value) {
  defaultCwdCache = value || '';
  api('/api/settings', { method: 'PUT', body: { defaultCwd: defaultCwdCache } }).catch(() => {});
}

function syncDefaultCwd() {
  const input = $('#default-cwd');
  if (input) input.value = readDefaultCwd();
}

const FOLDER_PATH = 'M3.5 6.3A1.3 1.3 0 0 1 4.8 5h3.1l1.5 1.7h7.8a1.3 1.3 0 0 1 1.3 1.3v7.7a1.3 1.3 0 0 1-1.3 1.3H4.8a1.3 1.3 0 0 1-1.3-1.3z';

function folderIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 22 22');
  svg.setAttribute('class', 'folder-ico');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', FOLDER_PATH);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.4');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function setSummaryText(node, text, cls = '') {
  node.className = `summary ${cls}`.trim();
  node.textContent = text;
}

/** Variante para una linea de estado propia (explorer/preview/git). */
function setStatusText(node, text, isError = false) {
  node.textContent = text;
  node.classList.toggle('err', isError);
}

function setFolderStatus(text, cls = '') {
  setSummaryText(folderStatusEl, text, cls);
}

function closeFolderPicker() {
  if (folderModal.open) folderModal.close();
}

function openFolderPicker(mode = 'session') {
  folderPickerMode = mode === 'default' ? 'default' : 'session';
  folderGoto.value = '';
  setFolderStatus('');
  folderModal.showModal();
  const def = readDefaultCwd();
  if (!def) return loadFolders(state.home || '');
  api(`/api/folders?path=${encodeURIComponent(def)}`)
    .then(() => loadFolders(def))
    .catch(() => {
      writeDefaultCwd('');
      syncDefaultCwd();
      loadFolders(state.home || '');
    });
}

function renderCrumbs(pathStr) {
  clear(folderCrumbs);
  if (!pathStr) {
    folderCrumbs.appendChild(el('span', 'crumb current', 'unidades'));
    return;
  }
  const win = pathStr.includes('\\');
  const parts = pathStr.split(/[\\/]+/).filter(Boolean);
  const segments = parts.map((part, index) =>
    win
      ? { label: part, path: index === 0 ? `${part}\\` : parts.slice(0, index + 1).join('\\') }
      : { label: part, path: `/${parts.slice(0, index + 1).join('/')}` }
  );
  segments.forEach((segment, index) => {
    if (index) folderCrumbs.appendChild(el('span', 'crumb-sep', '/'));
    const last = index === segments.length - 1;
    const node = el('span', `crumb${last ? ' current' : ''}`, segment.label);
    if (!last) node.addEventListener('click', () => loadFolders(segment.path));
    folderCrumbs.appendChild(node);
  });
}

function renderFolderList(dirs) {
  clear(folderList);
  if (!dirs.length) {
    folderList.appendChild(
      el('li', 'folders-empty', folderListPath ? 'sin subcarpetas (podés usar esta carpeta igual)' : 'sin unidades')
    );
    return;
  }
  for (const dir of dirs) {
    const li = el('li', 'folder-item');
    li.title = dir.path;
    li.tabIndex = 0;
    li.append(folderIcon(), el('span', 'folder-name', dir.name), el('span', 'folder-enter', '↵'));
    const enter = () => loadFolders(dir.path);
    li.addEventListener('click', enter);
    li.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        enter();
      }
    });
    folderList.appendChild(li);
  }
}

async function loadFolders(target = '') {
  folderGoto.value = '';
  closeCreateFolder();
  setFolderStatus('cargando…');
  const data = await api(`/api/folders?path=${encodeURIComponent(target)}`).catch((error) => {
    setFolderStatus(error.message, 'err');
    return null;
  });
  if (!data) return;
  folderListPath = data.path;
  folderParent = data.parent;
  folderDirs = [...data.dirs].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  renderCrumbs(data.path);
  $('#folder-up').disabled = !data.path;
  $('#folder-new').disabled = !data.path;
  folderUseBtn.disabled = !data.path;
  if (folderPickerMode === 'default') {
    folderUseBtn.textContent = data.path ? `predeterminada: «${basename(data.path)}»` : 'usar como predeterminada';
  } else {
    folderUseBtn.textContent = data.path ? `usar «${basename(data.path)}»` : 'usar esta carpeta';
  }
  renderFolderList(folderDirs);
  const count = data.path ? `${folderDirs.length} subcarpetas` : `${folderDirs.length} unidades`;
  setFolderStatus(data.path ? `${count} · clic para entrar` : 'elegí una unidad');
}

async function createSessionIn(cwd, { title = 'Nueva sesión' } = {}) {
  const current = state.panes.get(state.sessionId);
  const created = await api('/api/sessions', {
    method: 'POST',
    body: {
      title,
      cwd,
      provider: current?.provider || providerSelect.value || undefined,
      model: current?.model || modelSelect.value || undefined,
      mode: current?.mode || modeSelect.value || undefined,
    },
  }).catch((error) => ({
    error: error.message,
  }));
  if (created?.error) return created;
  registerSession(created.session, []);
  activateSession(created.session.id);
  const pending = state.pendingInput;
  if (pending !== null && pending !== undefined) {
    state.pendingInput = null;
    chatInput.value = pending;
    sendMessage();
  }
  return created;
}

async function useFolder() {
  const cwd = folderListPath;
  if (!cwd) return setFolderStatus('Entrá a una carpeta primero (clic para navegar).', 'err');
  if (folderPickerMode === 'default') {
    writeDefaultCwd(cwd);
    syncDefaultCwd();
    closeFolderPicker();
    return;
  }
  const created = await createSessionIn(cwd);
  if (created?.error) return setFolderStatus(created.error, 'err');
  closeFolderPicker();
}

function filterFolders() {
  const query = folderGoto.value.trim().toLowerCase();
  if (!query) return renderFolderList(folderDirs);
  renderFolderList(folderDirs.filter((dir) => dir.name.toLowerCase().includes(query)));
}

function gotoFolder() {
  const value = folderGoto.value.trim();
  if (!value) return;
  if (/[\\/]/.test(value) || /^[a-z]:$/i.test(value)) return loadFolders(value);
  const matches = folderDirs.filter((dir) => dir.name.toLowerCase().includes(value.toLowerCase()));
  if (matches.length === 1) loadFolders(matches[0].path);
  else if (!matches.length) setFolderStatus('sin coincidencias', 'err');
  else setFolderStatus(`${matches.length} coincidencias`, '');
}

function openCreateFolder() {
  if (!folderListPath) return;
  folderCreate.hidden = false;
  folderNewName.value = '';
  folderNewName.focus();
}

function closeCreateFolder() {
  folderCreate.hidden = true;
  folderNewName.value = '';
}

async function createFolder() {
  const name = folderNewName.value.trim();
  if (!name || !folderListPath) return;
  const created = await api('/api/folders', {
    method: 'POST',
    body: { parent: folderListPath, name },
  }).catch((error) => {
    setFolderStatus(error.message, 'err');
    return null;
  });
  if (!created) return;
  await loadFolders(created.path);
  setFolderStatus(`carpeta «${name}» creada · usala para el nuevo proyecto`, 'ok');
}

$('#folder-new').addEventListener('click', openCreateFolder);
$('#folder-new-cancel').addEventListener('click', closeCreateFolder);
$('#folder-new-create').addEventListener('click', createFolder);
folderNewName.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    createFolder();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeCreateFolder();
  }
});
$('#folder-roots').addEventListener('click', () => loadFolders(''));
$('#folder-home').addEventListener('click', () => loadFolders(state.home || ''));
$('#folder-close').addEventListener('click', closeFolderPicker);
$('#folder-cancel').addEventListener('click', () => {
  state.pendingInput = null;
  closeFolderPicker();
});
$('#folder-up').addEventListener('click', () => loadFolders(folderParent ?? ''));
$('#folder-use').addEventListener('click', useFolder);
$('#folder-go').addEventListener('click', gotoFolder);
folderGoto.addEventListener('input', filterFolders);
folderGoto.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    gotoFolder();
  }
});
folderList.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const items = [...folderList.querySelectorAll('.folder-item')];
  if (!items.length) return;
  event.preventDefault();
  const current = items.indexOf(document.activeElement);
  const next = event.key === 'ArrowDown' ? Math.min(items.length - 1, current + 1) : Math.max(0, current - 1);
  items[current === -1 ? 0 : next].focus();
});
folderModal.addEventListener('click', (event) => {
  if (event.target === folderModal) {
    state.pendingInput = null;
    closeFolderPicker();
  }
});

/* --- providers ----------------------------------------------------------- */

const providerListEl = $('#provider-list');
const providerForm = $('#provider-form');
const providerModal = $('#provider-modal');

async function refreshProviders() {
  const data = await api('/api/providers').catch(() => null);
  if (!data) return;
  state.providers = data.providers;
  state.active = data.active;
  syncTopbar();
  renderProviderList();
  const record = state.panes.get(state.sessionId);
  if (record) await applySessionAgent(record);
}

function isConfigured(p) {
  return Boolean(p.hasKey) || !p.requiresKey;
}

function syncTopbar() {
  clear(providerSelect);
  const configured = state.providers.filter(isConfigured);
  for (const p of configured) {
    const option = document.createElement('option');
    option.value = p.id;
    option.textContent = p.label && p.label !== p.id ? `${p.label} (${p.id})` : p.id;
    providerSelect.appendChild(option);
  }
  const record = state.panes.get(state.sessionId);
  const active = record?.provider || state.active.provider;
  if (active && !configured.some((p) => p.id === active)) {
    const current = state.providers.find((p) => p.id === active);
    const option = document.createElement('option');
    option.value = active;
    option.textContent = `${current?.label ?? active} (sin configurar)`;
    providerSelect.appendChild(option);
  }
  if (!providerSelect.options.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'sin proveedores configurados';
    providerSelect.appendChild(option);
    providerSelect.disabled = true;
  } else {
    providerSelect.disabled = false;
    if (active) providerSelect.value = active;
  }
  updateStatus();
}

function renderProviderList() {
  clear(providerListEl);
  for (const p of state.providers) {
    const li = el('li', p.id === state.active.provider ? 'active' : '');
    li.appendChild(el('span', `pdot${p.hasKey || !p.requiresKey ? ' on' : ''}`));
    const main = el('div', 'grow');
    const title = el('div');
    title.append(el('span', 'pid', p.id), document.createTextNode(' '), el('span', 'pmeta', p.label));
    main.append(
      title,
      el(
        'div',
        'pmeta',
        `${p.baseUrl || p.defaultBaseUrl || 'sin base URL'} · ${p.models.length} modelos · ${p.apiKeyHint || (p.requiresKey ? 'sin key' : 'sin key requerida')}`
      )
    );
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button('usar', (event) => { event.stopPropagation(); useProvider(p.id); }));
    actions.appendChild(button('editar', (event) => { event.stopPropagation(); openProviderForm(p); }));
    if (p.stored) actions.appendChild(button('borrar', (event) => { event.stopPropagation(); removeProvider(p.id); }, 'btn danger'));
    li.appendChild(actions);
    li.addEventListener('click', () => openProviderForm(p));
    providerListEl.appendChild(li);
  }
}

async function useProvider(id) {
  providerSelect.value = id;
  await loadModels({ save: false });
  await persistAgent({ provider: id, model: modelSelect.value || undefined });
  await refreshProviders();
}

function openProviderForm(provider = null) {
  $('#provider-title').textContent = provider ? `editar ${provider.id}` : 'nuevo proveedor';
  $('#pf-id').value = provider?.id ?? '';
  $('#pf-id').readOnly = Boolean(provider);
  $('#pf-label').value = provider?.label ?? '';
  $('#pf-baseurl').value = provider?.baseUrl ?? '';
  $('#pf-key').value = '';
  $('#pf-key').placeholder = provider?.apiKeyHint ? `guardada (${provider.apiKeyHint})` : 'dejar vacío para no cambiar';
  $('#pf-models').value = (provider?.models ?? []).join(', ');
  setProviderStatus('');
  providerModal.showModal();
  if (!provider) $('#pf-id').focus();
}

function closeProviderForm() {
  if (providerModal.open) providerModal.close();
}

function setProviderStatus(text, cls = '') {
  setSummaryText($('#pf-status'), text, cls);
}

async function submitProvider(event) {
  event.preventDefault();
  const id = $('#pf-id').value.trim();
  if (!id) return setProviderStatus('Falta el id.', 'err');
  const body = {
    label: $('#pf-label').value.trim() || id,
    baseUrl: $('#pf-baseurl').value.trim(),
    models: $('#pf-models').value.split(',').map((s) => s.trim()).filter(Boolean),
  };
  const key = $('#pf-key').value;
  if (key) body.apiKey = key;
  try {
    await api(`/api/providers/${encodeURIComponent(id)}`, { method: 'PUT', body });
    closeProviderForm();
    await refreshProviders();
    await loadModels();
  } catch (error) {
    setProviderStatus(error.message, 'err');
  }
}

async function removeProvider(id) {
  await deleteEntity(`/api/providers/${encodeURIComponent(id)}`, {
    confirmText: `¿Borrar la configuración de "${id}"?`,
    after: loadModels,
    refresh: refreshProviders,
  });
}

async function testProvider() {
  const id = $('#pf-id').value.trim();
  if (!id) return setProviderStatus('Guardá primero el proveedor para probarlo.', 'err');
  setProviderStatus('probando…');
  const out = await api(`/api/providers/${encodeURIComponent(id)}/test`, { method: 'POST' }).catch((error) => ({
    ok: false,
    error: error.message,
  }));
  if (!out.ok) return setProviderStatus(`error: ${out.error}`, 'err');

  const ids = (out.models ?? []).map((m) => m.id ?? m).filter(Boolean);
  let note = '';
  if (out.source === 'api' && ids.length) {
    $('#pf-models').value = ids.join(', ');
    note = ' · modelos autocompletados';
  }
  if (id === state.active.provider) await loadModels();
  setProviderStatus(`ok · ${out.count} modelos (${out.source})${note}`, 'ok');
}

$('#provider-new').addEventListener('click', () => openProviderForm());
$('#pf-cancel').addEventListener('click', closeProviderForm);
$('#pf-close').addEventListener('click', closeProviderForm);
$('#pf-test').addEventListener('click', testProvider);
providerForm.addEventListener('submit', submitProvider);
providerModal.addEventListener('click', (event) => {
  if (event.target === providerModal) closeProviderForm();
});

/* --- ajustes: MCP + Skills ----------------------------------------------- */

const mcpListEl = $('#mcp-list');
const mcpSearchResultsEl = $('#mcp-search-results');
const mcpCatalogEl = $('#mcp-catalog');
const mcpModal = $('#mcp-modal');
const mcpForm = $('#mcp-form');
const mcpModeEl = $('#mcp-mode');
const mcpCountEl = $('#mcp-count');
const mcpPinnedEl = $('#mcp-pinned');
const skillListEl = $('#skill-list');
const skillSearchResultsEl = $('#skill-search-results');
const skillCatalogEl = $('#skill-catalog');
const skillModal = $('#skill-modal');
const skillForm = $('#skill-form');
const memoryListEl = $('#memory-list');
const memoryIndexEl = $('#memory-index');
const memoryModal = $('#memory-modal');
const memoryForm = $('#memory-form');
const scheduleListEl = $('#schedule-list');
const scheduleModal = $('#schedule-modal');
const scheduleForm = $('#schedule-form');
const tgTokenEl = $('#tg-token');
const tgChatsEl = $('#tg-chats');
const tgTranscribeEl = $('#tg-transcribe');
const tgTranscribeProviderEl = $('#tg-transcribe-provider');
const tgNotifyEl = $('#tg-notify');
const tgNotifyDoneEl = $('#tg-notify-done');
const tgNotifyErrorEl = $('#tg-notify-error');
const tgNotifyPermissionEl = $('#tg-notify-permission');
const tgNotifyAgentEl = $('#tg-notify-agent');
const tgStatusEl = $('#tg-status');
const vozEnabledEl = $('#voz-enabled');
const vozVoiceEl = $('#voz-voice');
const vozRateEl = $('#voz-rate');
const vozRateValEl = $('#voz-rate-val');
const vozPitchEl = $('#voz-pitch');
const vozPitchValEl = $('#voz-pitch-val');
const vozAnnStartEl = $('#voz-ann-start');
const vozAnnToolsEl = $('#voz-ann-tools');
const vozAnnEndEl = $('#voz-ann-end');
const vozAnnAdviceEl = $('#voz-ann-advice');
const vozAnnSummaryEl = $('#voz-ann-summary');
const vozAnnAnswerEl = $('#voz-ann-answer');
const vozFfmpegEl = $('#voz-ffmpeg');
const asesorEnabledEl = $('#asesor-enabled');
const asesorCodeEl = $('#asesor-code');
const asesorExplainEl = $('#asesor-explain');
const asesorAdviceEl = $('#asesor-advice');
const asesorSummaryEl = $('#asesor-summary');
const asesorWordsEl = $('#asesor-words');
const asesorNotesEl = $('#asesor-notes');
const asesorProviderEl = $('#asesor-provider');
const asesorModelEl = $('#asesor-model');
const trProviderEl = $('#tr-provider');
const trModelEl = $('#tr-model');

/* --- ajustes: pestañas internas + límites del agente --------------------- */

const ajustesTabs = document.querySelectorAll('.ajustes-tab');

function activateAjustesPanel(name) {
  ajustesTabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.panel === name));
  document
    .querySelectorAll('.ajustes-panel')
    .forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === name));
  if (name === 'agente') moveAgentControls(agentControlsSlot);
}

ajustesTabs.forEach((tab) =>
  tab.addEventListener('click', () => activateAjustesPanel(tab.dataset.panel))
);

const limitsRoundsEl = $('#limits-rounds');
const limitsTokensEl = $('#limits-tokens');
const limitsDurationEl = $('#limits-duration');

async function refreshLimits() {
  const data = await api('/api/settings').catch(() => null);
  const settings = data?.settings;
  if (!settings) return;
  if (limitsRoundsEl) limitsRoundsEl.value = settings.maxRounds ?? 0;
  if (limitsTokensEl) limitsTokensEl.value = settings.maxTokens ?? 0;
  if (limitsDurationEl) limitsDurationEl.value = Math.round((settings.maxDurationMs ?? 0) / 1000);
}

$('#limits-save')?.addEventListener('click', async () => {
  const body = {
    maxRounds: Math.max(0, Number(limitsRoundsEl?.value) || 0),
    maxTokens: Math.max(0, Number(limitsTokensEl?.value) || 0),
    maxDurationMs: Math.max(0, Math.round((Number(limitsDurationEl?.value) || 0) * 1000)),
  };
  try {
    await api('/api/settings', { method: 'PUT', body });
    refreshLimits();
    setStatus('#limits-msg', 'guardado', 'ok');
  } catch (error) {
    setStatus('#limits-msg', error.message, 'err');
  }
});

function setStatus(node, text, cls = '') {
  const elNode = $(node);
  if (!elNode) return;
  setSummaryText(elNode, text, cls);
}

async function refreshMcp({ connect = false } = {}) {
  const data = await api(`/api/mcp${connect ? '?connect=1' : ''}`).catch(() => null);
  if (!data) return;
  if (mcpModeEl && data.mode) mcpModeEl.value = data.mode;
  if (mcpPinnedEl && Array.isArray(data.pinned) && document.activeElement !== mcpPinnedEl) {
    mcpPinnedEl.value = data.pinned.join(', ');
  }
  if (mcpCountEl) {
    mcpCountEl.textContent =
      data.toolCount == null
        ? ''
        : `${data.toolCount} herramientas · ${data.lazy ? 'diferidas (mcp_call)' : 'completas en contexto'}`;
  }
  clear(mcpListEl);
  if (!data.servers.length) {
    mcpListEl.appendChild(el('li', 'muted', 'sin servidores MCP'));
    return;
  }
  for (const s of data.servers) {
    const li = el('li', s.enabled ? 'active' : '');
    li.appendChild(el('span', `pdot${s.ok !== false ? ' on' : ''}`));
    const main = el('div', 'grow');
    const title = el('div');
    title.append(el('span', 'pid', s.id), document.createTextNode(' '), el('span', 'pmeta', s.name || ''));
    const detail = s.transport === 'http' ? s.url || '' : `${s.command || ''} ${(s.args || []).join(' ')}`.trim();
    const parts = [s.transport, detail || '(sin destino)', s.source === 'config' ? 'tamnora.json' : 'guardado'];
    if (connect) {
      if (s.ok === false) parts.push(`error: ${s.error}`);
      else parts.push(`${(s.tools || []).length} tools`);
    }
    main.append(title, el('div', 'pmeta', parts.join(' · ')));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button(s.enabled ? 'deshabilitar' : 'habilitar', (event) => { event.stopPropagation(); toggleMcp(s); }));
    actions.appendChild(button('editar', (event) => { event.stopPropagation(); openMcpForm(s); }));
    if (s.source !== 'config') actions.appendChild(button('borrar', (event) => { event.stopPropagation(); removeMcp(s.id); }, 'btn danger'));
    li.appendChild(actions);
    li.addEventListener('click', () => openMcpForm(s));
    mcpListEl.appendChild(li);
  }
}

function syncMcpFormFields() {
  const http = $('#mf-transport').value === 'http';
  $('#mf-command-field').hidden = http;
  $('#mf-args-field').hidden = http;
  $('#mf-env-field').hidden = http;
  $('#mf-inherit-field').hidden = http;
  $('#mf-url-field').hidden = !http;
}

function openMcpForm(server = null) {
  $('#mcp-title').textContent = server ? `editar ${server.id}` : 'nuevo servidor MCP';
  $('#mf-id').value = server?.id ?? '';
  $('#mf-id').readOnly = Boolean(server);
  $('#mf-name').value = server?.name ?? '';
  $('#mf-transport').value = server?.transport === 'http' ? 'http' : 'stdio';
  $('#mf-command').value = server?.command ?? '';
  $('#mf-args').value = (server?.args ?? []).join(' ');
  $('#mf-url').value = server?.url ?? '';
  $('#mf-env').value = Object.entries(server?.env ?? {})
    .map(([key, value]) => `${key}=${value ?? ''}`)
    .join('\n');
  $('#mf-inherit-env').checked = server?.inheritEnv === true;
  $('#mf-enabled').checked = server ? server.enabled !== false : true;
  syncMcpFormFields();
  setStatus('#mf-status', '');
  mcpModal.showModal();
  if (!server) $('#mf-id').focus();
}

function closeMcpForm() {
  if (mcpModal.open) mcpModal.close();
}

async function toggleMcp(server) {
  await toggleEntity(`/api/mcp/servers/${encodeURIComponent(server.id)}`, {
    body: {
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      url: server.url,
      env: server.env,
      enabled: !server.enabled,
    },
    errorLabel: 'actualizar MCP',
    refresh: refreshMcp,
  });
}

async function removeMcp(id) {
  await deleteEntity(`/api/mcp/servers/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar el servidor MCP "${id}"?`,
    refresh: refreshMcp,
  });
}

function parseEnv(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1);
  }
  return out;
}

async function submitMcp(event) {
  event.preventDefault();
  const id = $('#mf-id').value.trim();
  if (!id) return setStatus('#mf-status', 'Falta el id.', 'err');
  const body = {
    name: $('#mf-name').value.trim() || id,
    transport: $('#mf-transport').value,
    command: $('#mf-command').value.trim(),
    args: $('#mf-args').value.trim(),
    url: $('#mf-url').value.trim(),
    env: parseEnv($('#mf-env').value),
    inheritEnv: $('#mf-inherit-env').checked,
    enabled: $('#mf-enabled').checked,
  };
  try {
    await api(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: 'PUT', body });
  } catch (error) {
    return setStatus('#mf-status', error.message, 'err');
  }
  closeMcpForm();
  refreshMcp();
}

async function refreshSkills() {
  const data = await api('/api/skills').catch(() => null);
  if (!data) return;
  clear(skillListEl);
  if (!data.skills.length) {
    skillListEl.appendChild(el('li', 'muted', 'sin skills todavía'));
    return;
  }
  for (const s of data.skills) {
    const li = el('li', s.enabled ? 'active' : '');
    li.appendChild(el('span', `pdot${s.enabled ? ' on' : ''}`));
    const main = el('div', 'grow');
    main.append(
      el('div', '', s.name || s.id),
      el('div', 'pmeta', s.description || s.when || '(sin descripción)')
    );
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button(s.enabled ? 'deshabilitar' : 'habilitar', (event) => { event.stopPropagation(); toggleSkill(s.id); }));
    actions.appendChild(button('editar', (event) => { event.stopPropagation(); openSkillForm(s.id); }));
    if (s.removable) actions.appendChild(button('borrar', (event) => { event.stopPropagation(); removeSkill(s.id); }, 'btn danger'));
    li.appendChild(actions);
    li.addEventListener('click', () => openSkillForm(s.id));
    skillListEl.appendChild(li);
  }
}

async function openSkillForm(id = null) {
  $('#skill-title').textContent = id ? `editar ${id}` : 'nueva skill';
  $('#sf-id').value = id ?? '';
  $('#sf-id').readOnly = Boolean(id);
  $('#sf-name').value = '';
  $('#sf-description').value = '';
  $('#sf-when').value = '';
  $('#sf-body').value = '';
  setStatus('#sf-status', '');
  if (id) {
    const data = await api(`/api/skills/${encodeURIComponent(id)}`).catch(() => null);
    if (data?.skill) {
      $('#sf-name').value = data.skill.name ?? '';
      $('#sf-description').value = data.skill.description ?? '';
      $('#sf-when').value = data.skill.when ?? '';
      $('#sf-body').value = data.skill.body ?? '';
    }
  }
  skillModal.showModal();
  if (!id) $('#sf-id').focus();
}

function closeSkillForm() {
  if (skillModal.open) skillModal.close();
}

async function toggleSkill(id) {
  await toggleEntity(`/api/skills/${encodeURIComponent(id)}/toggle`, {
    method: 'POST',
    errorLabel: 'cambiar la skill',
    refresh: refreshSkills,
  });
}

async function removeSkill(id) {
  await deleteEntity(`/api/skills/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar la skill "${id}"?`,
    refresh: refreshSkills,
  });
}

async function submitSkill(event) {
  event.preventDefault();
  const id = $('#sf-id').value.trim();
  if (!id) return setStatus('#sf-status', 'Falta el id.', 'err');
  const body = {
    name: $('#sf-name').value.trim() || id,
    description: $('#sf-description').value.trim(),
    when: $('#sf-when').value.trim(),
    body: $('#sf-body').value,
  };
  try {
    await api(`/api/skills/${encodeURIComponent(id)}`, { method: 'PUT', body });
  } catch (error) {
    return setStatus('#sf-status', error.message, 'err');
  }
  closeSkillForm();
  refreshSkills();
}

/* --- ajustes: Memoria ---------------------------------------------------- */

async function refreshMemory() {
  if (!memoryListEl) return;
  const data = await api('/api/memory').catch(() => null);
  if (!data) return;
  if (memoryIndexEl && document.activeElement !== memoryIndexEl) memoryIndexEl.value = data.index ?? '';
  clear(memoryListEl);
  if (!data.topics?.length) {
    memoryListEl.appendChild(el('li', 'muted', 'sin memoria todavía'));
    return;
  }
  for (const t of data.topics) {
    const li = el('li', 'active');
    const main = el('div', 'grow');
    main.append(
      el('div', '', t.title || t.name),
      el('div', 'pmeta', `${t.name}${t.bytes ? ` · ${Math.max(1, Math.round(t.bytes / 1024))} KB` : ''}`)
    );
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button('editar', (event) => { event.stopPropagation(); openMemoryForm(t.name); }));
    actions.appendChild(button('borrar', (event) => { event.stopPropagation(); removeMemory(t.name); }, 'btn danger'));
    li.appendChild(actions);
    li.addEventListener('click', () => openMemoryForm(t.name));
    memoryListEl.appendChild(li);
  }
}

async function openMemoryForm(name = null) {
  $('#memory-title').textContent = name ? `editar ${name}` : 'nuevo tema';
  $('#mem-name').value = name ? name.replace(/\.md$/i, '') : '';
  $('#mem-name').readOnly = Boolean(name);
  $('#mem-title').value = '';
  $('#mem-body').value = '';
  setStatus('#mem-status', '');
  if (name) {
    const data = await api(`/api/memory/${encodeURIComponent(name)}`).catch(() => null);
    if (data?.topic) {
      $('#mem-title').value = data.topic.title ?? '';
      $('#mem-body').value = data.topic.body ?? '';
    }
  }
  memoryModal.showModal();
  if (!name) $('#mem-name').focus();
}

function closeMemoryForm() {
  if (memoryModal.open) memoryModal.close();
}

async function removeMemory(name) {
  await deleteEntity(`/api/memory/${encodeURIComponent(name)}`, {
    confirmText: `¿Borrar la memoria "${name}"?`,
    refresh: refreshMemory,
  });
}

async function submitMemory(event) {
  event.preventDefault();
  const name = $('#mem-name').value.trim();
  if (!name) return setStatus('#mem-status', 'Falta el tema.', 'err');
  const body = { title: $('#mem-title').value.trim(), body: $('#mem-body').value };
  try {
    await api(`/api/memory/${encodeURIComponent(name)}`, { method: 'PUT', body });
  } catch (error) {
    return setStatus('#mem-status', error.message, 'err');
  }
  closeMemoryForm();
  refreshMemory();
}

async function saveMemoryIndex() {
  try {
    await api('/api/memory', { method: 'PUT', body: { index: memoryIndexEl.value } });
  } catch (error) {
    return setStatus('#memory-status', error.message, 'err');
  }
  setStatus('#memory-status', 'guardado', 'ok');
  refreshMemory();
}

/* --- ajustes: Tareas programadas ----------------------------------------- */

function fmtWhen(ms) {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return '';
  }
}

function scheduleTypeFields() {
  const type = $('#sc-type').value;
  const agent = type === 'agent';
  $('#sc-agent-prompt-row').hidden = !agent;
  $('#sc-agent-mode-row').hidden = !agent;
  $('#sc-shell-cmd-row').hidden = agent;
  $('#sc-shell-args-row').hidden = agent;
}

async function refreshSchedules() {
  if (!scheduleListEl) return;
  const data = await api('/api/schedules').catch(() => null);
  if (!data) return;
  clear(scheduleListEl);
  if (!data.schedules.length) {
    scheduleListEl.appendChild(el('li', 'muted', 'sin tareas todavía'));
    return;
  }
  for (const s of data.schedules) {
    const li = el('li', s.enabled ? 'active' : '');
    li.appendChild(el('span', `pdot${s.enabled ? ' on' : ''}`));
    const main = el('div', 'grow');
    const meta = [s.type, s.spec];
    if (s.nextRun) meta.push(`próxima ${fmtWhen(s.nextRun)}`);
    if (s.lastStatus) meta.push(s.lastStatus);
    main.append(el('div', '', s.name || s.id), el('div', 'pmeta', meta.join(' · ')));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button('correr', (event) => { event.stopPropagation(); runSchedule(s.id); }));
    actions.appendChild(button(s.enabled ? 'pausar' : 'activar', (event) => { event.stopPropagation(); toggleSchedule(s.id); }));
    actions.appendChild(button('editar', (event) => { event.stopPropagation(); openScheduleForm(s.id); }));
    actions.appendChild(button('borrar', (event) => { event.stopPropagation(); removeSchedule(s.id); }, 'btn danger'));
    li.appendChild(actions);
    li.addEventListener('click', () => openScheduleForm(s.id));
    scheduleListEl.appendChild(li);
  }
}

async function openScheduleForm(id = null) {
  $('#schedule-title').textContent = id ? `editar ${id}` : 'nueva tarea';
  $('#sc-id').value = id ?? '';
  $('#sc-id').readOnly = Boolean(id);
  $('#sc-name').value = '';
  $('#sc-type').value = 'agent';
  $('#sc-spec').value = '';
  $('#sc-prompt').value = '';
  $('#sc-mode').value = 'agent';
  $('#sc-command').value = '';
  $('#sc-args').value = '';
  $('#sc-cwd').value = '';
  $('#sc-enabled').checked = true;
  setStatus('#sc-status', '');
  if (id) {
    const data = await api('/api/schedules').catch(() => null);
    const s = data?.schedules?.find((item) => item.id === id);
    if (s) {
      $('#sc-name').value = s.name ?? '';
      $('#sc-type').value = s.type ?? 'agent';
      $('#sc-spec').value = s.spec ?? '';
      $('#sc-cwd').value = s.cwd ?? '';
      $('#sc-enabled').checked = s.enabled !== false;
      const payload = s.payload ?? {};
      if (s.type === 'shell') {
        $('#sc-command').value = payload.command ?? '';
        $('#sc-args').value = Array.isArray(payload.args) ? payload.args.join(' ') : payload.args ?? '';
      } else {
        $('#sc-prompt').value = payload.prompt ?? '';
        $('#sc-mode').value = payload.mode ?? 'agent';
      }
    }
  }
  scheduleTypeFields();
  scheduleModal.showModal();
  if (!id) $('#sc-id').focus();
}

function closeScheduleForm() {
  if (scheduleModal.open) scheduleModal.close();
}

async function submitSchedule(event) {
  event.preventDefault();
  const id = $('#sc-id').value.trim();
  if (!id) return setStatus('#sc-status', 'Falta el id.', 'err');
  const type = $('#sc-type').value;
  const body = {
    id,
    name: $('#sc-name').value.trim() || id,
    type,
    spec: $('#sc-spec').value.trim(),
    cwd: $('#sc-cwd').value.trim() || undefined,
    enabled: $('#sc-enabled').checked,
  };
  if (type === 'shell') {
    body.command = $('#sc-command').value.trim();
    body.args = $('#sc-args').value.trim();
  } else {
    body.prompt = $('#sc-prompt').value.trim();
    body.mode = $('#sc-mode').value;
  }
  try {
    const exists = $('#sc-id').readOnly;
    await api(exists ? `/api/schedules/${encodeURIComponent(id)}` : '/api/schedules', {
      method: exists ? 'PUT' : 'POST',
      body,
    });
  } catch (error) {
    return setStatus('#sc-status', error.message, 'err');
  }
  closeScheduleForm();
  refreshSchedules();
}

async function toggleSchedule(id) {
  await toggleEntity(`/api/schedules/${encodeURIComponent(id)}/toggle`, {
    method: 'POST',
    errorLabel: 'cambiar la tarea',
    refresh: refreshSchedules,
  });
}

async function removeSchedule(id) {
  await deleteEntity(`/api/schedules/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar la tarea "${id}"?`,
    refresh: refreshSchedules,
  });
}

async function runSchedule(id) {
  setStatus('#schedule-status', `corriendo ${id}…`);
  try {
    await api(`/api/schedules/${encodeURIComponent(id)}/run`, { method: 'POST' });
  } catch (error) {
    setStatus('#schedule-status', error.message, 'err');
    refreshSchedules();
    return;
  }
  setStatus('#schedule-status', `${id}: listo`, 'ok');
  refreshSchedules();
}

async function refreshChannels() {
  if (!tgStatusEl) return;
  const data = await api('/api/channels').catch(() => null);
  if (!data?.telegram) return;
  const tg = data.telegram;
  tgStatusEl.className = `summary${tg.running ? ' ok' : ''}`;
  tgStatusEl.textContent = tg.running
    ? `activo${tg.tokenHint ? ` · ${tg.tokenHint}` : ''}`
    : tg.tokenSet
      ? 'token guardado (bot detenido)'
      : 'sin configurar';
  if (tgChatsEl && document.activeElement !== tgChatsEl) {
    tgChatsEl.value = (tg.allowedChatIds ?? []).join(', ');
  }
  if (tgTranscribeEl && document.activeElement !== tgTranscribeEl) {
    tgTranscribeEl.value = tg.transcribeModel ?? 'whisper-1';
  }
  if (tgTranscribeProviderEl && document.activeElement !== tgTranscribeProviderEl) {
    tgTranscribeProviderEl.value = tg.transcribeProvider ?? '';
  }
  const notify = tg.notify ?? {};
  if (tgNotifyEl) tgNotifyEl.checked = notify.enabled === true;
  if (tgNotifyDoneEl) tgNotifyDoneEl.checked = notify.done !== false;
  if (tgNotifyErrorEl) tgNotifyErrorEl.checked = notify.error !== false;
  if (tgNotifyPermissionEl) tgNotifyPermissionEl.checked = notify.permission !== false;
  if (tgNotifyAgentEl) tgNotifyAgentEl.checked = notify.agent !== false;
  if (tgTokenEl && document.activeElement !== tgTokenEl) {
    tgTokenEl.value = '';
    tgTokenEl.placeholder = tg.tokenHint ? `${tg.tokenHint} (dejar vacío para no cambiar)` : '123456:ABC…';
  }
}

async function submitChannel() {
  if (!tgTokenEl) return;
  setStatus('#tg-msg', 'guardando…');
  const body = {
    allowedChatIds: tgChatsEl?.value ?? '',
    transcribeModel: tgTranscribeEl?.value.trim() || 'whisper-1',
    transcribeProvider: tgTranscribeProviderEl?.value.trim() || '',
    notify: {
      enabled: tgNotifyEl?.checked === true,
      done: tgNotifyDoneEl?.checked !== false,
      error: tgNotifyErrorEl?.checked !== false,
      permission: tgNotifyPermissionEl?.checked !== false,
      agent: tgNotifyAgentEl?.checked !== false,
    },
  };
  const token = tgTokenEl.value.trim();
  if (token) body.token = token;
  const data = await api('/api/channels/telegram', { method: 'PUT', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#tg-msg', data.error, 'err');
  setStatus('#tg-msg', data.telegram?.running ? 'guardado · bot activo' : 'guardado', 'ok');
  refreshChannels();
}

async function testChannel() {
  if (!tgTokenEl) return;
  setStatus('#tg-msg', 'probando…');
  const data = await api('/api/channels/telegram/test', {
    method: 'POST',
    body: { token: tgTokenEl.value.trim() },
  }).catch((e) => ({ ok: false, error: e.message }));
  if (data?.ok) setStatus('#tg-msg', `token OK${data.username ? ` · @${data.username}` : ''}`, 'ok');
  else setStatus('#tg-msg', data?.error || 'token inválido', 'err');
}

/* --- ajustes: voz (TTS) ---------------------------------------------------- */

const voz = {
  settings: {
    enabled: false,
    voice: 'es-AR-ElenaNeural',
    rate: '+0%',
    pitch: '+0Hz',
    announce: { start: true, tools: true, end: true, advice: true, answer: false, summary: false },
  },
};

/**
 * Un único reproductor para TODO el audio (narración, tool `speak`,
 * `/audioresumen`, prueba de voz): encola y reproduce de a uno, en orden, con
 * controles visibles para pausar o detener. Antes cada audio creaba su propio
 * `<audio>` y, si el modelo pedía dos, sonaban encimados y sin forma de pararlos.
 */
const ap = { el: $('#audio-player'), audio: new Audio(), queue: [], current: null, ready: false };

// Avisa cuando el reproductor queda en silencio (cola vacia). Lo usa manos libres
// para saber cuando el asistente termino de hablar y volver a escuchar.
const audioIdleWaiters = [];
function whenAudioIdle() {
  if (!ap.current && !ap.queue.length) return Promise.resolve();
  return new Promise((resolve) => audioIdleWaiters.push(resolve));
}
function notifyAudioIdle() {
  if (ap.current || ap.queue.length) return;
  for (const resolve of audioIdleWaiters.splice(0)) resolve();
}

function ensurePlayer() {
  if (!ap.el || ap.ready) return;
  ap.ready = true;
  ap.toggle = button('', () => toggleAudio(), 'ap-btn');
  ap.iconEl = el('span', 'ap-icon');
  ap.toggle.appendChild(ap.iconEl);
  ap.labelEl = el('span', 'ap-label');
  ap.barEl = el('div', 'ap-bar');
  const progress = el('div', 'ap-progress');
  progress.appendChild(ap.barEl);
  const info = el('div', 'ap-info');
  info.append(ap.labelEl, progress);
  ap.queueEl = el('span', 'ap-queue');
  ap.stopBtn = button('', () => stopAudio(), 'ap-btn ap-stop');
  ap.stopBtn.title = 'detener';
  ap.stopBtn.setAttribute('aria-label', 'detener audio');
  ap.stopBtn.appendChild(icon('square', 14));
  ap.el.append(ap.toggle, info, ap.queueEl, ap.stopBtn);

  ap.audio.addEventListener('ended', () => advanceAudio(ap.current));
  ap.audio.addEventListener('error', () => {
    if (ap.current && ap.audio.getAttribute('src')) advanceAudio(ap.current, new Error('No se pudo reproducir el audio.'));
  });
  ap.audio.addEventListener('play', renderAudio);
  ap.audio.addEventListener('pause', renderAudio);
  ap.audio.addEventListener('timeupdate', () => {
    const { duration, currentTime } = ap.audio;
    if (!Number.isFinite(duration) || duration <= 0) return;
    ap.barEl.style.width = `${Math.min(100, (currentTime / duration) * 100)}%`;
  });
}

/** Convierte la velocidad guardada ("+20%") al valor del slider (20). */
function rateToSlider(rate) {
  const m = /^([+-]?)(\d+)%$/.exec(String(rate ?? '').trim());
  return m ? (m[1] === '-' ? -1 : 1) * Number(m[2]) : 0;
}

/** Convierte el valor del slider (-20) a la velocidad guardada. */
function sliderToRate(n) {
  const v = Math.max(-100, Math.min(100, Math.round(Number(n) || 0)));
  return v === 0 ? '+0%' : `${v > 0 ? '+' : '-'}${Math.abs(v)}%`;
}

/** Convierte el tono guardado ("-10Hz") al valor del slider (-10). */
function pitchToSlider(pitch) {
  const m = /^([+-]?)(\d+)Hz$/.exec(String(pitch ?? '').trim());
  return m ? (m[1] === '-' ? -1 : 1) * Number(m[2]) : 0;
}

/** Convierte el valor del slider (-10) al tono guardado. */
function sliderToPitch(n) {
  const v = Math.max(-50, Math.min(50, Math.round(Number(n) || 0)));
  return v === 0 ? '+0Hz' : `${v > 0 ? '+' : '-'}${Math.abs(v)}Hz`;
}

function etiquetaRate(n) {
  const v = Math.round(Number(n) || 0);
  return v === 0 ? 'normal' : `${v > 0 ? '+' : '−'}${Math.abs(v)}%`;
}

function etiquetaPitch(n) {
  const v = Math.round(Number(n) || 0);
  return v === 0 ? 'normal' : `${v > 0 ? '+' : '−'}${Math.abs(v)} Hz`;
}

/** Refresca la etiqueta numérica de los sliders de voz. */
function renderVozSliders() {
  if (vozRateValEl && vozRateEl) vozRateValEl.textContent = etiquetaRate(vozRateEl.value);
  if (vozPitchValEl && vozPitchEl) vozPitchValEl.textContent = etiquetaPitch(vozPitchEl.value);
}

/** Encola un audio. La promesa se resuelve al terminar (o al detenerlo). */
function enqueueSpeech({ texto, voice, rate, pitch, label = 'audio', maxAgeMs = 0 } = {}) {
  const frase = String(texto ?? '').trim();
  if (!frase) return Promise.resolve();
  ensurePlayer();
  return new Promise((resolve, reject) => {
    ap.queue.push({ texto: frase, voice, rate, pitch, label, createdAt: Date.now(), maxAgeMs, resolve, reject });
    if (ap.current) renderAudio();
    else playNextAudio();
  });
}

function playNextAudio() {
  const item = ap.queue.shift();
  if (!item) {
    ap.current = null;
    renderAudio();
    notifyAudioIdle();
    return;
  }
  if (item.maxAgeMs && Date.now() - item.createdAt > item.maxAgeMs) {
    item.resolve?.();
    return playNextAudio();
  }
  ap.current = item;
  const params = new URLSearchParams({
    texto: item.texto,
    voice: item.voice ?? voz.settings.voice,
    rate: item.rate ?? voz.settings.rate,
    pitch: item.pitch ?? voz.settings.pitch,
  });
  ap.audio.src = `/api/tts?${params}`;
  ap.audio.play().catch(() => {
    advanceAudio(item, new Error('el navegador bloqueó el audio: tocá la página y probá de nuevo'));
  });
  renderAudio();
}

function advanceAudio(item, error) {
  if (!item || ap.current !== item) return;
  ap.current = null;
  if (error) item.reject?.(error);
  else item.resolve?.();
  playNextAudio();
}

function toggleAudio() {
  if (!ap.current) return;
  if (ap.audio.paused) ap.audio.play().catch(() => {});
  else ap.audio.pause();
}

/** Detiene lo que suena y vacía lo que espera. */
function stopAudio() {
  for (const item of ap.queue) item.resolve?.();
  ap.queue = [];
  const current = ap.current;
  ap.current = null;
  current?.resolve?.();
  ap.audio.pause();
  ap.audio.removeAttribute('src');
  ap.audio.load();
  if (ap.barEl) ap.barEl.style.width = '0%';
  renderAudio();
  notifyAudioIdle();
}

function renderAudio() {
  if (!ap.el || !ap.ready) return;
  const active = Boolean(ap.current) || ap.queue.length > 0;
  ap.el.hidden = !active;
  if (!active) return;
  ap.labelEl.textContent = ap.current?.label ?? 'audio';
  ap.queueEl.hidden = ap.queue.length === 0;
  ap.queueEl.textContent = ap.queue.length ? `+${ap.queue.length}` : '';
  const playing = Boolean(ap.current) && !ap.audio.paused;
  ap.iconEl.replaceChildren(icon(playing ? 'pause' : 'play', 14));
  ap.toggle.title = playing ? 'pausar' : 'reproducir';
  ap.toggle.setAttribute('aria-label', ap.toggle.title);
}

/** Reproduce una frase contra el endpoint de sintesis del server. */
function reproducirVoz(frase, { voice, rate, pitch, label, maxAgeMs } = {}) {
  return enqueueSpeech({ texto: frase, voice, rate, pitch, label, maxAgeMs });
}

/**
 * Narra una frase del turno. Si el turno tarda y la frase quedó vieja en la
 * cola, se descarta al llegar su turno (`maxAgeMs`): narrar el pasado no informa.
 */
function hablar(texto, { label = 'narrando', maxAgeMs = 45000, force = false } = {}) {
  const frase = String(texto ?? '').trim();
  if (!frase || (!voz.settings.enabled && !force)) return;
  reproducirVoz(frase, { label, maxAgeMs }).catch(() => {});
}

/** Habla el progreso de un turno EN VIVO: el replay de una reconexion no habla. */
function narrar(event, data, turn) {
  if (!turn?.live) return;
  const handsFreeOn = handsFree.active;
  const { enabled, announce } = voz.settings;
  if (!enabled && !handsFreeOn) return;
  // Manos libres: conversacion, sin narracion de arranque/herramientas; lee la
  // respuesta final (y el asesor) aunque la narracion este apagada en Ajustes.
  if (handsFreeOn) {
    if (event === 'advice') {
      if (data?.say) hablar(data.say, { label: 'asesor', maxAgeMs: 0, force: true });
    } else if (event === 'done') {
      const spoken = speechText(data?.content);
      if (spoken) hablar(spoken, { label: 'respuesta', maxAgeMs: 0, force: true });
      else if (data?.say) hablar(data.say, { maxAgeMs: 0, force: true });
    } else if ((event === 'aborted' || event === 'error') && data?.say) {
      hablar(data.say, { maxAgeMs: 0, force: true });
    }
    return;
  }
  if (!enabled) return;
  if (event === 'start' && announce.start) hablar(data?.say);
  else if (event === 'tool_call' && announce.tools) hablar(data?.say);
  // El asesor y la respuesta final son el cierre del turno: si quedan en cola
  // detras de un audio largo, igual hay que leerlos (sin vencimiento).
  else if (event === 'advice') {
    if (data?.kind === 'summary') {
      if (announce.summary) hablar(data?.say, { label: 'resumen', maxAgeMs: 0 });
    } else if (announce.advice) {
      hablar(data?.say, { label: 'asesor', maxAgeMs: 0 });
    }
  } else if (event === 'done' && announce.answer) {
    // Lee la respuesta final limpia; si era solo codigo, cae al cierre.
    const spoken = speechText(data?.content);
    if (spoken) hablar(spoken, { label: 'respuesta', maxAgeMs: 0 });
    else if (announce.end) hablar(data?.say);
  } else if ((event === 'done' || event === 'aborted' || event === 'error') && announce.end) hablar(data?.say);
}

async function cargarVoces() {
  if (!vozVoiceEl || vozVoiceEl.options.length) return;
  const data = await api('/api/tts/voices?filter=es-').catch(() => null);
  if (!data?.voices?.length) return;
  // Solo voces en español (el server ya filtra; guarda por si cambia).
  const espanol = data.voices.filter((v) => /^es[-_]/i.test(String(v.Locale || v.ShortName || '')));
  for (const v of espanol.sort((a, b) => String(a.ShortName).localeCompare(String(b.ShortName)))) {
    const option = el('option', '', `${v.ShortName}${v.Gender === 'Female' ? ' · femenina' : v.Gender === 'Male' ? ' · masculina' : ''}`);
    option.value = v.ShortName;
    vozVoiceEl.appendChild(option);
  }
}

async function aplicarVoz(data) {
  if (!data) return;
  voz.settings = {
    enabled: data.enabled === true,
    voice: data.voice || 'es-AR-ElenaNeural',
    rate: data.rate || '+0%',
    pitch: data.pitch || '+0Hz',
    announce: {
      start: data.announce?.start !== false,
      tools: data.announce?.tools !== false,
      end: data.announce?.end !== false,
      advice: data.announce?.advice !== false,
      answer: data.announce?.answer === true,
      summary: data.announce?.summary === true,
    },
  };
  if (vozEnabledEl) vozEnabledEl.checked = voz.settings.enabled;
  if (vozFfmpegEl) vozFfmpegEl.hidden = data.ffmpeg !== false;
  if (vozVoiceEl) {
    await cargarVoces();
    if (![...vozVoiceEl.options].some((o) => o.value === voz.settings.voice)) {
      const option = el('option', '', voz.settings.voice);
      option.value = voz.settings.voice;
      vozVoiceEl.appendChild(option);
    }
    vozVoiceEl.value = voz.settings.voice;
  }
  if (vozRateEl) vozRateEl.value = rateToSlider(voz.settings.rate);
  if (vozPitchEl) vozPitchEl.value = pitchToSlider(voz.settings.pitch);
  renderVozSliders();
  if (vozAnnStartEl) vozAnnStartEl.checked = voz.settings.announce.start;
  if (vozAnnToolsEl) vozAnnToolsEl.checked = voz.settings.announce.tools;
  if (vozAnnEndEl) vozAnnEndEl.checked = voz.settings.announce.end;
  if (vozAnnAdviceEl) vozAnnAdviceEl.checked = voz.settings.announce.advice;
  if (vozAnnSummaryEl) vozAnnSummaryEl.checked = voz.settings.announce.summary;
  if (vozAnnAnswerEl) vozAnnAnswerEl.checked = voz.settings.announce.answer;
  const estado = $('#voz-status');
  if (estado) {
    estado.className = `summary${voz.settings.enabled ? ' ok' : ''}`;
    estado.textContent = voz.settings.enabled ? 'activa' : 'apagada';
  }
}

async function refreshVoz() {
  if (!vozEnabledEl) return;
  const data = await api('/api/tts/settings').catch(() => null);
  if (data) aplicarVoz(data);
}

async function submitVoz() {
  setStatus('#voz-msg', 'guardando…');
  const body = {
    enabled: vozEnabledEl?.checked === true,
    voice: vozVoiceEl?.value,
    rate: sliderToRate(vozRateEl?.value),
    pitch: sliderToPitch(vozPitchEl?.value),
    announce: {
      start: vozAnnStartEl?.checked !== false,
      tools: vozAnnToolsEl?.checked !== false,
      end: vozAnnEndEl?.checked !== false,
      advice: vozAnnAdviceEl?.checked !== false,
      answer: vozAnnAnswerEl?.checked === true,
      summary: vozAnnSummaryEl?.checked === true,
    },
  };
  const data = await api('/api/tts/settings', { method: 'PUT', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#voz-msg', data.error, 'err');
  await aplicarVoz(data);
  setStatus('#voz-msg', 'guardado', 'ok');
}

/* --- ajustes: transcripción ----------------------------------------------- */

const trModeEl = $('#tr-mode');
const trLanguageEl = $('#tr-language');

// Config efectiva del dictado; se carga al boot para que el micrófono del chat
// la use sin abrir Ajustes.
const transcribeConfig = {
  mode: 'server',
  language: 'es-AR',
  provider: '',
  model: '',
  fallback: { provider: '', model: '' },
};

function syncTranscribeMode() {
  const mode = trModeEl?.value ?? transcribeConfig.mode;
  const serverFields = $('#tr-server-fields');
  if (serverFields) serverFields.hidden = mode !== 'server';
  const browserNote = $('#tr-browser-note');
  if (browserNote) browserNote.hidden = mode !== 'browser';
  const googleNote = $('#tr-google-note');
  if (googleNote) googleNote.hidden = mode !== 'google';
}

function aplicarTranscribe(data) {
  if (!data) return;
  transcribeConfig.mode = ['browser', 'google'].includes(data.mode) ? data.mode : 'server';
  transcribeConfig.language = data.language || 'es-AR';
  transcribeConfig.provider = data.provider ?? '';
  transcribeConfig.model = data.model ?? '';
  transcribeConfig.fallback = data.fallback ?? { provider: '', model: '' };
  if (trModeEl && document.activeElement !== trModeEl) trModeEl.value = transcribeConfig.mode;
  if (trLanguageEl && document.activeElement !== trLanguageEl) trLanguageEl.value = transcribeConfig.language;
  if (trProviderEl && document.activeElement !== trProviderEl) trProviderEl.value = transcribeConfig.provider;
  if (trModelEl && document.activeElement !== trModelEl) trModelEl.value = transcribeConfig.model;
  if (trProviderEl) trProviderEl.placeholder = transcribeConfig.fallback.provider || 'groq · openai';
  if (trModelEl) trModelEl.placeholder = transcribeConfig.fallback.model || 'whisper-large-v3-turbo';
  syncTranscribeMode();
  if (transcribeConfig.mode === 'browser') {
    setStatus('#tr-status', `navegador · ${transcribeConfig.language}`, '');
  } else if (transcribeConfig.mode === 'google') {
    setStatus('#tr-status', `google (sin API key) · ${transcribeConfig.language}`, '');
  } else {
    const effProvider = transcribeConfig.provider || transcribeConfig.fallback.provider || 'proveedor activo';
    const effModel = transcribeConfig.model || transcribeConfig.fallback.model || 'whisper-1';
    setStatus('#tr-status', `usa: ${effProvider} · ${effModel}`, '');
  }
}

async function refreshTranscribe() {
  if (!trModeEl) return;
  const data = await api('/api/transcribe/settings').catch(() => null);
  if (data) aplicarTranscribe(data);
}

async function submitTranscribe() {
  setStatus('#tr-msg', 'guardando…');
  const data = await api('/api/transcribe/settings', {
    method: 'PUT',
    body: {
      mode: trModeEl?.value || 'server',
      language: trLanguageEl?.value.trim() || 'es-AR',
      provider: trProviderEl?.value.trim() || '',
      model: trModelEl?.value.trim() || '',
    },
  }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#tr-msg', data.error, 'err');
  setStatus('#tr-msg', 'guardado', 'ok');
  aplicarTranscribe(data);
}

$('#tr-save')?.addEventListener('click', submitTranscribe);
trModeEl?.addEventListener('change', syncTranscribeMode);

const trTestBtn = $('#tr-test');
let trRecording = null;
let browserTest = null;

function startBrowserTest() {
  let dictation;
  try {
    dictation = createBrowserDictation({
      language: transcribeConfig.language,
      onText: (_final, combined) => {
        const text = combined.trim();
        setStatus('#tr-test-result', text ? `“${text}”` : 'escuchando…', text ? 'ok' : '');
      },
      onEnd: () => {
        if (browserTest === dictation) browserTest = null;
        micVisual(trTestBtn);
      },
      onError: (error) => setStatus('#tr-test-result', error.message, 'err'),
    });
  } catch (error) {
    return setStatus('#tr-test-result', error.message, 'err');
  }
  browserTest = dictation;
  setStatus('#tr-test-result', '');
  micVisual(trTestBtn, { live: true });
  try {
    dictation.start();
  } catch (error) {
    browserTest = null;
    micVisual(trTestBtn);
    setStatus('#tr-test-result', error.message, 'err');
  }
}

/** Graba con el micrófono y muestra acá qué devuelve la transcripción. */
async function toggleTrTest() {
  if (!trTestBtn) return;
  if (browserTest) {
    browserTest.stop();
    return;
  }
  if (trRecording) {
    trRecording.stop();
    return;
  }
  if (transcribeConfig.mode === 'browser') return startBrowserTest();

  const rec = createRecording();
  trTestBtn.disabled = true;
  setStatus('#tr-test-result', '');
  try {
    await rec.start();
  } catch (error) {
    trTestBtn.disabled = false;
    micVisual(trTestBtn);
    return setStatus('#tr-test-result', `No pude acceder al micrófono: ${error.message}`, 'err');
  }
  trTestBtn.disabled = false;
  trRecording = rec;
  rec.done.then(async (blob) => {
    if (trRecording === rec) trRecording = null;
    if (!blob.size) {
      micVisual(trTestBtn);
      return setStatus('#tr-test-result', 'no se grabó audio', 'err');
    }
    micVisual(trTestBtn, { busy: true });
    setStatus('#tr-test-result', 'transcribiendo…');
    try {
      const text = await transcribirBlob(blob);
      setStatus('#tr-test-result', text ? `“${text}”` : 'no se entendió el audio', text ? 'ok' : 'err');
    } catch (error) {
      setStatus('#tr-test-result', error.message, 'err');
    } finally {
      micVisual(trTestBtn);
    }
  });
  await micCountdown(trTestBtn, () => rec.stopping);
}

trTestBtn?.addEventListener('click', toggleTrTest);

async function testVoz() {
  setStatus('#voz-msg', 'sintetizando…');
  const trato = ($('#perfil-address')?.value || '').trim();
  const frase = trato
    ? `${trato}, esta sería la voz predeterminada para mí`
    : 'Esta sería la voz predeterminada para mí';
  try {
    await reproducirVoz(frase, {
      voice: vozVoiceEl?.value,
      rate: sliderToRate(vozRateEl?.value),
      pitch: sliderToPitch(vozPitchEl?.value),
    });
    setStatus('#voz-msg', 'sonó', 'ok');
  } catch (error) {
    setStatus('#voz-msg', error.message, 'err');
  }
}

/* --- ajustes: asesor ------------------------------------------------------- */

function aplicarAsesor(data) {
  if (!data) return;
  if (asesorEnabledEl) asesorEnabledEl.checked = data.enabled === true;
  if (asesorCodeEl) asesorCodeEl.checked = data.code !== false;
  if (asesorExplainEl) asesorExplainEl.checked = data.explain !== false;
  if (asesorAdviceEl) asesorAdviceEl.checked = data.advice !== false;
  if (asesorSummaryEl) asesorSummaryEl.checked = data.summary === true;
  if (asesorWordsEl) asesorWordsEl.value = data.maxWords ?? 40;
  if (asesorNotesEl) asesorNotesEl.value = data.notes ?? '';
  if (asesorProviderEl) asesorProviderEl.value = data.provider ?? '';
  if (asesorModelEl) asesorModelEl.value = data.model ?? '';
  const estado = $('#asesor-status');
  if (estado) {
    estado.className = `summary${data.enabled ? ' ok' : ''}`;
    estado.textContent = data.enabled ? 'activo' : 'apagado';
  }
}

async function refreshAsesor() {
  if (!asesorEnabledEl) return;
  const data = await api('/api/advisor/settings').catch(() => null);
  if (data) aplicarAsesor(data);
}

function asesorBody() {
  return {
    enabled: asesorEnabledEl?.checked === true,
    code: asesorCodeEl?.checked !== false,
    explain: asesorExplainEl?.checked !== false,
    advice: asesorAdviceEl?.checked !== false,
    summary: asesorSummaryEl?.checked === true,
    maxWords: Number(asesorWordsEl?.value) || 40,
    notes: asesorNotesEl?.value ?? '',
    provider: asesorProviderEl?.value ?? '',
    model: asesorModelEl?.value ?? '',
  };
}

async function submitAsesor() {
  setStatus('#asesor-msg', 'guardando…');
  const data = await api('/api/advisor/settings', { method: 'PUT', body: asesorBody() }).catch((e) => ({
    error: e.message,
  }));
  if (data?.error) return setStatus('#asesor-msg', data.error, 'err');
  aplicarAsesor(data);
  setStatus('#asesor-msg', 'guardado', 'ok');
}

async function testAsesor() {
  setStatus('#asesor-msg', 'consultando…');
  const data = await api('/api/advisor/test', { method: 'POST' }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#asesor-msg', data.error, 'err');
  setStatus('#asesor-msg', data?.speak && data.text ? data.text : '(no diría nada en este caso)', 'ok');
}

/* --- ajustes: perfil del usuario ------------------------------------------ */

const perfil = {
  address: $('#perfil-address'),
  name: $('#perfil-name'),
  language: $('#perfil-language'),
  notes: $('#perfil-notes'),
  fields: $('#perfil-fields'),
  add: $('#perfil-add-field'),
  save: $('#perfil-save'),
};

function addPerfilFieldRow(key = '', value = '') {
  if (!perfil.fields) return;
  const row = el('div', 'perfil-field');
  const keyInput = el('input', 'pf-key');
  keyInput.placeholder = 'clave';
  keyInput.value = key;
  keyInput.spellcheck = false;
  const valueInput = el('input', 'pf-value');
  valueInput.placeholder = 'valor';
  valueInput.value = value;
  valueInput.spellcheck = false;
  const remove = button('', () => row.remove(), 'btn icon');
  remove.appendChild(icon('x', 12));
  row.append(keyInput, valueInput, remove);
  perfil.fields.appendChild(row);
}

function renderPerfilFields(fields = {}) {
  if (!perfil.fields) return;
  clear(perfil.fields);
  for (const [key, value] of Object.entries(fields)) addPerfilFieldRow(key, value);
}

function collectPerfilFields() {
  const out = {};
  for (const row of perfil.fields?.querySelectorAll('.perfil-field') ?? []) {
    const key = row.querySelector('.pf-key').value.trim();
    const value = row.querySelector('.pf-value').value.trim();
    if (key && value) out[key] = value;
  }
  return out;
}

async function refreshProfile() {
  if (!perfil.address) return;
  const data = await api('/api/profile').catch(() => null);
  if (!data?.profile) return;
  const p = data.profile;
  perfil.address.value = p.address ?? '';
  perfil.name.value = p.name ?? '';
  perfil.language.value = p.language ?? '';
  perfil.notes.value = p.notes ?? '';
  renderPerfilFields(p.fields ?? {});
  setStatus('#perfil-status', p.address || p.name ? `trato: ${p.address || p.name}` : 'sin datos', '');
}

async function submitProfile() {
  if (!perfil.address) return;
  setStatus('#perfil-msg', 'guardando…');
  const body = {
    address: perfil.address.value.trim(),
    name: perfil.name.value.trim(),
    language: perfil.language.value.trim(),
    notes: perfil.notes.value.trim(),
    fields: collectPerfilFields(),
  };
  const data = await api('/api/profile', { method: 'PUT', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#perfil-msg', data.error, 'err');
  setStatus('#perfil-msg', 'guardado', 'ok');
  refreshProfile();
}

perfil.add?.addEventListener('click', () => addPerfilFieldRow());
perfil.save?.addEventListener('click', submitProfile);

async function importMcp() {
  const input = $('#mcp-import');
  const value = input.value.trim();
  if (!value) return;
  const payload = value.startsWith('{')
    ? { json: value }
    : /^https?:\/\//i.test(value)
      ? { url: value }
      : { name: value };
  await importEntity({
    url: '/api/mcp/import',
    body: payload,
    input,
    statusSel: '#mcp-import-status',
    refresh: refreshMcp,
    okMessage: (data) => {
      const required = (data.requiredEnv ?? []).length ? ` · requiere env: ${data.requiredEnv.join(', ')}` : '';
      return `Importado ${data.imported}${required}`;
    },
  });
}

async function importSkill() {
  const input = $('#skill-import');
  const ref = input.value.trim();
  if (!ref) return;
  await importEntity({
    url: '/api/skills/import',
    body: { ref },
    input,
    statusSel: '#skill-import-status',
    refresh: refreshSkills,
    okMessage: (data) => `Importada ${data.installed} (${data.source})`,
  });
}

/* --- ajustes: biblioteca y buscador de MCP y skills ----------------------- */

async function refreshMcpCatalog() {
  if (!mcpCatalogEl) return;
  const data = await api('/api/mcp/catalog').catch(() => null);
  if (!data) return;
  clear(mcpCatalogEl);
  for (const entry of data.catalog) {
    const li = el('li', entry.installed ? 'active' : '');
    const main = el('div', 'grow');
    main.append(el('div', '', entry.name), el('div', 'pmeta', entry.description || ''));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    if (entry.requiredEnv?.length) actions.appendChild(el('span', 'pmeta', `env: ${entry.requiredEnv.join(', ')}`));
    if (entry.installed) actions.appendChild(el('span', 'pmeta', 'instalado'));
    else actions.appendChild(button('agregar', (event) => { event.stopPropagation(); installCatalogMcp(entry.id); }));
    li.appendChild(actions);
    mcpCatalogEl.appendChild(li);
  }
}

async function installCatalogMcp(id) {
  setStatus('#mcp-import-status', `agregando ${id}…`);
  const data = await api('/api/mcp/import', { method: 'POST', body: { catalog: id } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mcp-import-status', data.error, 'err');
  setStatus('#mcp-import-status', `agregado ${id} (deshabilitado)`, 'ok');
  await refreshMcp();
  await refreshMcpCatalog();
}

async function searchMcp() {
  const input = $('#mcp-search');
  const q = input?.value.trim();
  if (!q) return;
  setStatus('#mcp-search-status', 'buscando…');
  const data = await api(`/api/mcp/search?q=${encodeURIComponent(q)}`).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mcp-search-status', data.error, 'err');
  clear(mcpSearchResultsEl);
  if (!data.results.length) {
    setStatus('#mcp-search-status', 'sin resultados');
    return;
  }
  setStatus('#mcp-search-status', `${data.results.length} resultado(s)`);
  for (const r of data.results) {
    const li = el('li', r.installed ? 'active' : '');
    const main = el('div', 'grow');
    main.append(el('div', '', r.name || r.id), el('div', 'pmeta', r.description || r.id));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    if (r.requiredEnv?.length) actions.appendChild(el('span', 'pmeta', `env: ${r.requiredEnv.join(', ')}`));
    if (r.installed) actions.appendChild(el('span', 'pmeta', 'instalado'));
    else actions.appendChild(button('instalar', (event) => { event.stopPropagation(); installMcpFromRegistry(r.registry || r.name); }));
    li.appendChild(actions);
    mcpSearchResultsEl.appendChild(li);
  }
}

async function installMcpFromRegistry(name) {
  setStatus('#mcp-search-status', `instalando ${name}…`);
  const data = await api('/api/mcp/import', { method: 'POST', body: { name } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mcp-search-status', data.error, 'err');
  const required = (data.requiredEnv ?? []).length ? ` · requiere env: ${data.requiredEnv.join(', ')}` : '';
  setStatus('#mcp-search-status', `instalado ${data.imported}${required}`, 'ok');
  await refreshMcp();
  await refreshMcpCatalog();
  await searchMcp();
}

async function refreshSkillCatalog() {
  if (!skillCatalogEl) return;
  const data = await api('/api/skills/catalog').catch(() => null);
  if (!data) return;
  clear(skillCatalogEl);
  for (const entry of data.catalog) {
    const li = el('li', entry.installed ? 'active' : '');
    const main = el('div', 'grow');
    main.append(el('div', '', entry.name), el('div', 'pmeta', entry.description || ''));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    if (entry.installed) actions.appendChild(el('span', 'pmeta', 'instalada'));
    else actions.appendChild(button('instalar', (event) => { event.stopPropagation(); installCatalogSkill(entry.id); }));
    li.appendChild(actions);
    skillCatalogEl.appendChild(li);
  }
}

async function installCatalogSkill(id) {
  setStatus('#skill-import-status', `instalando ${id}…`);
  const data = await api('/api/skills', { method: 'POST', body: { id } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#skill-import-status', data.error, 'err');
  setStatus('#skill-import-status', `instalada ${id} (deshabilitada)`, 'ok');
  await refreshSkills();
  await refreshSkillCatalog();
}

async function searchSkills() {
  const input = $('#skill-search');
  const q = input?.value.trim();
  if (!q) return;
  setStatus('#skill-search-status', 'buscando…');
  const data = await api(`/api/skills/search?q=${encodeURIComponent(q)}`).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#skill-search-status', data.error, 'err');
  clear(skillSearchResultsEl);
  if (!data.results.length) {
    setStatus('#skill-search-status', 'sin resultados');
    return;
  }
  setStatus('#skill-search-status', `${data.results.length} resultado(s)`);
  for (const r of data.results) {
    const li = el('li', r.installed ? 'active' : '');
    const main = el('div', 'grow');
    main.append(el('div', '', r.source), el('div', 'pmeta', r.description || r.ref));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    if (r.installed) actions.appendChild(el('span', 'pmeta', 'instalada'));
    else actions.appendChild(button('instalar', (event) => { event.stopPropagation(); installSkillRef(r.ref); }));
    li.appendChild(actions);
    skillSearchResultsEl.appendChild(li);
  }
}

async function installSkillRef(ref) {
  setStatus('#skill-search-status', `instalando ${ref}…`);
  const data = await api('/api/skills/import', { method: 'POST', body: { ref } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#skill-search-status', data.error, 'err');
  setStatus('#skill-search-status', `instalada ${data.installed}`, 'ok');
  await refreshSkills();
  await refreshSkillCatalog();
  await searchSkills();
}

if (mcpListEl) {
  $('#mcp-new').addEventListener('click', () => openMcpForm());
  $('#mcp-import-btn')?.addEventListener('click', importMcp);
  $('#mcp-import')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      importMcp();
    }
  });
  $('#skill-import-btn')?.addEventListener('click', importSkill);
  $('#skill-import')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      importSkill();
    }
  });
  $('#mcp-search-btn')?.addEventListener('click', searchMcp);
  $('#mcp-search')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchMcp();
    }
  });
  $('#skill-search-btn')?.addEventListener('click', searchSkills);
  $('#skill-search')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchSkills();
    }
  });
  refreshMcpCatalog();
  refreshSkillCatalog();
  $('#mcp-reload').addEventListener('click', () => refreshMcp({ connect: true }));
  mcpModeEl?.addEventListener('change', async () => {
    try {
      await api('/api/settings', { method: 'PUT', body: { mcpMode: mcpModeEl.value } });
      await refreshMcp({ connect: true });
    } catch (error) {
      toast(error.message);
    }
  });
  const savePinnedMcp = async () => {
    try {
      await api('/api/settings', { method: 'PUT', body: { mcpPinned: String(mcpPinnedEl.value || '') } });
      await refreshMcp({ connect: true });
    } catch (error) {
      toast(error.message);
    }
  };
  $('#mcp-pinned-save')?.addEventListener('click', savePinnedMcp);
  mcpPinnedEl?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      savePinnedMcp();
    }
  });
  $('#tg-save')?.addEventListener('click', submitChannel);
  $('#tg-test')?.addEventListener('click', testChannel);
$('#voz-save')?.addEventListener('click', submitVoz);
$('#voz-test')?.addEventListener('click', testVoz);
vozRateEl?.addEventListener('input', renderVozSliders);
vozPitchEl?.addEventListener('input', renderVozSliders);
$('#asesor-save')?.addEventListener('click', submitAsesor);
$('#asesor-test')?.addEventListener('click', testAsesor);
  $('#mcp-close').addEventListener('click', closeMcpForm);
  $('#mf-cancel').addEventListener('click', closeMcpForm);
  $('#mf-transport').addEventListener('change', syncMcpFormFields);
  mcpForm.addEventListener('submit', submitMcp);
  mcpModal.addEventListener('click', (event) => {
    if (event.target === mcpModal) closeMcpForm();
  });

  $('#skill-new').addEventListener('click', () => openSkillForm());
  $('#skill-close').addEventListener('click', closeSkillForm);
  $('#sf-cancel').addEventListener('click', closeSkillForm);
  skillForm.addEventListener('submit', submitSkill);
  skillModal.addEventListener('click', (event) => {
    if (event.target === skillModal) closeSkillForm();
  });

  $('#memory-new')?.addEventListener('click', () => openMemoryForm());
  $('#memory-close')?.addEventListener('click', closeMemoryForm);
  $('#mem-cancel')?.addEventListener('click', closeMemoryForm);
  memoryForm?.addEventListener('submit', submitMemory);
  $('#memory-save-index')?.addEventListener('click', saveMemoryIndex);
  memoryModal?.addEventListener('click', (event) => {
    if (event.target === memoryModal) closeMemoryForm();
  });

  $('#sc-type')?.addEventListener('change', scheduleTypeFields);
  $('#schedule-new')?.addEventListener('click', () => openScheduleForm());
  $('#schedule-close')?.addEventListener('click', closeScheduleForm);
  $('#sc-cancel')?.addEventListener('click', closeScheduleForm);
  scheduleForm?.addEventListener('submit', submitSchedule);
  scheduleModal?.addEventListener('click', (event) => {
    if (event.target === scheduleModal) closeScheduleForm();
  });
}

/* --- eval ---------------------------------------------------------------- */

const evalTasks = $('#eval-tasks');
const evalResults = $('#eval-results');
const evalSummary = $('#eval-summary');
const evalRunBtn = $('#eval-run');

evalTasks.value = [
  '{"id":"math","input":"¿Cuánto es 17 * 23? Respondé solo el número.","expect":{"equals":"391"}}',
  '{"id":"regex","input":"Escribí una oración que contenga un número.","expect":{"regex":"\\\\d"}}',
].join('\n');

function parseTasks(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // fall through to JSONL
  }
  return trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function setEvalSummary(text, cls = '') {
  setSummaryText(evalSummary, text, cls);
}

function detailOf(entry) {
  if (entry.error) return entry.error;
  return (entry.trace?.scorers ?? []).map((s) => `${s.scorer}:${s.passed ? 'ok' : 'no'}`).join(' ');
}

function addResultRow(tbody, entry) {
  const tr = el('tr');
  const pass = entry.passed;
  tr.append(
    el('td', pass ? 'pass' : 'fail', pass ? '✓' : '·'),
    el('td', '', entry.taskId ?? '—'),
    el('td', '', entry.model ?? '—'),
    el('td', '', entry.score === undefined || entry.score === null ? '' : String(entry.score)),
    el('td', '', entry.durationMs === undefined ? '' : String(entry.durationMs)),
    el('td', 'detail', detailOf(entry))
  );
  tbody.appendChild(tr);
}

async function runEval() {
  let tasks;
  try {
    tasks = parseTasks(evalTasks.value);
  } catch (error) {
    return setEvalSummary(`Dataset inválido: ${error.message}`, 'err');
  }
  const models = $('#eval-models')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!tasks.length) return setEvalSummary('Ingresá al menos una tarea.', 'err');
  if (!models.length) return setEvalSummary('Ingresá al menos un modelo.', 'err');

  clear(evalResults);
  evalRunBtn.disabled = true;
  setEvalSummary('corriendo…');
  try {
    await streamPost(
      '/api/eval',
      {
        tasks,
        models,
        provider: providerSelect.value || undefined,
        trials: Number($('#eval-trials').value) || 1,
        concurrency: Number($('#eval-concurrency').value) || 1,
        judgeModel: $('#eval-judge').value.trim() || undefined,
        yes: yesInput.checked ? true : undefined,
      },
      (event, data) => {
        if (event === 'run') setEvalSummary(`Run ${data.runId} · ${data.total} ejecuciones`);
        else if (event === 'result') addResultRow(evalResults, data);
        else if (event === 'summary') {
          const s = data.summary;
          setEvalSummary(`total ${s.total} · ${s.passed} ok · ${s.errors} errores · ${(s.durationMs / 1000).toFixed(1)}s`);
        } else if (event === 'error') setEvalSummary(`Error: ${data.message}`, 'err');
      }
    );
  } catch (error) {
    setEvalSummary(`Error: ${error.message}`, 'err');
  } finally {
    evalRunBtn.disabled = false;
  }
}
evalRunBtn.addEventListener('click', runEval);

/* --- runs ---------------------------------------------------------------- */

const runsList = $('#runs-list');
const runDetail = $('#run-detail');

async function refreshRuns() {
  const data = await api('/api/runs').catch(() => ({ runs: [] }));
  clear(runsList);
  clear(runDetail);
  for (const run of data.runs) {
    const li = el('li');
    li.append(el('span', '', run.dataset || '(inline)'), el('span', 'muted', `${run.status} · ${new Date(run.created_at).toLocaleString()}`));
    li.addEventListener('click', () => {
      runsList.querySelectorAll('li').forEach((n) => n.classList.remove('active'));
      li.classList.add('active');
      openRun(run.id);
    });
    runsList.appendChild(li);
  }
  if (!data.runs.length) runsList.appendChild(el('li', 'muted', 'Sin runs.'));
}

async function openRun(id) {
  const data = await api(`/api/runs/${id}`);
  clear(runDetail);
  const summary = data.run.summary ?? {};
  runDetail.appendChild(el('p', 'muted', `total ${summary.total ?? 0} · ${summary.passed ?? 0} ok · ${summary.errors ?? 0} errores`));
  const table = el('table', 'results');
  const thead = el('thead');
  const head = el('tr');
  for (const label of ['ok', 'tarea', 'modelo', 'score', 'ms', 'detalle']) head.appendChild(el('th', '', label));
  thead.appendChild(head);
  const tbody = el('tbody');
  table.append(thead, tbody);
  runDetail.appendChild(table);
  for (const row of data.results) {
    addResultRow(tbody, {
      taskId: row.task_id,
      model: row.model,
      passed: Boolean(row.passed),
      score: row.score,
      durationMs: row.duration_ms,
      trace: row.trace,
    });
  }
}
$('#runs-refresh').addEventListener('click', refreshRuns);

/* --- explorer (right panel) ----------------------------------------------- */

const explorer = $('#explorer');
const explorerTree = $('#explorer-tree');
const explorerRoot = $('#explorer-root');
const explorerFilter = $('#explorer-filter');
const explorerStatus = $('#explorer-status');

function setExplorerStatus(text, isError = false) {
  setStatusText(explorerStatus, text, isError);
}

function setExplorerOpen(open) {
  state.explorerOpen = open;
  explorer.hidden = !open;
  panels.explorer.resizer.hidden = !open;
  if (!open) restorePreviewMax?.();
  const handle = $('#explorer-handle');
  if (handle) {
    handle.hidden = open;
    handle.setAttribute('aria-pressed', String(open));
  }
  storage.set('tamnora-explorer-open', open ? '1' : '0');
  if (open) refreshExplorerMode();
}

function fileListUrl(relPath) {
  const params = new URLSearchParams({ root: state.cwd, path: relPath });
  return `/api/files?${params}`;
}

async function loadTreeDir(relPath, container) {
  clear(container);
  const placeholder = el('li', 'tree-empty muted', 'cargando…');
  container.appendChild(placeholder);
  const data = await api(fileListUrl(relPath)).catch((error) => {
    placeholder.textContent = error.message;
    return null;
  });
  if (!data) return;
  clear(container);
  if (!data.entries.length) {
    container.appendChild(el('li', 'tree-empty muted', '(vacío)'));
    return;
  }
  for (const entry of data.entries) container.appendChild(treeRow(entry, relPath));
  applyTreeFilter();
}

function joinPath(base, name) {
  return base ? `${base}/${name}` : name;
}

function treeRow(entry, parentPath) {
  const full = joinPath(parentPath, entry.name);
  const li = el('li');
  const row = el('div', `tree-row ${entry.type}`);
  const twisty = el('span', 'tw');
  const iconName = entry.type === 'dir' ? 'folder' : 'file';
  row.append(twisty, icon(iconName, 15, 'fi'), el('span', 'tree-name', entry.name));
  li.appendChild(row);

  if (entry.type === 'dir') {
    twisty.appendChild(icon('chevron-right', 14));
    let children = null;
    row.addEventListener('click', async () => {
      const open = !li.classList.contains('open');
      li.classList.toggle('open', open);
      clear(twisty);
      twisty.appendChild(icon(open ? 'chevron-down' : 'chevron-right', 14));
      if (open && !children) {
        children = el('ul', 'tree');
        li.appendChild(children);
        await loadTreeDir(full, children);
      }
    });
  } else {
    row.addEventListener('click', () => openFilePreview(full, entry.name));
  }
  return li;
}

async function refreshExplorer() {
  if (!state.explorerOpen) return;
  explorerRoot.textContent = state.cwd || '—';
  explorerRoot.title = state.cwd || '';
  explorerFilter.value = '';
  if (!state.cwd) {
    clear(explorerTree);
    setExplorerStatus('sin carpeta de trabajo', true);
    return;
  }
  setExplorerStatus('cargando…');
  const data = await api(fileListUrl('')).catch((error) => {
    setExplorerStatus(error.message, true);
    return null;
  });
  if (!data) return;
  clear(explorerTree);
  if (!data.entries.length) explorerTree.appendChild(el('li', 'tree-empty muted', '(vacío)'));
  for (const entry of data.entries) explorerTree.appendChild(treeRow(entry, ''));
  const dirs = data.entries.filter((e) => e.type === 'dir').length;
  const files = data.entries.length - dirs;
  setExplorerStatus(`${files} archivos · ${dirs} carpetas`);
}

function matchesFilter(name, query) {
  return name.toLowerCase().includes(query);
}

function applyTreeFilter() {
  const query = explorerFilter.value.trim().toLowerCase();
  const walk = (ul) => {
    let visible = false;
    for (const li of ul.children) {
      if (!li.querySelector(':scope > .tree-row')) continue;
      const name = li.querySelector(':scope > .tree-row .tree-name')?.textContent ?? '';
      const childUl = li.querySelector(':scope > .tree');
      const childVisible = childUl ? walk(childUl) : false;
      const show = !query || matchesFilter(name, query) || childVisible;
      li.hidden = !show;
      if (show && query && childUl && childVisible && !li.classList.contains('open')) {
        li.classList.add('open');
        refreshTwisty(li, true);
      }
      visible = visible || show;
    }
    return visible;
  };
  walk(explorerTree);
}

function refreshTwisty(li, open) {
  const twisty = li.querySelector(':scope > .tree-row .tw');
  if (!twisty) return;
  clear(twisty);
  twisty.appendChild(icon(open ? 'chevron-down' : 'chevron-right', 14));
}

const filePreviewState = { current: null, kind: null, lang: null, loaded: false, open: false, content: '' };

const filePreviewTools = setupPreviewTools({
  container: $('#file-modal'),
  stage: $('#file-stage'),
  frame: $('#file-frame'),
  select: $('#file-device'),
  maxButton: $('#file-max'),
});

function filePreviewKind(name) {
  if (/\.(html?|svg)$/i.test(name)) return 'frame';
  if (/\.(md|markdown)$/i.test(name)) return 'markdown';
  return null;
}

const CODE_LANGS = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'ts', tsx: 'ts',
  json: 'json',
  css: 'css',
  html: 'html', htm: 'html',
  xml: 'xml', svg: 'xml',
  yml: 'yaml', yaml: 'yaml',
  sh: 'bash', bash: 'bash',
  py: 'python',
};

function filePreviewLang(name) {
  const ext = String(name ?? '').split('.').pop().toLowerCase();
  return CODE_LANGS[ext] || null;
}

function renderCodeView(content, lang) {
  const gutter = $('#file-gutter');
  const node = $('#file-content');
  if (!lang) {
    node.textContent = content;
    if (gutter) gutter.textContent = '';
    return;
  }
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  if (gutter) gutter.textContent = lines.map((_, i) => i + 1).join('\n');
  node.innerHTML = highlight(content, lang);
}

async function openFilePreview(relPath, name) {
  const params = new URLSearchParams({ root: state.cwd, path: relPath });
  const data = await api(`/api/files/content?${params}`).catch((error) => {
    setExplorerStatus(error.message, true);
    return null;
  });
  if (!data) return;
  const code = $('#file-code');
  const lang = filePreviewLang(name);
  filePreviewState.current = { relPath, name };
  filePreviewState.kind = filePreviewKind(name);
  filePreviewState.lang = lang;
  filePreviewState.loaded = false;
  filePreviewState.open = false;
  filePreviewState.content = data.content;

  $('#file-title').textContent = name;
  $('#file-meta').textContent = lang ? `${data.size} bytes · ${lang}` : `${data.size} bytes`;
  renderCodeView(data.content, lang);
  code.classList.toggle('has-lang', Boolean(lang));

  const toggle = $('#file-preview-toggle');
  const device = $('#file-device');
  const maxButton = $('#file-max');
  const modal = $('#file-modal');

  toggle.hidden = !filePreviewState.kind;
  toggle.textContent = 'vista previa';
  device.hidden = true;
  device.value = 'auto';
  maxButton.hidden = false;
  $('#file-frame').src = 'about:blank';
  $('#file-stage').hidden = true;
  $('#file-render').hidden = true;
  $('#file-render').innerHTML = '';
  code.hidden = false;
  filePreviewTools.setMax(false);
  filePreviewTools.applyDevice();

  modal.showModal();
}

$('#file-preview-toggle')?.addEventListener('click', async () => {
  const toggle = $('#file-preview-toggle');
  const code = $('#file-code');
  const stage = $('#file-stage');
  const frame = $('#file-frame');
  const render = $('#file-render');
  const device = $('#file-device');
  const maxButton = $('#file-max');
  const current = filePreviewState.current;
  if (!current) return;

  filePreviewState.open = !filePreviewState.open;
  const off = () => {
    toggle.textContent = 'vista previa';
    code.hidden = false;
    stage.hidden = true;
    render.hidden = true;
    device.hidden = true;
    maxButton.hidden = false;
    $('#file-modal').classList.remove('preview-maximized');
  };
  if (!filePreviewState.open) return off();

  if (filePreviewState.kind === 'markdown') {
    render.innerHTML = renderMarkdown(filePreviewState.content);
    code.hidden = true;
    stage.hidden = true;
    render.hidden = false;
    device.hidden = true;
    maxButton.hidden = false;
    toggle.textContent = 'ver código';
    return;
  }

  device.hidden = false;
  maxButton.hidden = false;
  if (!filePreviewState.loaded) {
    const data = await api('/api/files/preview', {
      method: 'POST',
      body: { root: state.cwd, path: current.relPath },
    }).catch((error) => ({ error: error.message }));
    if (data?.error) {
      setExplorerStatus(data.error, true);
      filePreviewState.open = false;
      return off();
    }
    frame.src = data.url;
    filePreviewState.loaded = true;
    filePreviewTools.applyDevice();
  }
  toggle.textContent = 'ver código';
  code.hidden = true;
  render.hidden = true;
  stage.hidden = false;
});

/* --- explorer panes: estructura / preview / procs ------------------------- */

const xpPanes = { files: $('#xp-files'), preview: $('#xp-preview'), procs: $('#xp-procs'), git: $('#xp-git') };
let explorerMode = 'files';

function setExplorerMode(mode) {
  explorerMode = xpPanes[mode] ? mode : 'files';
  for (const [name, pane] of Object.entries(xpPanes)) pane.hidden = name !== explorerMode;
  document.querySelectorAll('.xtab').forEach((b) => b.classList.toggle('is-active', b.dataset.xp === explorerMode));
  refreshExplorerMode();
}

function refreshExplorerMode() {
  if (!state.explorerOpen) return;
  if (explorerMode === 'files') refreshExplorer();
  else if (explorerMode === 'procs') detectProcs();
  else if (explorerMode === 'git') refreshGit();
  else if (explorerMode === 'preview') syncPreviewTunnel();
}

document.querySelectorAll('.xtab').forEach((tab) => tab.addEventListener('click', () => setExplorerMode(tab.dataset.xp)));

/* preview: iframe del dev server (local o por tunel) */

const previewFrame = $('#preview-frame');
const previewUrlInput = $('#preview-url');
const previewStatusEl = $('#preview-status');

function setPreviewStatus(text, isError = false) {
  setStatusText(previewStatusEl, text, isError);
}

/* Ancho por dispositivo + maximizar, compartido por preview y visor de archivos. */
function setupPreviewTools({ container, stage, frame, select, maxButton, teleport = false }) {
  const applyDevice = () => {
    const value = select?.value || 'auto';
    if (stage) stage.dataset.device = value;
    frame.style.width = value === 'auto' ? '100%' : `${value}px`;
  };
  select?.addEventListener('change', applyDevice);
  // El panel del explorador usa `backdrop-filter`, que crea un containing block
  // y dejaria el `position: fixed` encerrado en la barra. Al maximizar movemos
  // el contenedor a `body` y lo devolvemos a su lugar al restaurar.
  const home = teleport ? container?.parentNode : null;
  const homeAfter = teleport ? container?.nextSibling : null;
  const setMax = (on) => {
    if (teleport && container && home) {
      if (on) document.body.appendChild(container);
      else if (!home.contains(container)) home.insertBefore(container, homeAfter ?? null);
    }
    container?.classList.toggle('preview-maximized', on);
    maxButton?.setAttribute('aria-pressed', String(on));
    if (maxButton) maxButton.title = on ? 'restaurar' : 'maximizar';
  };
  maxButton?.addEventListener('click', () => setMax(!container?.classList.contains('preview-maximized')));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && container?.classList.contains('preview-maximized')) setMax(false);
  });
  return { applyDevice, setMax };
}

const previewTools = setupPreviewTools({
  container: $('#xp-preview'),
  stage: $('#preview-stage'),
  frame: previewFrame,
  select: $('#preview-device'),
  maxButton: $('#preview-max'),
  teleport: true,
});
restorePreviewMax = () => previewTools.setMax(false);

const PREVIEW_URL_KEY = 'tamnora-preview-url';
const PREVIEW_DEVICE_KEY = 'tamnora-preview-device';

/** True si la consola corre en la misma maquina que el server (loopback). */
function isLocalHost() {
  const host = String(location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost');
}

/** Puerto si la URL apunta a loopback (127.0.0.1/localhost/::1). */
function localPortOf(url) {
  const match = String(url ?? '').match(/^https?:\/\/(?:localhost|127(?:\.\d+){3}|\[::1\]):(\d+)/i);
  return match ? Number(match[1]) : 0;
}

function setTunnelUi(tunnel) {
  const closeBtn = $('#preview-close');
  if (closeBtn) closeBtn.hidden = !tunnel;
  if (tunnel) {
    const why = tunnel.provider === 'tailscale' ? 'privado (tailscale)' : tunnel.provider ? tunnel.provider : '';
    setPreviewStatus(`acceso remoto activo: ${tunnel.url}${why ? ` · ${why}` : ''}`);
  }
}

async function syncPreviewTunnel({ load = false } = {}) {
  const data = await api('/api/preview').catch(() => null);
  const tunnel = data?.tunnel || null;
  setTunnelUi(tunnel);
  if (tunnel?.url && load) loadPreview(tunnel.url);
  return tunnel;
}

/** Espera a que el server confirme el tunel si la respuesta del POST se corto. */
async function pollPreviewTunnel(tries = 5, delayMs = 1200) {
  for (let i = 0; i < tries; i++) {
    const data = await api('/api/preview').catch(() => null);
    if (data?.tunnel?.url) return data.tunnel;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}

function loadPreview(url) {
  const value = String(url ?? '').trim();
  if (!value) return setPreviewStatus('Poné una URL (p. ej. http://127.0.0.1:5173).', true);
  previewUrlInput.value = value;
  previewFrame.src = value;
  storage.set(PREVIEW_URL_KEY, value);
  setPreviewStatus(`cargando ${value} …`);
}

/** Abre acceso remoto al puerto (tailscale privado o tunel publico). */
async function openRemoteTunnel(port) {
  const provider = $('#preview-provider')?.value || 'tailscale';
  setPreviewStatus(`abriendo acceso remoto (${provider})…`);
  const data = await api('/api/preview/tunnel', { method: 'POST', body: { port, provider } }).catch((e) => ({ error: e.message }));
  if (data?.error) {
    // La respuesta pudo cortarse (p. ej. la tablet en background): el server pudo
    // haber abierto igual el tunel, asi que lo confirmamos antes de fallar.
    const tunnel = await pollPreviewTunnel();
    if (!tunnel) return setPreviewStatus(`error: ${data.error}`, true);
    setTunnelUi(tunnel);
    return loadPreview(tunnel.url);
  }
  setTunnelUi(data.tunnel);
  loadPreview(data.tunnel.url);
}

$('#preview-open')?.addEventListener('click', () => loadPreview(previewUrlInput.value));
previewUrlInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    loadPreview(previewUrlInput.value);
  }
});
previewFrame?.addEventListener('load', () => {
  if (previewFrame.src) setPreviewStatus(previewFrame.src);
});
$('#preview-tunnel')?.addEventListener('click', () => {
  const match = String(previewUrlInput.value).match(/:(\d+)/);
  const port = match ? Number(match[1]) : 0;
  if (!port) return setPreviewStatus('Poné una URL con puerto (p. ej. http://127.0.0.1:5173).', true);
  openRemoteTunnel(port);
});
$('#preview-close')?.addEventListener('click', async () => {
  await api('/api/preview/tunnel', { method: 'DELETE' }).catch(() => null);
  setTunnelUi(null);
  setPreviewStatus('acceso remoto cerrado.');
});
$('#preview-device')?.addEventListener('change', (event) => storage.set(PREVIEW_DEVICE_KEY, event.target.value));

// Restaurar lo tipeado y el tamano elegido: en la tablet la pagina se recarga
// sola (iOS la descarta en background) y antes se perdia todo el estado.
(function restorePreview() {
  const savedDevice = storage.get(PREVIEW_DEVICE_KEY, '');
  if (savedDevice && $('#preview-device')) $('#preview-device').value = savedDevice;
  previewTools.applyDevice();
  const savedUrl = storage.get(PREVIEW_URL_KEY, '');
  if (savedUrl) previewUrlInput.value = savedUrl;
  syncPreviewTunnel({ load: true });
})();

/* procs: deteccion y dev servers */

const procsListEl = $('#procs-list');
const procsChipsEl = $('#procs-chips');
const procsCwdEl = $('#procs-cwd');
const procsLogEl = $('#procs-log');
let selectedProc = null;

async function detectProcs() {
  clear(procsChipsEl);
  const cwd = state.cwd || '';
  procsCwdEl.textContent = cwd ? `cwd: ${cwd}` : 'sin carpeta';
  const data = await api(`/api/procs/detect?cwd=${encodeURIComponent(cwd)}`).catch(() => null);
  if (!data) return;
  for (const chip of data.chips) {
    const node = button(chip.label, () => startProc(chip), 'xchip');
    if (chip.source === 'project') node.title = 'definido en .tamnora/procs.json';
    if (chip.allowed === false) {
      node.disabled = true;
      node.title = `"${chip.command}" no está en processes.allow`;
    }
    procsChipsEl.appendChild(node);
  }
  if (!data.chips.length) procsChipsEl.appendChild(el('span', 'muted', 'no detecté comandos de dev'));
  else if (data.chips.some((c) => c.source === 'project')) {
    procsChipsEl.appendChild(el('span', 'muted', '· desde .tamnora/procs.json'));
  }
  await refreshProcs();
}

async function refreshProcs() {
  const data = await api('/api/procs').catch(() => null);
  if (!data) return;
  clear(procsListEl);
  if (!data.enabled) {
    procsListEl.appendChild(el('li', 'muted', 'procesos deshabilitados (processes.enabled = false)'));
    return;
  }
  if (!data.procs.length) {
    procsListEl.appendChild(el('li', 'muted', 'sin procesos corriendo'));
  }
  for (const proc of data.procs) {
    const li = el('li', proc.running ? 'active' : '');
    const main = el('div', 'grow');
    main.append(
      el('div', '', `${proc.command} ${(proc.args || []).join(' ')}`),
      el('div', 'pmeta', `${proc.status}${proc.port ? ` · puerto ${proc.port}` : ''}`)
    );
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button('logs', () => { selectedProc = proc.id; refreshProcLog(); }));
    if (proc.port) actions.appendChild(button('preview', () => openProcPreview(proc.port)));
    if (proc.running) actions.appendChild(button('detener', () => stopProc(proc.id), 'btn danger'));
    li.appendChild(actions);
    procsListEl.appendChild(li);
  }
  await renderTunnelRow();
}

/** Fila del tunel activo: no es un proc (lo maneja la ruta preview), pero
 * conviene verlo y poder cerrarlo aca. */
async function renderTunnelRow() {
  const data = await api('/api/preview').catch(() => null);
  const tunnel = data?.tunnel;
  if (!tunnel?.url) return;
  const li = el('li', 'active');
  const main = el('div', 'grow');
  main.append(
    el('div', '', `túnel → puerto ${tunnel.port}`),
    el('div', 'pmeta', `${tunnel.provider || ''} · ${tunnel.url}`)
  );
  li.appendChild(main);
  const actions = el('div', 'pactions');
  actions.appendChild(button('preview', () => { setExplorerMode('preview'); loadPreview(tunnel.url); }));
  actions.appendChild(
    button('detener', async () => { await api('/api/preview/tunnel', { method: 'DELETE' }).catch(() => null); refreshProcs(); }, 'btn danger')
  );
  li.appendChild(actions);
  procsListEl.appendChild(li);
}

/** Preview de un proc: local si la consola corre en la misma maquina, remoto
 * (tailscale/tunel) si se accede desde otro dispositivo. */
async function openProcPreview(port) {
  setExplorerMode('preview');
  if (isLocalHost()) return loadPreview(`http://127.0.0.1:${port}`);
  return openRemoteTunnel(port);
}

async function startProc(chip) {
  const data = await api('/api/procs/start', {
    method: 'POST',
    body: { cwd: chip.cwd || state.cwd, command: chip.command, args: chip.args, port: chip.port },
  }).catch((e) => ({ error: e.message }));
  if (data?.error) {
    procsCwdEl.classList.add('err');
    procsCwdEl.textContent = `error: ${data.error}`;
    return;
  }
  procsCwdEl.classList.remove('err');
  selectedProc = data.proc.id;
  await refreshProcs();
  refreshProcLog();
}

async function stopProc(id) {
  await api(`/api/procs/${id}/stop`, { method: 'POST' }).catch(() => null);
  await refreshProcs();
}

async function refreshProcLog() {
  if (!selectedProc) return;
  const data = await api(`/api/procs/${selectedProc}/logs`).catch(() => null);
  if (!data) return;
  procsLogEl.textContent = (data.logs || []).map((l) => l.text).join('').slice(-4000) || '(sin salida)';
  procsLogEl.scrollTop = procsLogEl.scrollHeight;
}

$('#procs-detect')?.addEventListener('click', detectProcs);

/* git: estado del árbol de trabajo y diffs */

const gitListEl = $('#git-list');
const gitBranchEl = $('#git-branch');
const gitSyncEl = $('#git-sync');
const gitStatusEl = $('#git-status');
const gitFilterEl = $('#git-filter');
const gitModalEl = $('#git-modal');
const gitDiffEl = $('#git-diff');
const gitTitleEl = $('#git-title');
const gitMetaEl = $('#git-meta');
let gitEntries = [];

const GIT_BADGES = {
  modified: { letter: 'M', cls: 'mod' },
  added: { letter: 'A', cls: 'add' },
  deleted: { letter: 'D', cls: 'del' },
  renamed: { letter: 'R', cls: 'ren' },
  untracked: { letter: 'U', cls: 'new' },
  conflicted: { letter: 'C', cls: 'conf' },
  ignored: { letter: 'I', cls: 'ign' },
};

function setGitStatus(text, isError = false) {
  setStatusText(gitStatusEl, text, isError);
}

function gitGroup(entry) {
  const staged = entry.index !== ' ' && entry.index !== '?' && entry.index !== '!';
  const changed =
    entry.status === 'untracked' ||
    (entry.worktree !== ' ' && entry.worktree !== '?' && entry.worktree !== '!');
  return { staged, changed };
}

async function refreshGit() {
  clear(gitListEl);
  gitBranchEl.textContent = '…';
  gitSyncEl.textContent = '';
  if (!state.cwd) return setGitStatus('sin carpeta de trabajo', true);
  setGitStatus('cargando…');
  const data = await api(`/api/git/status?cwd=${encodeURIComponent(state.cwd)}`).catch((error) => {
    setGitStatus(error.message, true);
    return null;
  });
  if (!data) return;
  gitEntries = data.isRepo ? data.entries : [];
  if (!data.isRepo) {
    gitBranchEl.textContent = 'git';
    gitListEl.appendChild(el('li', 'tree-empty muted', 'no es un repositorio git'));
    setGitStatus('sin repositorio');
    return;
  }
  gitBranchEl.textContent = data.branch ?? '(sin rama)';
  gitSyncEl.textContent = [data.ahead ? `↑${data.ahead}` : '', data.behind ? `↓${data.behind}` : '']
    .filter(Boolean)
    .join(' ');
  renderGitList();
}

function renderGitList() {
  clear(gitListEl);
  const query = gitFilterEl.value.trim().toLowerCase();
  const entries = gitEntries.filter(
    (entry) =>
      !query ||
      entry.path.toLowerCase().includes(query) ||
      (entry.origPath ?? '').toLowerCase().includes(query)
  );
  const staged = entries.filter((entry) => gitGroup(entry).staged);
  const changed = entries.filter((entry) => gitGroup(entry).changed);
  if (!entries.length) {
    gitListEl.appendChild(el('li', 'tree-empty muted', gitEntries.length ? 'sin coincidencias' : 'sin cambios'));
  } else {
    renderGitGroup('Preparados', staged, true);
    renderGitGroup('Cambios', changed, false);
  }
  const files = new Set(entries.map((entry) => entry.path)).size;
  setGitStatus(
    entries.length ? `${files} archivo(s) · ${staged.length} preparado(s) · ${changed.length} cambio(s)` : 'sin cambios'
  );
}

function renderGitGroup(title, entries, staged) {
  if (!entries.length) return;
  gitListEl.appendChild(el('li', 'git-group', `${title} (${entries.length})`));
  for (const entry of entries) gitListEl.appendChild(gitRow(entry, staged));
}

function gitRow(entry, staged) {
  const li = el('li', 'git-item');
  const row = el('div', 'git-row');
  const badge = GIT_BADGES[entry.status] ?? GIT_BADGES.modified;
  row.append(
    el('span', `git-badge ${badge.cls}`, badge.letter),
    el('span', 'git-path', entry.origPath ? `${entry.origPath} → ${entry.path}` : entry.path)
  );
  row.addEventListener('click', () => openGitDiff(entry, staged));
  li.appendChild(row);
  return li;
}

async function openGitDiff(entry, staged) {
  if (!gitModalEl) return;
  gitTitleEl.textContent = entry.origPath ? `${entry.origPath} → ${entry.path}` : entry.path;
  gitMetaEl.textContent =
    entry.status === 'untracked' ? 'sin seguimiento' : staged ? 'preparado' : 'cambios';
  gitDiffEl.classList.remove('err');
  gitDiffEl.textContent = 'cargando…';
  gitModalEl.showModal();
  const params = new URLSearchParams({ cwd: state.cwd, path: entry.path });
  if (staged) params.set('staged', '1');
  const data = await api(`/api/git/diff?${params}`).catch((error) => ({ error: error.message }));
  if (data?.error) {
    gitDiffEl.classList.add('err');
    gitDiffEl.textContent = data.error;
    setGitStatus(data.error, true);
    return;
  }
  renderGitDiff(gitDiffEl, data.diff);
}

function renderGitDiff(node, text) {
  const content = String(text ?? '').trimEnd();
  node.textContent = '';
  if (!content) {
    node.textContent = '(sin cambios)';
    return;
  }
  for (const line of content.split('\n')) {
    let cls = 'diff-eq';
    if (line.startsWith('@@')) cls = 'diff-sep';
    else if (/^(diff |index |new file|deleted file|rename |similarity |old mode|new mode|\+\+\+|---)/.test(line)) cls = 'diff-meta';
    else if (line.startsWith('+')) cls = 'diff-add';
    else if (line.startsWith('-')) cls = 'diff-del';
    node.appendChild(el('span', `diff-line ${cls}`, line));
  }
}

gitFilterEl?.addEventListener('input', () => {
  if (explorerMode === 'git' && gitEntries.length) renderGitList();
});

$('#explorer-handle')?.addEventListener('click', () => setExplorerOpen(true));
$('#explorer-close').addEventListener('click', () => setExplorerOpen(false));
$('#explorer-refresh').addEventListener('click', refreshExplorerMode);
explorerFilter.addEventListener('input', applyTreeFilter);
$('#file-close').addEventListener('click', () => $('#file-modal').close());
$('#file-modal').addEventListener('click', (event) => {
  if (event.target === $('#file-modal')) $('#file-modal').close();
});
$('#git-close')?.addEventListener('click', () => gitModalEl?.close());
gitModalEl?.addEventListener('click', (event) => {
  if (event.target === gitModalEl) gitModalEl.close();
});

try {
  setExplorerOpen(storage.get('tamnora-explorer-open') === '1');
} catch {
  setExplorerOpen(false);
}

/* --- reconciliacion: la verdad no depende del canal ------------------------ */

// El canal global lleva el heartbeat de 15 s del server, asi que 30 s son tres
// pings: menos espera cuando lo que se pierde tiempo es que aparezca un permiso
// que te esta esperando.
const CHANNEL_SILENCE_MS = 30000;

let lastState = null;
let reconciling = false;
let reconcileTimer = null;
let syncStale = false;

/**
 * Un solo lugar decide que hacer con el estado remoto.
 *
 * Antes esto estaba repartido entre el canal global y un sweep: dos caminos que
 * se contradijian, lo que hacia que un SSE caido se tradujera en "no me entero
 * de nada". La logica de diff vive en `reconcile.js`, que es puro y testeado.
 *
 * La verdad es `/api/state`: un request corto. Los SSE son atajos de latencia.
 */
async function reconcile({ immediate = false } = {}) {
  if (reconciling) {
    // Si hay una en curso, encadenamos otra: si no, una mutacion que cae justo
    // en medio se pierde.
    if (immediate) state.reconcileAgain = true;
    return;
  }
  reconciling = true;
  try {
    const remote = await api('/api/state');
    syncStale = false;
    renderSyncState();
    applyState(diffState(localState({ panes: state.panes, asks: state.pendingAsks.keys() }), remote));
    lastState = remote;
    scheduleReconcile();
  } catch (error) {
    // Esto antes era un `.catch(() => null)` silencioso: un fallo de red se via
    // exactamente igual que "no hay nada pendiente", y por eso no se podia
    // diagnosticar nada.
    syncStale = true;
    renderSyncState(error);
    scheduleReconcile();
  } finally {
    reconciling = false;
    if (state.reconcileAgain) {
      state.reconcileAgain = false;
      reconcile();
    }
  }
}

function scheduleReconcile() {
  if (reconcileTimer) clearTimeout(reconcileTimer);
  // Con un permiso pendiente hay algo esperandonos: la latencia se nota.
  reconcileTimer = setTimeout(() => reconcile(), pollDelayMs(lastState));
}

function applyState(diff) {
  for (const id of diff.gone) closeTab(id);
  for (const id of diff.toDetach) reloadPane(id);
  for (const id of diff.toAttach) reloadPane(id);
  for (const askId of diff.resolvedAsks) {
    state.pendingAsks.delete(askId);
    // `null` = alguien lo resolvio en otro lado: la tarjeta ya se cerro alla y
    // solo hay que apagarla.
    resolvePermissionCard(state.permissionCards.get(askId), null);
  }
  for (const ask of diff.newAsks) {
    if (state.pendingAsks.has(ask.askId)) continue;
    state.pendingAsks.set(ask.askId, ask);
    toast(`Permiso pendiente: ${ask.name || 'una tool'}${state.panes.has(ask.sessionId) ? '' : ' en otra sesión'}.`);
  }
  // Los permisos pendientes se pintan siempre, sin importar por donde llegaron:
  // asi tambien se ven cuando el canal estaba caido y llego por el snapshot.
  for (const [askId, ask] of state.pendingAsks) {
    const record = state.panes.get(ask.sessionId);
    if (record && !livePermission(askId)) showStandalonePermission(record, ask);
  }
  state.remoteActive = new Set(diff.remoteActive);
  renderSessions(diff.sessions);
  renderTabs();
  renderAlertSignals();
}

/* --- señales de alerta: que se note aun mirando otra cosa ----------------- */

const FAVICON_IDLE = '/favicon.ico';
const FAVICON_SOURCE = '/icons/icon-192x192.png';
let faviconAlert = '';
let faviconAlertPending = null;

/**
 * El favicon de alerta se dibuja sobre una copia del logo (mismo origen), para
 * que el punto rojo combine con el icono real y no con un SVG desincronizado.
 */
function alertFavicon() {
  if (faviconAlert) return Promise.resolve(faviconAlert);
  if (faviconAlertPending) return faviconAlertPending;
  faviconAlertPending = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 64, 64);
        ctx.beginPath();
        ctx.arc(64 - 16, 16, 13, 0, Math.PI * 2);
        ctx.fillStyle = '#d9704a';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(35,26,23,0.9)';
        ctx.stroke();
        faviconAlert = canvas.toDataURL('image/png');
        resolve(faviconAlert);
      } catch {
        resolve(FAVICON_IDLE);
      }
    };
    img.onerror = () => resolve(FAVICON_IDLE);
    img.src = FAVICON_SOURCE;
  });
  return faviconAlertPending;
}

let baseTitle = '';

/**
 * Cuando iOS manda la pestana a background mata los timers y los SSE. El
 * titulo y el favicon son las **unicas** señales que quedan, asi que los dos
 * tienen que marcar que hay un permiso esperando.
 */
function renderAlertSignals() {
  const pending = state.pendingAsks.size + state.pendingQuestions.size;
  if (!baseTitle) baseTitle = document.title;
  const clean = baseTitle.replace(/^\(⚠ \d+\) /, '');
  document.title = pending > 0 ? `(⚠ ${pending}) ${clean}` : clean;
  const link = document.querySelector('link[rel="icon"]');
  if (link) {
    if (pending > 0) alertFavicon().then((href) => { link.href = href; });
    else link.href = FAVICON_IDLE;
  }
}

/* --- canal global: solo latencia ------------------------------------------ */

/**
 * Un SSE por pestana para enterarse al instante. **No decide nada**: dispara
 * `reconcile()`. Si se cae -que es lo normal en un tunel, y lo que hace iOS al
 * mandar la pestana a background- solo perdemos inmediatez, no correctitud.
 */
function handleGlobalEvent(event) {
  // No decide nada: solo pide el estado fresco. El diff es el unico que sabe
  // que hay que hacer.
  if (event === 'run_start' || event === 'run_end' || event === 'permission' || event === 'permission_resolved' || event === 'snapshot') {
    reconcile({ immediate: true });
  }
}

let eventsController = null;
let channelState = 'off';
let channelReason = '';

function renderChannelState() {
  const node = $('#sb-channel');
  if (!node) return;
  if (channelState === 'live') {
    node.hidden = true;
    return;
  }
  node.hidden = false;
  node.className = `sb-channel ${channelState}`;
  node.textContent = channelState === 'off' ? 'sin canal' : 'reconectando…';
  node.title = channelReason
    ? `Canal de eventos caido (${channelReason}). Los cambios llegan igual por sondeo cada ${Math.round(pollDelayMs(lastState) / 1000)} s, pero con retardo.`
    : 'Canal de eventos: sin novedades instantaneas.';
}

/** El sondeo de /api/state tambien puede caerse; eso si hay que verlo. */
function renderSyncState(error) {
  const node = $('#sb-sync');
  if (!node) return;
  node.hidden = !syncStale;
  node.className = 'sb-channel retrying';
  node.textContent = 'sin sincronía';
  node.title = error
    ? `No pude leer el estado del server: ${error.message}. Reintentando cada ${Math.round(pollDelayMs(lastState) / 1000)} s.`
    : 'No pude leer el estado del server. Reintentando.';
}

async function followEvents() {
  if (eventsController && !eventsController.signal.aborted) return;
  const controller = new AbortController();
  eventsController = controller;
  channelState = 'waiting';
  channelReason = '';
  renderChannelState();
  await followRun({
    signal: controller.signal,
    attempts: Infinity,
    backoff: [1000, 2000, 5000, 10000, 15000],
    onRetry: ({ attempt, error }) => {
      channelState = 'retrying';
      channelReason = error?.message ? `${error.message} (intento ${attempt})` : `sin datos (intento ${attempt})`;
      renderChannelState();
    },
    open: (cursor, signal) =>
      openStream('/api/events', { signal, silenceMs: CHANNEL_SILENCE_MS }, (event, data) => {
        channelState = 'live';
        channelReason = '';
        renderChannelState();
        handleGlobalEvent(event, data);
      }),
  })
    .catch((error) => {
      // Un AbortError es que estamos cerrando. Cualquier otra cosa es un bug de
      // la consola: se avisa en vez de dejar un "reconectando" que no dice nada.
      if (error?.name === 'AbortError') return;
      channelState = 'off';
      channelReason = error?.message ?? String(error);
      renderChannelState();
      toast(`Canal de eventos roto: ${error?.message ?? error}`);
    })
    .finally(() => {
      if (eventsController === controller) {
        channelState = 'off';
        renderChannelState();
      }
    });
}

/* --- ciclo de vida --------------------------------------------------------- */

function watchLifecycle() {
  // Volver a `visible` es el momento de reconciliar: iOS congela los timers en
  // background, asi que esperar al proximo tick puede ser Mucho tiempo.
  const wake = () => {
    reconcile({ immediate: true });
    sendPresence();
    if (!eventsController || eventsController.signal.aborted) followEvents();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') wake();
  });
  window.addEventListener('pageshow', wake);
  window.addEventListener('online', wake);
  window.addEventListener('focus', wake);
  // La cache del server dura 10 min: revisar al volver a la pestaña es barato.
  refreshUpdate();
}

/* --- actualizacion de version --------------------------------------------- */

const UPDATE_DISMISS_KEY = 'tamnora-update-dismissed';
const updateBanner = $('#update-banner');
const updateBannerText = $('#update-banner-text');
let updateInfo = null;

function showUpdateBanner(info, { force = false } = {}) {
  if (!updateBanner || !info?.updateAvailable) return;
  if (!force && storage.get(UPDATE_DISMISS_KEY) === String(info.latest)) return;
  updateInfo = info;
  updateBannerText.textContent = `Hay una versión nueva (v${info.latest}); tenés la v${info.current}.`;
  updateBanner.hidden = false;
  const ver = document.querySelector('.brand .ver');
  if (ver) {
    ver.classList.add('has-update');
    ver.title = `Actualización disponible: v${info.latest}`;
  }
}

async function refreshUpdate() {
  if (!updateBanner) return;
  const info = await api('/api/update').catch(() => null);
  if (info?.updateAvailable) showUpdateBanner(info);
}

function dismissUpdate() {
  if (updateInfo?.latest) storage.set(UPDATE_DISMISS_KEY, String(updateInfo.latest));
  if (updateBanner) updateBanner.hidden = true;
}

/** Chequeo manual (click en la version): fuerza la consulta y avisa el resultado. */
async function forceUpdateCheck() {
  const ver = document.querySelector('.brand .ver');
  const original = ver?.textContent;
  if (ver) ver.textContent = '…';
  const info = await api('/api/update?force=1').catch(() => null);
  if (ver) ver.textContent = info?.current ? `v${info.current}` : original;
  if (!info) return toast('No pude consultar la versión.');
  if (info.updateAvailable) {
    showUpdateBanner(info, { force: true });
    toast(`Hay una versión nueva: v${info.latest}`);
  } else if (info.error) {
    toast(`No pude consultar npm: ${info.error}`);
  } else {
    toast(`Estás al día (v${info.current}).`);
  }
}

/** Espera a que el server reiniciado vuelva a responder `/api/health`. */
async function waitServerVersion(tries = 45) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const health = await fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (health?.version) return health.version;
  }
  return '';
}

async function runUpdate() {
  if (!updateInfo) return;
  if (!confirm(`¿Actualizar a la v${updateInfo.latest}? La consola se reinicia sola.`)) return;
  const runBtn = $('#update-run');
  const laterBtn = $('#update-later');
  if (runBtn) runBtn.disabled = true;
  if (laterBtn) laterBtn.disabled = true;
  updateBannerText.textContent = `Actualizando a v${updateInfo.latest}…`;
  const res = await api('/api/update', { method: 'POST' }).catch((error) => ({ error: error.message }));
  if (res?.error) {
    updateBannerText.textContent = `No se pudo actualizar: ${res.error}`;
    if (runBtn) runBtn.disabled = false;
    if (laterBtn) laterBtn.disabled = false;
    return;
  }
  updateBannerText.textContent = 'Instalando la versión nueva… la consola se va a reconectar.';
  const version = await waitServerVersion();
  if (version) {
    updateBannerText.textContent = `Actualizado a v${version}. Recargando…`;
    setTimeout(() => location.reload(), 900);
  } else {
    updateBannerText.textContent = 'No pude confirmar el reinicio. Recargá la página en unos segundos.';
    if (runBtn) runBtn.disabled = false;
    if (laterBtn) laterBtn.disabled = false;
  }
}

$('#update-run')?.addEventListener('click', runUpdate);
$('#update-later')?.addEventListener('click', dismissUpdate);
const brandVerEl = document.querySelector('.brand .ver');
if (brandVerEl) {
  brandVerEl.title = 'buscar actualización';
  brandVerEl.classList.add('ver-action');
  brandVerEl.addEventListener('click', forceUpdateCheck);
}

/* --- boot ---------------------------------------------------------------- */

async function boot() {
  const auth = await api('/api/auth/me').catch(() => null);
  if (auth?.enabled && !auth.authenticated) {
    location.replace('/landing');
    return;
  }
  csrfToken = auth?.csrf || '';
  document.documentElement.dataset.auth = 'ok';

  const health = await api('/api/health').catch(() => null);
  if (health?.cwd) {
    document.title = `Tamnora Console · ${health.cwd}`;
    setCwd(health.cwd);
  }
  if (health?.home) state.home = health.home;
  if (health?.version) {
    const ver = document.querySelector('.brand .ver');
    if (ver) ver.textContent = `v${health.version}`;
  }
  refreshUpdate();
  await refreshProviders();
  await loadModes();
  await loadModels();
  await refreshTranscribe();
  // La config de voz se carga al boot (sin `await`, para no bloquear con el
  // fetch del catálogo de voces): si no, `voz.settings.enabled` queda en el
  // default `false` hasta abrir Ajustes y la narración no arranca al entrar.
  refreshVoz();
  await reconcile();
  await restoreTabs();
  renderAlertSignals();
  followEvents();
  watchLifecycle();
  // Latido de presencia: mantiene frescas las pestañas abiertas (TTL del server).
  setInterval(sendPresence, 30000);
}
boot();
