// Catalogo curado de servidores MCP sugeridos. No se instalan solos: la consola
// (o el agente) los agrega deshabilitados y el usuario decide habilitarlos.
// Los `env` con valor "env:VAR" se resuelven desde el entorno al arrancar el MCP.

export const MCP_CATALOG = [
  {
    id: 'playwright',
    name: 'Playwright (navegador)',
    description:
      'Automatiza un navegador real: webs con JavaScript, formularios y scraping. Complementa las tools screenshot/console_errors.',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    enabled: false,
  },
  {
    id: 'fetch',
    name: 'Fetch (webs con JS)',
    description: 'Trae cualquier URL y la convierte a texto, incluidas las que renderizan con JavaScript. Requiere uv.',
    type: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    enabled: false,
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Repos, issues, PRs y búsqueda en GitHub. Necesita un token personal.',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'env:GITHUB_PERSONAL_ACCESS_TOKEN' },
    requiredEnv: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
    enabled: false,
  },
  {
    id: 'memory',
    name: 'Memory (grafo)',
    description: 'Memoria de conocimiento persistente: entidades y relaciones que sobreviven entre sesiones.',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
    enabled: false,
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking',
    description: 'Razonamiento paso a paso para descomponer problemas complejos.',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    enabled: false,
  },
  {
    id: 'sqlite',
    name: 'SQLite',
    description: 'Consulta una base SQLite. Reemplazá la ruta por tu archivo .db. Requiere uv.',
    type: 'stdio',
    command: 'uvx',
    args: ['mcp-server-sqlite', '--db-path', 'ruta/a/base.db'],
    enabled: false,
  },
  {
    id: 'time',
    name: 'Time',
    description: 'Hora actual y conversión de zonas horarias. Requiere uv.',
    type: 'stdio',
    command: 'uvx',
    args: ['mcp-server-time'],
    enabled: false,
  },
];

/** Entrada del catalogo por id, como copia (siempre deshabilitada). */
export function mcpCatalogEntry(id) {
  const entry = MCP_CATALOG.find((item) => item.id === id);
  if (!entry) return null;
  return { ...entry, args: [...(entry.args ?? [])], env: entry.env ? { ...entry.env } : undefined, enabled: false };
}
