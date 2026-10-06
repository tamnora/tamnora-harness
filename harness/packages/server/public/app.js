// Tamnora console — dependency-free client for the harness server (terminal theme).

import { renderMarkdown } from './markdown.js';

const $ = (sel) => document.querySelector(sel);
let csrfToken = '';
const state = {
  sessionId: null,
  streaming: false,
  providers: [],
  active: { provider: '', model: '' },
  pendingInput: null,
  permissionCards: new Map(),
  attachments: [],
  home: null,
  cwd: '',
  explorerOpen: false,
  sidebarOpen: true,
  panes: new Map(),
  tabOrder: [],
  activeTab: null,
  collapsedGroups: new Set(),
  queues: new Map(),
};

function setCwd(value) {
  if (!value) return;
  state.cwd = value;
  $('#rail-cwd').textContent = value;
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
  trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  'dots-vertical': ['M12 5h.01', 'M12 12h.01', 'M12 19h.01'],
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

function truncate(value, max = 400) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/* --- HTTP / SSE ---------------------------------------------------------- */

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['x-csrf'] = csrfToken;
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      // keep statusText
    }
    throw new Error(message);
  }
  return res.json();
}

async function streamSse(url, { method = 'GET', body, signal } = {}, onEvent) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['x-csrf'] = csrfToken;
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      // keep statusText
    }
    throw new Error(message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      let event = 'message';
      let data = '';
      let id = null;
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
        else if (line.startsWith('id:')) id = line.slice(3).trim();
      }
      let parsed = {};
      if (data) {
        try {
          parsed = JSON.parse(data);
        } catch {
          parsed = { raw: data };
        }
      }
      onEvent(event, parsed, id);
    }
  }
}

const streamPost = (url, body, onEvent, signal) => streamSse(url, { method: 'POST', body, signal }, onEvent);

/* --- tabs ---------------------------------------------------------------- */

const moreTab = $('#more-tab');
const moreMenu = $('#more-menu');
const moreTabLabel = $('#more-tab-label');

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
  moreTab.classList.toggle('active', name === 'eval' || name === 'runs');
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  hideMoreMenu();
  if (name === 'runs') refreshRuns();
  if (name === 'providers') refreshProviders();
  if (name === 'ajustes') { refreshMcp(); refreshSkills(); refreshChannels(); refreshLimits(); }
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
  { id: 'compact', label: 'Compactar la conversación', hint: '/compact', run: () => runSlash('compact') },
  { id: 'clear', label: 'Limpiar la conversación', hint: '/clear', run: () => runSlash('clear') },
  { id: 'mode', label: 'Cambiar Plan / Build', hint: 'Ctrl+.', run: () => toggleMode() },
  { id: 'settings', label: 'Ajustes del agente (modelo, modo, auto)', run: () => openSettingsModal() },
  { id: 'providers', label: 'Gestionar proveedores', run: () => activateTab('providers') },
  { id: 'ajustes', label: 'MCP y Skills (ajustes)', run: () => activateTab('ajustes') },
  { id: 'explorer', label: 'Mostrar u ocultar archivos', run: () => setExplorerOpen(!state.explorerOpen) },
  { id: 'sidebar', label: 'Mostrar u ocultar sesiones', run: () => setSidebarOpen(!state.sidebarOpen) },
  { id: 'theme', label: 'Cambiar tema', run: () => applyTheme(document.documentElement.dataset.theme === 'paper' ? 'dark' : 'paper') },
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
    (c) => !q || c.label.toLowerCase().includes(q) || c.id.includes(q)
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
  updateStatus();
}

function modeLabel(id) {
  const option = [...modeSelect.options].find((o) => o.value === id);
  return option ? option.textContent : id;
}

async function setMode(id, { persist = true } = {}) {
  if (![...modeSelect.options].some((o) => o.value === id)) return;
  modeSelect.value = id;
  if (persist) await api('/api/settings', { method: 'PUT', body: { mode: id } }).catch(() => null);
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

function updateStatus(extra = {}) {
  const p = state.providers.find((x) => x.id === state.active.provider);
  $('#sb-mode').textContent = modeLabel(modeSelect.value) || 'Build';
  $('#sb-provider').textContent = p ? `${p.id}` : state.active.provider || '—';
  $('#sb-model').textContent = state.active.model || '—';
  if (extra.rounds !== undefined) $('#sb-rounds').textContent = `${extra.rounds} rondas`;
  if (extra.stopReason) $('#sb-rounds').textContent = extra.stopReason;
  if (extra.running) $('#sb-rounds').textContent = 'pensando…';
}

const themeToggle = $('#theme-toggle');
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.title = theme === 'paper' ? 'cambiar a oscuro' : 'cambiar a papel';
  try {
    localStorage.setItem('tamnora-console-theme', theme);
  } catch {
    // storage unavailable
  }
}
themeToggle.addEventListener('click', () =>
  applyTheme(document.documentElement.dataset.theme === 'paper' ? 'dark' : 'paper')
);
applyTheme(document.documentElement.dataset.theme || 'paper');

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
  try {
    return localStorage.getItem('tamnora-sidebar-open') !== '0';
  } catch {
    return true;
  }
}

function persistLayout() {
  try {
    localStorage.setItem(
      'tamnora-panel-widths',
      JSON.stringify({ sidebar: panels.sidebar.width, explorer: panels.explorer.width })
    );
  } catch {
    // storage unavailable
  }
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
    try {
      localStorage.setItem('tamnora-sidebar-open', open ? '1' : '0');
    } catch {
      // storage unavailable
    }
  }
}

function initLayout() {
  let widths = {};
  try {
    widths = JSON.parse(localStorage.getItem('tamnora-panel-widths') || '{}');
  } catch {
    widths = {};
  }
  if (Number(widths.sidebar)) panels.sidebar.width = Math.min(panels.sidebar.max, Math.max(panels.sidebar.min, widths.sidebar));
  if (Number(widths.explorer)) panels.explorer.width = Math.min(panels.explorer.max, Math.max(panels.explorer.min, widths.explorer));
  try {
    state.collapsedGroups = new Set(JSON.parse(localStorage.getItem('tamnora-collapsed-groups') || '[]'));
  } catch {
    state.collapsedGroups = new Set();
  }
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

async function loadModels({ save = false } = {}) {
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
  if (state.active.model && models.some((m) => m.id === state.active.model)) {
    modelSelect.value = state.active.model;
  } else {
    modelSelect.value = models[0].id;
    if (save) await saveSettings({ model: modelSelect.value });
  }
  modelSelect.disabled = false;
  updateStatus();
  renderTokens();
}

providerSelect.addEventListener('change', async () => {
  await saveSettings({ provider: providerSelect.value });
  await loadModels({ save: true });
});
modelSelect.addEventListener('change', () => saveSettings({ model: modelSelect.value }));

/* --- chat ---------------------------------------------------------------- */

const blankPane = $('#messages');
const panesEl = $('#panes');
const tabbarEl = $('#tabbar');
const chatForm = $('#chat-form');
const chatInput = $('#chat-input');
const submitBtn = chatForm.querySelector('button[type="submit"]');
const stopBtn = $('#stop-btn');
const controllers = new Map();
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
  trigger.appendChild(icon('dots-vertical', 16));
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

function editMessage(message) {
  const id = messageId(message);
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
  waiting: { cls: 'loader-thinking', label: 'esperando aprobación…' },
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

function addToolCard(message, name, args, { callId = null, open = null, round = null } = {}) {
  const collapsed = open === null ? isReadOnlyTool(name) : !open;
  const card = el('details', 'tool-card running');
  card.open = !collapsed;
  if (round != null) card.dataset.round = String(round);
  const head = el('summary', 'tool-head');
  const glyph = el('span', 'tool-glyph', '⏺');
  const argsEl = el('span', 'tool-args', toolSummary(name, args));
  head.append(glyph, el('span', 'tool-name', name), argsEl);
  const out = el('div', 'tool-out');
  const more = button('ver completo', () => loadFullToolResult(entry, message), 'tool-more');
  more.hidden = true;
  card.append(head, out, more);
  message.tools.appendChild(card);
  ensureToolsToggle(message);
  scrollMessages(paneOf(message));

  const entry = { card, out, glyph, argsEl, more, callId, full: false, truncated: false };
  card.addEventListener('toggle', () => {
    if (card.open && entry.truncated && !entry.full) loadFullToolResult(entry, message);
  });
  return entry;
}

function addPermissionCard(message, data) {
  const card = el('div', 'perm-card');
  const head = el('div', 'perm-head');
  head.append(el('span', 'perm-icon', '⚠'), el('span', 'perm-title', `permiso para ${data.name}`));
  const args = el('div', 'perm-args', truncate(JSON.stringify(data.args ?? {}), 400));
  const actions = el('div', 'perm-actions');
  const verdict = el('span', 'muted', 'requiere aprobación');
  const buttons = {
    deny: button('denegar', () => decide(false, 'once'), 'btn'),
    once: button('permitir una vez', () => decide(true, 'once'), 'btn primary'),
    always: button('autorizar todo', () => decide(true, 'session'), 'btn'),
  };
  actions.append(verdict, el('span', 'spacer'), buttons.deny, buttons.once, buttons.always);
  card.append(head, args, actions);
  message.tools.appendChild(card);
  scrollMessages(paneOf(message));
  state.permissionCards.set(data.askId, { card, verdict, buttons });

  async function decide(allow, scope) {
    for (const btn of Object.values(buttons)) btn.disabled = true;
    card.classList.remove('pending');
    card.classList.add('collapsed', allow ? 'approved' : 'denied');
    card.querySelector('.perm-icon').textContent = allow ? '✓' : '✗';
    verdict.textContent =
      allow && scope === 'session' ? 'autorizado para toda la sesión' : allow ? 'aprobado' : 'denegado';
    if (allow && scope === 'session') yesInput.checked = true;
    await api(`/api/permissions/${encodeURIComponent(data.askId)}`, {
      method: 'POST',
      body: { allow, scope },
    }).catch(() => {});
  }
  card.classList.add('pending');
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

function renderStored(message, pane) {
  if (message.agent_id) return;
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
      const tool = addToolCard(bubble, name, parseToolArgs(call), { callId: call.id, open: false });
      tool.card.classList.remove('running');
      tool.card.classList.add('done');
      tool.glyph.textContent = '✓';
      if (call.id) toolCardIndex.set(call.id, tool);
    }
  } else if (message.role === 'tool') {
    const tool = toolCardIndex.get(message.tool_call_id);
    if (!tool) return;
    const failed = /^Error|^Permiso denegado/i.test(String(message.content));
    const { preview, truncated } = previewText(message.content);
    renderToolOut(tool.out, preview);
    tool.card.classList.remove('running');
    tool.card.classList.toggle('failed', failed);
    if (!failed) tool.card.classList.add('done');
    tool.glyph.textContent = failed ? '✗' : '✓';
    tool.truncated = truncated;
    if (truncated) tool.more.hidden = false;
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

function persistCollapsedGroups() {
  try {
    localStorage.setItem('tamnora-collapsed-groups', JSON.stringify([...state.collapsedGroups]));
  } catch {
    // storage unavailable
  }
}

function persistTabs() {
  try {
    localStorage.setItem('tamnora-open-tabs', JSON.stringify({ ids: state.tabOrder, active: state.activeTab }));
  } catch {
    // storage unavailable
  }
}

async function refreshSessions() {
  const data = await api('/api/sessions').catch(() => ({ sessions: [] }));
  clear(sessionsEl);
  const groups = new Map();
  for (const session of data.sessions) {
    const key = session.cwd || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(session);
  }
  for (const [key, items] of groups) {
    const groupLi = el('li', 'session-group');
    const head = el('div', 'group-head');
    const collapsed = state.collapsedGroups.has(key);
    const twisty = el('span', 'tw');
    twisty.appendChild(icon(collapsed ? 'chevron-right' : 'chevron-down', 14));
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
    list.hidden = collapsed;
    head.addEventListener('click', () => {
      const nowCollapsed = !state.collapsedGroups.has(key);
      if (nowCollapsed) state.collapsedGroups.add(key);
      else state.collapsedGroups.delete(key);
      persistCollapsedGroups();
      list.hidden = nowCollapsed;
      clear(twisty);
      twisty.appendChild(icon(nowCollapsed ? 'chevron-right' : 'chevron-down', 14));
    });
    for (const session of items) {
      const li = el('li', `session-item${session.id === state.sessionId ? ' active' : ''}`);
      li.appendChild(el('span', 'session-title', session.title || '(sin título)'));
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
  if (!data.sessions.length) sessionsEl.appendChild(el('li', 'muted', 'sin sesiones'));
}

function closeSessionsOf(cwd) {
  for (const [id, record] of [...state.panes]) {
    if ((record.cwd || '') === (cwd || '')) closeTab(id);
  }
}

async function removeSession(session) {
  const name = session.title || '(sin título)';
  if (!window.confirm(`¿Eliminar la sesión "${name}"? No se puede deshacer.`)) return;
  const error = await api(`/api/sessions/${session.id}`, { method: 'DELETE' }).then(() => null).catch((e) => e);
  if (error) return notify(`No se pudo eliminar: ${error.message}`, 'notice err');
  if (state.panes.has(session.id)) closeTab(session.id);
  refreshSessions();
}

async function removeProject(cwd, count) {
  const label = cwd ? basename(cwd) : 'sin carpeta';
  if (!window.confirm(`¿Eliminar ${count} sesión(es) del proyecto "${label}"? No se tocan los archivos del disco.`)) return;
  const error = await api(`/api/projects?cwd=${encodeURIComponent(cwd ?? '')}`, { method: 'DELETE' })
    .then(() => null)
    .catch((e) => e);
  if (error) return notify(`No se pudo eliminar el proyecto: ${error.message}`, 'notice err');
  closeSessionsOf(cwd);
  refreshSessions();
}

/* --- session tabs --------------------------------------------------------- */

function registerSession(session, messages = [], tokens = { in: 0, out: 0 }, running = false) {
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
  return record;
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
  registerSession(data.session, data.messages, data.tokens, data.running);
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
  auditStatus(record);
  updateStatus();
  renderTokens();
  renderQueue(id);
  renderTabs();
  refreshSessions();
  persistTabs();
  chatInput.focus();
}

function updateSubmitLabel(working) {
  if (!submitBtn) return;
  submitBtn.textContent = working ? 'encolar' : 'enviar';
  submitBtn.title = working ? 'El agente está trabajando: se envía al terminar' : '';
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
  if (record) record.working = working;
  renderTabs();
  if (id === state.sessionId) {
    submitBtn.disabled = false;
    updateSubmitLabel(working);
    if (stopBtn) stopBtn.hidden = !working;
    $('#sb-rounds').textContent = working ? '' : 'listo';
    $('#sb-rounds').classList.toggle('running', working);
    renderFooterActivity(working ? 'thinking' : null);
  }
}

async function restoreTabs() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem('tamnora-open-tabs') || 'null');
  } catch {
    saved = null;
  }
  const ids = Array.isArray(saved?.ids) ? saved.ids : [];
  for (const id of ids) {
    if (state.panes.has(id)) continue;
    const data = await api(`/api/sessions/${id}`).catch(() => null);
    if (data) registerSession(data.session, data.messages, data.tokens, data.running);
  }
  const active = saved?.active && state.panes.has(saved.active) ? saved.active : state.tabOrder[state.tabOrder.length - 1];
  if (active) activateSession(active);
  else renderTabs();
}

$('#new-session').addEventListener('click', () => {
  if (isMobile()) setSidebarOpen(false);
  openFolderPicker();
});

const INIT_PROMPT =
  'Analizá este proyecto (estructura, stack, convenciones, comandos de build/test) y creá o actualizá un archivo AGENTS.md en la raíz con instrucciones claras para futuros agentes. Inspeccioná archivos reales antes de escribir.';

function createChatTurn(pane, sessionKey) {
  const turn = {
    pane,
    sessionKey,
    active: null,
    sawText: false,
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
    agent.lastTool = addToolCard(agent.message, data.name, data.args, { callId: data.id });
  } else if (event === 'tool_result') {
    if (agent.lastTool) {
      const failed = data.failed ?? /^Error|^Permiso denegado/i.test(String(data.preview ?? data.result));
      renderToolOut(agent.lastTool.out, data.preview ?? data.result);
      agent.lastTool.card.classList.remove('running');
      agent.lastTool.card.classList.toggle('failed', failed);
      if (!failed) agent.lastTool.card.classList.add('done');
      agent.lastTool.glyph.textContent = failed ? '✗' : '✓';
      if (data.truncated) {
        agent.lastTool.truncated = true;
        agent.lastTool.more.hidden = false;
      }
    }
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
  const btn = el('button', 'chip', data.wrappedUp ? '↻ Continuar el trabajo' : '↻ Continuar');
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
    turn.lastTool = addToolCard(target, data.name, data.args, { callId: data.id });
  } else if (event === 'tool_result') {
    setActivity(turn.assistant(), 'thinking');
    if (turn.lastTool) {
      const failed = data.failed ?? /^Error|^Permiso denegado/i.test(String(data.preview ?? data.result));
      renderToolOut(turn.lastTool.out, data.preview ?? data.result);
      turn.lastTool.card.classList.remove('running');
      turn.lastTool.card.classList.toggle('failed', failed);
      if (!failed) turn.lastTool.card.classList.add('done');
      turn.lastTool.glyph.textContent = failed ? '✗' : '✓';
      if (data.truncated) {
        turn.lastTool.truncated = true;
        turn.lastTool.more.hidden = false;
      }
    }
  } else if (event === 'permission') {
    setActivity(turn.assistant(), 'waiting');
    addPermissionCard(turn.assistant(), data);
  } else if (event === 'permission_resolved') {
    setActivity(turn.assistant(), 'thinking');
    const entry = state.permissionCards.get(data.askId);
    if (entry && entry.verdict.textContent === 'requiere aprobación') {
      entry.card.classList.add('collapsed', data.allow ? 'approved' : 'denied');
      entry.card.classList.remove('pending');
      entry.card.querySelector('.perm-icon').textContent = data.allow ? '✓' : '✗';
      entry.verdict.textContent = data.allow ? 'aprobado' : 'denegado (sin respuesta)';
      for (const btn of Object.values(entry.buttons)) btn.disabled = true;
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
  await renderPane(sessionKey);
  const controller = new AbortController();
  controllers.set(sessionKey, controller);
  if (record) setWorking(sessionKey, true);
  const turn = createChatTurn(pane, sessionKey);
  try {
    await streamSse(
      `/api/sessions/${sessionKey}/stream?from=0`,
      { signal: controller.signal },
      (event, data) => handleChatEvent(event, data, turn)
    );
  } catch {
    // si falla la reconexion, el historial persistido queda visible
  } finally {
    controllers.delete(sessionKey);
    if (state.panes.get(sessionKey) === record) setWorking(sessionKey, false);
    setActivity(turn.active, null);
    refreshSessions();
  }
}

function contextTokensForRequest() {
  const context = Number(modelSelect.selectedOptions[0]?.dataset.context) || 0;
  return context ? Math.floor(context * 0.8) : undefined;
}

async function startTurn(sessionKey, pane, input, images) {
  const user = addMessage('user', input || `(${images.length} imagen${images.length > 1 ? 'es' : ''})`, pane);
  appendImages(user, images);
  const turn = createChatTurn(pane, sessionKey);
  turn.active = addMessage('assistant', '', pane);
  setMessageMode(turn.active, turn.turnMode);
  const controller = new AbortController();
  controllers.set(sessionKey, controller);
  setWorking(sessionKey, true);

  try {
    await streamPost(
      '/api/chat',
      {
        input: input || '(imagen adjunta)',
        images: images.length ? images : undefined,
        sessionId: sessionKey,
        provider: providerSelect.value || undefined,
        model: modelSelect.value || undefined,
        mode: modeSelect.value || undefined,
        yes: yesInput.checked ? true : undefined,
        contextTokens: contextTokensForRequest(),
      },
      (event, data) => handleChatEvent(event, data, turn),
      controller.signal
    );
  } catch (error) {
    if (error.name === 'AbortError') {
      setActivity(turn.active, null);
      setText(turn.assistant(), '⏹ cancelado.');
    } else {
      const detail = await api(`/api/sessions/${sessionKey}`).catch(() => null);
      if (detail?.running) {
        controllers.delete(sessionKey);
        setWorking(sessionKey, false);
        await attachRun(sessionKey, pane);
      } else {
        setActivity(turn.active, null);
        setText(turn.assistant(), `Error: ${error.message}`);
      }
    }
  } finally {
    controllers.delete(sessionKey);
    setActivity(turn.active, null);
    setWorking(sessionKey, false);
    refreshSessions();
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
    const outcome = await runCommand(name, arg);
    if (!outcome || outcome.handled) {
      chatInput.value = '';
      return;
    }
    input = outcome.input ?? input;
  }
  if (!input && !images.length) return;
  if (!state.sessionId) {
    state.pendingInput = input;
    openFolderPicker();
    return;
  }

  // Si el agente está trabajando, el mensaje queda en cola y se envía solo.
  if (current?.working) {
    enqueueMessage(state.sessionId, input, images);
    chatInput.value = '';
    state.attachments = [];
    renderAttachments();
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
  stopBtn.addEventListener('click', () => {
    const id = state.sessionId;
    if (id) api(`/api/sessions/${id}/stop`, { method: 'POST' }).catch(() => {});
    const controller = controllers.get(id);
    if (controller) controller.abort();
  });
}

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage();
});
chatInput.addEventListener('keydown', (event) => {
  if (handleSlashKey(event)) return;
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});
chatInput.addEventListener('input', onChatInputChanged);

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
  ['/compact', 'resumir la conversación y liberar contexto'],
  ['/clear', 'borrar los mensajes de esta sesión'],
  ['/cwd', 'mostrar la carpeta de trabajo'],
  ['/kill <puerto>', 'matar el proceso que escucha en un puerto'],
  ['/help', 'mostrar esta ayuda'],
];

function notify(markdown, kind = 'notice') {
  const message = addMessage('assistant', '');
  message.textEl.classList.add(kind);
  message.textEl.innerHTML = renderMarkdown(markdown);
  scrollMessages();
  return message;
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
    case 'kill': {
      const port = Number(arg);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        notify('Uso: `/kill <puerto>`, por ejemplo `/kill 3000`.', 'notice err');
        return { handled: true };
      }
      const out = await api('/api/procs/kill', { method: 'POST', body: { port } }).catch((error) => ({
        error: error.message,
      }));
      if (out.error) notify(`No se pudo matar el puerto ${port}: ${out.error}`, 'notice err');
      else if (!out.pids.length) notify(`No hay ningún proceso escuchando en el puerto ${port}.`);
      else if (out.killed.length) notify(`Puerto ${port}: maté el PID ${out.killed.join(', ')}.`);
      else notify(`Puerto ${port}: no se pudo matar (PID ${out.errors.join(', ')}).`, 'notice err');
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
    case 'compact': {
      if (!state.sessionId) return needSession();
      notify('Compactando la conversación…');
      const out = await api(`/api/sessions/${state.sessionId}/compact`, { method: 'POST' }).catch((error) => ({
        error: error.message,
      }));
      clear(activePane);
      if (out.error) notify(`No se pudo compactar: ${out.error}`, 'notice err');
      else notify(`Contexto compactado. Resumen guardado:\n\n${out.summary}`);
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
  slashMatches = slashCommandEntries().filter((entry) => entry.name.slice(1).toLowerCase().startsWith(query));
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

const DEFAULT_CWD_KEY = 'tamnora-default-cwd';
let folderPickerMode = 'session';

function readDefaultCwd() {
  try {
    return localStorage.getItem(DEFAULT_CWD_KEY) || '';
  } catch {
    return '';
  }
}

function writeDefaultCwd(value) {
  try {
    if (value) localStorage.setItem(DEFAULT_CWD_KEY, value);
    else localStorage.removeItem(DEFAULT_CWD_KEY);
  } catch {
    // storage unavailable
  }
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

function setFolderStatus(text, cls = '') {
  folderStatusEl.className = `summary ${cls}`.trim();
  folderStatusEl.textContent = text;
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
  const created = await api('/api/sessions', { method: 'POST', body: { title, cwd } }).catch((error) => ({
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
  const active = state.active.provider;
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
    li.appendChild(button('usar', (event) => { event.stopPropagation(); useProvider(p.id); }));
    li.appendChild(button('editar', (event) => { event.stopPropagation(); openProviderForm(p); }));
    if (p.stored) li.appendChild(button('borrar', (event) => { event.stopPropagation(); removeProvider(p.id); }, 'btn danger'));
    li.addEventListener('click', () => openProviderForm(p));
    providerListEl.appendChild(li);
  }
}

async function useProvider(id) {
  await saveSettings({ provider: id });
  await loadModels({ save: true });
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
  const node = $('#pf-status');
  node.className = `summary ${cls}`.trim();
  node.textContent = text;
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
  if (!confirm(`¿Borrar la configuración de "${id}"?`)) return;
  await api(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
  await refreshProviders();
  await loadModels();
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
const mcpModal = $('#mcp-modal');
const mcpForm = $('#mcp-form');
const skillListEl = $('#skill-list');
const skillModal = $('#skill-modal');
const skillForm = $('#skill-form');
const tgTokenEl = $('#tg-token');
const tgChatsEl = $('#tg-chats');
const tgTranscribeEl = $('#tg-transcribe');
const tgTranscribeProviderEl = $('#tg-transcribe-provider');
const tgStatusEl = $('#tg-status');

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
  elNode.className = `summary ${cls}`.trim();
  elNode.textContent = text;
}

async function refreshMcp({ connect = false } = {}) {
  const data = await api(`/api/mcp${connect ? '?connect=1' : ''}`).catch(() => null);
  if (!data) return;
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
    li.appendChild(button(s.enabled ? 'deshabilitar' : 'habilitar', (event) => { event.stopPropagation(); toggleMcp(s); }));
    li.appendChild(button('editar', (event) => { event.stopPropagation(); openMcpForm(s); }));
    if (s.source !== 'config') li.appendChild(button('borrar', (event) => { event.stopPropagation(); removeMcp(s.id); }, 'btn danger'));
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
  await api(`/api/mcp/servers/${encodeURIComponent(server.id)}`, {
    method: 'PUT',
    body: {
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      url: server.url,
      env: server.env,
      enabled: !server.enabled,
    },
  }).catch((error) => notify(`No se pudo actualizar MCP: ${error.message}`, 'notice err'));
  refreshMcp();
}

async function removeMcp(id) {
  if (!window.confirm(`¿Eliminar el servidor MCP "${id}"?`)) return;
  const error = await api(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: 'DELETE' })
    .then(() => null)
    .catch((e) => e);
  if (error) return notify(`No se pudo eliminar: ${error.message}`, 'notice err');
  refreshMcp();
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
    li.appendChild(button(s.enabled ? 'deshabilitar' : 'habilitar', (event) => { event.stopPropagation(); toggleSkill(s.id); }));
    li.appendChild(button('editar', (event) => { event.stopPropagation(); openSkillForm(s.id); }));
    if (s.removable) li.appendChild(button('borrar', (event) => { event.stopPropagation(); removeSkill(s.id); }, 'btn danger'));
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
  const error = await api(`/api/skills/${encodeURIComponent(id)}/toggle`, { method: 'POST' })
    .then(() => null)
    .catch((e) => e);
  if (error) return notify(`No se pudo cambiar la skill: ${error.message}`, 'notice err');
  refreshSkills();
}

async function removeSkill(id) {
  if (!window.confirm(`¿Eliminar la skill "${id}"?`)) return;
  const error = await api(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' })
    .then(() => null)
    .catch((e) => e);
  if (error) return notify(`No se pudo eliminar: ${error.message}`, 'notice err');
  refreshSkills();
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

async function importMcp() {
  const input = $('#mcp-import');
  const value = input.value.trim();
  if (!value) return;
  setStatus('#mcp-import-status', 'importando…');
  const payload = value.startsWith('{')
    ? { json: value }
    : /^https?:\/\//i.test(value)
      ? { url: value }
      : { name: value };
  const data = await api('/api/mcp/import', { method: 'POST', body: payload }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mcp-import-status', data.error, 'err');
  input.value = '';
  const required = (data.requiredEnv ?? []).length ? ` · requiere env: ${data.requiredEnv.join(', ')}` : '';
  setStatus('#mcp-import-status', `Importado ${data.imported}${required}`, 'ok');
  refreshMcp();
}

async function importSkill() {
  const input = $('#skill-import');
  const ref = input.value.trim();
  if (!ref) return;
  setStatus('#skill-import-status', 'importando desde GitHub…');
  const data = await api('/api/skills/import', { method: 'POST', body: { ref } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#skill-import-status', data.error, 'err');
  input.value = '';
  setStatus('#skill-import-status', `Importada ${data.installed} (${data.source})`, 'ok');
  refreshSkills();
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
  $('#mcp-reload').addEventListener('click', () => refreshMcp({ connect: true }));
  $('#tg-save')?.addEventListener('click', submitChannel);
  $('#tg-test')?.addEventListener('click', testChannel);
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
  evalSummary.className = `summary ${cls}`.trim();
  evalSummary.textContent = text;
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
  explorerStatus.textContent = text;
  explorerStatus.classList.toggle('err', isError);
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
  try {
    localStorage.setItem('tamnora-explorer-open', open ? '1' : '0');
  } catch {
    // storage unavailable
  }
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

const filePreviewState = { current: null, kind: null, loaded: false, open: false, content: '' };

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

async function openFilePreview(relPath, name) {
  const params = new URLSearchParams({ root: state.cwd, path: relPath });
  const data = await api(`/api/files/content?${params}`).catch((error) => {
    setExplorerStatus(error.message, true);
    return null;
  });
  if (!data) return;
  $('#file-title').textContent = name;
  $('#file-meta').textContent = `${data.size} bytes`;
  $('#file-content').textContent = data.content;

  const toggle = $('#file-preview-toggle');
  const device = $('#file-device');
  const maxButton = $('#file-max');
  const modal = $('#file-modal');
  filePreviewState.current = { relPath, name };
  filePreviewState.kind = filePreviewKind(name);
  filePreviewState.loaded = false;
  filePreviewState.open = false;
  filePreviewState.content = data.content;

  toggle.hidden = !filePreviewState.kind;
  toggle.textContent = 'vista previa';
  device.hidden = true;
  device.value = 'auto';
  maxButton.hidden = true;
  $('#file-frame').src = 'about:blank';
  $('#file-stage').hidden = true;
  $('#file-render').hidden = true;
  $('#file-render').innerHTML = '';
  $('#file-content').hidden = false;
  modal.classList.remove('preview-maximized');
  filePreviewTools.applyDevice();

  modal.showModal();
}

$('#file-preview-toggle')?.addEventListener('click', async () => {
  const toggle = $('#file-preview-toggle');
  const content = $('#file-content');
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
    content.hidden = false;
    stage.hidden = true;
    render.hidden = true;
    device.hidden = true;
    maxButton.hidden = true;
    $('#file-modal').classList.remove('preview-maximized');
  };
  if (!filePreviewState.open) return off();

  if (filePreviewState.kind === 'markdown') {
    render.innerHTML = renderMarkdown(filePreviewState.content);
    content.hidden = true;
    stage.hidden = true;
    render.hidden = false;
    device.hidden = true;
    maxButton.hidden = true;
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
  content.hidden = true;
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
}

document.querySelectorAll('.xtab').forEach((tab) => tab.addEventListener('click', () => setExplorerMode(tab.dataset.xp)));

/* preview: iframe del dev server (local o por tunel) */

const previewFrame = $('#preview-frame');
const previewUrlInput = $('#preview-url');
const previewStatusEl = $('#preview-status');

function setPreviewStatus(text, isError = false) {
  previewStatusEl.textContent = text;
  previewStatusEl.classList.toggle('err', isError);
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
previewTools.applyDevice();

function loadPreview(url) {
  const value = String(url ?? '').trim();
  if (!value) return setPreviewStatus('Poné una URL (p. ej. http://127.0.0.1:5173).', true);
  previewUrlInput.value = value;
  previewFrame.src = value;
  setPreviewStatus(`cargando ${value} …`);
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
$('#preview-tunnel')?.addEventListener('click', async () => {
  const match = String(previewUrlInput.value).match(/:(\d+)/);
  const port = match ? Number(match[1]) : 0;
  if (!port) return setPreviewStatus('Poné una URL con puerto (p. ej. http://127.0.0.1:5173).', true);
  setPreviewStatus('abriendo túnel público…');
  const data = await api('/api/preview/tunnel', { method: 'POST', body: { port } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setPreviewStatus(`error: ${data.error}`, true);
  loadPreview(data.tunnel.url);
  setPreviewStatus(`túnel público: ${data.tunnel.url}`);
});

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
  for (const chip of data.chips) procsChipsEl.appendChild(button(chip.label, () => startProc(chip), 'xchip'));
  if (!data.chips.length) procsChipsEl.appendChild(el('span', 'muted', 'no detecté comandos de dev'));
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
    return;
  }
  for (const proc of data.procs) {
    const li = el('li', proc.running ? 'active' : '');
    const main = el('div', 'grow');
    main.append(
      el('div', '', `${proc.command} ${(proc.args || []).join(' ')}`),
      el('div', 'pmeta', `${proc.status}${proc.port ? ` · puerto ${proc.port}` : ''}`)
    );
    li.appendChild(main);
    li.appendChild(button('logs', () => { selectedProc = proc.id; refreshProcLog(); }));
    if (proc.port) li.appendChild(button('preview', () => { setExplorerMode('preview'); loadPreview(`http://127.0.0.1:${proc.port}`); }));
    if (proc.running) li.appendChild(button('detener', () => stopProc(proc.id), 'btn danger'));
    procsListEl.appendChild(li);
  }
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
  gitStatusEl.textContent = text;
  gitStatusEl.classList.toggle('err', isError);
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
  setExplorerOpen(localStorage.getItem('tamnora-explorer-open') === '1');
} catch {
  setExplorerOpen(false);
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
  await refreshProviders();
  await loadModes();
  await loadModels();
  await refreshSessions();
  await restoreTabs();
}
boot();
