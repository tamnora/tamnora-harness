import { livePermission, reloadPane, renderSessions, resolvePermissionCard, sendPresence } from './chat.js';
import { toast } from './commands.js';
import { $, api, openStream, showConfirm, state, storage } from './core.js';
import { diffState, localState, pollDelayMs } from './reconcile.js';
import { followRun } from './runStream.js';
import { renderJobs } from './jobs.js';
import { closeTab, renderTabs, setWorking, showStandalonePermission } from './sessions.js';

/* --- reconciliacion: la verdad no depende del canal ------------------------ */

// El canal global lleva el heartbeat de 15 s del server, asi que 30 s son tres
// pings: menos espera cuando lo que se pierde tiempo es que aparezca un permiso
// que te esta esperando.
export const CHANNEL_SILENCE_MS = 30000;

/** Ventana en la que un `toDetach` no apaga un turno recien marcado como activo. */
const DETACH_GRACE_MS = 2000;

export let lastState = null;
export let reconciling = false;
export let reconcileTimer = null;
export let syncStale = false;

/**
 * Un solo lugar decide que hacer con el estado remoto.
 *
 * Antes esto estaba repartido entre el canal global y un sweep: dos caminos que
 * se contradijian, lo que hacia que un SSE caido se tradujera en "no me entero
 * de nada". La logica de diff vive en `reconcile.js`, que es puro y testeado.
 *
 * La verdad es `/api/state`: un request corto. Los SSE son atajos de latencia.
 */
export async function reconcile({ immediate = false } = {}) {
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

export function scheduleReconcile() {
  if (reconcileTimer) clearTimeout(reconcileTimer);
  // Con un permiso pendiente hay algo esperandonos: la latencia se nota.
  reconcileTimer = setTimeout(() => reconcile(), pollDelayMs(lastState));
}

export function applyState(diff) {
  for (const id of diff.gone) closeTab(id);
  // `toDetach` NO recarga: cuando el turno termina, lo que hay que ver ya llego
  // por el stream (o por `attachRun`). Recargar volvia a bajar el transcript
  // entero, reconstruia el DOM y perdia la posicion del scroll, que en movil se
  // nota y se paga con datos.
  for (const id of diff.toAttach) reloadPane(id);
  // `toDetach` apaga el turno local: si el stream del run se perdio (red, tunel,
  // la pestana en background) el `finally` que llama a `setWorking(false)` nunca
  // corre y la pestana de la sesion se quedaba con el spinner girando para
  // siempre, aunque `/api/state` ya dijera que no hay run.
  for (const id of diff.toDetach) {
    const record = state.panes.get(id);
    // La consola marca `working` antes de que el POST llegue al server: un
    // reconcile que caiga en esa ventana apagaria un turno que recien arranca y
    // el `toAttach` siguiente recargaria el pane borrando el mensaje en vuelo.
    if (record && Date.now() - (record.workingSince ?? 0) < DETACH_GRACE_MS) continue;
    setWorking(id, false);
  }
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
  renderJobs(diff.jobs ?? [], state.sessionId);
  renderSessions(diff.sessions);
  renderTabs();
  renderAlertSignals();
}

/* --- señales de alerta: que se note aun mirando otra cosa ----------------- */

export const FAVICON_IDLE = '/favicon.ico';
export const FAVICON_SOURCE = '/icons/icon-192x192.png';
export let faviconAlert = '';
export let faviconAlertPending = null;

/**
 * El favicon de alerta se dibuja sobre una copia del logo (mismo origen), para
 * que el punto rojo combine con el icono real y no con un SVG desincronizado.
 */
export function alertFavicon() {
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

export let baseTitle = '';

/**
 * Cuando iOS manda la pestana a background mata los timers y los SSE. El
 * titulo y el favicon son las **unicas** señales que quedan, asi que los dos
 * tienen que marcar que hay un permiso esperando.
 */
export function renderAlertSignals() {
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
export function handleGlobalEvent(event) {
  // No decide nada: solo pide el estado fresco. El diff es el unico que sabe
  // que hay que hacer.
  const refresca = ['run_start', 'run_end', 'permission', 'permission_resolved', 'job_start', 'job_end', 'snapshot'];
  if (refresca.includes(event)) {
    reconcile({ immediate: true });
  }
}

export let eventsController = null;
export let channelState = 'off';
export let channelReason = '';

export function renderChannelState() {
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
export function renderSyncState(error) {
  const node = $('#sb-sync');
  if (!node) return;
  node.hidden = !syncStale;
  node.className = 'sb-channel retrying';
  node.textContent = 'sin sincronía';
  node.title = error
    ? `No pude leer el estado del server: ${error.message}. Reintentando cada ${Math.round(pollDelayMs(lastState) / 1000)} s.`
    : 'No pude leer el estado del server. Reintentando.';
}

export async function followEvents() {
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

export function watchLifecycle() {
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

export const UPDATE_DISMISS_KEY = 'tamnora-update-dismissed';
export const updateBanner = $('#update-banner');
export const updateBannerText = $('#update-banner-text');
export let updateInfo = null;

export function showUpdateBanner(info, { force = false } = {}) {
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

export async function refreshUpdate() {
  if (!updateBanner) return;
  const info = await api('/api/update').catch(() => null);
  if (info?.updateAvailable) showUpdateBanner(info);
}

export function dismissUpdate() {
  if (updateInfo?.latest) storage.set(UPDATE_DISMISS_KEY, String(updateInfo.latest));
  if (updateBanner) updateBanner.hidden = true;
}

/** Chequeo manual (click en la version): fuerza la consulta y avisa el resultado. */
export async function forceUpdateCheck() {
  const ver = document.querySelector('.brand .ver');
  const original = ver?.textContent;
  if (ver) ver.textContent = '…';
  const info = await api('/api/update?force=1').catch(() => null);
  if (info?.current) setVersionLabel(info.current);
  else if (ver) ver.textContent = original;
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
export async function waitServerVersion(tries = 45) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const health = await fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (health?.version) return health.version;
  }
  return '';
}

export async function runUpdate() {
  if (!updateInfo) return;
  if (
    !(await showConfirm(`¿Actualizar a la v${updateInfo.latest}? La consola se reinicia sola.`, {
      title: 'Actualizar Tamnora',
      confirmLabel: 'actualizar',
    }))
  ) {
    return;
  }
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

export const brandVerEl = document.querySelector('.brand .ver');
/** La misma version en el menu de 3 puntos: en movil `.brand .ver` se oculta. */
export const menuVerEl = document.querySelector('#menu-ver');

/** Pinta la version en los dos lugares (cabecera y menu) a partir de `/api/health`. */
export function setVersionLabel(version) {
  const text = version ? `v${version}` : '';
  if (brandVerEl && text) brandVerEl.textContent = text;
  if (menuVerEl) menuVerEl.textContent = text;
}
