// Trabajos en segundo plano (ver `docs/coordinador.md`): la barra que se ve
// arriba del composer con un renglon por job activo, su tiempo y el boton de
// detener. El alta no sale de aca: la pide el agente con `task({ background: true })`.
//
// La barra se repinta desde `/api/state` (que es la verdad, ver reconcile.js) y
// desde los eventos globales `job_start`/`job_end` para que se vea al instante.

import { $, api, button, clear, el } from './core.js';
import { toast } from './commands.js';
import { jobText } from './jobsFormat.js';

let lastAll = [];
let lastSession = null;

/**
 * Repinta la barra con los jobs activos. `jobs` es la lista completa del server
 * (`/api/state`); se muestran los de la sesión activa (sin sesión, todos).
 */
export function renderJobs(jobs = null, sessionId = null) {
  if (Array.isArray(jobs)) lastAll = jobs;
  lastSession = sessionId ?? lastSession;
  const visible = lastSession ? lastAll.filter((job) => job.sessionId === lastSession) : lastAll;
  const bar = $('#jobs-bar');
  if (!bar) return visible;
  clear(bar);
  bar.hidden = !visible.length;
  if (!visible.length) return visible;

  bar.appendChild(el('div', 'jobs-label', `trabajos en segundo plano (${visible.length})`));
  for (const job of visible) {
    const row = el('div', 'job-row');
    row.append(el('span', 'job-title', job.title || 'trabajo'));
    row.append(el('span', 'job-meta', jobText(job)));
    const stop = button('detener', () => stopJob(job.id), 'job-stop');
    stop.title = `detener el trabajo "${job.title || job.id}"`;
    stop.setAttribute('aria-label', `detener el trabajo ${job.title || job.id}`);
    row.appendChild(stop);
    bar.appendChild(row);
  }
  const all = button('detener todos', () => stopAllJobs(), 'job-stop-all');
  all.title = 'detener todos los trabajos en segundo plano';
  bar.appendChild(all);
  return visible;
}

/** Re-pinta con la ultima lista conocida (al cambiar de pestaña de sesion). */
export function rerenderJobs(sessionId = null) {
  return renderJobs(null, sessionId);
}

export async function stopJob(id) {
  const out = await api(`/api/jobs/${encodeURIComponent(id)}/stop`, { method: 'POST' }).catch((error) => ({
    error: error.message,
  }));
  if (out.error) {
    toast(`No se pudo detener el trabajo: ${out.error}`);
    return;
  }
  toast('Trabajo detenido.');
}

export async function stopAllJobs() {
  const out = await api('/api/jobs/stop-all', { method: 'POST', body: {} }).catch((error) => ({
    error: error.message,
  }));
  if (out.error) {
    toast(`No se pudieron detener: ${out.error}`);
    return;
  }
  toast(out.stopped ? `Detuve ${out.stopped} trabajo(s).` : 'No había trabajos activos.');
}

/** Los jobs activos que ya conoce la consola (para `/jobs` sin otro request). */
export function currentJobs() {
  return lastSession ? lastAll.filter((job) => job.sessionId === lastSession) : lastAll;
}
