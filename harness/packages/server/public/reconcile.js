/**
 * Reconciliacion entre el estado remoto (`GET /api/state`) y el local.
 *
 * Es puro a proposito: sin DOM, sin fetch, sin timers. Los tres intentos
 * anteriores de arreglar "la consola no ve lo que pasa en otro dispositivo"
 * fallaron porque esa logica vivia enterrada en un `app.js` de miles de lineas
 * sin un solo test, asi que cada fix era una hipotesis. Este modulo se testea
 * con `node:test` y cubre los casos que nos quemaron.
 *
 * Principio: los streams SSE son un **atajo de latencia**, nunca la verdad. La
 * verdad se lee con un request corto, que es lo unico que sobrevive a un tunel
 * con 4G (y a iOS matando los timers al mandar la pestana a background).
 */

/** Estado local minimo: que sesiones tiene abiertas la consola y como. */
export function localState({ panes, asks }) {
  return {
    panes: [...panes].map(([id, pane]) => ({
      id,
      working: Boolean(pane.working),
      attached: Boolean(pane.attached),
    })),
    asks: [...asks],
  };
}

/**
 * Compara el estado remoto con el local y dice que hay que hacer.
 *
 * @param {{panes: Array, asks: Array<string>}} local
 * @param {{sessions: Array, permissions: Array}} remote
 */
export function diffState(local, remote) {
  const sessions = remote?.sessions ?? [];
  const permissions = remote?.permissions ?? [];
  const panes = new Map((local?.panes ?? []).map((pane) => [pane.id, pane]));
  const knownAsks = new Set(local?.asks ?? []);
  const serverAsks = new Set(permissions.map((ask) => ask.askId));

  const toAttach = [];
  const toDetach = [];
  const gone = [];

  for (const session of sessions) {
    const busy = session.running || session.awaiting > 0;
    const pane = panes.get(session.id);
    if (!pane) continue;
    const attached = pane.working && pane.attached;
    // Un permiso pendiente obliga a estar enganchado aunque `running` sea false:
    // el permiso no se reconstruye desde los mensajes, vive en /api/state.
    if (busy && !attached) toAttach.push(session.id);
    else if (!busy && attached) toDetach.push(session.id);
  }

  for (const id of panes.keys()) {
    if (!sessions.some((session) => session.id === id)) gone.push(id);
  }

  const newAsks = permissions.filter((ask) => !knownAsks.has(ask.askId));
  const resolvedAsks = [...knownAsks].filter((askId) => !serverAsks.has(askId));

  return {
    toAttach,
    toDetach,
    gone,
    newAsks,
    resolvedAsks,
    // Los permisos siguen esperando: el banner no se baja.
    pending: permissions,
    // Para repintar insignias sin volver a pegarle al server.
    sessions,
    // Trabajos en segundo plano activos: la barra del composer se repinta con esto.
    jobs: remote?.jobs ?? [],
    remoteActive: sessions.filter((session) => session.running || session.awaiting > 0).map((session) => session.id),
  };
}

/**
 * Cada cuanto preguntar. Un permiso pendiente es algo que te esta esperando:
 * ahí la latencia se nota y se paga. Idle, se aburre al server.
 */
export function pollDelayMs(state) {
  const permissions = state?.permissions?.length ?? 0;
  const running = (state?.sessions ?? []).some((session) => session.running);
  if (permissions > 0) return 5000;
  if (running) return 10000;
  return 25000;
}

export function humanSize(text) {
  const bytes = new TextEncoder().encode(String(text ?? '')).length;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Resumen legible de los argumentos de una tool, para un permiso.
 *
 * Volcar el JSON crudo era inutil: al pedir permiso para `write` se veia medio
 * archivo entero con los `\n` escapados, que es justo lo contrario de una
 * pantalla hecha para decidir. Para `bash` lo que interesa es el comando; para
 * las tools de archivo, la ruta y cuanto se esta escribiendo.
 */
export function summarizeArgs(name, args, max = 240) {
  const cut = (value) => {
    const text = String(value ?? '');
    return text.length > max ? `${text.slice(0, max)}…` : text;
  };
  const a = args ?? {};
  if (name === 'bash' && a.command) return cut(a.command);
  if ((name === 'write' || name === 'edit' || name === 'read') && a.path) {
    return a.content ? `${a.path} · ${humanSize(a.content)}` : String(a.path);
  }
  if ((name === 'fetch_url' || name === 'preview_url' || name === 'screenshot' || name === 'console_errors') && a.url) {
    return cut(a.url);
  }
  if (name === 'task' && (a.description || a.prompt)) return cut(a.description || a.prompt);
  const keys = Object.keys(a);
  if (keys.length === 1 && typeof a[keys[0]] === 'string') return cut(a[keys[0]]);
  if (!keys.length) return '';
  // Cualquier otra tool: el JSON, pero en una linea para que no aparezca un
  // muro con los saltos de linea escapados.
  return cut(JSON.stringify(a).replace(/\\n/g, ' '));
}