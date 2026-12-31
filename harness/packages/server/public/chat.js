import {
  addTokens,
  isMobile,
  modeSelect,
  modelSelect,
  openFolderPicker,
  providerSelect,
  setContextUsage,
  setCwd,
  setSidebarOpen,
  updateStatus,
  yesInput,
} from './chrome.js';
import { hideSlashMenu, notify, onChatInputChanged, runCommand, toast } from './commands.js';
export {
  READ_ONLY_TOOLS,
  basename,
  channelLabel,
  formatDuration,
  imageRef,
  imageSrc,
  isFailedToolText,
  isReadOnlyTool,
  mdImageOpts,
  parseToolArgs,
  previewText,
  toolSummary,
  userImages,
  userText,
} from './chatFormat.js';
import {
  basename,
  channelLabel,
  composerCompact,
  docKind,
  formatDuration,
  humanBytes,
  isFailedToolText,
  mdImageOpts,
  messageTime,
  messageTimeTitle,
  parseToolArgs,
  previewText,
  userImages,
  userText,
  withAttachmentNote,
} from './chatFormat.js';

import { $, api, button, clear, el, icon, openStream, showConfirm, state, storage, streamPost } from './core.js';
import { enhanceArtifacts } from './artifacts.js';
import { isLocalHost, loadPreview, localPortOf, openRemoteTunnel, setExplorerMode } from './explorer.js';
import { setMarkdown, linkifyElement } from './markdown.js';
import { followRun } from './runStream.js';
import {
  PAGE_SIZE,
  closeTab,
  openTab,
  renderOlderButton,
  setWorking,
  showStandalonePermission,
  syncInterruptBtn,
  whenIdle,
} from './sessions.js';
import { setStatus } from './settings.js';
import { reconcile, renderAlertSignals } from './system.js';
import { narrar, reproducirVoz } from './voice.js';
import { renderObjectiveCard } from './objective.js';
import {
  addChartCard,
  addChoiceCard,
  addCompactCard,
  addPermissionCard,
  addPlanCard,
  addQuestionCard,
  addSchemaCard,
  addToolCard,
  ensureToolsToggle,
  finishToolCard,
  livePermission,
  liveQuestion,
  resolvePermissionCard,
  showStandaloneQuestion,
  toolCardIndex,} from './cards.js';
export {
  PLAN_MARKS,
  addChartCard,
  addChoiceCard,
  addCompactCard,
  addPermissionCard,
  addPlanCard,
  addQuestionCard,
  addToolCard,
  ensureToolsToggle,
  finishCompactCard,
  finishToolCard,
  livePermission,
  liveQuestion,
  loadFullToolResult,
  rememberDecision,
  renderToolOut,
  repeatedToolNotice,
  resolvePermissionCard,
  sendChoice,
  showScreenshot,
  showStandaloneQuestion,
  speakControl,
  toolCardIndex,} from './cards.js';

// `scrollNavFrame` debe existir antes de `initLayout()`: `applyPanelWidths`
// llama a `scheduleScrollNav()` durante el arranque (evita el TDZ).
export let scrollNavFrame = 0;

/* --- chat ---------------------------------------------------------------- */

export const blankPane = $('#messages');
export const panesEl = $('#panes');
export const tabbarEl = $('#tabbar');
export const chatForm = $('#chat-form');
export const chatInput = $('#chat-input');

/**
 * Ajusta el alto del textarea al contenido: crece hacia arriba a medida que se
 * escribe, hasta el `max-height` del CSS (donde pasa a scrollear por dentro).
 * Hay que llamarlo tambien al vaciarlo por codigo, o quedaria alto y vacio.
 */
export function autoGrowChatInput() {
  chatInput.style.height = 'auto';
  chatInput.style.height = `${chatInput.scrollHeight}px`;
}

/**
 * Composer compacto en movil: en reposo se ocultan las pills y el estado, y quedan
 * solo el input, el boton de 3 puntos y enviar. Es lo que recupera el espacio que el
 * composer se comia: 233 px de 844 (28%) porque el textarea y los botones se
 * apilaban en dos filas.
 *
 * Escribir NO despliega: con el texto escrito las pills tapaban media pantalla de
 * chat, asi que las herramientas salen con el boton de 3 puntos (que ademas tiene
 * que poder abrirlas sin enfocar el input: en movil enfocar abre el teclado, que es
 * justo lo que tapa lo que se quiere tocar).
 *
 * Es un **cajon manual**: lo unico que lo abre solo son los adjuntos, que es lo
 * unico que exige una accion (ver la vista previa y sacarlos). El turno en curso y
 * la cola NO lo abren: colapsado ya se ven el boton de detener, el de interrumpir y
 * el cartel de la cola, y abrirse solo le comia la pantalla al chat justo cuando el
 * agente trabaja. Al enviar se cierra (`setComposerTools(false)` en `sendMessage`).
 *
 * `composerToolsOpen` es la eleccion de la persona: `true`/`false`, o `null`
 * cuando no eligio nada y decide lo automatico. Manda siempre: con el automatico
 * ganando (`|| busy`), el boton de 3 puntos no hacia nada con un turno corriendo y
 * el composer quedaba abierto sin forma de ocultarlo.
 *
 * Se llama desde los pocos puntos donde cambia alguna de esas condiciones; si no
 * hay que llamarlo en todos lados, se puede invocar sin riesgo (es idempotente).
 */
export let composerToolsOpen = null;

/** Lo unico que el composer abre solo: hay adjuntos que mostrar. */
function composerToolsAuto() {
  return state.attachments.length > 0 || state.fileAttachments.length > 0;
}

/** Lo que se ve: la eleccion de la persona o, si no eligio, lo automatico. */
export function composerToolsVisible() {
  return !composerCompact(composerToolsOpen, composerToolsAuto());
}

export function setComposerTools(open) {
  composerToolsOpen = Boolean(open);
  syncComposerCompact();
}

export function toggleComposerTools() {
  setComposerTools(!composerToolsVisible());
}

export function syncComposerCompact() {
  const form = chatForm;
  if (!form) return;
  // Ojo: el foco NO expande. Antes lo hacia, y como el composer esta anclado abajo,
  // expandirse empujaba la fila del input 119 px hacia arriba DURANTE el mismo toque
  // que le dio el foco: el `click` caia entonces en `#statusbar` o en `#model-pill`
  // (los dos abren el modal) y tocar el input terminaba abriendo el modal.
  // Tampoco expande el texto escrito: en un movil las pills desplegadas se comian
  // media pantalla de chat.
  const abierto = composerToolsVisible();
  const btn = $('#composer-tools');
  if (btn) btn.setAttribute('aria-expanded', String(abierto));
  form.classList.toggle('is-compact', !abierto);
}
export const submitBtn = chatForm.querySelector('button[type="submit"]');
export const stopBtn = $('#stop-btn');
export const interruptBtn = $('#interrupt-btn');
export const controllers = new Map();
// `whenIdle` espera a que el turno de una sesion termine (lo usa "interrumpir").
export const idleWaiters = new Map();
// Sesiones donde el turno actual se esta cortando a proposito: `drainQueue` no
// debe arrancar un mensaje al final de ese turno (lo arranca el interruptor).
export const interrupting = new Set();
export const sessionsEl = $('#sessions');

export let activePane = blankPane;

export const paneOf = (message) => message?.bubble?.closest('.messages') ?? activePane;

// Distancia al fondo (px) que todavia cuenta como "estar al final": la misma
// tolerancia que los saltos de scroll.
export const PEGADO_PX = 40;
// Paneles pegados al final. Sin dato (panel recien abierto) se lo sigue: es el
// comportamiento de siempre hasta que la persona se va a leer mas arriba.
const pegadosAlFinal = new WeakMap();
// Ultimo `scrollTop` que puso la consola (`scrollMessages`). El evento `scroll`
// llega despues, cuando el texto pudo seguir creciendo: si la posicion sigue
// siendo la nuestra, no es que la persona haya subido, es nuestro scroll.
const scrollPropio = new WeakMap();

/**
 * Anota si el panel quedo pegado al final. Lo llama el listener de `scroll` de
 * los paneles (`app.js`) y `showPane` al mostrar uno (ahi con `medir: true`: el
 * panel se renderizo oculto y su `scrollTop` no dice nada de la persona).
 */
export function trackScrollFollow(pane, { medir = false } = {}) {
  if (!pane?.classList?.contains('messages')) return;
  if (pane.scrollHeight - pane.scrollTop - pane.clientHeight <= PEGADO_PX) {
    pegadosAlFinal.set(pane, true);
    return;
  }
  // Lejos del final: si la posicion sigue siendo la que pusimos nosotros, no
  // se movio la persona (el texto crecio despues de que bajamos). Si es otra,
  // subio a leer y ahi se queda.
  const propio = scrollPropio.get(pane);
  if (!medir && propio !== undefined && Math.abs(pane.scrollTop - propio) <= 1) return;
  pegadosAlFinal.set(pane, false);
}

/** Si el panel sigue el final (lo que se ve mas arriba en la conversacion). */
export function followsBottom(pane = activePane) {
  return pegadosAlFinal.get(pane) !== false;
}

/**
 * Baja el chat al final. Si la persona subio a leer, no se la mueve de donde
 * esta: antes cada mensaje que llegaba la devolvia al final. `force` baja igual
 * (su propio mensaje, la respuesta de un comando).
 */
export const scrollMessages = (pane = activePane, { force = false } = {}) => {
  if (!pane) return;
  if (!force && !followsBottom(pane)) return;
  pane.scrollTop = pane.scrollHeight;
  scrollPropio.set(pane, pane.scrollTop);
  pegadosAlFinal.set(pane, true);
};

export const scrollNav = $('#scroll-nav');
export const scrollTopBtn = $('#scroll-top');
export const scrollDownBtn = $('#scroll-down');

/** Muestra/oculta los saltos de scroll según el pane activo. */
export function updateScrollNav() {
  const pane = activePane;
  if (!pane) return;
  const max = pane.scrollHeight - pane.clientHeight;
  const visible = max > 40;
  scrollNav.hidden = !visible;
  if (!visible) return;
  scrollTopBtn.disabled = pane.scrollTop < 40;
  scrollDownBtn.disabled = max - pane.scrollTop < 40;
}

export function scheduleScrollNav() {
  if (scrollNavFrame) return;
  scrollNavFrame = requestAnimationFrame(() => {
    scrollNavFrame = 0;
    updateScrollNav();
  });
}

export function addMessage(role, text = '', pane = activePane, { createdAt = Date.now() } = {}) {
  pane.querySelector('.empty')?.remove();
  const wrap = el('div', `msg ${role}`);
  const label = el('div', 'msg-label');
  let modeEl = null;
  if (role === 'user') {
    label.appendChild(el('span', 'msg-who', '❯ vos'));
  } else {
    label.appendChild(el('span', 'msg-name', 'tamnora'));
    modeEl = el('span', 'msg-mode');
    modeEl.hidden = true;
    label.appendChild(modeEl);
  }
  // Fecha y hora del mensaje: la del historial cuando viene de la base y la del
  // momento en que se dibuja si es de este turno (`null` explicito = sin fecha:
  // un mensaje viejo no se sella con la hora de ahora).
  const sellado = messageTime(createdAt);
  if (sellado) {
    const timeEl = el('span', 'msg-time', sellado);
    timeEl.title = messageTimeTitle(createdAt);
    label.appendChild(timeEl);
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

/**
 * Marca el origen de un mensaje del usuario cuando no se escribio aca: un
 * mensaje de Telegram se ve igual que uno propio, y sin esto no hay como saber
 * quien lo escribio. El historial viejo (sin `channel`) no lleva marca.
 */
export function setMessageChannel(message, channel) {
  const label = channelLabel(channel);
  if (!message?.label || !label) return false;
  const chip = el('span', 'msg-channel', label);
  chip.title = `este mensaje se escribio desde ${label}`;
  message.label.appendChild(chip);
  return true;
}

export function setMessageMode(message, modeId) {
  if (!message?.modeEl) return;
  const mode = modeId === 'plan' ? 'plan' : 'build';
  message.modeEl.textContent = mode === 'plan' ? 'Plan' : 'Build';
  message.modeEl.dataset.mode = mode;
  message.modeEl.hidden = false;
}

export let openMessageMenu = null;

/** El menu flota (position: fixed) para no quedar recortado por el scroll. */
export function positionMessageMenu() {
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

export function closeMessageMenus() {
  if (!openMessageMenu) return;
  const current = openMessageMenu;
  openMessageMenu = null;
  current.menu.hidden = true;
  current.trigger.setAttribute('aria-expanded', 'false');
  current.actions?.appendChild(current.menu);
}

export function toggleMessageMenu(message) {
  const wasOpen = openMessageMenu === message;
  closeMessageMenus();
  if (wasOpen) return;
  document.body.appendChild(message.menu);
  message.menu.hidden = false;
  message.trigger.setAttribute('aria-expanded', 'true');
  openMessageMenu = message;
  positionMessageMenu();
}

export function addMessageActions(message) {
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

export function messageId(message) {
  return message.wrap?.dataset.messageId || message.id || null;
}

export function copyMessage(message) {
  const text = message.role === 'assistant' ? message.textEl.innerText : message.textEl.textContent;
  const write = navigator.clipboard?.writeText(text);
  if (write?.catch) write.catch(() => {});
}

export async function renderPane(id) {
  const record = state.panes.get(id);
  if (!record) return null;
  const detail = await api(`/api/sessions/${id}?limit=${PAGE_SIZE}`).catch(() => null);
  if (!detail) return null;
  record.el.replaceChildren();
  renderStoredMessages(detail.messages, record.el);
  if (!detail.messages.length) record.el.appendChild(el('div', 'empty', 'Sesión vacía.'));
  // La pagina puede haber cambiado desde el ultimo render (mensajes nuevos),
  // asi que el cursor de "cargar anteriores" se recalcula con lo que vino.
  record.hasMore = Boolean(detail.hasMore);
  record.oldestCursor = detail.oldestCursor ?? null;
  renderOlderButton(record);
  // Los permisos pendientes no son mensajes, asi que `replaceChildren` los
  // borra. Hay que repintarlos aca: sin esto una tarjeta de permiso se ve y
  // al primer re-render (run_start, sweep, reconexion) desaparece para siempre.
  for (const ask of detail.permissions ?? []) showStandalonePermission(record, ask);
  for (const ask of detail.questions ?? []) showStandaloneQuestion(record, ask);
  return detail;
}

export async function reloadPane(id) {
  const detail = await renderPane(id);
  const record = state.panes.get(id);
  // `renderPane` acaba de pintar el transcript, asi que el panel esta limpio:
  // dejar que `attachRun` vuelva a renderizar bajaba el detalle dos veces por
  // enganche (lo que mas se nota entrando por 4G).
  if (detail?.running && record && !record.working) await attachRun(id, record.el, { rerender: false });
}

export async function regenerate(message) {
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
  autoGrowChatInput();
  await sendMessage();
}

export async function undoTurn(message) {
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
  if (
    !(await showConfirm('¿Deshacer este turno? Se restauran los archivos a como estaban y se borra el turno del historial.', {
      title: 'Deshacer cambios',
      confirmLabel: 'deshacer',
      danger: true,
    }))
  ) {
    return;
  }
  await api(`/api/sessions/${id}/rewind`, { method: 'POST', body: { turn: turn.id } }).catch(() => {});
  await reloadPane(id);
}

export function editMessage(message) {  const id = messageId(message);
  chatInput.value = message.textEl.textContent;
  autoGrowChatInput();
  chatInput.focus();
  state.pendingEdit = id ? { fromId: id } : null;
}

export async function deleteFrom(message) {
  const id = messageId(message);
  if (!id || !(await showConfirm('¿Borrar este mensaje y todo lo posterior?', { title: 'Borrar mensajes', confirmLabel: 'borrar', danger: true }))) return;
  const sessionKey = state.sessionId;
  await api(`/api/sessions/${sessionKey}/truncate`, { method: 'POST', body: { fromId: id } }).catch(() => {});
  await reloadPane(sessionKey);
}

export const ACTIVITY = {
  thinking: { cls: 'loader-thinking', label: 'pensando…' },
  working: { cls: 'loader-working', label: 'trabajando…' },
  listening: { cls: 'loader-working', label: 'escuchando…' },
  reconnecting: { cls: 'loader-working', label: 'reconectando…' },
  stopping: { cls: 'loader-working', label: 'deteniendo…' },
};

export const footerActivityEl = $('#sb-activity');

/** El indicador de "pensando/trabajando" vive en el footer (una sola vez). */
export function renderFooterActivity(kind) {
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

export function setActivity(message, kind) {
  // Solo el turno de la sesion activa refleja su actividad en el footer.
  if (paneOf(message) !== activePane) return;
  renderFooterActivity(kind);
}

export function setText(message, text) {
  const value = String(text ?? '');
  if (message.role === 'assistant') setMarkdown(message.textEl, value, mdImageOpts(state.cwd));
  else {
    message.textEl.textContent = value;
    // Los mensajes del usuario van como texto plano, pero las URLs se hacen
    // clickeables: si pego un link, quiero abrirlo.
    linkifyElement(message.textEl);
  }
  scrollMessages(paneOf(message));
}

export function appendImages(message, urls) {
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

export function ensureReasoning(message) {
  if (message.reasoningEl) return message.reasoningEl;
  const details = el('details', 'reasoning');
  details.appendChild(el('summary', '', 'razonamiento'));
  const body = el('div', 'body');
  details.appendChild(body);
  message.bubble.insertBefore(details, message.tools);
  message.reasoningEl = body;
  return body;
}

/**
 * Tarjeta de verificación reconstruida desde el historial: el server la guarda
 * como mensaje `name: 'objective'` con el resultado en JSON. Si el JSON viene
 * roto no se dibuja nada (nunca romper el hilo); el informe en texto sigue
 * estando en la respuesta.
 */
export function renderStoredObjective(pane, content) {
  if (!pane) return null;
  let data = null;
  try {
    data = JSON.parse(typeof content === 'string' ? content : '');
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const card = renderObjectiveCard(pane, {
    goal: data.goal,
    results: Array.isArray(data.results) ? data.results : [],
  });
  if (!card) return null;
  card.card.classList.toggle('failed', data.met === false);
  card.card.classList.toggle('done', data.met === true);
  return card;
}

export function renderStored(message, pane) {
  if (message.agent_id) return;
  if (message.name === 'compact') {
    addCompactCard(pane, { text: typeof message.content === 'string' ? message.content : '' });
    return;
  }
  if (message.name === 'objective') {
    renderStoredObjective(pane, message.content);
    return;
  }
  if (message.role === 'user') {
    const bubble = addMessage('user', userText(message.content), pane, { createdAt: message.createdAt ?? null });
    // Origen: Telegram / terminal / tarea programada. Sin `channel` (historial
    // viejo) no se marca nada.
    setMessageChannel(bubble, message.channel);
    if (message.id) {
      bubble.id = message.id;
      bubble.wrap.dataset.messageId = message.id;
    }
    appendImages(bubble, userImages(message.content));
  } else if (message.role === 'assistant') {
    const bubble = addMessage('assistant', typeof message.content === 'string' ? message.content : '', pane, {
      createdAt: message.createdAt ?? null,
    });
    // El replay de la sesion no tiene eventos: los artefactos (svg/html) se
    // dibujan aca, cuando el mensaje ya esta completo.
    enhanceArtifacts(bubble.textEl);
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
      if (name === 'show_chart') addChartCard(bubble, args);
      if (name === 'db_schema') addSchemaCard(bubble);
    }
  } else if (message.role === 'tool') {
    const tool = toolCardIndex.get(message.tool_call_id);
    if (!tool) return;
    const { preview, truncated } = previewText(message.content);
    finishToolCard(tool, { preview, truncated, failed: isFailedToolText(message.content) });
  }
}

export function renderStoredMessages(messages, pane) {
  toolCardIndex.clear();
  for (const message of messages) renderStored(message, pane);
}

export const presenceClosed = new Set();

/** Reporta al server qué pestañas están abiertas (proyectos "habilitados"). */
export function sendPresence() {
  const closed = [...presenceClosed];
  presenceClosed.clear();
  return api('/api/presence', { method: 'POST', body: { sessions: state.tabOrder, closed } }).catch(() => {});
}

export function persistTabs() {
  storage.setJson('tamnora-open-tabs', { ids: state.tabOrder, active: state.activeTab });
  sendPresence();
}

/**
 * Dibuja el sidebar desde el ultimo snapshot.
 *
 * Antes hacia su propio `GET /api/sessions`: dos caminos de datos que se
 * contradician. Ahora el unico que habla con el server es `reconcile`.
 */
export function renderSessions(sessions) {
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
export function refreshSessions() {
  reconcile({ immediate: true });
}

export function closeSessionsOf(cwd) {
  for (const [id, record] of [...state.panes]) {
    if ((record.cwd || '') === (cwd || '')) closeTab(id);
  }
}

/** confirm + DELETE + notify + refresh: patron repetido en todo el panel. */
export async function deleteEntity(url, { confirmText, label = 'eliminar', after = null, refresh = null }) {
  if (!(await showConfirm(confirmText, { title: 'Confirmar', confirmLabel: label, danger: true }))) return;
  const error = await api(url, { method: 'DELETE' }).then(() => null).catch((e) => e);
  if (error) return notify(`No se pudo ${label}: ${error.message}`, 'notice err');
  await after?.();
  await refresh?.();
}

/** Import en un input de texto + status + refresh (MCP y skills). */
export async function importEntity({ url, body, input, statusSel, refresh, okMessage }) {
  setStatus(statusSel, 'importando…');
  const data = await api(url, { method: 'POST', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus(statusSel, data.error, 'err');
  input.value = '';
  setStatus(statusSel, okMessage(data), 'ok');
  await refresh?.();
}

/** Cambia el estado enabled de una entidad (PUT de cuerpo completo o POST toggle). */
export async function toggleEntity(url, { method = 'PUT', body = undefined, errorLabel, refresh }) {
  await api(url, { method, body }).catch((error) =>
    notify(`No se pudo ${errorLabel}: ${error.message}`, 'notice err')
  );
  await refresh?.();
}

export async function removeSession(session) {
  const name = session.title || '(sin título)';
  await deleteEntity(`/api/sessions/${session.id}`, {
    confirmText: `¿Eliminar la sesión "${name}"? No se puede deshacer.`,
    after: () => {
      if (state.panes.has(session.id)) closeTab(session.id);
    },
    refresh: refreshSessions,
  });
}

export async function removeProject(cwd, count) {
  const label = cwd ? basename(cwd) : 'sin carpeta';
  await deleteEntity(`/api/projects?cwd=${encodeURIComponent(cwd ?? '')}`, {
    confirmText: `¿Eliminar ${count} sesión(es) del proyecto "${label}"? No se tocan los archivos del disco.`,
    label: 'eliminar el proyecto',
    after: () => closeSessionsOf(cwd),
    refresh: refreshSessions,
  });
}

export function showPane(id) {
  const record = id ? state.panes.get(id) : null;
  for (const item of state.panes.values()) item.el.hidden = item.id !== id;
  blankPane.hidden = Boolean(record);
  activePane = record ? record.el : blankPane;
  // Se mide con el panel ya visible: una sesion vieja arranca arriba (leyendo)
  // y los mensajes que lleguen no tienen que arrastrarla al final.
  trackScrollFollow(activePane, { medir: true });
  renderFooterActivity(record?.working ? 'thinking' : null);
  scheduleScrollNav();
}

export const INSTRUCTIONS_PROMPT =
  'Analizá este proyecto (estructura, stack, convenciones, comandos de build/test) y creá o actualizá `AGENTS.md` en la raíz con instrucciones claras para futuros agentes. Inspeccioná archivos reales antes de escribir. Dejalo corto y accionable: lo que sea detalle de un subsistema va a `docs/` o a una regla por path (`.tamnora/rules/*.md` con frontmatter `paths:`) y en `AGENTS.md` queda el puntero. Si ya existe y es grande, no lo reescribas entero sin proponer antes cómo partirlo.';

export const DB_STRUCTURE_PROMPT =
  'Armá o actualizá la estructura de la base del proyecto con la herramienta `db_schema` (queda en `.tamnora/db-schema/schema.json` + `schema.md`). ' +
  'Empezá leyendo lo que hay con `db_schema({ action: "read" })`. Si en el workspace hay un dump `.sql` o migraciones, esa es la fuente de verdad: importá las tablas con `import_sql` (o de a una con `table`). ' +
  'Revisá que cada tabla tenga sus columnas con tipo, PK, NN y UNIQUE, y las relaciones con `relation` (columna con FK -> columna de la tabla destino). ' +
  'Sacá con `remove_table` / `drop_column` lo que ya no exista en la base real y no inventes tablas ni columnas: si algo es dudoso, preguntámelo antes. ' +
  'No toques el código de la aplicación: esta tarea es solo el esquema. Al terminar mostrame el resumen (tablas, columnas y relaciones) y qué cambiaste.';

export function createChatTurn(pane, sessionKey) {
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

export function addAgentCard(message, data) {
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

export function handleAgentEvent(event, data, turn) {
  if (!data?.agentId) return false;
  const agent = turn.agents.get(data.agentId);
  if (!agent) return false;
  if (event === 'text') {
    agent.sawText = true;
    setMarkdown(agent.textEl, data.full, mdImageOpts(state.cwd));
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


/** Cierre del turno: siempre deja un resumen visible (rondas, tools, tiempo). */
export function renderCompletion(message, data) {
  const tools = Number(data.toolCalls) || 0;
  const parts = [`${data.rounds ?? '?'} ronda${data.rounds === 1 ? '' : 's'}`];
  if (tools) parts.push(`${tools} herramienta${tools === 1 ? '' : 's'}`);
  const duration = formatDuration(data.durationMs);
  if (duration) parts.push(duration);
  if (data.tokens?.total_tokens) parts.push(`${Number(data.tokens.total_tokens).toLocaleString('es')} tokens`);
  // Un objetivo que no se cumplió NO puede cerrar con "terminado": el chip tiene que
  // decir que quedó a medias y por qué cortó.
  const failedObjective = data.stopReason === 'gave_up';
  const cut = ['max_rounds', 'no_progress', 'budget'].includes(data.stopReason);
  const reason = MOTIVOS[data.reason] ?? '';
  const label = failedObjective
    ? `✗ objetivo sin cumplir${reason ? ` · ${reason}` : ''}`
    : cut
      ? data.wrappedUp
        ? '⚠ corte de seguridad · resumen'
        : '⚠ corte de seguridad'
      : data.stopReason === 'objective_met'
        ? '✓ objetivo cumplido'
        : '✓ terminado';
  const cls = failedObjective ? 'chip err' : cut ? 'chip warn' : 'chip ok';
  message.tools.appendChild(el('div', cls, `${label} · ${parts.join(' · ')}`));
  scrollMessages(paneOf(message));
}

/** Motivo del corte de un objetivo, en palabras. */
const MOTIVOS = {
  attempts: 'se agotaron los intentos',
  no_progress: 'no hubo progreso entre intentos',
  budget: 'se agotó el presupuesto',
};

/** Ofrece la decisión cuando el objetivo no se cumplió (no pausa el run). */
function addObjectiveEscalation(turn, data) {
  const attempts = Number(data.objective?.attempts) || 0;
  const question =
    `No se cumplió el objetivo (${attempts} intento${attempts === 1 ? '' : 's'}). ` +
    `${MOTIVOS[data.reason] ?? 'No pude avanzar'}: ¿cómo seguimos?`;
  addChoiceCard(turn.assistant(), {
    question,
    options: ['Seguir con otro enfoque', 'Revisá el objetivo y volvé a intentarlo', 'Dejalo por ahora'],
  });
}

/** Retoma un turno cortado por límite/bucle sin tener que escribir "continúa". */
export function addContinueButton(turn, data) {
  const btn = el('button', 'continue-btn', data.wrappedUp ? '↻ Continuar el trabajo' : '↻ Continuar');
  btn.type = 'button';
  btn.addEventListener('click', () => {
    if (state.panes.get(turn.sessionKey)?.working) return;
    chatInput.value = 'Continuá donde quedaste.';
    autoGrowChatInput();
    sendMessage();
  });
  turn.assistant().tools.appendChild(btn);
  scrollMessages(paneOf(turn.assistant()));
}

export function handleChatEvent(event, data, turn) {
  if (handleAgentEvent(event, data, turn)) return;
  narrar(event, data, turn);
  if (event === 'agent_start') {
    turn.agents.set(data.agentId, addAgentCard(turn.assistant(), data));
  } else if (event === 'agent_end') {
    const agent = turn.agents.get(data.agentId);
    if (agent) {
      agent.card.classList.remove('running');
      agent.card.classList.add(data.status === 'error' ? 'failed' : 'done');
      agent.glyph.textContent = data.status === 'error' ? '✗' : '✓';
      agent.statusEl.textContent = data.reason ? `${data.status} · ${data.reason}` : data.status;
      if (data.content && !agent.sawText) agent.textEl.textContent = data.content;
      // El subagente ya termino: sus artefactos (svg/html) se renderizan.
      enhanceArtifacts(agent.textEl);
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
    setMessageChannel(addMessage('user', content, turn.pane), data?.channel);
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
    if (turn.live && data.name === 'show_chart') {
      addChartCard(target, data.args);
    }
  } else if (event === 'tool_result') {
    setActivity(turn.assistant(), 'thinking');
    finishToolCard(turn.lastTool, data);
    // El esquema recien escrito (o leido) queda a mano en el chat.
    if (turn.lastTool?.name === 'db_schema') addSchemaCard(turn.assistant());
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
  } else if (event === 'objective') {
    // Un intento del objetivo: la tarjeta se crea con el goal y se actualiza con
    // cada verificacion.
    const host = turn.assistant().tools;
    if (data.phase === 'attempt') {
      setActivity(turn.assistant(), 'working');
      if (!turn.objectiveCard) turn.objectiveCard = renderObjectiveCard(host, { goal: data.goal, results: [] });
      turn.objectiveCard.card.classList.remove('failed', 'done');
      if (Number(data.attempt) > 1) {
        turn.objectiveCard.card.classList.add('retry');
        turn.objectiveCard.card.dataset.attempt = `intento ${data.attempt}/${data.attempts}`;
      }
    }
  } else if (event === 'verify') {
    const host = turn.assistant().tools;
    if (!turn.objectiveCard) turn.objectiveCard = renderObjectiveCard(host, { results: data.results });
    else turn.objectiveCard.update({ results: data.results });
    turn.objectiveCard.card.classList.toggle('failed', !data.ok);
    turn.objectiveCard.card.classList.toggle('done', Boolean(data.ok));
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
    // El mensaje ya esta completo: ahora si se pueden renderizar los
    // artefactos (svg/html). Durante el streaming no, para no recargar el
    // preview en cada fragmento.
    enhanceArtifacts(turn.assistant().textEl);
    renderCompletion(turn.active, data);
    // Cierre del objetivo: la tarjeta queda con el resultado final (tambien al
    // reconstruir un turno viejo, donde no llegaron los eventos `verify`).
    if (data.objective) {
      const host = turn.assistant().tools;
      if (!turn.objectiveCard) {
        turn.objectiveCard = renderObjectiveCard(host, { goal: data.objective.goal, results: data.objective.results });
      } else {
        turn.objectiveCard.update({ results: data.objective.results });
      }
      turn.objectiveCard.card.classList.toggle('failed', !data.objective.met);
      turn.objectiveCard.card.classList.toggle('done', Boolean(data.objective.met));
      turn.objectiveCard.update({ results: data.objective.results, attempts: data.objective.attempts });
    }
    // Si se rindió, la decisión es del usuario: opciones, sin pausar nada.
    if (data.needsHuman) addObjectiveEscalation(turn, data);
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
export function closeTurn(turn, text) {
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
export function lastMessageMatches(pane, role, text) {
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
export async function followRunSession(sessionKey, turn, { from = 0, rerender = false, attempts = 6 } = {}) {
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
export async function attachRun(sessionKey, pane, { rerender = true } = {}) {
  const record = state.panes.get(sessionKey);
  if (record?.working) return;
  // `reconcile` puede pedirlo dos veces seguidas (sweep + canal global).
  if (controllers.has(sessionKey)) return;
  const turn = createChatTurn(pane, sessionKey);
  await followRunSession(sessionKey, turn, { from: 0, rerender });
}

export function contextWindowForRequest() {
  return Number(modelSelect.selectedOptions[0]?.dataset.context) || 0;
}

export function contextTokensForRequest() {
  const context = contextWindowForRequest();
  return context ? Math.floor(context * 0.8) : undefined;
}

export async function startTurn(sessionKey, pane, input, images, opts = {}) {
  const user = addMessage('user', input || `(${images.length} imagen${images.length > 1 ? 'es' : ''})`, pane);
  appendImages(user, images);
  // Su propio mensaje: baja al final aunque estuviera leyendo mas arriba.
  scrollMessages(pane, { force: true });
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
        effort: owner?.effort ?? undefined,
        // El objetivo es de la sesion; si el modo activo no es Autónomo no se manda.
        objective: (owner?.mode || modeSelect.value) === 'autonomo' ? owner?.objective ?? state.objective ?? undefined : undefined,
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

export function queueFor(sessionKey, create = false) {
  if (!state.queues.has(sessionKey)) {
    if (!create) return [];
    state.queues.set(sessionKey, []);
  }
  return state.queues.get(sessionKey);
}

export function enqueueMessage(sessionKey, input, images) {
  queueFor(sessionKey, true).push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, input, images });
  renderQueue(sessionKey);
}

export function renderQueue(sessionKey = state.sessionId) {
  const queueEl = $('#chat-queue');
  if (!queueEl || sessionKey !== state.sessionId) return;
  clear(queueEl);
  const items = queueFor(sessionKey);
  queueEl.hidden = !items.length;
  // Con mensajes en cola el composer no se colapsa (se perderia el indicador).
  syncComposerCompact();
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

export function drainQueue(sessionKey) {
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

/**
 * La consola de `!` vive en un panel a la izquierda, no en la conversacion: el
 * chat queda limpio y la salida se agrega solo si el usuario lo pide.
 */
function shellCwd() {
  return state.panes.get(state.sessionId)?.cwd || state.cwd || '';
}

function shellEls() {
  return {
    panel: $('#shell-console'),
    entries: $('#shell-entries'),
    input: $('#shell-input'),
    cwd: $('#shell-cwd'),
    backdrop: $('#shell-backdrop'),
  };
}

export function openShellConsole() {
  const els = shellEls();
  if (!els.panel) return;
  els.panel.hidden = false;
  els.backdrop.hidden = !isMobile();
  const cwd = shellCwd();
  els.cwd.textContent = cwd || 'sin carpeta';
  els.cwd.title = cwd;
  els.input?.focus();
}

export function closeShellConsole() {
  const els = shellEls();
  if (els.panel) els.panel.hidden = true;
  if (els.backdrop) els.backdrop.hidden = true;
}

function shellEntry(command, cwd) {
  const els = shellEls();
  if (!els.entries) return null;
  const wrap = el('div', 'shell-entry');
  const head = el('div', 'shell-entry-head');
  head.append(el('span', 'shell-entry-prompt', '$'), el('span', 'shell-entry-cmd', command));
  if (cwd) head.title = cwd;
  const output = el('pre', 'shell-entry-out', 'ejecutando…');
  const actions = el('div', 'shell-entry-actions');
  const add = button('agregar al chat', () => addShellToChat({ command, cwd, output: output.textContent }), 'btn');
  add.disabled = true;
  const copy = button('copiar', () => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(output.textContent).then(() => {
      copy.textContent = 'copiado';
      setTimeout(() => (copy.textContent = 'copiar'), 1200);
    });
  }, 'btn');
  copy.disabled = true;
  actions.append(add, copy);
  wrap.append(head, output, actions);
  els.entries.appendChild(wrap);
  els.entries.scrollTop = els.entries.scrollHeight;
  return {
    setOutput(text) {
      output.textContent = text;
      add.disabled = false;
      copy.disabled = false;
      els.entries.scrollTop = els.entries.scrollHeight;
    },
    setError(text) {
      wrap.classList.add('err');
      output.textContent = text;
      copy.disabled = false;
    },
  };
}

/** Agrega la salida como nota de contexto al historial (sin correr al modelo). */
async function addShellToChat(entry) {
  if (!state.sessionId) {
    toast('Abrí una sesión para agregar la salida al chat.');
    return;
  }
  const output =
    entry.output.length > 48000 ? `${entry.output.slice(0, 48000)}\n[… recortado]` : entry.output;
  const text = `Salida de la consola: ! ${entry.command}${entry.cwd ? ` (${entry.cwd})` : ''}\n\n${output}`;
  const data = await api(`/api/sessions/${state.sessionId}/note`, {
    method: 'POST',
    body: { text },
  }).catch((error) => ({ error: error.message }));
  if (data?.error) {
    toast(`No se pudo agregar al chat: ${data.error}`);
    return;
  }
  addMessage('user', text);
  closeShellConsole();
  toast('Salida agregada al chat.');
}

export async function runShell(command) {
  const clean = String(command ?? '').trim();
  if (!clean) return;
  openShellConsole();
  const cwd = shellCwd();
  const entry = shellEntry(clean, cwd);
  if (!entry) return;
  if (!cwd) {
    entry.setError('No hay una carpeta de trabajo: abrí una sesión o elegí un proyecto.');
    return;
  }
  const data = await api('/api/shell', {
    method: 'POST',
    body: { command: clean, cwd },
  }).catch((error) => ({ error: error.message }));
  if (data?.error) return entry.setError(data.error);
  entry.setOutput((data.output || '').trim() || '(sin salida)');
}

$('#shell-close')?.addEventListener('click', closeShellConsole);
$('#shell-backdrop')?.addEventListener('click', closeShellConsole);
$('#shell-form')?.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#shell-input');
  const command = input?.value.trim();
  if (!command) return;
  if (input) input.value = '';
  runShell(command);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#shell-console')?.hidden) closeShellConsole();
});

export async function sendMessage() {
  const current = state.panes.get(state.sessionId);
  hideSlashMenu();
  let input = chatInput.value.trim();
  const images = state.attachments.slice();
  const files = state.fileAttachments.slice();

  // "!" ejecuta un comando de shell directo, sin pasar por el modelo.
  if (input.startsWith('!')) {
    const command = input.slice(1).trim();
    chatInput.value = '';
    state.attachments = [];
    state.fileAttachments = [];
    renderAttachments();
    autoGrowChatInput();
    if (command) runShell(command);
    return;
  }

  if (input.startsWith('/') && !images.length && !files.length) {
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
  if (!input && !images.length && !files.length) return;
  if (!state.sessionId) {
    state.pendingInput = input;
    openFolderPicker();
    return;
  }

  // Los documentos ya estan en el workspace: el mensaje dice cuales son para que
  // el agente los lea (`read_document` / `read`).
  const texto = withAttachmentNote(input, files);

  // Al enviar, el composer se oculta solo: el turno queda a la vista y, en un
  // móvil, la tarjeta desplegada se comía la pantalla mientras el agente trabaja.
  // Vale igual si el mensaje queda en cola. Se puede volver a abrir con los 3 puntos.
  setComposerTools(false);

  // Si el agente está trabajando, el mensaje queda en cola y se envía solo.
  // Para cortarlo y mandar el mensaje ya, está el botón/atajo de interrumpir.
  if (current?.working) {
    enqueueMessage(state.sessionId, texto, images);
    chatInput.value = '';
    state.attachments = [];
    state.fileAttachments = [];
    renderAttachments();
    autoGrowChatInput();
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
  state.fileAttachments = [];
  renderAttachments();
  autoGrowChatInput();
  await startTurn(state.sessionId, activePane, texto, images);
}

/**
 * Interrumpe el turno en curso y manda `input`/`images` ya mismo.
 *
 * Marcamos la sesion en `interrupting` para que el `finally` del turno viejo no
 * dispare la cola (lo arrancamos nosotros). Esperamos a que el turno anterior se
 * desenrolle antes de empezar el nuevo; el server, por su lado, cancela el run y
 * espera a que termine antes de aceptar el POST con `interrupt: true`.
 */
export async function interruptAndSend(sessionKey, input, images) {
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

export function sendInterrupt() {
  const record = state.panes.get(state.sessionId);
  if (!record?.working) return;
  const input = chatInput.value.trim();
  // Los comandos (`/…`, `!…`) se resuelven por su camino normal, no interrumpen.
  if (input.startsWith('/') || input.startsWith('!')) return sendMessage();
  const images = state.attachments.slice();
  const files = state.fileAttachments.slice();
  if (!input && !images.length && !files.length) return;
  chatInput.value = '';
  state.attachments = [];
  state.fileAttachments = [];
  renderAttachments();
  autoGrowChatInput();
  syncInterruptBtn();
  // Igual que al enviar: el mensaje sale ya y el composer se oculta.
  setComposerTools(false);
  interruptAndSend(state.sessionId, withAttachmentNote(input, files), images);
}

/* --- image attachments ---------------------------------------------------- */

export const attachInput = $('#image-input');
export const attachPreview = $('#attach-preview');

export function renderAttachments() {
  clear(attachPreview);
  attachPreview.hidden = !state.attachments.length && !state.fileAttachments.length;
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
  // Los documentos ya estan en el workspace: un chip con el tipo, el nombre y el
  // tamaño (mas el boton para soltarlo antes de enviar).
  state.fileAttachments.forEach((doc, index) => {
    const chip = el('div', 'attach-doc');
    chip.title = doc.path;
    chip.append(
      el('span', 'attach-doc-kind', doc.kind || 'archivo'),
      el('span', 'attach-doc-name', doc.name || basename(doc.path)),
      el('span', 'attach-doc-size', humanBytes(doc.size))
    );
    const remove = button('', () => {
      state.fileAttachments.splice(index, 1);
      renderAttachments();
    }, 'attach-remove');
    remove.title = `quitar ${doc.name || doc.path}`;
    remove.setAttribute('aria-label', `quitar ${doc.name || doc.path}`);
    remove.appendChild(icon('x', 12));
    chip.appendChild(remove);
    attachPreview.appendChild(chip);
  });
}

export function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

export async function fileToDataUrl(file) {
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

/** Nombre libre dentro de `adjuntos/`: `informe-2.pdf`, `informe-3.pdf`, … */
function freeName(name, n) {
  if (n <= 1) return name;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`;
}

/** Primer nombre libre en `adjuntos/` desde `desde` (si la carpeta no existe, cualquiera). */
async function freeAttachmentName(base, desde = 2) {
  const listing = await api(`/api/files?${new URLSearchParams({ root: state.cwd || '', path: 'adjuntos' })}`).catch(
    () => null
  );
  const used = new Set((listing?.entries ?? []).map((entry) => entry.name));
  for (let n = desde; n < 100; n += 1) {
    const candidate = freeName(base, n);
    if (!used.has(candidate)) return candidate;
  }
  return freeName(base, desde);
}

/**
 * Sube un documento al workspace (`adjuntos/<nombre>`) y devuelve la ficha que
 * viaja al mensaje. El agente lo lee despues con `read_document` (pdf/docx/xlsx)
 * o `read`: el chat solo puede mandar imagenes como datos.
 */
export async function uploadAttachment(file) {
  const data = await readAsDataUrl(file).then((url) => String(url).replace(/^data:[^,]*,/, ''));
  const base = String(file.name || 'adjunto').replace(/[\\/]/g, '_');
  let name = base;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const path = `adjuntos/${name}`;
    try {
      const done = await api('/api/files/upload', {
        method: 'POST',
        body: { root: state.cwd, path, data },
      });
      return { path: done.path ?? path, name, size: done.size ?? file.size ?? 0, kind: docKind(name) };
    } catch (error) {
      // 409 = ya hay un archivo con ese nombre: buscamos el primero libre.
      if (error.status !== 409) throw error;
      name = await freeAttachmentName(base, attempt + 2);
    }
  }
  throw new Error(`no encontré un nombre libre en adjuntos/ para ${base}`);
}

/** Adjunta imagenes (como datos) y documentos (subidos al workspace). */
export async function addImageFiles(files) {
  for (const file of files) {
    if (!file) continue;
    if (file?.type?.startsWith('image/')) {
      try {
        state.attachments.push(await fileToDataUrl(file));
      } catch {
        // skip unreadable files
      }
      continue;
    }
    try {
      state.fileAttachments.push(await uploadAttachment(file));
    } catch (error) {
      toast(`No se pudo adjuntar ${file.name || 'el archivo'}: ${error.message}`);
    }
  }
  renderAttachments();
}
