// Formato puro de la consola: lo que se calcula de los datos del turno sin
// tocar el DOM. Vive aparte para poder testearlo (chat.js es todo DOM).
export const READ_ONLY_TOOLS = new Set([
  'read',
  'read_document',
  'list',
  'glob',
  'grep',
  'fetch_url',
  'git_status',
  'git_diff',
  'git_log',
  'task',
  'spawn_agent',
]);
export function isReadOnlyTool(name) {
  const value = String(name ?? '');
  if (READ_ONLY_TOOLS.has(value)) return true;
  return /^mcp__.+__(read|list|search|get|fetch|query)/i.test(value);
}

export function shortText(value, max = 80) {
  const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

export function toolSummary(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'read': {
      const base = a.path ? shortText(a.path, 60) : '.';
      const offset = Number(a.offset) || 0;
      const limit = Number(a.limit) || 0;
      if (offset && limit) return `${base}:${offset}-${offset + limit - 1}`;
      if (offset) return `${base}:${offset}+`;
      return base;
    }
    case 'read_document':
      return a.path ? shortText(a.path, 60) : 'documento';
    case 'write':
    case 'edit':
      return a.path ? shortText(a.path, 60) : 'archivo';
    case 'list':
      return a.path ? shortText(a.path, 60) : '.';
    case 'glob':
      return [a.pattern ? `"${shortText(a.pattern, 50)}"` : '', a.path ? `en ${shortText(a.path, 40)}` : '']
        .filter(Boolean)
        .join(' ');
    case 'grep':
      return [
        a.pattern ? `"${shortText(a.pattern, 50)}"` : '',
        a.include ? shortText(a.include, 30) : '',
        a.path ? `en ${shortText(a.path, 40)}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    case 'bash':
      return shortText(String(a.command ?? '').split('\n')[0], 90);
    case 'fetch_url':
      return shortText(a.url, 90);
    case 'speak':
      return shortText(a.texto, 90);
    case 'show_chart': {
      const tipo = a.type === 'pie' ? 'torta' : a.type === 'line' ? 'líneas' : 'barras';
      const datos = Array.isArray(a.labels) ? a.labels.length : 0;
      return [a.title ? shortText(a.title, 40) : '', datos ? `${tipo} · ${datos} datos` : tipo].filter(Boolean).join(' · ');
    }
    case 'generate_image':
      return shortText(a.prompt, 90);
    case 'screenshot':
      return a.name
        ? `${shortText(a.url, 60)} → ${shortText(a.name, 28)}`
        : shortText(a.url, 90);
    case 'console_errors':
    case 'preview_url':
      return shortText(a.url, 90);
    case 'git_diff':
      return [a.ref ? `vs ${shortText(a.ref, 30)}` : a.staged ? 'staged' : 'unstaged', a.path ? shortText(a.path, 40) : '']
        .filter(Boolean)
        .join(' ');
    case 'git_log':
      return a.limit ? `${a.limit} commits` : '';
    case 'git_commit':
      return shortText(a.message, 70);
    case 'task':
    case 'spawn_agent':
      return shortText(a.description || a.prompt, 80);
    default:
      return '';
  }
}

export function parseToolArgs(call) {
  const raw = call?.function?.arguments ?? call?.arguments;
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function isFailedToolText(text) {
  return /^Error|^Permiso denegado/i.test(String(text ?? ''));
}

/**
 * Referencia de una imagen del tool (`screenshot` o `generate_image`), del meta
 * o del texto del resultado (replay desde SQLite, donde no hay meta). `name`
 * vive en la casa (se sirve por `/api/screenshots/:name`); `path` es relativa al
 * workspace (se sirve por `/api/files/raw`).
 */
export function imageRef(data, text) {
  const shot = data?.meta?.screenshot;
  if (shot?.path) return { path: String(shot.path) };
  const homeName = data?.meta?.image?.name ?? shot?.name;
  if (homeName) return { name: String(homeName) };
  const source = String(text ?? '');
  const home = /capturas\/([a-z0-9][a-z0-9-]*\.(?:png|jpe?g|webp|gif))/i.exec(source);
  if (home) return { name: home[1] };
  const rel = /→\s*([^\s()]+\.(?:png|jpe?g|webp|gif))/i.exec(source);
  if (rel && !/capturas\//i.test(rel[1])) return { path: rel[1] };
  return null;
}

/** URL que sirve la imagen referenciada (`root` = workspace de la sesion). */
export function imageSrc(ref, root) {
  if (!ref) return null;
  if (ref.path) return `/api/files/raw?${new URLSearchParams({ root: root ?? '', path: ref.path })}`;
  return `/api/screenshots/${encodeURIComponent(ref.name)}`;
}

/**
 * Opciones de imagenes para `renderMarkdown`: `rawBase` sirve las rutas
 * relativas del workspace desde `/api/files/raw` (con el `cwd` de la sesion) y
 * `imagePrefix` las resuelve relativas a un subdirectorio (preview de un .md).
 */
export function mdImageOpts(cwd, imagePrefix = '') {
  return {
    rawBase: cwd ? `/api/files/raw?root=${encodeURIComponent(cwd)}&path=` : '',
    imagePrefix,
  };
}

export function previewText(value, maxLines = 24, maxChars = 4000) {
  const content = typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2) ?? '';
  const lines = content.split('\n');
  let preview = lines.slice(0, maxLines).join('\n');
  let truncated = lines.length > maxLines;
  if (preview.length > maxChars) {
    preview = preview.slice(0, maxChars);
    truncated = true;
  }
  return { preview, truncated };
}

export function userText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part?.type === 'text')
      .map((part) => part.text)
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content);
}

export function userImages(content) {
  if (!Array.isArray(content)) return [];
  return content
    .filter((part) => part?.type === 'image_url')
    .map((part) => part.image_url?.url)
    .filter(Boolean);
}

/** Ultimo segmento de un path (sin separadores finales). */
export function basename(p) {
  const text = String(p ?? '').replace(/[\\/]+$/, '');
  return text.split(/[\\/]/).pop() || text;
}

/** Duracion humana de un turno: 1.2s o 300ms, vacio si no hubo tiempo. */
export function formatDuration(ms) {
  const value = Number(ms) || 0;
  if (value <= 0) return '';
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value}ms`;
}

/**
 * Etiqueta del canal de origen de un mensaje. Vacio para la consola y para el
 * historial viejo (sin `channel`): ahi no hay nada que aclarar, el mensaje se
 * escribio en la interfaz que estas mirando.
 */
export function channelLabel(channel) {
  const value = String(channel ?? '').trim().toLowerCase();
  if (!value || value === 'console') return '';
  const nombres = { telegram: 'telegram', cli: 'terminal', scheduler: 'tarea programada' };
  return nombres[value] ?? value;
}

/**
 * Prefijo de la mencion que se esta escribiendo: el menu `@` del composer solo
 * abre con la arroba al principio del mensaje (`@luk`), igual que la mencion que
 * resuelve el server (`mentions.js`). Con un espacio ya empezo el pedido, asi que
 * devuelve null y el menu se cierra.
 */
export function mentionQuery(value) {
  const text = String(value ?? '');
  if (!text.startsWith('@')) return null;
  const rest = text.slice(1);
  return /\s/.test(rest) ? null : rest.toLowerCase();
}

/**
 * Si el composer va colapsado (solo movil). `choice` es lo que eligio la persona
 * con el boton de 3 puntos (`true`/`false`) o `null` si no eligio nada, y en ese
 * caso decide `auto`: lo que hay que mostrar (turno en curso, cola, adjuntos).
 *
 * La eleccion de la persona manda sobre el automatico. Antes ganaba el automatico
 * (`composerToolsOpen || busy || ...`), asi que con un turno corriendo el boton de
 * 3 puntos no podia colapsar nada: el composer quedaba abierto y no habia forma de
 * recuperar la pantalla.
 */
export function composerCompact(choice, auto) {
  const abierto = choice === null || choice === undefined ? Boolean(auto) : Boolean(choice);
  return !abierto;
}

/**
 * Subagentes habilitados que matchean el prefijo (id, nombre o descripcion).
 * Sin prefijo devuelve todos: es la lista que se ve al escribir solo `@`.
 */
export function mentionMatches(agents, query) {
  const q = String(query ?? '').toLowerCase();
  return (agents ?? [])
    .filter((agent) => agent && agent.id && agent.enabled !== false)
    .filter((agent) => {
      if (!q) return true;
      return (
        String(agent.id).toLowerCase().includes(q) ||
        String(agent.name ?? '').toLowerCase().includes(q) ||
        String(agent.description ?? '').toLowerCase().includes(q)
      );
    });
}

/* --- adjuntos que no son imagen ------------------------------------------- */

/** Documentos de oficina que el agente sabe leer con `read_document`. */
export const READABLE_DOCS = ['pdf', 'docx', 'xlsx'];

/** Extension corta de un archivo (`pdf`, `docx`, …) o `archivo` si no tiene. */
export function docKind(name) {
  const ext = String(name ?? '')
    .replace(/[\\/]+$/, '')
    .split('.')
    .pop()
    .toLowerCase();
  if (!ext || ext === String(name ?? '').toLowerCase()) return 'archivo';
  return ext.slice(0, 8);
}

/** Tamaño legible: `940 B`, `240 KB`, `3.1 MB`. */
export function humanBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10240 ? 1 : 0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Aviso que se agrega al mensaje para que el agente sepa **que archivos** le
 * quedaron en el workspace: el chat solo manda imagenes como datos, lo demas va
 * al disco (`adjuntos/`) y lo lee con `read_document` o `read`.
 */
export function attachmentNote(files = []) {
  const list = (files ?? []).filter((file) => file?.path);
  if (!list.length) return '';
  const lineas = list.map((file) => `- ${file.path}${file.kind ? ` (${file.kind})` : ''}`);
  const legibles = list.some((file) => READABLE_DOCS.includes(String(file.kind ?? '').toLowerCase()));
  const ayuda = legibles ? 'Leelos con read_document.' : 'Usá read (o la tool que corresponda) para leerlos.';
  return `Adjunté ${list.length === 1 ? 'este archivo' : 'estos archivos'} al workspace:\n${lineas.join('\n')}\n${ayuda}`;
}

/** Texto del mensaje con el aviso de adjuntos al final (sin adjuntos no cambia). */
export function withAttachmentNote(text, files = []) {
  const note = attachmentNote(files);
  if (!note) return text;
  return text ? `${text}\n\n${note}` : note;
}

/* --- fecha y hora de cada mensaje ----------------------------------------- */

function whenOf(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return null;
  const when = new Date(value);
  return Number.isNaN(when.getTime()) ? null : when;
}

const dos = (n) => String(n).padStart(2, '0');

/**
 * Fecha y hora del mensaje tal como se ve en el chat: `31/12 15:29`, en 24 h y
 * con dos digitos siempre (`es-AR` daria `5/1` y «p. m.»).
 */
export function messageTime(ms) {
  const when = whenOf(ms);
  if (!when) return '';
  return `${dos(when.getDate())}/${dos(when.getMonth() + 1)} ${dos(when.getHours())}:${dos(when.getMinutes())}`;
}

/** Fecha y hora completa (con año y segundos) para el `title` del sello. */
export function messageTimeTitle(ms) {
  const when = whenOf(ms);
  if (!when) return '';
  const fecha = `${dos(when.getDate())}/${dos(when.getMonth() + 1)}/${when.getFullYear()}`;
  return `${fecha} ${dos(when.getHours())}:${dos(when.getMinutes())}:${dos(when.getSeconds())}`;
}
