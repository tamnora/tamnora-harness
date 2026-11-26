// Frases habladas del agente: un resumen corto de lo que esta haciendo, armado
// por plantillas a partir de los eventos del run (sin llamar al modelo). Se
// adjuntan como `say` a los eventos del turno (start/tool_call/done) para que
// la consola las sintetice con el TTS, y las usa Telegram para la nota de voz
// final. La idea es narrar el progreso, no leer la respuesta entera.

const MAX_FRASE = 200;

/** Recorta una frase al tope, sin cortar una palabra a la mitad. */
function recortar(frase) {
  const value = String(frase ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= MAX_FRASE) return value;
  return `${value.slice(0, MAX_FRASE - 1).replace(/\s+\S*$/, '')}…`;
}

const VERBOS = {
  read: 'Leyendo',
  list: 'Explorando',
  glob: 'Buscando',
  grep: 'Buscando',
  write: 'Escribiendo',
  edit: 'Editando',
  bash: 'Ejecutando',
  fetch_url: 'Consultando',
  git_status: 'Mirando el estado de git',
  git_diff: 'Mirando los cambios de git',
  git_log: 'Mirando el historial de git',
  git_commit: 'Commiteando',
  task: 'Delegando en un subagente',
  spawn_agent: 'Delegando en un subagente',
};

/**
 * Frase para un tool-call: verbo + resumen de la tool. Devuelve '' para tools
 * mudas (la consola ya las colapsa por ser ruido de lectura).
 */
export function fraseTool(name, summary) {
  const tool = String(name ?? '');
  if (tool.startsWith('mcp__')) {
    const server = tool.split('__')[1] ?? '';
    return server ? `Usando una herramienta de ${server}` : '';
  }
  const verbo = VERBOS[tool];
  if (!verbo) return '';
  if (tool === 'git_status' || tool === 'git_diff' || tool === 'git_log' || tool === 'git_commit') {
    return summary ? `${verbo}: ${summary}` : verbo;
  }
  if (!summary) return verbo;
  return recortar(`${verbo} ${summary}`);
}

/** Frase de arranque del turno. */
export function fraseInicio() {
  return 'Empecé a trabajar en tu pedido.';
}

/** Frase de cierre: rondas, herramientas y duracion, o el motivo del corte. */
export function fraseFin({ stopReason, rounds, toolCalls, durationMs } = {}) {
  const segundos = Math.round((Number(durationMs) || 0) / 1000);
  const tiempo = segundos >= 1 ? `, ${segundos} segundo${segundos === 1 ? '' : 's'}` : '';
  if (stopReason === 'aborted') return 'Cancelado.';
  // Objetivo: el cierre tiene que decir si se cumplio, no 'Listo'.
  if (stopReason === 'objective_met') return 'Objetivo cumplido y verificado.';
  if (stopReason === 'gave_up') {
    return 'No logre cumplir el objetivo; te dejo las opciones.';
  }
  if (['max_rounds', 'no_progress', 'budget'].includes(stopReason)) {
    return `Terminé por un corte de seguridad tras ${rounds ?? '?'} ronda${rounds === 1 ? '' : 's'}${tiempo}.`;
  }
  const rondas = Number(rounds) || 0;
  const herramientas = Number(toolCalls) || 0;
  if (!herramientas) return 'Listo. Respondí sin usar herramientas.';
  return `Listo. ${rondas} ronda${rondas === 1 ? '' : 's'}, ${herramientas} herramienta${herramientas === 1 ? '' : 's'}${tiempo}.`;
}

/** Frase para un error del turno. */
export function fraseError() {
  return 'Ocurrió un error.';
}

/**
 * Filtro con memoria para no hablar cada tool-call: descarta la misma frase
 * consecutiva y aplica una ventana minima entre frases de tools.
 */
export function createFiltroTools({ minGapMs = 20000 } = {}) {
  let ultima = 0;
  let ultimaFrase = '';
  return (name, summary) => {
    const frase = fraseTool(name, summary);
    if (!frase || frase === ultimaFrase) return '';
    const ahora = Date.now();
    if (ahora - ultima < minGapMs) return '';
    ultima = ahora;
    ultimaFrase = frase;
    return frase;
  };
}
