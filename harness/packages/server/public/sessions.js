import {
  addMessage,
  addPermissionCard,
  attachRun,
  basename,
  chatInput,
  idleWaiters,
  interruptBtn,
  livePermission,
  panesEl,
  persistTabs,
  presenceClosed,
  refreshSessions,
  renderFooterActivity,
  renderQueue,
  renderStoredMessages,
  showPane,
  showStandaloneQuestion,
  stopBtn,
  syncComposerCompact,
  submitBtn,
  tabbarEl,
} from './chat.js';
import {
  applySessionAgent,
  isMobile,
  openFolderPicker,
  renderTokens,
  setCwd,
  setSidebarOpen,
  updateStatus,
} from './chrome.js';
import { notify } from './commands.js';
import { $, api, clear, el, icon, state, storage } from './core.js';
import { renderAlertSignals } from './system.js';
import { rerenderJobs } from './jobs.js';

/* --- session tabs --------------------------------------------------------- */

// Mensajes por pagina al abrir una sesion. El historial completo puede ser de
// varios MB; la consola baja solo lo ultimo y el resto se pide con el boton.
export const PAGE_SIZE = 60;

/** Boton para traer los mensajes mas viejos, arriba de todo del pane. */
export function renderOlderButton(record) {
  if (!record?.el) return;
  const previo = record.el.querySelector(':scope > .load-older');
  if (!record.hasMore) {
    previo?.remove();
    return;
  }
  if (previo) return;
  const btn = el('button', 'load-older');
  btn.type = 'button';
  btn.textContent = 'cargar mensajes anteriores';
  btn.addEventListener('click', () => loadOlder(record, btn));
  record.el.prepend(btn);
}

async function loadOlder(record, btn) {
  if (!record?.hasMore || btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'cargando…';
  const data = await api(`/api/sessions/${record.id}?limit=${PAGE_SIZE}&before=${record.oldestCursor}`).catch(
    (error) => ({ error })
  );
  if (data?.error || !data?.messages) {
    btn.disabled = false;
    btn.textContent = 'cargar mensajes anteriores';
    notify(`No se pudieron cargar los anteriores: ${data?.error?.message ?? 'error'}`, 'notice err');
    return;
  }
  // Se dibujan aparte para insertarlos de una sola vez: insertar de a un nodo
  // con 60 mensajes reordena el DOM y se nota.
  const holder = document.createElement('div');
  renderStoredMessages(data.messages, holder);
  const previo = record.el.scrollTop;
  const alto = record.el.scrollHeight;
  const first = record.el.querySelector(':scope > .msg');
  for (const node of [...holder.children]) record.el.insertBefore(node, first);
  // Mantener la vista donde estaba: si no, el scroll salta al principio.
  record.el.scrollTop = previo + (record.el.scrollHeight - alto);
  record.hasMore = Boolean(data.hasMore);
  record.oldestCursor = data.oldestCursor;
  renderOlderButton(record);
}


export function registerSession(session, messages = [], tokens = { in: 0, out: 0 }, running = false, permissions = [], questions = [], page = null) {
  const id = session.id;
  if (state.panes.has(id)) return state.panes.get(id);
  const pane = document.createElement('div');
  pane.className = 'messages';
  pane.dataset.session = id;
  // Un panel nace OCULTO y lo muestra unicamente `showPane`. Antes nacia visible
  // y dependia de que `activateSession` llegara a llamar a `showPane`: si una
  // request se colgaba (4G que no responde) o `renderStoredMessages` tiraba, los
  // dos paneles quedaban lado a lado partiendo la pantalla al medio.
  pane.hidden = true;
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
    effort: session.effort || '',
    objective: session.objective ?? null,
    working: false,
    tokens,
    // Paginacion del historial: si quedan mensajes mas viejos y desde que
    // cursor pedirlos ("cargar anteriores").
    hasMore: Boolean(page?.hasMore),
    oldestCursor: page?.oldestCursor ?? null,
    lastTurn: { prompt: 0, completion: 0 },
  };
  state.panes.set(id, record);
  state.tabOrder.push(id);
  renderStoredMessages(messages, pane);
  if (!messages.length) {
    pane.appendChild(el('div', 'empty', `Sesión vacía${session.cwd ? ` en ${basename(session.cwd)}` : ''}.`));
  }
  // `messages` ya se pintó arriba, así que el panel está limpio: pedirle a
  // `attachRun` que vuelva a renderizar bajaba el detalle dos veces.
  if (running) attachRun(id, pane, { rerender: false });
  // Los permisos pendientes no son mensajes: vienen aparte en el detalle de la
  // sesion. Sin esto, recargar con un permiso en el aire dejaba el run
  // bloqueado esperando una decision que no se podia tomar.
  for (const ask of permissions) showStandalonePermission(record, ask);
  for (const ask of questions) showStandaloneQuestion(record, ask);
  renderOlderButton(record);
  return record;
}

/**
 * Un permiso que sigue esperando, recreado desde `/api/state` o del detalle de
 * la sesion. Va en una tarjeta propia al final del pane (no hay mensaje al que
 * colgarse todavia).
 */
export function showStandalonePermission(record, ask) {
  if (livePermission(ask.askId)) return;
  record.el.querySelector('.empty')?.remove();
  const holder = addMessage('assistant', '', record.el);
  holder.textEl.remove();
  addPermissionCard(holder, { askId: ask.askId, name: ask.name, args: ask.args });
  state.pendingAsks.set(ask.askId, { sessionId: record.id, name: ask.name ?? '', args: ask.args ?? {} });
  renderAlertSignals();
}

export function renderTabs() {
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

export async function openTab(id) {
  if (state.panes.has(id)) {
    activateSession(id);
    return;
  }
  const data = await api(`/api/sessions/${id}?limit=${PAGE_SIZE}`).catch((error) => {
    notify(`No se pudo abrir la sesión: ${error.message}`, 'notice err');
    return null;
  });
  if (!data) return;
  registerSession(data.session, data.messages, data.tokens, data.running, data.permissions, data.questions, data);
  activateSession(id);
}

export function activateSession(id) {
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
  rerenderJobs(id);
  renderTabs();
  refreshSessions();
  persistTabs();
  chatInput.focus();
}

export function updateSubmitLabel(working) {
  if (!submitBtn) return;
  submitBtn.dataset.working = working ? '1' : '0';
  submitBtn.setAttribute('aria-label', working ? 'encolar' : 'enviar');
  submitBtn.title = working ? 'El agente está trabajando: se envía al terminar' : 'enviar';
}

/** El boton de interrumpir solo tiene sentido con un turno en curso y texto que mandar. */
export function syncInterruptBtn() {
  if (!interruptBtn) return;
  const record = state.panes.get(state.sessionId);
  const working = Boolean(record?.working);
  const hasInput =
    Boolean(chatInput.value.trim()) || state.attachments.length > 0 || state.fileAttachments.length > 0;
  interruptBtn.hidden = !working;
  interruptBtn.disabled = !working || !hasInput;
}

/** Promesa que resuelve cuando el turno de la sesion deja de estar activo. */
export function whenIdle(sessionKey, timeoutMs = 8000) {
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

export function auditStatus(record) {
  submitBtn.disabled = false;
  updateSubmitLabel(record.working);
  $('#sb-rounds').textContent = record.working ? '' : 'listo';
  $('#sb-rounds').classList.toggle('running', record.working);
  renderFooterActivity(record.working ? 'thinking' : null);
}

export function closeTab(id) {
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

export function refreshTokensDefaults() {
  $('#sb-rounds').textContent = 'listo';
  $('#sb-rounds').classList.remove('running');
  submitBtn.disabled = false;
  updateSubmitLabel(false);
}

export function setWorking(id, working) {
  const record = state.panes.get(id);
  // `attached` tiene que acompanar a `working`: mientras el pane sigue un run
  // (tiene un controller vivo) el reconciliador NO debe recrearlo, o el
  // `replaceChildren` de `renderPane` borra lo que el agente viene haciendo y
  // solo se recupera recargando.
  if (record) record.working = record.attached = working;
  if (record && working) record.workingSince = Date.now();
  syncComposerCompact();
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

export async function restoreTabs() {
  const saved = storage.getJson('tamnora-open-tabs', null);
  const ids = Array.isArray(saved?.ids) ? saved.ids : [];
  for (const id of ids) {
    if (state.panes.has(id)) continue;
    const data = await api(`/api/sessions/${id}?limit=${PAGE_SIZE}`).catch(() => null);
    if (data) registerSession(data.session, data.messages, data.tokens, data.running, data.permissions, data.questions, data);
  }
  const active = saved?.active && state.panes.has(saved.active) ? saved.active : state.tabOrder[state.tabOrder.length - 1];
  if (active) activateSession(active);
  else renderTabs();
}

// El mismo handler para el boton del sidebar y el del topbar: en movil el
// sidebar es un drawer, asi que sin el del topbar crear una sesion eran dos
// toques y un menu escondido.
export function startNewSession() {
  if (isMobile()) setSidebarOpen(false);
  openFolderPicker();
}
