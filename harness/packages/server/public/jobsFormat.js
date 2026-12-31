// Trabajos en segundo plano: la parte pura (texto), para poder testearla sin DOM.
// La usan la barra del composer (`jobs.js`) y el comando `/jobs` (`commands.js`).

/** Tiempo del job en texto corto: `12s`, `3m 05s`, `1h 02m`. */
export function jobElapsed(startedAt, now = Date.now()) {
  const ms = Math.max(0, Number(now) - Number(startedAt || now));
  const total = Math.floor(ms / 1000);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** Un renglon: tiempo, agente (si tiene) y si escribe o solo lee. */
export function jobText(job, now = Date.now()) {
  const parts = [jobElapsed(job.startedAt, now)];
  if (job.agent) parts.push(job.agent);
  parts.push(job.mode === 'agent' ? 'escribe' : 'solo lectura');
  return parts.join(' · ');
}

/** El reporte de `/jobs`: activos, ultimos terminados y topes vigentes. */
export function jobsReport({ active = [], recent = [], limits = {} } = {}, now = Date.now()) {
  const lines = ['### Trabajos en segundo plano'];
  if (active.length) {
    lines.push(`**activos (${active.length})**`);
    for (const job of active) {
      lines.push(`- \`${String(job.id).slice(0, 8)}\` **${job.title || 'trabajo'}** — ${jobText(job, now)}`);
    }
  } else {
    lines.push('No hay trabajos activos.');
  }
  const done = recent.slice(0, 5);
  if (done.length) {
    lines.push('', '**últimos**');
    for (const job of done) {
      const estado = job.status === 'done' ? '✓' : job.status === 'aborted' ? '■ detenido' : '✗ error';
      lines.push(`- ${estado} ${job.title || 'trabajo'} (${job.stopReason || job.status})`);
    }
  }
  const tope = Number(limits.maxActive) || 0;
  const porTurno = Number(limits.maxPerTurn) || 0;
  lines.push(
    '',
    `Topes: ${tope || 'sin tope'} activos por sesión · ${porTurno || 'sin tope'} por turno. Para cortar todo: \`/jobs stop\`.`
  );
  return lines.join('\n');
}
