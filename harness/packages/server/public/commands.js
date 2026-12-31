import {
  DB_STRUCTURE_PROMPT,
  INSTRUCTIONS_PROMPT,
  activePane,
  addCompactCard,
  addMessage,
  autoGrowChatInput,
  basename,
  chatInput,
  contextWindowForRequest,
  finishCompactCard,
  refreshSessions,
  scrollMessages,
  sendMessage,
  syncComposerCompact,
} from './chat.js';
import { agentsReportMarkdown, agentsSplitPrompt } from './agentsReport.js';
import { jobsReport } from './jobsFormat.js';
import {
  activateTab,
  createSessionIn,
  cycleTheme,
  openFolderPicker,
  openSettingsModal,
  openSettingsPanel,
  setSidebarOpen,
  toggleMode,
} from './chrome.js';
import { mdImageOpts, mentionMatches, mentionQuery } from './chatFormat.js';
import { enhanceArtifacts } from './artifacts.js';
import { $, api, clear, el, showConfirm, state } from './core.js';
import {
  isLocalHost,
  loadPreview,
  openProcsConfig,
  openRemoteTunnel,
  setExplorerMode,
  setExplorerOpen,
} from './explorer.js';
import { setMarkdown } from './markdown.js';
import { openTab, syncInterruptBtn } from './sessions.js';
import { filterSettings } from './settingsNav.js';
import { openStaticServerDialog } from './staticServer.js';
import { waitServerVersion } from './system.js';
import { reproducirVoz } from './voice.js';

/* --- command palette (Ctrl/Cmd+K) ----------------------------------------- */

export const PALETTE_COMMANDS = [
  { id: 'new', label: 'Nueva sesión en otra carpeta', hint: '/new', run: () => openFolderPicker() },
  {
    id: 'instrucciones',
    label: 'Analizar el proyecto y crear AGENTS.md',
    hint: '/instrucciones',
    run: () => runSlash('instrucciones'),
  },
  {
    id: 'evaluar-agents',
    label: 'Evaluar si las instrucciones son demasiado grandes',
    hint: '/evaluar-agents',
    run: () => runSlash('evaluar-agents'),
  },
  {
    id: 'db-structura',
    label: 'Armar o actualizar el esquema de la base (db_schema)',
    hint: '/db-structura',
    run: () => runSlash('db-structura'),
  },
  { id: 'resumen', label: 'Resumir la conversación', hint: '/resumen', run: () => runSlash('resumen') },
  { id: 'audioresumen', label: 'Resumen como audio', hint: '/audioresumen', run: () => runSlash('audioresumen') },
  { id: 'compact', label: 'Compactar la conversación', hint: '/compact', run: () => runSlash('compact') },
  { id: 'clear', label: 'Limpiar la conversación', hint: '/clear', run: () => runSlash('clear') },
  { id: 'mode', label: 'Cambiar Plan / Build', hint: 'Ctrl+.', run: () => toggleMode() },
  { id: 'settings', label: 'Modelo, modo y auto (ventana rápida)', run: () => openSettingsModal() },
  { id: 'providers', label: 'Gestionar proveedores', run: () => activateTab('providers') },
  { id: 'ajustes', label: 'Abrir ajustes', run: () => activateTab('ajustes') },
  { id: 'explorer', label: 'Mostrar u ocultar archivos', run: () => setExplorerOpen(!state.explorerOpen) },
  { id: 'sidebar', label: 'Mostrar u ocultar sesiones', run: () => setSidebarOpen(!state.sidebarOpen) },
  { id: 'theme', label: 'Cambiar tema', run: () => cycleTheme() },
  { id: 'server-reload', label: 'Reiniciar el servidor', hint: '/server-reload', run: () => runSlash('server-reload') },
  { id: 'bridgereload', label: 'Abrir el puente remoto', hint: '/bridgereload', run: () => runSlash('bridgereload') },
  { id: 'autoskill', label: 'Instalar skills del stack (autoskills)', hint: '/autoskill', run: () => runSlash('autoskill') },
  { id: 'static-server', label: 'Servir una carpeta (servidor estático)', hint: '/static-server', run: () => runSlash('static-server') },
];

export const palette = {
  modal: $('#palette-modal'),
  input: $('#palette-input'),
  list: $('#palette-list'),
  items: [],
  index: 0,
  timer: null,
  results: { sessions: [], messages: [] },
};

export function runSlash(name) {
  chatInput.value = `/${name}`;
  sendMessage();
}

export function paletteItems(query) {
  const q = query.trim().toLowerCase();
  const items = PALETTE_COMMANDS.filter(
    (c) => !q || c.label.toLowerCase().includes(q) || c.id.includes(q) || (c.hint ?? '').toLowerCase().includes(q)
  ).map((c) => ({ label: c.label, hint: c.hint || 'comando', run: c.run }));

  if (q) {
    for (const section of filterSettings(q).slice(0, 6)) {
      items.push({ label: `Ajustes · ${section.label}`, hint: section.groupLabel, run: () => openSettingsPanel(section.id) });
    }
  }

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

export function setPaletteIndex(index) {
  const count = palette.items.length;
  if (!count) {
    palette.index = 0;
    return;
  }
  palette.index = ((index % count) + count) % count;
  [...palette.list.children].forEach((child, i) => child.classList.toggle('active', i === palette.index));
  palette.list.children[palette.index]?.scrollIntoView({ block: 'nearest' });
}

export function renderPalette(query) {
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

export function runPaletteItem(item) {
  palette.modal?.close();
  setTimeout(() => item.run(), 0);
}

export function openPalette() {
  if (!palette.modal) return;
  palette.input.value = '';
  palette.results = { sessions: [], messages: [] };
  renderPalette('');
  palette.modal.showModal();
  palette.input.focus();
}

/* --- slash commands ------------------------------------------------------- */

export const COMMANDS = [
  ['/new', 'nueva sesión (elegís carpeta)'],
  ['/instrucciones', 'analizar el proyecto y crear/actualizar AGENTS.md (alias /init)'],
  ['/evaluar-agents', 'medir las instrucciones y proponer cómo partirlas (con `aplicar` las escribe)'],
  ['/db-structura', 'armar o actualizar el esquema de la base del proyecto (herramienta db_schema)'],
  ['/resumen', 'resumir la conversación (sin borrarla)'],
  ['/audioresumen', 'el resumen como audio'],
  ['/compact', 'resumir la conversación y liberar contexto'],
  ['/clear', 'borrar los mensajes de esta sesión'],
  ['/cwd', 'mostrar la carpeta de trabajo'],
  ['/port <puerto>', 'ver si un puerto está activo (y qué PID lo usa)'],
  ['/portkill <puerto>', 'matar el proceso que escucha en un puerto'],
  ['/procs-init', 'crear o editar los dev servers del proyecto (sin tocar el JSON)'],
  ['/jobs [stop]', 'trabajos en segundo plano activos (con `stop` los detiene a todos)'],
  ['/static-server', 'servir una carpeta con Node, Python o PHP (elige puerto)'],
  ['/server-reload', 'reiniciar el servidor (la consola se reconecta sola)'],
  ['/reiniciar-pc', 'reiniciar la máquina (pide confirmación)'],
  ['/apagar-pc', 'apagar la máquina (pide confirmación)'],
  ['/inicio-automatico', 'instalar o quitar el arranque automático del servidor'],
  ['/full-autonomo <si|no>', 'no pedir permisos ni formularios en esta sesión'],
  ['/bridgereload', 'abrir o reiniciar el puente remoto (tailscale)'],
  ['/autoskill', 'instalar las skills del stack del proyecto (autoskills)'],
  ['/help', 'mostrar esta ayuda'],
];

export function notify(markdown, kind = 'notice') {
  const message = addMessage('assistant', '');
  // `kind` puede traer varias clases ("notice err"): classList.add no acepta
  // espacios, asi que se agregan una por una.
  for (const cls of String(kind).split(/\s+/).filter(Boolean)) message.textEl.classList.add(cls);
  setMarkdown(message.textEl, markdown, mdImageOpts(state.cwd));
  enhanceArtifacts(message.textEl);
  // La respuesta de un comando se ve siempre, aunque estuviera leyendo arriba.
  scrollMessages(activePane, { force: true });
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
export function toast(text) {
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

export function needSession() {
  notify('Abrí o creá una sesión primero (`/new`).', 'notice err');
  return { handled: true };
}

export async function runCommand(name, arg) {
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
    case 'instrucciones':
    case 'init':
      return { handled: false, input: INSTRUCTIONS_PROMPT };
    case 'db-structura':
    case 'db-schema':
      return { handled: false, input: DB_STRUCTURE_PROMPT };
    case 'evaluar-agents':
    case 'evaluar': {
      if (!state.sessionId) return needSession();
      const context = contextWindowForRequest();
      const query = `cwd=${encodeURIComponent(state.cwd ?? '')}${context ? `&context=${context}` : ''}`;
      const report = await api(`/api/instructions?${query}`).catch((error) => ({ error: error.message }));
      if (report?.error) {
        notify(`No se pudieron medir las instrucciones: ${report.error}`, 'notice err');
        return { handled: true };
      }
      if (!report.files?.length) {
        notify(
          `No hay \`AGENTS.md\` en \`${state.cwd ?? ''}\`. Creá uno con \`/instrucciones\`.`,
          'notice err'
        );
        return { handled: true };
      }
      notify(agentsReportMarkdown(report), report.level === 'ok' ? 'notice' : 'notice warn');
      if (report.level === 'ok') return { handled: true };
      // El plan lo arma el modelo con los números ya medidos: no gasta contexto
      // releyendo el archivo entero y no escribe hasta que se le da el OK.
      return { handled: false, input: agentsSplitPrompt(report, { apply: arg === 'aplicar' }) };
    }
    case 'cwd': {
      const cwd = $('#rail-cwd').textContent;
      notify(`Carpeta de trabajo: \`${cwd}\``);
      return { handled: true };
    }
    case 'portkill': {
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
    case 'jobs':
    case 'trabajos': {
      const sub = String(arg || '').trim().toLowerCase();
      const query = state.sessionId ? `?sessionId=${encodeURIComponent(state.sessionId)}` : '';
      if (sub === 'stop' || sub === 'parar' || sub === 'detener') {
        const out = await api('/api/jobs/stop-all', {
          method: 'POST',
          body: { sessionId: state.sessionId || null },
        }).catch((error) => ({ error: error.message }));
        if (out.error) notify(`No se pudieron detener los trabajos: ${out.error}`, 'notice err');
        else notify(out.stopped ? `Detuve ${out.stopped} trabajo(s).` : 'No hay trabajos activos.');
        return { handled: true };
      }
      const out = await api(`/api/jobs${query}`).catch((error) => ({ error: error.message }));
      if (out.error) {
        notify(`No pude leer los trabajos: ${out.error}`, 'notice err');
        return { handled: true };
      }
      notify(jobsReport(out));
      return { handled: true };
    }
    case 'procs-init':
    case 'procs':
    case 'procesos': {
      await openProcsConfig();
      return { handled: true };
    }
    case 'static-server':
    case 'servidor-estatico': {
      if (!state.sessionId) return needSession();
      const result = await openStaticServerDialog();
      if (!result) return { handled: true };
      notify(
        [
          '**Servidor estático**',
          `- runtime: ${result.label ?? result.runtime}`,
          `- carpeta: \`${result.folder}\``,
          `- URL: ${result.url}`,
          '',
          'Queda en **procs** para detenerlo cuando quieras.',
        ].join('\n')
      );
      if (result.openPreview) {
        setExplorerOpen(true);
        setExplorerMode('preview');
        if (isLocalHost()) loadPreview(result.url);
        else openRemoteTunnel(result.port);
      }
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
    case 'autoskill': {
      if (!state.sessionId) return needSession();
      // Primero en seco: autoskills detecta el stack y dice que instalaria.
      notify('Detectando el stack (autoskills --dry-run)…');
      const seco = await api('/api/autoskill', { method: 'POST', body: { dryRun: true } }).catch((error) => ({
        error: error.message,
      }));
      if (seco?.error) return notify(`autoskill: ${seco.error}`, 'notice err');
      const detalle = seco.output ? `\n\n${seco.output}` : '';
      const ok = await showConfirm(`¿Instalar estas skills en la carpeta de la sesión?${detalle}`, {
        title: 'autoskill',
        confirmLabel: 'instalar',
      });
      if (!ok) return { handled: true };
      notify('Instalando skills…');
      const hecho = await api('/api/autoskill', { method: 'POST', body: { yes: true } }).catch((error) => ({
        error: error.message,
      }));
      if (hecho?.error) return notify(`autoskill: ${hecho.error}`, 'notice err');
      notify(`**autoskills**\n\n${hecho.output ?? '(sin salida)'}`);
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
      scrollMessages(activePane, { force: true });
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
      scrollMessages(activePane, { force: true });
      refreshSessions();
      return { handled: true };
    }
    case 'server-reload':
    case 'servereload':
    case 'restart':
    case 'reiniciar': {
      if (
        !(await showConfirm('¿Reiniciar el servidor? La consola se reconecta sola en unos segundos.', {
          title: 'Reiniciar servidor',
          confirmLabel: 'reiniciar',
          danger: true,
        }))
      ) {
        return { handled: true };
      }
      notify('Reiniciando el servidor…');
      const out = await api('/api/server/restart', { method: 'POST' }).catch((error) => ({ error: error.message }));
      if (out.error) {
        notify(`No se pudo reiniciar: ${out.error}`, 'notice err');
        return { handled: true };
      }
      const version = await waitServerVersion();
      if (version) location.reload();
      else notify('No pude confirmar el reinicio. Recargá la página en unos segundos.', 'notice err');
      return { handled: true };
    }
    case 'reiniciar-pc':
    case 'apagar-pc': {
      const apagar = name === 'apagar-pc';
      const ok = await showConfirm(
        apagar
          ? '¿Apagar la máquina? Se cierran todos los programas.'
          : '¿Reiniciar la máquina? Se cierran todos los programas.',
        { title: apagar ? 'Apagar' : 'Reiniciar', confirmLabel: apagar ? 'apagar' : 'reiniciar', danger: true }
      );
      if (!ok) return { handled: true };
      const out = await api('/api/power', {
        method: 'POST',
        body: { action: apagar ? 'shutdown' : 'restart' },
      }).catch((error) => ({ error: error.message }));
      if (out.error) return notify(`No se pudo ${apagar ? 'apagar' : 'reiniciar'}: ${out.error}`, 'notice err');
      // El margen (y su `shutdown /a`) existe solo en el comando de Windows.
      const margen = String(out.command ?? '').includes('/t') ? ' Tenés unos segundos para cancelar con `shutdown /a`.' : '';
      notify(`${apagar ? 'Apagando' : 'Reiniciando'} la máquina${out.command ? ` (\`${out.command}\`)` : ''}.${margen}`);
      return { handled: true };
    }
    case 'inicio-automatico':
    case 'autostart': {
      const st = await api('/api/autostart').catch((error) => ({ error: error.message }));
      if (st.error) return notify(`No pude consultar el arranque automático: ${st.error}`, 'notice err');
      const quitar = Boolean(st.installed);
      const ok = await showConfirm(
        quitar
          ? `El arranque automático está instalado (${st.path}). ¿Quitarlo?`
          : `¿Instalar el arranque automático del servidor${st.remote ? ' y del acceso remoto' : ''}? Queda en ${st.path}.`,
        { title: 'arranque automático', confirmLabel: quitar ? 'quitar' : 'instalar', danger: quitar }
      );
      if (!ok) return { handled: true };
      const out = await api('/api/autostart', {
        method: 'POST',
        body: { action: quitar ? 'remove' : 'install' },
      }).catch((error) => ({ error: error.message }));
      if (out.error) return notify(`No se pudo ${quitar ? 'quitar' : 'instalar'}: ${out.error}`, 'notice err');
      notify(
        [
          quitar ? '**Arranque automático quitado.**' : '**Arranque automático instalado.**',
          out.output ? `\n${out.output}` : '',
        ].join('\n')
      );
      return { handled: true };
    }
    case 'full-autonomo':
    case 'fullautonomo': {
      if (!state.sessionId) return needSession();
      const arg = String(arg ?? '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (!arg) {
        const st = await api(`/api/sessions/${state.sessionId}/autonomy`).catch((error) => ({ error: error.message }));
        if (st.error) return notify(`No pude consultar el modo: ${st.error}`, 'notice err');
        return notify(
          `Full autónomo: **${st.autonomy ? 'activo' : 'inactivo'}**. Cambialo con \`/full-autonomo si\` o \`/full-autonomo no\`.`
        );
      }
      if (arg !== 'si' && arg !== 'no') {
        return notify('Uso: `/full-autonomo si` o `/full-autonomo no`.', 'notice err');
      }
      const on = arg === 'si';
      const out = await api(`/api/sessions/${state.sessionId}/autonomy`, {
        method: 'POST',
        body: { on },
      }).catch((error) => ({ error: error.message }));
      if (out.error) return notify(`No se pudo cambiar el modo: ${out.error}`, 'notice err');
      notify(
        on
          ? '**Full autónomo activo.** No voy a pedir permisos ni formularios en esta sesión: resuelvo solo. Se apaga con `/full-autonomo no`.'
          : '**Full autónomo desactivado.** Vuelvo a pedir permiso antes de escribir o ejecutar.'
      );
      return { handled: true };
    }
    case 'bridgereload':
    case 'bridge': {
      notify('Abriendo el puente remoto (tailscale)…');
      const out = await api('/api/bridge/reload', { method: 'POST' }).catch((error) => ({ error: error.message }));
      if (out.error) notify(`No pude abrir el puente: ${out.error}`, 'notice err');
      else notify(`Puente activo: **${out.url}**`);
      return { handled: true };
    }
    default:
      notify(`Comando desconocido: \`/${name}\`. Probá \`/help\`.`, 'notice err');
      return { handled: true };
  }
}

/* --- menú de comandos "/" ------------------------------------------------- */

export const slashMenuEl = $('#slash-menu');
export let slashMatches = [];
export let slashIndex = 0;

export function slashCommandEntries() {
  return COMMANDS.map(([cmd, desc]) => {
    const name = cmd.split(' ')[0];
    const takesArgs = cmd.includes(' ');
    return { name, desc, insert: takesArgs ? `${name} ` : name, takesArgs };
  });
}

export function hideSlashMenu() {
  if (!slashMenuEl) return;
  slashMenuEl.hidden = true;
  slashMenuEl.replaceChildren();
  slashMatches = [];
  slashIndex = 0;
}

export function renderSlashMenu() {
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

export function updateSlashMenu() {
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

export function chooseSlash(index) {
  const entry = slashMatches[index];
  if (!entry) return;
  chatInput.value = entry.insert;
  chatInput.focus();
  hideSlashMenu();
  if (!entry.takesArgs) sendMessage();
}

export function handleSlashKey(event) {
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

/* --- menú de menciones "@" ----------------------------------------------- */

export const mentionMenuEl = $('#mention-menu');
export let mentionItems = [];
export let mentionIndex = 0;

// El catalogo depende de la carpeta de la sesion (`/api/agents?cwd=`), asi que
// se cachea por cwd: tipear `@l` no puede disparar un GET por tecla. Un fallo no
// se cachea, para reintentar en la proxima tecla.
const agentsCache = new Map();
const AGENTS_CACHE_MS = 30000;

async function mentionAgents() {
  const cwd = state.cwd || '';
  const cached = agentsCache.get(cwd);
  if (cached && Date.now() - cached.at < AGENTS_CACHE_MS) return cached.agents;
  const data = await api(`/api/agents${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`).catch(() => null);
  if (!data) return cached?.agents ?? [];
  const agents = data.agents ?? [];
  agentsCache.set(cwd, { agents, at: Date.now() });
  return agents;
}

export function hideMentionMenu() {
  if (!mentionMenuEl) return;
  mentionMenuEl.hidden = true;
  mentionMenuEl.replaceChildren();
  mentionItems = [];
  mentionIndex = 0;
}

export function renderMentionMenu() {
  if (!mentionMenuEl) return;
  mentionMenuEl.replaceChildren();
  mentionItems.forEach((agent, index) => {
    const item = el('button', `slash-item${index === mentionIndex ? ' active' : ''}`);
    item.type = 'button';
    item.append(
      el('span', 'slash-cmd', `@${agent.id}`),
      el('span', 'slash-desc', agent.description || agent.name || 'subagente')
    );
    // mousedown (no click) para no perder el foco del textarea antes de elegir.
    item.addEventListener('mousedown', (event) => {
      event.preventDefault();
      chooseMention(index);
    });
    mentionMenuEl.appendChild(item);
  });
  mentionMenuEl.hidden = false;
}

export async function updateMentionMenu() {
  if (!mentionMenuEl) return;
  const query = mentionQuery(chatInput.value);
  if (query === null) return hideMentionMenu();
  const agents = await mentionAgents();
  // Mientras llegaba la respuesta el usuario pudo seguir escribiendo: si ya no
  // esta escribiendo una mencion se cierra, y si cambio el prefijo el proximo
  // update dibuja la lista correcta.
  const ahora = mentionQuery(chatInput.value);
  if (ahora === null) return hideMentionMenu();
  if (ahora !== query) return;
  mentionItems = mentionMatches(agents, query);
  if (!mentionItems.length) return hideMentionMenu();
  if (mentionIndex >= mentionItems.length) mentionIndex = 0;
  renderMentionMenu();
}

export function chooseMention(index) {
  const agent = mentionItems[index];
  if (!agent) return;
  // El espacio final cierra el menu (`mentionQuery` deja de matchear) y deja el
  // cursor listo para escribir el pedido.
  chatInput.value = `@${agent.id} `;
  chatInput.focus();
  hideMentionMenu();
}

export function handleMentionKey(event) {
  if (!mentionMenuEl || mentionMenuEl.hidden || !mentionItems.length) return false;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    mentionIndex = (mentionIndex + 1) % mentionItems.length;
    renderMentionMenu();
    return true;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    mentionIndex = (mentionIndex - 1 + mentionItems.length) % mentionItems.length;
    renderMentionMenu();
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    hideMentionMenu();
    return true;
  }
  if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    chooseMention(mentionIndex);
    return true;
  }
  return false;
}

export function onChatInputChanged() {
  slashIndex = 0;
  updateSlashMenu();
  mentionIndex = 0;
  updateMentionMenu();
  autoGrowChatInput();
  syncInterruptBtn();
  // Escribir es lo que expande el composer en movil (el foco ya no: moveria la fila
  // bajo el dedo y el click caeria en otra pill).
  syncComposerCompact();
}
