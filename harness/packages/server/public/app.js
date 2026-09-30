// Tamnora console — dependency-free client for the harness server (terminal theme).

const $ = (sel) => document.querySelector(sel);
const state = { sessionId: null, streaming: false, providers: [], active: { provider: '', model: '' }, pendingInput: null };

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

function truncate(value, max = 400) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/* --- HTTP / SSE ---------------------------------------------------------- */

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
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

async function streamPost(url, body, onEvent) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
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
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      let parsed = {};
      if (data) {
        try {
          parsed = JSON.parse(data);
        } catch {
          parsed = { raw: data };
        }
      }
      onEvent(event, parsed);
    }
  }
}

/* --- tabs ---------------------------------------------------------------- */

function activateTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'runs') refreshRuns();
  if (name === 'providers') refreshProviders();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => activateTab(t.dataset.tab)));

/* --- topbar: provider + model + status ----------------------------------- */

const providerSelect = $('#provider');
const modelSelect = $('#model');
const yesInput = $('#yes');

function updateStatus(extra = {}) {
  const p = state.providers.find((x) => x.id === state.active.provider);
  $('#sb-provider').textContent = p ? `${p.id}` : state.active.provider || '—';
  $('#sb-model').textContent = state.active.model || '—';
  if (extra.rounds !== undefined) $('#sb-rounds').textContent = `${extra.rounds} rondas`;
  if (extra.stopReason) $('#sb-rounds').textContent = extra.stopReason;
  if (extra.running) $('#sb-rounds').textContent = 'pensando…';
}

function formatK(n) {
  const value = Number(n) || 0;
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

function updateTokens(tokens) {
  const node = $('#sb-tokens');
  if (!tokens || !tokens.total_tokens) {
    node.textContent = 'tokens -';
    node.className = 'muted';
    return;
  }
  const context = Number(modelSelect.selectedOptions[0]?.dataset.context) || 0;
  const used =
    (tokens.last_prompt_tokens ?? 0) + (tokens.last_completion_tokens ?? 0) || tokens.total_tokens;
  node.textContent = `tokens ${formatK(used)}`;
  node.title =
    `entrada ${tokens.prompt_tokens} · salida ${tokens.completion_tokens}` +
    (context ? ` · contexto ${formatK(used)}/${formatK(context)}` : '');
  if (!context) {
    node.className = 'muted';
    return;
  }
  const pct = (used / context) * 100;
  node.className = pct >= 75 ? 'ctx-danger' : pct >= 50 ? 'ctx-warn' : pct >= 25 ? 'ctx-mid' : 'ctx-ok';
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
}

providerSelect.addEventListener('change', async () => {
  await saveSettings({ provider: providerSelect.value });
  await loadModels({ save: true });
});
modelSelect.addEventListener('change', () => saveSettings({ model: modelSelect.value }));

/* --- chat ---------------------------------------------------------------- */

const messagesEl = $('#messages');
const chatForm = $('#chat-form');
const chatInput = $('#chat-input');
const submitBtn = chatForm.querySelector('button[type="submit"]');
const sessionsEl = $('#sessions');

const scrollMessages = () => (messagesEl.scrollTop = messagesEl.scrollHeight);

function addMessage(role, text = '') {
  messagesEl.querySelector('.empty')?.remove();
  const wrap = el('div', `msg ${role}`);
  const bubble = el('div', 'bubble');
  const textEl = el('div', 'text', text);
  const tools = el('div', 'tools');
  bubble.append(textEl, tools);
  wrap.appendChild(bubble);
  messagesEl.appendChild(wrap);
  scrollMessages();
  return { bubble, textEl, tools, reasoningEl: null };
}

function setText(message, text) {
  message.textEl.textContent = text;
  scrollMessages();
}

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

function addToolCard(message, name, args) {
  const card = el('div', 'tool-card');
  const head = el('div', 'tool-head');
  head.append(el('span', 'tool-name', name), el('span', 'tool-args', truncate(args, 160)));
  const out = el('div', 'tool-out');
  card.append(head, out);
  message.tools.appendChild(card);
  scrollMessages();
  return out;
}

function renderStored(message) {
  if (message.role === 'user') {
    addMessage('user', typeof message.content === 'string' ? message.content : JSON.stringify(message.content));
  } else if (message.role === 'assistant') {
    const bubble = addMessage('assistant', typeof message.content === 'string' ? message.content : '');
    for (const call of message.tool_calls ?? []) {
      addToolCard(bubble, call.function?.name ?? call.name, call.function?.arguments ?? call.arguments ?? '');
    }
  }
}

function basename(p) {
  const text = String(p ?? '').replace(/[\\/]+$/, '');
  return text.split(/[\\/]/).pop() || text;
}

async function refreshSessions() {
  const data = await api('/api/sessions').catch(() => ({ sessions: [] }));
  clear(sessionsEl);
  for (const session of data.sessions) {
    const li = el('li', session.id === state.sessionId ? 'active' : '');
    li.appendChild(el('div', '', session.title || '(sin título)'));
    if (session.cwd) li.appendChild(el('div', 'sub', basename(session.cwd)));
    li.title = `${session.provider ?? ''}/${session.model ?? ''}${session.cwd ? ` · ${session.cwd}` : ''}`;
    li.addEventListener('click', () => openSession(session.id));
    sessionsEl.appendChild(li);
  }
}

async function openSession(id) {
  const data = await api(`/api/sessions/${id}`);
  state.sessionId = id;
  clear(messagesEl);
  for (const message of data.messages) renderStored(message);
  if (!data.messages.length) messagesEl.appendChild(el('div', 'empty', 'Sesión vacía.'));
  if (data.session?.cwd) $('#rail-cwd').textContent = data.session.cwd;
  refreshSessions();
}

$('#new-session').addEventListener('click', () => openFolderPicker());

async function sendMessage() {
  if (state.streaming) return;
  const input = chatInput.value.trim();
  if (!input) return;
  if (!state.sessionId) {
    state.pendingInput = input;
    openFolderPicker();
    return;
  }

  addMessage('user', input);
  chatInput.value = '';
  const assistant = addMessage('assistant', '');
  state.streaming = true;
  submitBtn.disabled = true;
  let sawText = false;
  let lastToolOut = null;

  try {
    await streamPost(
      '/api/chat',
      {
        input,
        sessionId: state.sessionId || undefined,
        provider: providerSelect.value || undefined,
        model: modelSelect.value || undefined,
        yes: yesInput.checked ? true : undefined,
      },
      (event, data) => {
        if (event === 'start') state.sessionId = data.sessionId;
        else if (event === 'text') {
          sawText = true;
          setText(assistant, data.full);
        } else if (event === 'reasoning') {
          if (!sawText) ensureReasoning(assistant).textContent = data.full;
        } else if (event === 'tool_call') {
          lastToolOut = addToolCard(assistant, data.name, JSON.stringify(data.args));
        } else if (event === 'tool_result') {
          if (lastToolOut) lastToolOut.textContent = truncate(data.result);
        } else if (event === 'stall') {
          if (!sawText) setText(assistant, `⚠ ${data.seconds} s sin respuesta del modelo (proveedor caído o muy lento). Sigo esperando...`);
        } else if (event === 'warning') {
          assistant.tools.appendChild(el('div', 'chip', `⚠ ${data.message}`));
        } else if (event === 'error') {
          assistant.tools.appendChild(el('div', 'chip', `✗ ${data.message}`));
        } else if (event === 'done') {
          if (!data.content && !sawText) setText(assistant, '(sin texto)');
          updateStatus({ rounds: data.rounds, stopReason: data.stopReason });
          updateTokens(data.tokens);
        }
      }
    );
  } catch (error) {
    setText(assistant, `Error: ${error.message}`);
  } finally {
    state.streaming = false;
    submitBtn.disabled = false;
    refreshSessions();
  }
}

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage();
});
chatInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

/* --- folder picker -------------------------------------------------------- */

const folderModal = $('#folder-modal');
const folderList = $('#folder-list');
const folderPathEl = $('#folder-path');
const folderStatusEl = $('#folder-status');
const folderGoto = $('#folder-goto');
const folderUseBtn = $('#folder-use');
let folderListPath = null;
let folderParent = null;

function setFolderStatus(text, cls = '') {
  folderStatusEl.className = `summary ${cls}`.trim();
  folderStatusEl.textContent = text;
}

function closeFolderPicker() {
  if (folderModal.open) folderModal.close();
}

function openFolderPicker() {
  setFolderStatus('');
  folderModal.showModal();
  loadFolders('');
}

async function loadFolders(target = '') {
  clear(folderList);
  folderPathEl.textContent = target || 'unidades';
  setFolderStatus('cargando…');
  const data = await api(`/api/folders?path=${encodeURIComponent(target)}`).catch((error) => {
    setFolderStatus(error.message, 'err');
    return null;
  });
  if (!data) return;
  folderListPath = data.path;
  folderParent = data.parent;
  folderPathEl.textContent = data.path || 'unidades';
  folderPathEl.title = data.path || 'unidades';
  $('#folder-up').disabled = !data.path;
  folderUseBtn.disabled = !data.path;
  folderUseBtn.textContent = data.path ? `usar «${basename(data.path)}»` : 'usar esta carpeta';
  for (const dir of data.dirs) {
    const li = el('li', '', dir.name);
    li.title = dir.path;
    li.addEventListener('click', () => loadFolders(dir.path));
    folderList.appendChild(li);
  }
  if (!data.dirs.length) {
    folderList.appendChild(el('li', 'muted', 'sin subcarpetas (podés usar esta carpeta igual)'));
  }
  setFolderStatus(data.path ? 'clic en una carpeta para entrar · Enter en la ruta salta a ella' : 'elegí una unidad');
}

async function useFolder() {
  const cwd = folderListPath;
  if (!cwd) return setFolderStatus('Entrá a una carpeta primero (clic para navegar).', 'err');
  const created = await api('/api/sessions', { method: 'POST', body: { title: 'Nueva sesión', cwd } }).catch((error) => {
    setFolderStatus(error.message, 'err');
    return null;
  });
  if (!created) return;
  closeFolderPicker();
  state.sessionId = created.session.id;
  clear(messagesEl);
  messagesEl.appendChild(el('div', 'empty', `Nueva sesión en ${created.session.cwd}.`));
  $('#rail-cwd').textContent = created.session.cwd;
  refreshSessions();
  const pending = state.pendingInput;
  if (pending) {
    state.pendingInput = null;
    chatInput.value = pending;
    sendMessage();
  }
}

function gotoFolder() {
  const target = folderGoto.value.trim();
  if (target) loadFolders(target);
}

$('#folder-close').addEventListener('click', closeFolderPicker);
$('#folder-cancel').addEventListener('click', () => {
  state.pendingInput = null;
  closeFolderPicker();
});
$('#folder-up').addEventListener('click', () => loadFolders(folderParent ?? ''));
$('#folder-use').addEventListener('click', useFolder);
$('#folder-go').addEventListener('click', gotoFolder);
folderGoto.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    gotoFolder();
  }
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

/* --- boot ---------------------------------------------------------------- */

async function boot() {
  const health = await api('/api/health').catch(() => null);
  if (health?.cwd) {
    document.title = `Tamnora Console · ${health.cwd}`;
    $('#rail-cwd').textContent = health.cwd;
  }
  await refreshProviders();
  await loadModels();
  await refreshSessions();
}
boot();
