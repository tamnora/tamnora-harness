// Etiquetas legibles para tool-calls y previews de resultados. Las usa la
// consola (y cualquier canal) para mostrar la actividad del agente de forma
// compacta, colapsable y apta para pantallas chicas.

function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function shorten(value, max = 80) {
  const raw = text(value);
  return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
}

/**
 * Una linea con la esencia de un tool-call: `read src/app.js`,
 * `grep "foo" *.js`, `bash npm test`. Devuelve '' si no hay nada util.
 */
export function summarizeToolCall(name, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  const tool = String(name ?? '');
  const path = (value) => (value ? shorten(value, 60) : '');

  switch (tool) {
    case 'read': {
      const base = path(a.path) || '.';
      const offset = Number(a.offset) || 0;
      const limit = Number(a.limit) || 0;
      if (offset && limit) return `${base}:${offset}-${offset + limit - 1}`;
      if (offset) return `${base}:${offset}+`;
      return base;
    }
    case 'read_document':
      return path(a.path) || 'documento';
    case 'write':
    case 'edit':
      return path(a.path) || 'archivo';
    case 'list':
      return path(a.path) || '.';
    case 'glob':
      return [a.pattern ? `"${shorten(a.pattern, 50)}"` : '', a.path ? `en ${path(a.path)}` : ''].filter(Boolean).join(' ');
    case 'grep':
      return [
        a.pattern ? `"${shorten(a.pattern, 50)}"` : '',
        a.include ? `${shorten(a.include, 30)}` : '',
        a.path ? `en ${path(a.path)}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    case 'bash': {
      const line = text(a.command).split('\n')[0];
      return shorten(line, 90);
    }
    case 'fetch_url':
      return shorten(a.url, 90);
    case 'screenshot':
    case 'console_errors':
    case 'preview_url':
      return shorten(a.url, 90);
    case 'speak':
      return shorten(a.texto, 90);
    case 'show_chart': {
      const tipo = a.type === 'pie' ? 'torta' : a.type === 'line' ? 'líneas' : 'barras';
      const labels = Array.isArray(a.labels) ? a.labels.length : 0;
      return [a.title ? shorten(a.title, 40) : '', labels ? `${tipo} · ${labels} datos` : tipo].filter(Boolean).join(' · ');
    }
    case 'generate_image':
      return shorten(a.prompt, 90);
    case 'git_diff':
      return [a.ref ? `vs ${shorten(a.ref, 30)}` : a.staged ? 'staged' : 'unstaged', a.path ? path(a.path) : '']
        .filter(Boolean)
        .join(' ');
    case 'git_log':
      return a.limit ? `${a.limit} commits` : '';
    case 'git_commit':
      return shorten(a.message, 70);
    case 'task':
    case 'spawn_agent':
      return shorten(a.description || a.prompt, 80);
    case 'mcp_call':
      return shorten(a.tool, 70);
    default:
      return '';
  }
}

/**
 * Recorta un resultado para mostrarlo como preview. Devuelve el texto y si
 * quedo truncado (para ofrecer "ver completo" bajo demanda).
 */
export function previewToolResult(_name, result, { maxLines = 24, maxChars = 4000 } = {}) {
  const value = typeof result === 'string' ? result : JSON.stringify(result ?? '', null, 2) ?? '';
  const lines = value.split('\n');
  let preview = lines.slice(0, maxLines).join('\n');
  let truncated = lines.length > maxLines;
  if (preview.length > maxChars) {
    preview = preview.slice(0, maxChars);
    truncated = true;
  }
  return { preview, truncated, totalLines: lines.length };
}
