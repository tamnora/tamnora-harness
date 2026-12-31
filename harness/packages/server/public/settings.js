import { deleteEntity, importEntity, toggleEntity } from './chat.js';
import {
  agentControlsSlot,
  applySessionAgent,
  loadModels,
  modelSelect,
  moveAgentControls,
  persistAgent,
  providerSelect,
  setSummaryText,
  updateStatus,
} from './chrome.js';
import { $, api, button, clear, el, emptyState, getCsrfToken, icon, state } from './core.js';
import { escapeHtml, setMarkdown } from './markdown.js';
import { filterSettings } from './settingsNav.js';

/* --- providers ----------------------------------------------------------- */

export const providerListEl = $('#provider-list');
export const providerForm = $('#provider-form');
export const providerModal = $('#provider-modal');

export async function refreshProviders() {
  const data = await api('/api/providers').catch(() => null);
  if (!data) return;
  state.providers = data.providers;
  state.active = data.active;
  syncTopbar();
  renderProviderList();
  const record = state.panes.get(state.sessionId);
  if (record) await applySessionAgent(record);
}

export function isConfigured(p) {
  return Boolean(p.hasKey) || !p.requiresKey;
}

export function syncTopbar() {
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

export function renderProviderList() {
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

export async function useProvider(id) {
  providerSelect.value = id;
  await loadModels({ save: false, force: true });
  await persistAgent({ provider: id, model: modelSelect.value || undefined });
  await refreshProviders();
}

export function openProviderForm(provider = null) {
  $('#provider-title').textContent = provider ? `editar ${provider.id}` : 'nuevo proveedor';
  $('#pf-id').value = provider?.id ?? '';
  $('#pf-id').readOnly = Boolean(provider);
  $('#pf-label').value = provider?.label ?? '';
  // Sin base URL propia, se autocompleta la del preset conocido (no el ejemplo
  // del placeholder). `data-autofill` recuerda que lo pusimos nosotros: si el
  // usuario escribe otra cosa, no se vuelve a pisar.
  const base = $('#pf-baseurl');
  base.value = provider?.baseUrl || provider?.defaultBaseUrl || '';
  base.dataset.autofill = provider?.defaultBaseUrl ?? base.value;
  $('#pf-key').value = '';
  $('#pf-key').placeholder = provider?.apiKeyHint ? `guardada (${provider.apiKeyHint})` : 'dejar vacío para no cambiar';
  $('#pf-models').value = (provider?.models ?? []).join(', ');
  setProviderStatus('');
  providerModal.showModal();
  if (!provider) $('#pf-id').focus();
}

/** Base URL del preset conocido con ese id ('' si no hay preset). */
function presetBaseUrl(id) {
  return state.providers?.find((p) => p.id === id)?.defaultBaseUrl ?? '';
}

/**
 * Mientras se tipea el id de un proveedor nuevo, se autocompleta el base URL
 * del preset conocido (deepseek, openai, ...) salvo que el usuario haya
 * escrito el suyo.
 */
export function syncProviderDefaults() {
  const known = presetBaseUrl($('#pf-id').value.trim());
  const base = $('#pf-baseurl');
  if (known && (!base.value.trim() || base.dataset.autofill === base.value)) {
    base.value = known;
    base.dataset.autofill = known;
  }
}

export function closeProviderForm() {
  if (providerModal.open) providerModal.close();
}

export function setProviderStatus(text, cls = '') {
  setSummaryText($('#pf-status'), text, cls);
}

export async function submitProvider(event) {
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
    await loadModels({ force: true });
  } catch (error) {
    setProviderStatus(error.message, 'err');
  }
}

export async function removeProvider(id) {
  await deleteEntity(`/api/providers/${encodeURIComponent(id)}`, {
    confirmText: `¿Borrar la configuración de "${id}"?`,
    after: () => loadModels({ force: true }),
    refresh: refreshProviders,
  });
}

export async function testProvider() {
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
  if (id === state.active.provider) await loadModels({ force: true });
  setProviderStatus(`ok · ${out.count} modelos (${out.source})${note}`, 'ok');
}

/* --- ajustes: MCP + Skills ----------------------------------------------- */

export const mcpListEl = $('#mcp-list');
export const mcpSearchResultsEl = $('#mcp-search-results');
export const mcpCatalogEl = $('#mcp-catalog');
export const extListEl = $('#ext-list');
export const extStatusEl = $('#ext-status');
export const mcpModal = $('#mcp-modal');
export const mcpForm = $('#mcp-form');
export const mcpModeEl = $('#mcp-mode');
export const mcpCountEl = $('#mcp-count');
export const mcpPinnedEl = $('#mcp-pinned');
export const skillListEl = $('#skill-list');
export const skillSearchResultsEl = $('#skill-search-results');
export const skillCatalogEl = $('#skill-catalog');
export const skillModal = $('#skill-modal');
export const skillForm = $('#skill-form');
export const agentListEl = $('#agent-list');
export const agentModal = $('#agent-modal');
export const agentForm = $('#agent-form');
export const memoryListEl = $('#memory-list');
export const memoryIndexEl = $('#memory-index');
export const memoryModal = $('#memory-modal');
export const memoryForm = $('#memory-form');
export const scheduleListEl = $('#schedule-list');
export const scheduleModal = $('#schedule-modal');
export const scheduleForm = $('#schedule-form');
export const tgTokenEl = $('#tg-token');
export const tgChatsEl = $('#tg-chats');
export const tgTranscribeEl = $('#tg-transcribe');
export const tgTranscribeProviderEl = $('#tg-transcribe-provider');
export const tgNotifyEl = $('#tg-notify');
export const tgNotifyDoneEl = $('#tg-notify-done');
export const tgNotifyErrorEl = $('#tg-notify-error');
export const tgNotifyPermissionEl = $('#tg-notify-permission');
export const tgNotifyAgentEl = $('#tg-notify-agent');
export const tgStatusEl = $('#tg-status');
export const mailStatusEl = $('#mail-status');
export const mailImapHostEl = $('#mail-imap-host');
export const mailImapPortEl = $('#mail-imap-port');
export const mailImapSecureEl = $('#mail-imap-secure');
export const mailSmtpHostEl = $('#mail-smtp-host');
export const mailSmtpPortEl = $('#mail-smtp-port');
export const mailSmtpSecureEl = $('#mail-smtp-secure');
export const mailUserEl = $('#mail-user');
export const mailPasswordEl = $('#mail-password');
export const mailAllowedEl = $('#mail-allowed');
export const mailFolderEl = $('#mail-folder');
export const mailPollEl = $('#mail-poll');
export const mailNotifyEl = $('#mail-notify');
export const mailNotifyDoneEl = $('#mail-notify-done');
export const mailNotifyErrorEl = $('#mail-notify-error');
export const mailNotifyPermissionEl = $('#mail-notify-permission');
export const mailNotifyAgentEl = $('#mail-notify-agent');
export const waStatusEl = $('#wa-status');
export const waTokenEl = $('#wa-token');
export const waPhoneIdEl = $('#wa-phone-id');
export const waToEl = $('#wa-to');
export const waNotifyEl = $('#wa-notify');
export const waNotifyDoneEl = $('#wa-notify-done');
export const waNotifyErrorEl = $('#wa-notify-error');
export const waNotifyPermissionEl = $('#wa-notify-permission');
export const waNotifyAgentEl = $('#wa-notify-agent');
export const vozEnabledEl = $('#voz-enabled');
export const vozVoiceEl = $('#voz-voice');
export const vozRateEl = $('#voz-rate');
export const vozRateValEl = $('#voz-rate-val');
export const vozPitchEl = $('#voz-pitch');
export const vozPitchValEl = $('#voz-pitch-val');
export const vozAnnStartEl = $('#voz-ann-start');
export const vozAnnToolsEl = $('#voz-ann-tools');
export const vozAnnEndEl = $('#voz-ann-end');
export const vozAnnAnswerEl = $('#voz-ann-answer');
export const vozFfmpegEl = $('#voz-ffmpeg');
export const trProviderEl = $('#tr-provider');
export const trModelEl = $('#tr-model');

/* --- ajustes: pestañas internas + límites del agente --------------------- */

export const ajustesTabs = document.querySelectorAll('.ajustes-tab');
export const ajustesWrap = document.querySelector('.ajustes-wrap');
export const ajustesSearchEl = $('#ajustes-search');

/** En móvil los ajustes son dos pantallas (lista y detalle); en escritorio el nivel no importa. */
export function setAjustesLevel(level) {
  if (ajustesWrap) ajustesWrap.dataset.level = level === 'panel' ? 'panel' : 'list';
}

export function activateAjustesPanel(name) {
  ajustesTabs.forEach((tab) => {
    const on = tab.dataset.panel === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    tab.tabIndex = on ? 0 : -1;
  });
  document
    .querySelectorAll('.ajustes-panel')
    .forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === name));
  setAjustesLevel('panel');
  if (name === 'agente') moveAgentControls(agentControlsSlot);
}

/** Muestra solo las secciones que coinciden con la búsqueda y oculta los grupos vacíos. */
export function filterAjustesNav(query) {
  const hits = new Set(filterSettings(query).map((section) => section.id));
  ajustesTabs.forEach((tab) => {
    tab.hidden = !hits.has(tab.dataset.panel);
  });
  document.querySelectorAll('.ajustes-group').forEach((group) => {
    group.hidden = !group.querySelector('.ajustes-tab:not([hidden])');
  });
  const empty = $('#ajustes-empty');
  if (empty) empty.hidden = hits.size > 0;
  return [...ajustesTabs].filter((tab) => !tab.hidden);
}

function focusAjustesTab(tab) {
  if (!tab) return;
  ajustesTabs.forEach((other) => {
    other.tabIndex = other === tab ? 0 : -1;
  });
  tab.focus();
}

export function wireAjustesNav() {
  ajustesTabs.forEach((tab) => tab.addEventListener('click', () => activateAjustesPanel(tab.dataset.panel)));

  $('#ajustes-back')?.addEventListener('click', () => {
    setAjustesLevel('list');
    focusAjustesTab(document.querySelector('.ajustes-tab.active'));
  });

  $('.ajustes-tabs')?.addEventListener('keydown', (event) => {
    const visible = [...ajustesTabs].filter((tab) => !tab.hidden);
    const index = visible.indexOf(document.activeElement);
    if (index < 0) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    let next = null;
    if (step) next = visible[(index + step + visible.length) % visible.length];
    else if (event.key === 'Home') next = visible[0];
    else if (event.key === 'End') next = visible[visible.length - 1];
    if (!next) return;
    event.preventDefault();
    focusAjustesTab(next);
  });

  ajustesSearchEl?.addEventListener('input', () => filterAjustesNav(ajustesSearchEl.value));
  ajustesSearchEl?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && ajustesSearchEl.value) {
      event.preventDefault();
      ajustesSearchEl.value = '';
      filterAjustesNav('');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const first = [...ajustesTabs].find((tab) => !tab.hidden);
      if (first) activateAjustesPanel(first.dataset.panel);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusAjustesTab([...ajustesTabs].find((tab) => !tab.hidden));
    }
  });
}

/* --- panel derecho: config del proyecto (memoria, skills, subagentes, mcp) -- */

export const xpConfigTabs = document.querySelectorAll('.xp-config-tab');

export function activateXpConfigPanel(name) {
  const tabs = [...xpConfigTabs];
  const current = tabs.some((tab) => tab.dataset.xpconfig === name) ? name : tabs[0]?.dataset.xpconfig;
  tabs.forEach((tab) => {
    const on = tab.dataset.xpconfig === current;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.xp-config-panel').forEach((panel) => {
    const on = panel.dataset.xpconfigPanel === current;
    panel.classList.toggle('is-active', on);
    panel.hidden = !on;
  });
  return current;
}

export function activeXpConfigPanel() {
  return [...xpConfigTabs].find((tab) => tab.classList.contains('is-active'))?.dataset.xpconfig ?? 'memoria';
}

export function refreshXpConfig() {
  const name = activeXpConfigPanel();
  if (name === 'memoria') refreshMemory();
  else if (name === 'skills') {
    refreshSkills();
    refreshSkillCatalog();
  } else if (name === 'agentes') refreshAgents();
  else if (name === 'mcp') {
    refreshMcp();
    refreshMcpCatalog();
    refreshExtensions();
  }
}

export function wireXpConfig() {
  xpConfigTabs.forEach((tab) =>
    tab.addEventListener('click', () => {
      activateXpConfigPanel(tab.dataset.xpconfig);
      refreshXpConfig();
    })
  );
}

export const limitsRoundsEl = $('#limits-rounds');
export const limitsTokensEl = $('#limits-tokens');
export const limitsDurationEl = $('#limits-duration');
export const limitsOutputEl = $('#limits-output');
export const limitsCachingEl = $('#limits-caching');

/** Topes de los trabajos en segundo plano (ver `docs/coordinador.md`). */
export const jobsLimitsEls = {
  maxActive: $('#jobs-max-active'),
  maxActiveTotal: $('#jobs-max-total'),
  maxPerTurn: $('#jobs-max-turn'),
  maxPerSession: $('#jobs-max-session'),
  maxMinutes: $('#jobs-max-minutes'),
  maxTokensPerSession: $('#jobs-max-tokens'),
};
export const jobsReportEl = $('#jobs-report');

export async function refreshLimits() {
  const data = await api('/api/settings').catch(() => null);
  const settings = data?.settings;
  if (!settings) return;
  if (limitsRoundsEl) limitsRoundsEl.value = settings.maxRounds ?? 0;
  if (limitsTokensEl) limitsTokensEl.value = settings.maxTokens ?? 0;
  if (limitsDurationEl) limitsDurationEl.value = Math.round((settings.maxDurationMs ?? 0) / 1000);
  if (limitsOutputEl) limitsOutputEl.value = settings.maxOutputTokens ?? 0;
  if (limitsCachingEl) limitsCachingEl.checked = settings.promptCaching === true;
  const jobs = settings.jobs ?? {};
  if (jobsLimitsEls.maxActive) jobsLimitsEls.maxActive.value = jobs.maxActive ?? 0;
  if (jobsLimitsEls.maxActiveTotal) jobsLimitsEls.maxActiveTotal.value = jobs.maxActiveTotal ?? 0;
  if (jobsLimitsEls.maxPerTurn) jobsLimitsEls.maxPerTurn.value = jobs.maxPerTurn ?? 0;
  if (jobsLimitsEls.maxPerSession) jobsLimitsEls.maxPerSession.value = jobs.maxPerSession ?? 0;
  if (jobsLimitsEls.maxMinutes) jobsLimitsEls.maxMinutes.value = Math.round((jobs.maxDurationMs ?? 0) / 60000);
  if (jobsLimitsEls.maxTokensPerSession) jobsLimitsEls.maxTokensPerSession.value = jobs.maxTokensPerSession ?? 0;
  if (jobsReportEl) jobsReportEl.value = jobs.report === 'manual' ? 'manual' : 'auto';
}

export function setStatus(node, text, cls = '') {
  // Acepta el elemento o su selector: pasar un nodo a `$()` lo descartaba en
  // silencio y el mensaje no se veía (ni el error).
  const elNode = node?.nodeType === 1 ? node : $(node);
  if (!elNode) return;
  setSummaryText(elNode, text, cls);
}

/* --- permisos por herramienta ---------------------------------------------- */

export const permissionsListEl = $('#permissions-list');
export const permissionsStatusEl = $('#permissions-status');

// Tools con politica editable. Las de administracion son las que permiten
// instalar cosas: son las que conviene poder preaprobar.
const PERMISSION_TOOLS = [
  ['write', 'escribir archivos'],
  ['edit', 'editar archivos'],
  ['bash', 'ejecutar comandos'],
  ['git_commit', 'commitear'],
  ['generate_image', 'generar imagenes'],
  ['read_outer', 'leer proyectos vecinos (solo lectura)'],
  ['install_mcp', 'instalar servidores MCP'],
  ['install_skill', 'instalar skills'],
  ['install_plugin', 'instalar plugins'],
  ['install_agent', 'instalar subagentes'],
  ['install_hook', 'instalar hooks'],
  ['mcp__*', 'todas las tools MCP'],
  ['plugin__*', 'todas las tools de plugin'],
];

const PERMISSION_VALUES = ['', 'allow', 'ask', 'deny'];
const PERMISSION_LABELS = { '': 'default', allow: 'permitir', ask: 'preguntar', deny: 'bloquear' };

/** Estado actual del formulario (tool -> policy). */
let permissionDraft = {};

export function renderPermissions(permissions = {}) {
  if (!permissionsListEl) return;
  permissionDraft = { ...permissions };
  clear(permissionsListEl);
  for (const [name, label] of PERMISSION_TOOLS) {
    const li = el('li', 'perm-row');
    li.append(el('span', 'pid', name), el('span', 'pmeta grow', label));
    const select = el('select', 'perm-select');
    for (const value of PERMISSION_VALUES) {
      const option = el('option', '', PERMISSION_LABELS[value]);
      option.value = value;
      if ((permissions[name] ?? '') === value) option.selected = true;
      select.appendChild(option);
    }
    select.setAttribute('aria-label', `permiso de ${name}`);
    select.addEventListener('change', () => {
      if (select.value) permissionDraft[name] = select.value;
      else delete permissionDraft[name];
    });
    li.appendChild(select);
    permissionsListEl.appendChild(li);
  }
}

export async function refreshPermissions() {
  const data = await api('/api/settings').catch(() => null);
  if (!data?.settings) return;
  renderPermissions(data.settings.permissions ?? {});
}

export async function savePermissions() {
  if (!permissionsStatusEl) return;
  setStatus(permissionsStatusEl, 'guardando…');
  try {
    const data = await api('/api/settings', { method: 'PUT', body: { permissions: permissionDraft } });
    renderPermissions(data?.settings?.permissions ?? {});
    setStatus(permissionsStatusEl, 'guardado', 'ok');
  } catch (error) {
    setStatus(permissionsStatusEl, error?.message ?? 'no se pudo guardar', 'err');
  }
}

export async function resetPermissions() {
  if (!permissionsStatusEl) return;
  setStatus(permissionsStatusEl, 'volviendo a los defaults…');
  try {
    const data = await api('/api/settings', { method: 'PUT', body: { permissions: {} } });
    renderPermissions(data?.settings?.permissions ?? {});
    setStatus(permissionsStatusEl, 'listo', 'ok');
  } catch (error) {
    setStatus(permissionsStatusEl, error?.message ?? 'no se pudo guardar', 'err');
  }
}

export async function refreshMcp({ connect = false } = {}) {
  const data = await api(withCwd(`/api/mcp${connect ? '?connect=1' : ''}`)).catch(() => null);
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
    mcpListEl.appendChild(emptyState('Sin servidores MCP', 'Tocá «+ nuevo» o prendé uno de los sugeridos de abajo.'));
    return;
  }
  for (const s of data.servers) {
    const li = el('li', s.enabled ? 'active' : '');
    li.appendChild(el('span', `pdot${s.ok !== false ? ' on' : ''}`));
    const main = el('div', 'grow');
    const title = el('div');
    title.append(el('span', 'pid', s.id), document.createTextNode(' '), el('span', 'pmeta', s.name || ''));
    const detail = s.transport === 'http' ? s.url || '' : `${s.command || ''} ${(s.args || []).join(' ')}`.trim();
    const parts = [
      s.transport,
      detail || '(sin destino)',
      s.source === 'config' ? 'tamnora.json' : 'guardado',
      s.scope === 'project' ? 'solo este proyecto' : 'global',
    ];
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

export function syncMcpFormFields() {
  const http = $('#mf-transport').value === 'http';
  $('#mf-command-field').hidden = http;
  $('#mf-args-field').hidden = http;
  $('#mf-env-field').hidden = http;
  $('#mf-inherit-field').hidden = http;
  $('#mf-url-field').hidden = !http;
}

export function openMcpForm(server = null) {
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
  $('#mf-scope').value = server?.scope === 'project' ? 'project' : 'global';
  $('#mf-enabled').checked = server ? server.enabled !== false : true;
  syncMcpFormFields();
  setStatus('#mf-status', '');
  mcpModal.showModal();
  if (!server) $('#mf-id').focus();
}

export function closeMcpForm() {
  if (mcpModal.open) mcpModal.close();
}

export async function toggleMcp(server) {
  await toggleEntity(`/api/mcp/servers/${encodeURIComponent(server.id)}`, {
    body: {
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      url: server.url,
      env: server.env,
      enabled: !server.enabled,
      scope: server.scope ?? 'global',
    },
    errorLabel: 'actualizar MCP',
    refresh: refreshMcp,
  });
}

export async function removeMcp(id) {
  await deleteEntity(`/api/mcp/servers/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar el servidor MCP "${id}"?`,
    refresh: refreshMcp,
  });
}

/* --- extensiones del proyecto (plugins y hooks) ---------------------------- */

/** Lista los plugins y hooks cargados del proyecto actual. */
export async function refreshExtensions() {
  if (!extListEl) return;
  const cwd = state.cwd || '';
  const [plugins, hooks] = await Promise.all([
    api(`/api/plugins${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`).catch(() => null),
    api(`/api/hooks${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`).catch(() => null),
  ]);
  clear(extListEl);
  const pluginList = plugins?.plugins ?? [];
  const hookList = hooks?.hooks ?? [];
  if (!pluginList.length && !hookList.length) {
    extListEl.appendChild(
      emptyState('Sin extensiones', 'El agente puede crear plugins y hooks con install_plugin e install_hook.')
    );
    return;
  }
  for (const plugin of pluginList) {
    const li = el('li', 'active');
    li.appendChild(el('span', 'pdot on'));
    const main = el('div', 'grow');
    main.append(el('div', '', plugin.name), el('div', 'pmeta', plugin.plugin));
    li.appendChild(main);
    extListEl.appendChild(li);
  }
  for (const hook of hookList) {
    const li = el('li', '');
    li.appendChild(el('span', 'pdot'));
    const main = el('div', 'grow');
    main.append(el('div', '', hook.id), el('div', 'pmeta', (hook.events || []).join(', ') || '*'));
    li.appendChild(main);
    extListEl.appendChild(li);
  }
}

/** Recarga plugins y hooks del proyecto (sin reiniciar el server). */
export async function reloadExtensions() {
  if (!extStatusEl) return;
  setStatus(extStatusEl, 'recargando…');
  const cwd = state.cwd || '';
  try {
    await Promise.all([
      api('/api/plugins/reload', { method: 'POST', body: { cwd } }),
      api('/api/hooks/reload', { method: 'POST', body: { cwd } }),
    ]);
    await refreshExtensions();
    setStatus(extStatusEl, 'listo', 'ok');
  } catch (error) {
    setStatus(extStatusEl, error?.message ?? 'no se pudo recargar', 'err');
  }
}

export function parseEnv(text) {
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

export async function submitMcp(event) {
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
    scope: $('#mf-scope').value === 'project' ? 'project' : 'global',
  };
  try {
    await api(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: 'PUT', body });
  } catch (error) {
    return setStatus('#mf-status', error.message, 'err');
  }
  closeMcpForm();
  refreshMcp();
}

export async function refreshSkills() {
  // Las skills del proyecto se listan con el `cwd` de la sesion: las que creo
  // el agente (o el usuario) viven en `<cwd>/.tamnora/skills/`.
  const cwd = state.cwd || '';
  const data = await api(`/api/skills${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`).catch(() => null);
  if (!data) return;
  clear(skillListEl);
  if (!data.skills.length) {
    skillListEl.appendChild(emptyState('Sin skills todavía', 'Tocá «+ nueva» o instalá una de las sugeridas del catálogo.'));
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

export async function openSkillForm(id = null) {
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

export function closeSkillForm() {
  if (skillModal.open) skillModal.close();
}

export async function toggleSkill(id) {
  await toggleEntity(`/api/skills/${encodeURIComponent(id)}/toggle`, {
    method: 'POST',
    errorLabel: 'cambiar la skill',
    refresh: refreshSkills,
  });
}

export async function removeSkill(id) {
  await deleteEntity(`/api/skills/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar la skill "${id}"?`,
    refresh: refreshSkills,
  });
}

export async function submitSkill(event) {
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

/* --- ajustes: Subagentes ------------------------------------------------- */

export async function refreshAgents() {
  if (!agentListEl) return;
  const cwd = state.cwd || '';
  const data = await api(`/api/agents${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`).catch(() => null);
  if (!data) return;
  clear(agentListEl);
  if (!data.agents.length) {
    agentListEl.appendChild(
      emptyState(
        'Sin subagentes todavía',
        'Tocá «+ nuevo» para crear uno: el agente principal va a verlo en su catálogo y podrá delegarle tareas con task.'
      )
    );
    return;
  }
  for (const agent of data.agents) {
    const li = el('li', agent.enabled ? 'active' : '');
    li.appendChild(el('span', `pdot${agent.enabled ? ' on' : ''}`));
    const main = el('div', 'grow');
    const details = [
      agent.provider || 'proveedor heredado',
      agent.model || 'modelo heredado',
      agent.mode || 'modo heredado',
      agent.effort ? `esfuerzo ${agent.effort}` : '',
      agent.background ? 'en segundo plano' : '',
      Array.isArray(agent.skills) ? `${agent.skills.length} skill(s)` : 'todas las skills',
    ].filter(Boolean);
    main.append(
      el('div', '', `${agent.name || agent.id} · ${agent.id}`),
      el('div', 'pmeta', agent.description || details.join(' · '))
    );
    li.appendChild(main);
    const actions = el('div', 'pactions');
    actions.appendChild(button(agent.enabled ? 'deshabilitar' : 'habilitar', (event) => { event.stopPropagation(); toggleAgent(agent.id); }));
    actions.appendChild(button('editar', (event) => { event.stopPropagation(); openAgentForm(agent.id); }));
    if (agent.removable) {
      actions.appendChild(button('borrar', (event) => { event.stopPropagation(); removeAgent(agent.id); }, 'btn danger'));
    }
    li.appendChild(actions);
    li.addEventListener('click', () => openAgentForm(agent.id));
    agentListEl.appendChild(li);
  }
}

function fillAgentProviders() {
  const select = $('#af-provider');
  if (!select) return;
  const current = select.value;
  clear(select);
  const inherit = document.createElement('option');
  inherit.value = '';
  inherit.textContent = 'heredar';
  select.appendChild(inherit);
  for (const provider of state.providers ?? []) {
    const option = document.createElement('option');
    option.value = provider.id;
    option.textContent = provider.label && provider.label !== provider.id ? `${provider.label} (${provider.id})` : provider.id;
    select.appendChild(option);
  }
  select.value = current;
}

function fillAgentSkills(selected = null) {
  const select = $('#af-skills');
  if (!select) return;
  clear(select);
  for (const skill of state.skills ?? []) {
    const option = document.createElement('option');
    option.value = skill.id;
    option.textContent = `${skill.name || skill.id}${skill.enabled ? '' : ' (deshabilitada)'}`;
    option.disabled = !skill.enabled;
    select.appendChild(option);
  }
  const wanted = new Set(Array.isArray(selected) ? selected : []);
  for (const option of select.options) option.selected = wanted.has(option.value);
}

export async function openAgentForm(id = null) {
  $('#agent-title').textContent = id ? `editar ${id}` : 'nuevo subagente';
  $('#af-id').value = id ?? '';
  $('#af-id').readOnly = Boolean(id);
  $('#af-name').value = '';
  $('#af-description').value = '';
  $('#af-model').value = '';
  $('#af-rounds').value = '';
  $('#af-background').checked = false;
  $('#af-tools').value = '';
  $('#af-body').value = '';
  setStatus('#af-status', '');
  const providers = await api('/api/providers').catch(() => null);
  if (providers?.providers) state.providers = providers.providers;
  const skills = await api('/api/skills').catch(() => null);
  state.skills = skills?.skills ?? [];
  const effort = $('#af-effort');
  if (effort) effort.value = '';
  fillAgentProviders();
  $('#af-provider').value = '';
  $('#af-mode').value = '';
  fillAgentSkills([]);
  if (id) {
    const data = await api(`/api/agents/${encodeURIComponent(id)}`).catch(() => null);
    if (data?.agent) {
      const agent = data.agent;
      $('#af-name').value = agent.name ?? '';
      $('#af-description').value = agent.description ?? '';
      $('#af-model').value = agent.model ?? '';
      $('#af-provider').value = agent.provider ?? '';
      $('#af-mode').value = agent.mode ?? '';
      $('#af-effort').value = agent.effort ?? '';
      $('#af-rounds').value = agent.maxRounds || '';
      $('#af-background').checked = Boolean(agent.background);
      $('#af-tools').value = (agent.tools ?? []).join(', ');
      fillAgentSkills(agent.skills ?? null);
      $('#af-body').value = agent.body ?? '';
    }
  }
  agentModal.showModal();
  if (!id) $('#af-id').focus();
}

export function closeAgentForm() {
  if (agentModal?.open) agentModal.close();
}

export async function toggleAgent(id) {
  await toggleEntity(`/api/agents/${encodeURIComponent(id)}/toggle`, {
    method: 'POST',
    errorLabel: 'cambiar el subagente',
    refresh: refreshAgents,
  });
}

export async function removeAgent(id) {
  await deleteEntity(`/api/agents/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar el subagente "${id}"?`,
    refresh: refreshAgents,
  });
}

export async function submitAgent(event) {
  event.preventDefault();
  const id = $('#af-id').value.trim();
  if (!id) return setStatus('#af-status', 'Falta el id.', 'err');
  const skillsSelect = $('#af-skills');
  const selectedSkills = skillsSelect ? [...skillsSelect.selectedOptions].map((option) => option.value) : [];
  const body = {
    name: $('#af-name').value.trim() || id,
    description: $('#af-description').value.trim(),
    provider: $('#af-provider').value.trim(),
    model: $('#af-model').value.trim(),
    mode: $('#af-mode').value,
    effort: $('#af-effort').value,
    maxRounds: Number($('#af-rounds').value) || 0,
    background: Boolean($('#af-background').checked),
    tools: $('#af-tools').value.split(',').map((item) => item.trim()).filter(Boolean),
    skills: selectedSkills.length ? selectedSkills : null,
    body: $('#af-body').value,
  };
  try {
    await api(`/api/agents/${encodeURIComponent(id)}`, { method: 'PUT', body });
  } catch (error) {
    return setStatus('#af-status', error.message, 'err');
  }
  closeAgentForm();
  refreshAgents();
}

/* --- ajustes: Memoria ---------------------------------------------------- */

export async function refreshMemory() {
  if (!memoryListEl) return;
  const data = await api(withCwd('/api/memory')).catch(() => null);
  if (!data) return;
  if (memoryIndexEl && document.activeElement !== memoryIndexEl) memoryIndexEl.value = data.index ?? '';
  clear(memoryListEl);
  if (!data.topics?.length) {
    memoryListEl.appendChild(emptyState('Sin memoria todavía', 'El agente guarda acá lo que conviene recordar del proyecto; también podés crear un tema con «+ tema».'));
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

export async function openMemoryForm(name = null) {
  $('#memory-title').textContent = name ? `editar ${name}` : 'nuevo tema';
  $('#mem-name').value = name ? name.replace(/\.md$/i, '') : '';
  $('#mem-name').readOnly = Boolean(name);
  $('#mem-title').value = '';
  $('#mem-body').value = '';
  setStatus('#mem-status', '');
  if (name) {
    const data = await api(withCwd(`/api/memory/${encodeURIComponent(name)}`)).catch(() => null);
    if (data?.topic) {
      $('#mem-title').value = data.topic.title ?? '';
      $('#mem-body').value = data.topic.body ?? '';
    }
  }
  memoryModal.showModal();
  if (!name) $('#mem-name').focus();
}

export function closeMemoryForm() {
  if (memoryModal.open) memoryModal.close();
}

export async function removeMemory(name) {
  await deleteEntity(withCwd(`/api/memory/${encodeURIComponent(name)}`), {
    confirmText: `¿Borrar la memoria "${name}"?`,
    refresh: refreshMemory,
  });
}

export async function submitMemory(event) {
  event.preventDefault();
  const name = $('#mem-name').value.trim();
  if (!name) return setStatus('#mem-status', 'Falta el tema.', 'err');
  const body = { title: $('#mem-title').value.trim(), body: $('#mem-body').value };
  try {
    await api(withCwd(`/api/memory/${encodeURIComponent(name)}`), { method: 'PUT', body });
  } catch (error) {
    return setStatus('#mem-status', error.message, 'err');
  }
  closeMemoryForm();
  refreshMemory();
}

export async function saveMemoryIndex() {
  try {
    await api(withCwd('/api/memory'), { method: 'PUT', body: { index: memoryIndexEl.value } });
  } catch (error) {
    return setStatus('#memory-status', error.message, 'err');
  }
  setStatus('#memory-status', 'guardado', 'ok');
  refreshMemory();
}

/* --- ajustes: Base de datos (esquema) ------------------------------------ */

export const dbSchemaTablesEl = $('#dbschema-tables');
export const dbSchemaCanvasEl = $('#dbschema-canvas');
export const dbSchemaLinksEl = $('#dbschema-links');
export const dbSchemaWrapEl = $('#dbschema-canvas-wrap');
export const dbSchemaToolbarEl = $('#dbschema-toolbar');
export const dbSchemaSummaryEl = $('#dbschema-summary');
export const dbSchemaTableListEl = $('#dbschema-table-list');
export const dbSchemaRelationsEl = $('#dbschema-relations');
export const dbSchemaRelationsWrapEl = $('#dbschema-relations-wrap');
export const dbSchemaZoomEl = $('#dbschema-zoom');

const ZOOM_MIN = 0.4;
/** Piso mas bajo solo para encuadrar: un esquema de 11 tablas no entra al 40%. */
const ZOOM_FIT_MIN = 0.2;
const ZOOM_MAX = 1.8;
/** Margen del canvas alrededor de la tabla más lejana. */
const CANVAS_PAD = 80;

let schemaView = null;
let schemaZoom = 1;
let dragging = false;
/** Alto estimado de una tarjeta (igual que `tableHeight` del core): la fila con FK ocupa dos. */
function schemaTableHeight(table) {
  const columns = table?.columns ?? [];
  const rows = Math.max(1, columns.length + columns.filter((column) => column.fk).length);
  const layout = schemaView?.layout ?? {};
  return (layout.headHeight ?? 58) + rows * (layout.rowHeight ?? 21) + (table?.comment ? 20 : 0);
}

/** Tabla bajo el puntero: sus relaciones quedan resaltadas y el resto atenuado. */
let schemaFocus = null;
/** Tablas tildadas en la lista: son las unicas que se dibujan en el esquema. */
const schemaPicked = new Set();
/** Firma de las tablas para las que vale `schemaPicked`: si cambia el esquema, se retilda todo. */
let schemaPickedFor = null;
/** Tablas desplegadas en la lista: al hacer click en una se ven sus columnas. */
const schemaExpanded = new Set();

function syncSchemaPicked(view) {
  const names = (view.tables ?? []).map((table) => table.name);
  const firma = names.join('|');
  if (schemaPickedFor === firma) return;
  schemaPickedFor = firma;
  schemaPicked.clear();
  for (const name of names) schemaPicked.add(name);
  schemaExpanded.clear();
}

/** El canvas (y el modal) muestran solo las tablas tildadas. */
function isSchemaVisible(name) {
  return schemaPicked.has(name);
}

/** Tablas que el canvas tiene que dibujar (las demas siguen en la lista). */
function visibleSchemaTables() {
  return (schemaView?.tables ?? []).filter((table) => isSchemaVisible(table.name));
}

function schemaStamp(iso) {
  const text = String(iso ?? '');
  if (!text) return '';
  const when = new Date(text);
  return Number.isNaN(when.getTime()) ? '' : ` · actualizado ${when.toLocaleString()}`;
}

function sameText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** Tamaño del canvas: la tabla más lejana más un margen. */
function sizeCanvas() {
  if (!dbSchemaCanvasEl) return;
  let width = 0;
  let height = 0;
  for (const table of visibleSchemaTables()) {
    width = Math.max(width, (table.x ?? 0) + (schemaView.layout?.width ?? 260));
    height = Math.max(height, (table.y ?? 0) + schemaTableHeight(table));
  }
  dbSchemaCanvasEl.style.width = `${Math.max(width + CANVAS_PAD, 320)}px`;
  dbSchemaCanvasEl.style.height = `${Math.max(height + CANVAS_PAD, 240)}px`;
  if (dbSchemaLinksEl) {
    dbSchemaLinksEl.setAttribute('width', dbSchemaCanvasEl.style.width);
    dbSchemaLinksEl.setAttribute('height', dbSchemaCanvasEl.style.height);
    dbSchemaLinksEl.setAttribute('viewBox', `0 0 ${parseFloat(dbSchemaCanvasEl.style.width)} ${parseFloat(dbSchemaCanvasEl.style.height)}`);
  }
}

function cardFor(name) {
  return [...(dbSchemaTablesEl?.querySelectorAll('.dbschema-table') ?? [])].find(
    (node) => node.dataset.table === name
  );
}

function columnAnchor(card, columnName, side) {
  const left = Number.parseFloat(card.style.left) || 0;
  const top = Number.parseFloat(card.style.top) || 0;
  const rows = [...card.querySelectorAll('.dbschema-col')];
  const row = rows.find((node) => node.dataset.column === columnName);
  const offset = row ? row.offsetTop + row.offsetHeight / 2 : 24;
  const x = side === 'right' ? left + card.offsetWidth : left;
  return { x, y: top + offset };
}

/** Si la relación toca esa tabla (de cualquiera de los dos lados). */
function relationTouches(name, relation) {
  const prefix = `${name}.`;
  return String(relation.from ?? '').startsWith(prefix) || String(relation.to ?? '').startsWith(prefix);
}

/**
 * Con una tabla bajo el puntero se leen sus relaciones: las curvas que no son
 * suyas se atenuan y las tablas conectadas se marcan con el borde del acento.
 * Sin foco (`null`) todo queda como siempre.
 */
function applySchemaFocus() {
  const name = schemaFocus;
  const prefix = name ? `${name}.` : '';
  for (const path of dbSchemaLinksEl?.querySelectorAll('path') ?? []) {
    const propia =
      Boolean(name) &&
      (String(path.dataset.from ?? '').startsWith(prefix) || String(path.dataset.to ?? '').startsWith(prefix));
    path.classList.toggle('dim', Boolean(name) && !propia);
    path.classList.toggle('hot', propia);
  }
  const conectadas = new Set();
  if (name) {
    for (const relation of schemaView?.relations ?? []) {
      if (!relationTouches(name, relation)) continue;
      conectadas.add(String(relation.from).split('.')[0]);
      conectadas.add(String(relation.to).split('.')[0]);
    }
  }
  for (const card of dbSchemaTablesEl?.querySelectorAll('.dbschema-table') ?? []) {
    card.classList.toggle('related', conectadas.has(card.dataset.table) && card.dataset.table !== name);
  }
}

function focusSchemaTable(name) {
  if (schemaFocus === name) return;
  schemaFocus = name;
  applySchemaFocus();
}

/** Dibuja una curva por cada relación entre la columna que lleva la FK y su destino. */
export function drawSchemaLinks() {
  if (!dbSchemaLinksEl) return;
  dbSchemaLinksEl.replaceChildren();
  for (const relation of schemaView?.relations ?? []) {
    const [fromTable, fromColumn] = String(relation.from).split('.');
    const [toTable, toColumn] = String(relation.to).split('.');
    const from = cardFor(fromTable);
    const to = cardFor(toTable);
    if (!from || !to) continue;
    const start = columnAnchor(from, fromColumn, 'right');
    const end = columnAnchor(to, toColumn, 'left');
    const bend = Math.max(36, Math.abs(end.x - start.x) * 0.4);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute(
      'd',
      `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`
    );
    path.setAttribute('class', 'dbschema-link');
    path.dataset.from = relation.from;
    path.dataset.to = relation.to;
    dbSchemaLinksEl.appendChild(path);
  }
  applySchemaFocus();
}

function applyZoom(value, min = ZOOM_MIN) {
  schemaZoom = Math.max(min, Math.min(ZOOM_MAX, Math.round(value * 100) / 100));
  if (dbSchemaCanvasEl) dbSchemaCanvasEl.style.zoom = String(schemaZoom);
  sameText(dbSchemaZoomEl, `${Math.round(schemaZoom * 100)}%`);
}

/** Encuadra las tablas visibles dentro del area visible (ancho y alto). */
function fitZoom() {
  const tables = visibleSchemaTables();
  if (!dbSchemaWrapEl || !tables.length) return;
  const widest = Math.max(...tables.map((t) => (t.x ?? 0) + (schemaView.layout?.width ?? 260)));
  const tallest = Math.max(
    ...tables.map((table) => (table.y ?? 0) + schemaTableHeight(table))
  );
  const ancho = dbSchemaWrapEl.clientWidth - 24;
  const alto = dbSchemaWrapEl.clientHeight - 24;
  const zoomAncho = ancho > 0 ? ancho / Math.max(widest, 1) : 1;
  const zoomAlto = alto > 0 ? alto / Math.max(tallest, 1) : 1;
  applyZoom(Math.min(1, zoomAncho, zoomAlto), ZOOM_FIT_MIN);
  dbSchemaWrapEl.scrollTo({ left: 0, top: 0 });
}

/** Los nodos del canvas se mudan al modal: hay un solo canvas, no dos. */
function schemaCanvasNodes() {
  return ['#dbschema-summary', '#dbschema-toolbar', '#dbschema-canvas-wrap']
    .map((selector) => $(selector))
    .filter(Boolean);
}

function mountSchemaCanvas(host) {
  if (!host || !dbSchemaWrapEl || host.contains(dbSchemaWrapEl)) return;
  host.append(...schemaCanvasNodes());
}

function unmountSchemaCanvas() {
  const home = $('#dbschema-canvas-home');
  if (!home || !dbSchemaWrapEl) return;
  if (home.contains(dbSchemaWrapEl)) return;
  const parent = home.parentElement;
  if (dbSchemaSummaryEl && parent && !parent.contains(dbSchemaSummaryEl)) {
    parent.insertBefore(dbSchemaSummaryEl, dbSchemaTableListEl ?? home);
  }
  home.append(...[dbSchemaToolbarEl, dbSchemaWrapEl].filter(Boolean));
}

/** Abre el esquema en el modal grande, con el mismo canvas arrastrable. */
export async function openDbSchemaModal() {
  const modal = $('#dbschema-modal');
  const host = $('#dbschema-modal-body');
  if (!modal || !host) return;
  mountSchemaCanvas(host);
  if (!modal.open) modal.showModal();
  await refreshDbSchema();
  sizeCanvas();
  drawSchemaLinks();
  fitZoom();
}

function setSchemaMaximized(on) {
  const modal = $('#dbschema-modal');
  const btn = $('#dbschema-modal-max');
  if (!modal) return;
  modal.classList.toggle('preview-maximized', on);
  if (btn) {
    btn.title = on ? 'restaurar' : 'maximizar';
    btn.setAttribute('aria-label', btn.title);
  }
  requestAnimationFrame(() => {
    sizeCanvas();
    drawSchemaLinks();
    fitZoom();
  });
}

/** Lo que el panel derecho muestra (esquema, memoria, MCP) es del proyecto de la sesion. */
function projectCwd() {
  return state.cwd ?? '';
}

/** Agrega el `cwd` de la sesion a la URL de un pedido del proyecto. */
function withCwd(url) {
  const cwd = projectCwd();
  if (!cwd) return url;
  return `${url}${url.includes('?') ? '&' : '?'}cwd=${encodeURIComponent(cwd)}`;
}

async function saveLayout(positions, message = 'guardado') {
  const status = $('#dbschema-save');
  setStatus(status, 'guardando…');
  try {
    const out = await api('/api/db-schema/layout', { method: 'PUT', body: { positions, cwd: projectCwd() } });
    if (out?.view) schemaView = out.view;
    setStatus(status, message, 'ok');
    setTimeout(() => {
      if (status?.textContent === message) setStatus(status, '');
    }, 1800);
  } catch (error) {
    setStatus(status, error.message, 'err');
  }
}

function startDrag(event, table, card) {
  if (event.button !== 0 || event.target.closest('button')) return;
  event.preventDefault();
  dragging = true;
  focusSchemaTable(null);
  card.classList.add('dragging');
  const startX = event.clientX;
  const startY = event.clientY;
  const fromX = table.x ?? 0;
  const fromY = table.y ?? 0;
  const move = (ev) => {
    const dx = (ev.clientX - startX) / schemaZoom;
    const dy = (ev.clientY - startY) / schemaZoom;
    table.x = Math.max(0, Math.round(fromX + dx));
    table.y = Math.max(0, Math.round(fromY + dy));
    card.style.left = `${table.x}px`;
    card.style.top = `${table.y}px`;
    sizeCanvas();
    drawSchemaLinks();
  };
  const end = async (ev) => {
    dragging = false;
    card.classList.remove('dragging');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    // El foco vuelve a lo que hay debajo del puntero al soltar: `:hover` no
    // sirve porque durante el arrastre no hay `pointerenter` sobre otra tarjeta.
    const debajo = document.elementFromPoint?.(ev?.clientX ?? -1, ev?.clientY ?? -1)?.closest?.('.dbschema-table');
    focusSchemaTable(debajo?.dataset.table ?? null);
    await saveLayout([{ table: table.name, x: table.x ?? 0, y: table.y ?? 0 }]);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function schemaColumnRow(column) {
  const li = el('li', 'dbschema-col');
  li.dataset.column = column.name;
  const marks = el('span', 'dbschema-marks');
  if (column.pk) marks.appendChild(el('span', 'dbschema-mark pk', 'PK'));
  if (column.nn && !column.pk) marks.appendChild(el('span', 'dbschema-mark', 'NN'));
  if (column.unique) marks.appendChild(el('span', 'dbschema-mark', 'UNIQUE'));
  const name = el('span', 'dbschema-col-name', column.name);
  li.append(name, el('span', 'dbschema-col-type', column.type), marks);
  if (column.fk) li.appendChild(el('span', 'dbschema-col-fk', `→ ${column.fk}`));
  return li;
}

function renderSchema(view) {
  schemaView = view;
  schemaFocus = null;
  clear(dbSchemaTablesEl);
  clear(dbSchemaSummaryEl);
  clear(dbSchemaRelationsEl);
  if (dbSchemaTableListEl) clear(dbSchemaTableListEl);
  dbSchemaRelationsWrapEl.hidden = true;
  dbSchemaToolbarEl.hidden = true;

  if (!view.tables?.length) {
    // Sin tablas no hay curvas: si el esquema se vacia quedaban las de antes.
    if (dbSchemaLinksEl) clear(dbSchemaLinksEl);
    setStatus('#dbschema-status', 'sin esquema');
    dbSchemaTablesEl.appendChild(
      emptyState(
        'Sin esquema todavía',
        'El agente lo arma con la herramienta db_schema (o importando un dump CREATE TABLE).'
      )
    );
    dbSchemaTableListEl?.appendChild(
      emptyState(
        'Sin esquema todavía',
        'El agente lo arma con la herramienta db_schema (o importando un dump CREATE TABLE).'
      )
    );
    return;
  }

  const columns = view.tables.reduce((total, table) => total + table.columns.length, 0);
  setStatus('#dbschema-status', `${view.tables.length} tablas · ${columns} columnas`);
  syncSchemaPicked(view);
  dbSchemaSummaryEl.append(
    el('span', 'dbschema-chip', String(view.engine || 'mysql')),
    el('span', 'muted', schemaStamp(view.updatedAt))
  );
  if (view.root) dbSchemaSummaryEl.appendChild(el('code', 'dbschema-path', view.root));
  dbSchemaToolbarEl.hidden = false;

  for (const table of view.tables) {
    const row = el('li', schemaExpanded.has(table.name) ? 'dbschema-table-row open' : 'dbschema-table-row');
    const pick = el('input', 'dbschema-table-pick');
    pick.type = 'checkbox';
    pick.checked = schemaPicked.has(table.name);
    pick.title = 'tildala para verla en el esquema';
    pick.setAttribute('aria-label', `seleccionar ${table.name}`);
    pick.addEventListener('change', () => {
      if (pick.checked) schemaPicked.add(table.name);
      else schemaPicked.delete(table.name);
      redrawSchema();
    });

    const abierto = schemaExpanded.has(table.name);
    const toggle = el('button', 'dbschema-table-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', String(abierto));
    toggle.title = abierto ? 'ocultar las columnas' : 'ver las columnas';
    const twisty = el('span', 'dbschema-tw');
    twisty.appendChild(icon(abierto ? 'chevron-down' : 'chevron-right', 14));
    toggle.append(twisty, el('b', 'dbschema-table-name', table.name));

    // Un arbol: la tabla es la rama y sus columnas cuelgan de ella.
    const columnas = el('ul', 'dbschema-columns');
    columnas.hidden = !abierto;
    for (const column of table.columns) columnas.appendChild(schemaColumnRow(column));

    toggle.addEventListener('click', () => {
      const abrir = !schemaExpanded.has(table.name);
      if (abrir) schemaExpanded.add(table.name);
      else schemaExpanded.delete(table.name);
      columnas.hidden = !abrir;
      row.classList.toggle('open', abrir);
      toggle.setAttribute('aria-expanded', String(abrir));
      toggle.title = abrir ? 'ocultar las columnas' : 'ver las columnas';
      clear(twisty);
      twisty.appendChild(icon(abrir ? 'chevron-down' : 'chevron-right', 14));
    });

    row.append(
      pick,
      toggle,
      el('span', 'dbschema-table-cols muted', `${table.columns.length} col`),
      columnas
    );
    dbSchemaTableListEl?.appendChild(row);

    if (!isSchemaVisible(table.name)) continue;

    const card = el('article', 'dbschema-table');
    card.dataset.table = table.name;
    card.style.left = `${table.x ?? 0}px`;
    card.style.top = `${table.y ?? 0}px`;
    card.style.width = `${view.layout?.width ?? 260}px`;
    const head = el('header', 'dbschema-table-head');
    head.title = 'arrastrá para mover la tabla';
    head.append(el('b', 'dbschema-table-name', table.name));
    if (table.group) head.appendChild(el('span', 'dbschema-mark', table.group));
    head.appendChild(el('span', 'muted', `${table.columns.length}`));
    head.addEventListener('pointerdown', (event) => startDrag(event, table, card));
    card.appendChild(head);
    if (table.comment) card.appendChild(el('p', 'dbschema-table-comment muted', table.comment));
    const list = el('ul', 'dbschema-cols');
    for (const column of table.columns) list.appendChild(schemaColumnRow(column));
    card.appendChild(list);
    card.addEventListener('pointerenter', () => {
      if (!dragging) focusSchemaTable(table.name);
    });
    card.addEventListener('pointerleave', () => {
      if (!dragging && schemaFocus === table.name) focusSchemaTable(null);
    });
    dbSchemaTablesEl.appendChild(card);
  }

  const visibles = visibleSchemaTables();
  if (!visibles.length) {
    // Sin tildes no hay nada que dibujar: se avisa en vez de dejar el canvas vacio.
    dbSchemaTablesEl.appendChild(
      emptyState('Ninguna tabla seleccionada', 'Tildá en la lista las tablas que quieras ver en el esquema.')
    );
  }

  // Las relaciones son las de las tablas que quedaron: las mismas que dibuja el canvas.
  const relaciones = (view.relations ?? []).filter(
    (relation) => isSchemaVisible(String(relation.from).split('.')[0]) && isSchemaVisible(String(relation.to).split('.')[0])
  );
  if (relaciones.length) {
    dbSchemaRelationsWrapEl.hidden = false;
    for (const relation of relaciones) {
      const li = el('li', 'dbschema-relation');
      li.append(el('code', '', relation.from), el('span', 'muted', '→'), el('code', '', relation.to));
      dbSchemaRelationsEl.appendChild(li);
    }
  }

  updateSchemaVisibility();
  sizeCanvas();
  drawSchemaLinks();
}

/** "3 de 11 seleccionadas" en la barra del panel; sin esquema queda vacio. */
function updateSchemaVisibility() {
  const total = schemaView?.tables?.length ?? 0;
  sameText($('#dbschema-visible'), total ? `${visibleSchemaTables().length} de ${total} seleccionadas` : '');
}

/** Vuelve a dibujar el esquema con la seleccion actual (lo usan los tildes y los botones). */
function redrawSchema() {
  if (!schemaView?.tables?.length) return;
  renderSchema(schemaView);
  fitZoom();
}

/**
 * Tilda todas las tablas (`all`) o las destilda (`none`). Las tildadas son las
 * unicas que se dibujan: el canvas y el modal muestran la misma seleccion.
 */
export function setSchemaSelection(mode) {
  if (mode === 'all') for (const table of schemaView?.tables ?? []) schemaPicked.add(table.name);
  else schemaPicked.clear();
  redrawSchema();
}

export async function refreshDbSchema() {
  if (!dbSchemaTablesEl) return;
  const cwd = projectCwd();
  const data = await api(`/api/db-schema?${new URLSearchParams({ cwd })}`).catch(() => null);
  if (!data) return setStatus('#dbschema-status', 'no se pudo leer el esquema', 'err');
  renderSchema(data);
  // Un esquema importado sin pasar por el canvas tiene todo en (0,0): se ubica
  // solo la primera vez para que se vea legible sin tocar nada.
  const amontonadas = data.tables?.length > 1 && data.tables.every((table) => !table.x && !table.y);
  if (amontonadas) {
    const out = await api('/api/db-schema/layout', { method: 'PUT', body: { auto: true, cwd } }).catch(() => null);
    if (out?.view) renderSchema(out.view);
  }
  if (!dragging) fitZoom();
}

export async function autoLayoutDbSchema() {
  const status = $('#dbschema-save');
  setStatus(status, 'reubicando…');
  try {
    const out = await api('/api/db-schema/layout', { method: 'PUT', body: { auto: true, cwd: projectCwd() } });
    if (out?.view) {
      renderSchema(out.view);
      if (dbSchemaWrapEl) dbSchemaWrapEl.scrollTo({ left: 0, top: 0 });
      fitZoom();
    }
    setStatus(status, 'guardado', 'ok');
    setTimeout(() => {
      if (status?.textContent === 'guardado') setStatus(status, '');
    }, 1800);
  } catch (error) {
    setStatus(status, error.message, 'err');
  }
}

export function buildDbSchemaControls() {
  $('#dbschema-auto')?.addEventListener('click', autoLayoutDbSchema);
  $('#dbschema-pick-all')?.addEventListener('click', () => setSchemaSelection('all'));
  $('#dbschema-pick-none')?.addEventListener('click', () => setSchemaSelection('none'));
  $('#dbschema-zoom-in')?.addEventListener('click', () => applyZoom(schemaZoom + 0.1));
  $('#dbschema-zoom-out')?.addEventListener('click', () => applyZoom(schemaZoom - 0.1));
  $('#dbschema-zoom-fit')?.addEventListener('click', fitZoom);
  $('#dbschema-expand')?.addEventListener('click', () => openDbSchemaModal());
  const schemaModal = $('#dbschema-modal');
  $('#dbschema-modal-close')?.addEventListener('click', () => schemaModal?.close());
  $('#dbschema-modal-max')?.addEventListener('click', () =>
    setSchemaMaximized(!schemaModal?.classList.contains('preview-maximized'))
  );
  schemaModal?.addEventListener('click', (event) => {
    if (event.target === schemaModal) schemaModal.close();
  });
  schemaModal?.addEventListener('close', () => {
    schemaModal.classList.remove('preview-maximized');
    unmountSchemaCanvas();
    sizeCanvas();
    drawSchemaLinks();
    fitZoom();
  });
  dbSchemaWrapEl?.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      applyZoom(schemaZoom + (event.deltaY > 0 ? -0.1 : 0.1));
    },
    { passive: false }
  );
  window.addEventListener('resize', () => {
    if (dragging || !schemaView?.tables?.length) return;
    drawSchemaLinks();
  });
}

/* --- ajustes: Tareas programadas ----------------------------------------- */

export function fmtWhen(ms) {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return '';
  }
}

/** Fecha corta para la lista de corridas: `12/12 · 11:59`. */
export function fmtShort(ms) {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString(undefined, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function fmtDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '';
  if (value < 1000) return `${value} ms`;
  if (value < 60000) return `${Math.round(value / 100) / 10} s`;
  return `${Math.round(value / 6000) / 10} min`;
}

function fmtTokens(tokens) {
  const value = Number(tokens);
  if (!Number.isFinite(value) || value <= 0) return '';
  return value >= 1000 ? `${Math.round(value / 100) / 10}k` : String(value);
}

/** Tarea elegida en el maestro-detalle (la que se muestra a la derecha). */
let selectedScheduleId = null;
let selectedRunId = null;
/** Corrida elegida, con su informe: es la que abre la ventana de lectura. */
let selectedRun = null;
let lastSchedules = [];
/** El acordeón de la tarea elegida se puede plegar sin soltar la seleccion. */
let runsCollapsed = false;

export function selectedSchedule() {
  return lastSchedules.find((s) => s.id === selectedScheduleId) ?? null;
}

function showDetail(visible) {
  const detail = $('#schedule-detail');
  const empty = $('#schedule-empty');
  if (!detail || !empty) return;
  detail.hidden = !visible;
  empty.hidden = visible;
}

/** El item del arbol que corresponde a una tarea. */
function scheduleItem(id) {
  for (const li of scheduleListEl?.querySelectorAll('li[data-schedule]') ?? []) {
    if (li.dataset.schedule === id) return li;
  }
  return null;
}

/** La sub-lista de corridas que cuelga de una tarea. */
function runsListFor(id) {
  return scheduleItem(id)?.querySelector('.schedule-runs') ?? null;
}

/** Solo la tarea elegida esta desplegada: el resto queda con el caret cerrado. */
function applyScheduleTree() {
  for (const li of scheduleListEl?.querySelectorAll('li[data-schedule]') ?? []) {
    const open = li.dataset.schedule === selectedScheduleId && !runsCollapsed;
    const caret = li.querySelector('.schedule-caret');
    if (caret) {
      clear(caret);
      caret.appendChild(icon(open ? 'chevron-down' : 'chevron-right', 14));
      caret.setAttribute('aria-expanded', String(open));
      caret.setAttribute('aria-label', open ? 'plegar las corridas' : 'desplegar las corridas');
    }
    const runs = li.querySelector('.schedule-runs');
    if (runs) runs.hidden = !open;
  }
}

export function toggleScheduleRuns(id) {
  if (id !== selectedScheduleId) {
    runsCollapsed = false;
    return selectSchedule(id);
  }
  runsCollapsed = !runsCollapsed;
  applyScheduleTree();
}

export function scheduleTypeFields() {
  const type = $('#sc-type').value;
  const agent = type === 'agent';
  $('#sc-agent-prompt-row').hidden = !agent;
  $('#sc-agent-mode-row').hidden = !agent;
  $('#sc-shell-cmd-row').hidden = agent;
  $('#sc-shell-args-row').hidden = agent;
}

export async function refreshSchedules() {
  if (!scheduleListEl) return;
  const data = await api('/api/schedules').catch(() => null);
  if (!data) return;
  lastSchedules = data.schedules;
  clear(scheduleListEl);
  if (!data.schedules.length) {
    selectedScheduleId = null;
    showDetail(false);
    scheduleListEl.appendChild(
      emptyState('Sin tareas programadas', 'Con «+ tarea» programás un comando o un turno del agente: cada tanto, a diario o con cron.')
    );
    return;
  }
  if (!data.schedules.some((s) => s.id === selectedScheduleId)) {
    selectedScheduleId = data.schedules[0].id;
    selectedRunId = null;
    runsCollapsed = false;
  }
  for (const s of data.schedules) {
    const li = el('li', `schedule-task${s.id === selectedScheduleId ? ' active' : ''}`);
    li.dataset.schedule = s.id;
    const row = el('div', 'schedule-row');
    const caret = el('button', 'schedule-caret');
    caret.type = 'button';
    caret.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleScheduleRuns(s.id);
    });
    row.appendChild(caret);
    row.appendChild(el('span', `pdot${s.enabled ? ' on' : ''}`));
    const main = el('div', 'grow');
    const meta = [s.type, s.spec];
    if (s.runCount) meta.push(`${s.runCount} corrida${s.runCount === 1 ? '' : 's'}`);
    if (s.lastStatus && s.lastStatus !== 'ok') meta.push(s.lastStatus);
    main.append(el('div', '', s.name || s.id), el('div', 'pmeta', meta.join(' · ')));
    row.appendChild(main);
    row.addEventListener('click', () => selectSchedule(s.id));
    li.append(row, el('ul', 'schedule-runs'));
    scheduleListEl.appendChild(li);
  }
  applyScheduleTree();
  await renderScheduleDetail();
}

export async function selectSchedule(id) {
  if (id !== selectedScheduleId) {
    selectedScheduleId = id;
    selectedRunId = null;
    runsCollapsed = false;
  }
  for (const li of scheduleListEl?.querySelectorAll('li[data-schedule]') ?? []) {
    li.classList.toggle('active', li.dataset.schedule === id);
  }
  applyScheduleTree();
  await renderScheduleDetail();
}

/** Cabecera y corridas de la tarea elegida. */
export async function renderScheduleDetail() {
  const schedule = selectedSchedule();
  if (!schedule) {
    showDetail(false);
    return;
  }
  showDetail(true);
  $('#schedule-detail-name').textContent = schedule.name || schedule.id;
  const meta = [`${schedule.type} · ${schedule.spec}`];
  if (!schedule.enabled) meta.push('en pausa');
  else if (schedule.nextRun) meta.push(`próxima ${fmtWhen(schedule.nextRun)}`);
  if (schedule.lastRunAt) meta.push(`última ${fmtShort(schedule.lastRunAt)}`);
  if (schedule.lastStatus === 'running') meta.push('corriendo ahora…');
  $('#schedule-detail-meta').textContent = meta.join(' · ');
  $('#schedule-detail-toggle').textContent = schedule.enabled ? 'pausar' : 'activar';

  $('#schedule-detail-run').onclick = () => runSchedule(schedule.id);
  $('#schedule-detail-toggle').onclick = () => toggleSchedule(schedule.id);
  $('#schedule-detail-edit').onclick = () => openScheduleForm(schedule.id);
  $('#schedule-detail-remove').onclick = () => removeSchedule(schedule.id);
  $('#schedule-report-expand').onclick = () => {
    if (selectedRun) openRunReader(selectedRun);
  };

  await loadScheduleRuns(schedule.id);
}

/** El estado de una corrida en una palabra (`error: …` en la base es un fallo). */
function statusLabel(status) {
  if (!status) return '—';
  if (status === 'ok') return 'ok';
  if (status === 'running') return 'corriendo';
  if (String(status).startsWith('error')) return 'falló';
  return String(status);
}

/** Las corridas de la tarea elegida cuelgan de ella en el arbol de la izquierda. */
export async function loadScheduleRuns(id) {
  const list = runsListFor(id);
  if (!list) return;
  const data = await api(`/api/schedules/${encodeURIComponent(id)}/runs`).catch(() => null);
  clear(list);
  const runs = data?.runs ?? [];
  if (!runs.length) {
    list.appendChild(el('li', 'schedule-run muted', 'Todavía no corrió.'));
    setReport(null);
    return;
  }
  if (!runs.some((r) => r.id === selectedRunId)) selectedRunId = runs[0].id;
  for (const r of runs) {
    const li = el('li', `schedule-run${r.id === selectedRunId ? ' active' : ''}`);
    li.dataset.run = r.id;
    li.appendChild(el('span', `pdot${r.status === 'ok' ? ' on' : r.status === 'error' ? ' off' : ''}`));
    const main = el('div', 'grow');
    const meta = [statusLabel(r.status)];
    const duration = fmtDuration(r.durationMs);
    if (duration) meta.push(duration);
    const tokens = fmtTokens(r.tokens);
    if (tokens) meta.push(`${tokens} tok`);
    if (r.status === 'error' && r.error) meta.push(String(r.error).slice(0, 40));
    main.append(el('div', '', fmtShort(r.startedAt)), el('div', 'pmeta', meta.filter(Boolean).join(' · ')));
    li.appendChild(main);
    // La corrida se lee en el panel; la ventana de lectura se abre con el boton
    // de ampliar, que es el mismo informe a todo el ancho.
    li.addEventListener('click', () => selectRun(r.id));
    list.appendChild(li);
  }
  await selectRun(selectedRunId);
}

export async function selectRun(runId, { open = false } = {}) {
  selectedRunId = runId;
  for (const li of scheduleListEl?.querySelectorAll('li[data-run]') ?? []) {
    li.classList.toggle('active', li.dataset.run === runId);
  }
  const data = await api(`/api/schedules/runs/${encodeURIComponent(runId)}`).catch(() => null);
  if (!data?.run) {
    // Sin esto el panel diria "Sin corridas todavia", que es falso: la corrida
    // existe, lo que fallo fue leerla.
    const node = $('#schedule-report');
    if (node) node.innerHTML = '<p class="muted">No se pudo leer el informe de esta corrida.</p>';
    return;
  }
  setReport(data.run);
  if (open) openRunReader(data.run);
}

// Lo que el modelo deja entre una etiqueta de la ficha y la siguiente (`·`, `|`, `—`).
const META_SEPARATOR = /^[\s·•|/—–,;.]*$/;

/**
 * La ficha del informe (`**Fecha:** … **Período analizado:** …`) llega como un
 * parrafo con las etiquetas en negrita, y asi se lee como un texto corrido. Si
 * el parrafo son solo pares etiqueta/valor, se devuelve el `<dl>` para dibujarla
 * como grilla; si tiene prosa u otra negrita adentro, null y queda como esta.
 */
function metaList(paragraph) {
  const labels = [...paragraph.children].filter((node) => node.tagName === 'STRONG');
  if (labels.length < 2) return null;
  if (labels.some((node) => !/:\s*$/.test(node.textContent))) return null;
  const list = el('dl', 'report-meta');
  let value = null;
  for (const node of [...paragraph.childNodes]) {
    if (node.nodeType === 1 && node.tagName === 'STRONG') {
      list.appendChild(el('dt', '', node.textContent.replace(/:\s*$/, '').trim()));
      value = el('dd');
      list.appendChild(value);
      continue;
    }
    const text = node.textContent ?? '';
    if (META_SEPARATOR.test(text)) continue;
    if (!value) return null;
    value.appendChild(node);
  }
  return value ? list : null;
}

/**
 * Dibuja un informe en `node`. Lo comparten el panel, la ventana de lectura y el
 * PDF, asi el renderizado no se duplica.
 */
function renderReport(node, run) {
  if (!node) return;
  if (!run) {
    node.innerHTML = '<p class="muted">Sin corridas todavía.</p>';
    return;
  }
  if (run.status === 'error' && !run.report) {
    node.innerHTML = '';
    node.appendChild(el('p', 'muted', run.error || 'La corrida falló sin dejar informe.'));
    return;
  }
  setMarkdown(node, run.report || '');
  // La ficha de datos (`Fecha: …`) se dibuja como grilla etiqueta/valor.
  for (const paragraph of [...node.querySelectorAll('p')]) {
    if (paragraph.closest('blockquote, table, .code-block')) continue;
    const meta = metaList(paragraph);
    if (meta) paragraph.replaceWith(meta);
  }
}

/** Las cuatro cajas de la corrida elegida: fecha, estado, duracion y tokens. */
function renderRunChips(run) {
  const node = $('#schedule-run-chips');
  if (!node) return;
  clear(node);
  const tokens = fmtTokens(run?.tokens);
  const chips = [
    ['fecha', run ? fmtShort(run.startedAt) : ''],
    ['estado', run ? statusLabel(run.status) : ''],
    ['duración', run ? fmtDuration(run.durationMs) : ''],
    ['tokens', tokens ? `${tokens} tok` : ''],
  ];
  for (const [label, value] of chips) {
    const chip = el('div', 'tareas-chip');
    chip.append(el('span', 'tareas-chip-label', label), el('span', 'tareas-chip-value', value || '—'));
    node.appendChild(chip);
  }
}

/** El informe se dibuja con el mismo renderizador de markdown del chat. */
export function setReport(run) {
  selectedRun = run ?? null;
  const node = $('#schedule-report');
  const label = $('#schedule-report-label');
  if (!node || !label) return;
  label.textContent = 'informe';
  const expand = $('#schedule-report-expand');
  if (expand) expand.disabled = !selectedRun;
  renderRunChips(selectedRun);
  renderReport(node, selectedRun);
}

/**
 * Ventana de lectura: el informe a todo el ancho de la pantalla. Es un `dialog`
 * de la consola y no un `window.open` porque la sesion se autentica por cookie
 * y el navegador bloquea las ventanas emergentes que no salen de un click.
 */
export function openRunReader(run) {
  const modal = $('#run-modal');
  const body = $('#run-modal-body');
  if (!modal || !body) return;
  const schedule = selectedSchedule();
  $('#run-modal-title').textContent = schedule?.name || schedule?.id || 'informe';
  const meta = [fmtShort(run.startedAt)];
  if (run.status) meta.push(run.status);
  const duration = fmtDuration(run.durationMs);
  if (duration) meta.push(duration);
  const tokens = fmtTokens(run.tokens);
  if (tokens) meta.push(`${tokens} tok`);
  if (run.rounds) meta.push(`${run.rounds} rondas`);
  $('#run-modal-meta').textContent = meta.filter(Boolean).join(' · ');
  renderReport(body, run);
  const status = $('#run-modal-status');
  if (status) {
    status.className = 'summary';
    status.textContent = '';
  }
  body.scrollTop = 0;
  if (!modal.open) modal.showModal();
}

let runReaderWired = false;

export function wireRunReader() {
  const modal = $('#run-modal');
  if (!modal || runReaderWired) return;
  runReaderWired = true;
  $('#run-modal-close')?.addEventListener('click', () => modal.close());
  $('#run-modal-pdf')?.addEventListener('click', () => exportRunReportPdf());
  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.close();
  });
}

/* --- el informe de una corrida como documento A4 (PDF) -------------------- */

// El papel del informe: hoja blanca y el azul marino con el que se armo el
// informe de gestion de Luma. Viaja dentro del documento porque el PDF lo
// imprime el server con su propio Chrome, sin el tema ni las tipografias de la
// consola: los mismos titulos, tablas y citas que se ven en pantalla, en papel.
const REPORT_PDF_CSS = [
  '@page { size: A4; margin: 20mm 16mm 18mm 16mm; }',
  '* { box-sizing: border-box; }',
  'body { margin: 0; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; font-size: 10.2pt; line-height: 1.5; color: #1a1a1a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
  '.doc-head { display: flex; justify-content: space-between; gap: 8mm; margin: 0 0 6mm; padding-bottom: 2mm; border-bottom: 0.6pt solid #c8d4e0; color: #7a8a9a; font-size: 7.6pt; }',
  'h1 { font-size: 19pt; line-height: 1.25; color: #0f2b46; margin: 0 0 4mm; padding-bottom: 3mm; border-bottom: 2.5pt solid #0f2b46; page-break-after: avoid; }',
  'h2 { font-size: 13pt; color: #0f2b46; margin: 7mm 0 2.5mm; padding-bottom: 1.2mm; border-bottom: 0.6pt solid #c8d4e0; page-break-after: avoid; }',
  'h3 { font-size: 11pt; color: #1f4b73; margin: 5mm 0 2mm; page-break-after: avoid; }',
  'h4, h5, h6 { font-size: 10.5pt; color: #1f4b73; margin: 4mm 0 1.5mm; page-break-after: avoid; }',
  'p { margin: 0 0 2.6mm; text-align: justify; }',
  'strong { color: #0b1f33; }',
  'a { color: #1f4b73; }',
  'img { max-width: 100%; height: auto; }',
  'code { font-family: Consolas, ui-monospace, monospace; font-size: 8.8pt; background: #eef2f6; border: 0.4pt solid #d7e0e8; border-radius: 2pt; padding: 0.3mm 1.2mm; color: #112233; }',
  '.code-block { margin: 2.5mm 0 4mm; page-break-inside: avoid; }',
  '.code-bar { display: none; }',
  'pre { margin: 0; padding: 2mm 2.5mm; background: #f5f8fb; border: 0.4pt solid #d7e0e8; border-radius: 2pt; font-family: Consolas, ui-monospace, monospace; font-size: 8.8pt; white-space: pre-wrap; overflow-wrap: anywhere; }',
  'pre code { background: none; border: 0; padding: 0; }',
  'hr { border: 0; border-top: 0.5pt solid #d7e0e8; margin: 5mm 0; }',
  'ul, ol { margin: 0 0 2.8mm; padding-left: 6mm; }',
  'li { margin-bottom: 1mm; text-align: justify; }',
  'li::marker { color: #1f4b73; }',
  'blockquote { margin: 3mm 0; padding: 2pt 0 2pt 4mm; border-left: 2.5pt solid #7a9cbd; background: #f5f8fb; color: #24405c; font-size: 9.6pt; }',
  'blockquote p { margin: 0; }',
  '.table-wrap { margin: 2.5mm 0 4mm; overflow: visible; }',
  'table { width: 100%; border-collapse: collapse; font-size: 8.9pt; }',
  'thead { display: table-header-group; }',
  'th { background: #0f2b46; color: #fff; font-weight: 600; text-align: left; padding: 1.6mm 2mm; border: 0.4pt solid #0f2b46; }',
  'td { padding: 1.4mm 2mm; border: 0.4pt solid #ccd8e3; vertical-align: top; }',
  'tbody tr:nth-child(even) { background: #f6f9fc; }',
  'tr { page-break-inside: avoid; }',
  'dl.report-meta { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 1mm 4mm; margin: 0 0 4mm; padding: 3mm; border: 0.4pt solid #ccd8e3; border-radius: 2mm; font-size: 9pt; page-break-inside: avoid; }',
  'dl.report-meta dt { color: #1f4b73; font-size: 8.2pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }',
  'dl.report-meta dd { margin: 0; }',
].join('\n ');

/**
 * El informe de una corrida como documento A4 para `POST /api/files/pdf`: el
 * mismo HTML que se lee en la consola (con la ficha ya armada) y el papel del
 * informe encima, sin el tema. Devuelve null si la corrida no dejo informe.
 */
export function reportPdfHtml(run, { taskName = '', when = '' } = {}) {
  if (!run?.report) return null;
  const article = el('article');
  renderReport(article, run);
  const title = escapeHtml(String(taskName || 'informe'));
  const head = `<div class="doc-head"><span>${title}</span><span>${escapeHtml(String(when))}</span></div>`;
  return (
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title>` +
    `<style>${REPORT_PDF_CSS}</style></head><body>${head}${article.innerHTML}</body></html>`
  );
}

/** `informe-diario-2026-12-17.pdf`: la tarea y el dia de la corrida. */
export function reportPdfName(taskName, startedAt) {
  const slug = String(taskName || 'informe')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const when = new Date(startedAt);
  const day = Number.isNaN(when.getTime())
    ? ''
    : `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
  return day ? `${slug || 'informe'}-${day}.pdf` : `${slug || 'informe'}.pdf`;
}

/**
 * Descarga el informe de la corrida abierta como PDF A4: el server lo imprime
 * con su Chrome headless (`POST /api/files/pdf`) y el archivo sale con el
 * nombre de la tarea y el dia. Es el mismo camino que el PDF de la vista previa
 * de archivos, sin pasar por el dialogo de imprimir.
 */
export async function exportRunReportPdf() {
  const run = selectedRun;
  const status = $('#run-modal-status');
  const setStatus = (text, kind = '') => {
    if (!status) return;
    status.className = kind ? `summary ${kind}` : 'summary';
    status.textContent = text;
  };
  if (!run?.report) {
    setStatus('esta corrida no tiene informe para exportar', 'err');
    return null;
  }
  const schedule = selectedSchedule();
  const taskName = schedule?.name || schedule?.id || '';
  const html = reportPdfHtml(run, { taskName, when: fmtShort(run.startedAt) });
  const name = reportPdfName(taskName, run.startedAt);
  setStatus('generando el PDF…');
  const csrf = getCsrfToken();
  const res = await fetch('/api/files/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(csrf ? { 'x-csrf': csrf } : {}) },
    body: JSON.stringify({ html, name }),
  }).catch(() => null);
  if (!res?.ok) {
    const message = await res?.json().then((data) => data?.error).catch(() => null);
    setStatus(message || 'no se pudo generar el PDF', 'err');
    return null;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = el('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  setStatus(`PDF descargado: ${name}`);
  return { name, size: blob.size };
}

export async function openScheduleForm(id = null) {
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

export function closeScheduleForm() {
  if (scheduleModal.open) scheduleModal.close();
}

export async function submitSchedule(event) {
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
  selectedScheduleId = id;
  await refreshSchedules();
}

export async function toggleSchedule(id) {
  await toggleEntity(`/api/schedules/${encodeURIComponent(id)}/toggle`, {
    method: 'POST',
    errorLabel: 'cambiar la tarea',
    refresh: refreshSchedules,
  });
}

export async function removeSchedule(id) {
  if (selectedScheduleId === id) selectedScheduleId = null;
  await deleteEntity(`/api/schedules/${encodeURIComponent(id)}`, {
    confirmText: `¿Eliminar la tarea "${id}" y su historial de corridas?`,
    refresh: refreshSchedules,
  });
}

export async function runSchedule(id) {
  setStatus('#schedule-status', `corriendo ${id}…`);
  let data;
  try {
    // El server responde apenas arranca (202): el turno puede tardar minutos y el
    // resultado aparece como una corrida nueva cuando termina.
    data = await api(`/api/schedules/${encodeURIComponent(id)}/run`, { method: 'POST' });
  } catch (error) {
    setStatus('#schedule-status', error.message, 'err');
    refreshSchedules();
    return;
  }
  // Una tarea shell (o una que ya terminó) responde sincrónica: no hay nada que
  // esperar y decir "corriendo…" sería mentir.
  if (data?.accepted === false) {
    setStatus('#schedule-status', `${id}: listo`, 'ok');
    await refreshSchedules();
    return;
  }
  setStatus('#schedule-status', `${id}: corriendo…`, 'ok');
  await refreshSchedules();
  watchScheduleRun(id);
}

/** Cada cuánto se mira una corrida en curso, y hasta cuándo. */
const RUNS_POLL_MS = 3000;
const RUNS_POLL_MAX = 200;

const runsWatchers = new Map();

/**
 * El turno puede tardar minutos: se consulta cada tanto hasta que la tarea deja
 * de estar `running` y ahí se refresca la lista y el informe. No se apoya en el
 * SSE porque el panel tiene que andar igual con el canal caído, y no apila
 * sondeos de la misma tarea.
 */
export function watchScheduleRun(id) {
  if (runsWatchers.has(id)) return;
  let tries = 0;
  const stop = () => {
    clearTimeout(timer);
    runsWatchers.delete(id);
  };
  const tick = async () => {
    if (tries >= RUNS_POLL_MAX) return stop();
    tries += 1;
    const data = await api(`/api/schedules/${encodeURIComponent(id)}/runs`).catch(() => null);
    if (!data) {
      timer = setTimeout(tick, RUNS_POLL_MS);
      return;
    }
    const running = data.schedule?.lastStatus === 'running';
    if (running) {
      timer = setTimeout(tick, RUNS_POLL_MS);
      return;
    }
    stop();
    setStatus('#schedule-status', `${id}: listo`, 'ok');
    // `refreshSchedules` vuelve a dibujar el detalle, que elige la corrida mas
    // nueva: la que acaba de terminar.
    await refreshSchedules();
  };
  let timer = setTimeout(tick, RUNS_POLL_MS);
  runsWatchers.set(id, stop);
}

/** Al cerrar la vista no queda ningún sondeo corriendo de fondo. */
export function stopScheduleWatchers() {
  for (const stop of [...runsWatchers.values()]) stop();
}

export async function refreshChannels() {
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
  applyEmailStatus(data.email);
  applyWhatsappStatus(data.whatsapp);
}

export async function submitChannel() {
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

export async function testChannel() {
  if (!tgTokenEl) return;
  setStatus('#tg-msg', 'probando…');
  const data = await api('/api/channels/telegram/test', {
    method: 'POST',
    body: { token: tgTokenEl.value.trim() },
  }).catch((e) => ({ ok: false, error: e.message }));
  if (data?.ok) setStatus('#tg-msg', `token OK${data.username ? ` · @${data.username}` : ''}`, 'ok');
  else setStatus('#tg-msg', data?.error || 'token inválido', 'err');
}

/** Pinta un input sin pisar lo que la persona está escribiendo. */
function setInput(el, value) {
  if (el && document.activeElement !== el) el.value = value ?? '';
}

function applyEmailStatus(email) {
  if (!mailStatusEl || !email) return;
  mailStatusEl.className = `summary${email.running ? ' ok' : ''}`;
  mailStatusEl.textContent = email.running
    ? `consultando el buzón${email.lastError ? ` · último error: ${email.lastError}` : ''}`
    : email.configured
      ? 'configurado (canal detenido)'
      : 'sin configurar';
  setInput(mailImapHostEl, email.imapHost ?? '');
  setInput(mailImapPortEl, email.imapPort ?? 993);
  if (mailImapSecureEl) mailImapSecureEl.checked = email.imapSecure !== false;
  setInput(mailSmtpHostEl, email.smtpHost ?? '');
  setInput(mailSmtpPortEl, email.smtpPort ?? 465);
  if (mailSmtpSecureEl) mailSmtpSecureEl.checked = email.smtpSecure !== false;
  setInput(mailUserEl, email.user ?? '');
  setInput(mailAllowedEl, (email.allowedFrom ?? []).join(', '));
  setInput(mailFolderEl, email.folder ?? 'INBOX');
  setInput(mailPollEl, email.pollSeconds ?? 30);
  const notify = email.notify ?? {};
  if (mailNotifyEl) mailNotifyEl.checked = notify.enabled === true;
  if (mailNotifyDoneEl) mailNotifyDoneEl.checked = notify.done !== false;
  if (mailNotifyErrorEl) mailNotifyErrorEl.checked = notify.error !== false;
  if (mailNotifyPermissionEl) mailNotifyPermissionEl.checked = notify.permission !== false;
  if (mailNotifyAgentEl) mailNotifyAgentEl.checked = notify.agent !== false;
  if (mailPasswordEl && document.activeElement !== mailPasswordEl) {
    mailPasswordEl.value = '';
    mailPasswordEl.placeholder = email.passwordHint ? `${email.passwordHint} (dejar vacío para no cambiar)` : 'clave de aplicación';
  }
}

function applyWhatsappStatus(wa) {
  if (!waStatusEl || !wa) return;
  waStatusEl.className = `summary${wa.running ? ' ok' : ''}`;
  waStatusEl.textContent = wa.running ? 'avisos activos' : wa.tokenSet ? 'configurado (canal detenido)' : 'sin configurar';
  setInput(waPhoneIdEl, wa.phoneNumberId ?? '');
  setInput(waToEl, (wa.to ?? []).join(', '));
  const notify = wa.notify ?? {};
  if (waNotifyEl) waNotifyEl.checked = notify.enabled === true;
  if (waNotifyDoneEl) waNotifyDoneEl.checked = notify.done !== false;
  if (waNotifyErrorEl) waNotifyErrorEl.checked = notify.error !== false;
  if (waNotifyPermissionEl) waNotifyPermissionEl.checked = notify.permission !== false;
  if (waNotifyAgentEl) waNotifyAgentEl.checked = notify.agent !== false;
  if (waTokenEl && document.activeElement !== waTokenEl) {
    waTokenEl.value = '';
    waTokenEl.placeholder = wa.tokenHint ? `${wa.tokenHint} (dejar vacío para no cambiar)` : 'EAAG…';
  }
}

export async function submitEmailChannel() {
  if (!mailImapHostEl) return;
  setStatus('#mail-msg', 'guardando…');
  const body = {
    imapHost: mailImapHostEl.value.trim(),
    imapPort: mailImapPortEl?.value.trim() ?? '',
    imapSecure: mailImapSecureEl?.checked !== false,
    smtpHost: mailSmtpHostEl?.value.trim() ?? '',
    smtpPort: mailSmtpPortEl?.value.trim() ?? '',
    smtpSecure: mailSmtpSecureEl?.checked !== false,
    user: mailUserEl?.value.trim() ?? '',
    allowedFrom: mailAllowedEl?.value ?? '',
    folder: mailFolderEl?.value.trim() || 'INBOX',
    pollSeconds: mailPollEl?.value.trim() ?? '',
    notify: {
      enabled: mailNotifyEl?.checked === true,
      done: mailNotifyDoneEl?.checked !== false,
      error: mailNotifyErrorEl?.checked !== false,
      permission: mailNotifyPermissionEl?.checked !== false,
      agent: mailNotifyAgentEl?.checked !== false,
    },
  };
  const password = mailPasswordEl?.value.trim();
  if (password) body.password = password;
  const data = await api('/api/channels/email', { method: 'PUT', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mail-msg', data.error, 'err');
  setStatus('#mail-msg', data.email?.running ? 'guardado · canal activo' : 'guardado', 'ok');
  refreshChannels();
}

export async function testEmailChannel() {
  if (!mailImapHostEl) return;
  setStatus('#mail-msg', 'probando…');
  const data = await api('/api/channels/email/test', {
    method: 'POST',
    body: {
      imapHost: mailImapHostEl.value.trim(),
      imapPort: mailImapPortEl?.value.trim() ?? '',
      imapSecure: mailImapSecureEl?.checked !== false,
      user: mailUserEl?.value.trim() ?? '',
      password: mailPasswordEl?.value.trim() ?? '',
    },
  }).catch((e) => ({ ok: false, error: e.message }));
  if (data?.ok) setStatus('#mail-msg', `IMAP OK · ${data.exists ?? 0} mensajes en la carpeta`, 'ok');
  else setStatus('#mail-msg', data?.error || 'no se pudo conectar', 'err');
}

export async function submitWhatsappChannel() {
  if (!waPhoneIdEl) return;
  setStatus('#wa-msg', 'guardando…');
  const body = {
    phoneNumberId: waPhoneIdEl.value.trim(),
    to: waToEl?.value ?? '',
    notify: {
      enabled: waNotifyEl?.checked === true,
      done: waNotifyDoneEl?.checked !== false,
      error: waNotifyErrorEl?.checked !== false,
      permission: waNotifyPermissionEl?.checked !== false,
      agent: waNotifyAgentEl?.checked !== false,
    },
  };
  const token = waTokenEl?.value.trim();
  if (token) body.token = token;
  const data = await api('/api/channels/whatsapp', { method: 'PUT', body }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#wa-msg', data.error, 'err');
  setStatus('#wa-msg', data.whatsapp?.running ? 'guardado · avisos activos' : 'guardado', 'ok');
  refreshChannels();
}

export async function testWhatsappChannel() {
  if (!waPhoneIdEl) return;
  setStatus('#wa-msg', 'probando…');
  const data = await api('/api/channels/whatsapp/test', {
    method: 'POST',
    body: { token: waTokenEl?.value.trim() ?? '', phoneNumberId: waPhoneIdEl.value.trim() },
  }).catch((e) => ({ ok: false, error: e.message }));
  if (data?.ok) setStatus('#wa-msg', `número OK${data.phone ? ` · ${data.phone}` : ''}`, 'ok');
  else setStatus('#wa-msg', data?.error || 'token o número inválido', 'err');
}


/* --- ajustes: perfil del usuario ------------------------------------------ */

export const perfil = {
  address: $('#perfil-address'),
  assistant: $('#perfil-assistant'),
  name: $('#perfil-name'),
  language: $('#perfil-language'),
  notes: $('#perfil-notes'),
  fields: $('#perfil-fields'),
  add: $('#perfil-add-field'),
  save: $('#perfil-save'),
};

export function addPerfilFieldRow(key = '', value = '') {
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

export function renderPerfilFields(fields = {}) {
  if (!perfil.fields) return;
  clear(perfil.fields);
  for (const [key, value] of Object.entries(fields)) addPerfilFieldRow(key, value);
}

export function collectPerfilFields() {
  const out = {};
  for (const row of perfil.fields?.querySelectorAll('.perfil-field') ?? []) {
    const key = row.querySelector('.pf-key').value.trim();
    const value = row.querySelector('.pf-value').value.trim();
    if (key && value) out[key] = value;
  }
  return out;
}

export async function refreshProfile() {
  if (!perfil.address) return;
  const data = await api('/api/profile').catch(() => null);
  if (!data?.profile) return;
  const p = data.profile;
  perfil.address.value = p.address ?? '';
  perfil.assistant.value = p.assistant ?? '';
  perfil.name.value = p.name ?? '';
  perfil.language.value = p.language ?? '';
  perfil.notes.value = p.notes ?? '';
  renderPerfilFields(p.fields ?? {});
  setStatus('#perfil-status', p.address || p.name ? `trato: ${p.address || p.name}` : 'sin datos', '');
}

export async function submitProfile() {
  if (!perfil.address) return;
  setStatus('#perfil-msg', 'guardando…');
  const body = {
    address: perfil.address.value.trim(),
    assistant: perfil.assistant.value.trim(),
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

export async function importMcp() {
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

export async function importSkill() {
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

export async function refreshMcpCatalog() {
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

export async function installCatalogMcp(id) {
  setStatus('#mcp-import-status', `agregando ${id}…`);
  const data = await api('/api/mcp/import', { method: 'POST', body: { catalog: id } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mcp-import-status', data.error, 'err');
  setStatus('#mcp-import-status', `agregado ${id} (deshabilitado)`, 'ok');
  await refreshMcp();
  await refreshMcpCatalog();
}

export async function searchMcp() {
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
    if (r.registry) li.title = r.registry;
    const main = el('div', 'grow');
    main.append(el('div', '', r.name || r.id), el('div', 'pmeta', r.description || r.id));
    const meta = [r.publisher, r.version ? `v${r.version}` : '', r.transport === 'http' ? 'http' : 'stdio']
      .filter(Boolean)
      .join(' · ');
    if (meta) main.append(el('div', 'pmeta', meta));
    li.appendChild(main);
    const actions = el('div', 'pactions');
    if (r.official) actions.appendChild(el('span', 'chip ok', 'oficial'));
    else if (r.status && r.status !== 'active') actions.appendChild(el('span', 'chip warn', r.status));
    if (r.repository) {
      const repo = el('a', 'pmeta', 'repo');
      repo.href = r.repository;
      repo.target = '_blank';
      repo.rel = 'noopener noreferrer';
      actions.appendChild(repo);
    }
    if (r.requiredEnv?.length) actions.appendChild(el('span', 'pmeta', `env: ${r.requiredEnv.join(', ')}`));
    if (r.installed) actions.appendChild(el('span', 'pmeta', 'instalado'));
    else actions.appendChild(button('instalar', (event) => { event.stopPropagation(); installMcpFromRegistry(r.registry || r.name); }));
    li.appendChild(actions);
    mcpSearchResultsEl.appendChild(li);
  }
}

export async function installMcpFromRegistry(name) {
  setStatus('#mcp-search-status', `instalando ${name}…`);
  const data = await api('/api/mcp/import', { method: 'POST', body: { name } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#mcp-search-status', data.error, 'err');
  const required = (data.requiredEnv ?? []).length ? ` · requiere env: ${data.requiredEnv.join(', ')}` : '';
  setStatus('#mcp-search-status', `instalado ${data.imported}${required}`, 'ok');
  await refreshMcp();
  await refreshMcpCatalog();
  await searchMcp();
}

export async function refreshSkillCatalog() {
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

export async function installCatalogSkill(id) {
  setStatus('#skill-import-status', `instalando ${id}…`);
  const data = await api('/api/skills', { method: 'POST', body: { id } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#skill-import-status', data.error, 'err');
  setStatus('#skill-import-status', `instalada ${id} (deshabilitada)`, 'ok');
  await refreshSkills();
  await refreshSkillCatalog();
}

export async function searchSkills() {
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

export async function installSkillRef(ref) {
  setStatus('#skill-search-status', `instalando ${ref}…`);
  const data = await api('/api/skills/import', { method: 'POST', body: { ref } }).catch((e) => ({ error: e.message }));
  if (data?.error) return setStatus('#skill-search-status', data.error, 'err');
  setStatus('#skill-search-status', `instalada ${data.installed}`, 'ok');
  await refreshSkills();
  await refreshSkillCatalog();
  await searchSkills();
}

