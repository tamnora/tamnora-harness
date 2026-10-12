// Enrutamiento de tools MCP (progressive disclosure). En vez de inyectar el
// esquema de TODAS las tools MCP en cada turno (ruido de contexto y "fatiga de
// atención"), cuando hay muchas se expone un indice compacto y una unica tool
// router `mcp_call({ tool, args })`; las tools "fijadas" (hot) siguen cargadas
// con su esquema completo.

export const MCP_ROUTER_NAME = 'mcp_call';

/** Corte de `auto`: por debajo de esto se cargan completas, por encima se difiere. */
export const MCP_AUTO_THRESHOLD = 12;

const INDEX_DESC_CHARS = 140;

/** Decide si conviene diferir las tools MCP segun el modo y el total. */
export function useLazyMcp(mode = 'auto', total = 0, threshold = MCP_AUTO_THRESHOLD) {
  if (mode === 'eager') return false;
  if (mode === 'lazy') return total > 0;
  return total > threshold;
}

/**
 * Indice compacto agrupado por servidor (nombre + descripcion recortada), sin
 * los esquemas. El modelo lo lee y llama `mcp_call` con el nombre exacto.
 */
export function buildMcpIndex(tools = []) {
  if (!Array.isArray(tools) || !tools.length) return '';
  const groups = new Map();
  for (const tool of tools) {
    const key = tool.server ?? 'mcp';
    if (!groups.has(key)) groups.set(key, { name: tool.serverName ?? key, tools: [] });
    groups.get(key).tools.push(tool);
  }
  const blocks = [
    [
      'Tenés herramientas MCP disponibles, pero son demasiadas para cargarlas todas en contexto.',
      'Según la tarea, usá `mcp_call({ tool, args })` con el nombre exacto de la herramienta de este índice:',
    ].join(' '),
  ];
  for (const group of groups.values()) {
    const lines = [`\n## ${group.name}`];
    for (const tool of group.tools) {
      const desc = String(tool.description ?? '').replace(/\s+/g, ' ').trim();
      const hint = desc.length > INDEX_DESC_CHARS ? `${desc.slice(0, INDEX_DESC_CHARS)}…` : desc;
      lines.push(`- ${tool.name}${hint ? ` — ${hint}` : ''}`);
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n');
}

/** Definicion (OpenAI-schema) del router que ejecuta cualquier tool MCP. */
export function mcpRouterDefinition() {
  return {
    type: 'function',
    function: {
      name: MCP_ROUTER_NAME,
      description:
        'Ejecuta una herramienta MCP por su nombre completo. Usala para las herramientas del índice de MCP que no estén cargadas directamente (hay demasiadas para exponerlas todas).',
      parameters: {
        type: 'object',
        properties: {
          tool: { type: 'string', description: 'Nombre completo, ej. "mcp__postgres__query".' },
          args: { type: 'object', description: 'Argumentos de la herramienta (según su esquema).' },
        },
        required: ['tool'],
      },
    },
  };
}

function isPinned(name, pinned) {
  for (const entry of pinned) {
    const text = String(entry ?? '').trim();
    if (!text) continue;
    if (name === text || name.startsWith(`mcp__${text}__`)) return true;
  }
  return false;
}

/**
 * Elige que definiciones de MCP exponer este turno.
 * @returns {{definitions:object[], routed:boolean}}
 */
export function planMcpTools(mcp, { mode = 'auto', pinned = [], threshold = MCP_AUTO_THRESHOLD } = {}) {
  const all = Array.isArray(mcp?.definitions) ? mcp.definitions : [];
  if (!all.length) return { definitions: [], routed: false };
  if (!useLazyMcp(mode, all.length, threshold)) return { definitions: all, routed: false };
  const hot = Array.isArray(pinned) ? pinned : [];
  const eager = all.filter((d) => isPinned(d.function?.name, hot));
  return { definitions: [...eager, mcpRouterDefinition()], routed: true };
}
