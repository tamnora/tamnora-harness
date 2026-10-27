// Helpers de texto: lo que describe al usuario qué está pidiendo el agente y
// cómo se resume un turno. Puro, sin estado del canal.

function humanSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function oneLine(value, max = 400) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Explica en una frase qué va a hacer el agente si se aprueba el permiso, en
 * vez de volcar el JSON crudo (que para `write` mostraba medio archivo).
 */
export function describePermission(name, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'bash':
      return { action: 'ejecutar un comando en el proyecto', detail: oneLine(a.command, 700) };
    case 'write':
      return {
        action: `escribir el archivo ${a.path ?? '(sin ruta)'}`,
        detail: a.content ? `Contenido: ${humanSize(Buffer.byteLength(String(a.content)))}` : '',
      };
    case 'edit':
      return {
        action: `editar el archivo ${a.path ?? '(sin ruta)'}`,
        detail: a.oldString ? `Reemplaza: "${oneLine(a.oldString, 100)}"` : '',
      };
    case 'git_commit':
      return { action: 'hacer un commit', detail: oneLine(a.message, 200) };
    case 'screenshot':
      return { action: 'sacar una captura de la página', detail: oneLine(a.url, 200) };
    case 'console_errors':
      return { action: 'revisar la consola de una página', detail: oneLine(a.url, 200) };
    case 'fetch_url':
      return { action: 'consultar una URL', detail: oneLine(a.url, 200) };
    case 'read':
      return { action: `leer ${oneLine(a.path, 120) || 'un archivo'}`, detail: '' };
    default:
      return { action: `usar la herramienta "${name}"`, detail: oneLine(JSON.stringify(a), 200) };
  }
}

/** Linea de cierre del turno (rondas, herramientas, duración). */
export function completionFooter(stopReason, rounds, toolCalls, durationMs) {
  const parts = [`${rounds ?? '?'} ronda${rounds === 1 ? '' : 's'}`];
  if (toolCalls) parts.push(`${toolCalls} herramienta${toolCalls === 1 ? '' : 's'}`);
  if (durationMs > 0) parts.push(durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${durationMs}ms`);
  const maxed = ['max_rounds', 'no_progress', 'budget'].includes(stopReason);
  return `${maxed ? '⚠ corte de seguridad' : '✓ terminado'} · ${parts.join(' · ')}`;
}
