// Bloque de capacidades: le dice al modelo que puede CONSEGUIR herramientas
// nuevas cuando le falte una. Sin esto la autonomia existe pero no se
// anuncia, y el modelo se declara bloqueado sin intentar `search_mcp`.
//
// El bloque es por modo: en Plan/Voz las tools de administracion no estan
// expuestas (solo las de lectura), asi que prometer `install_mcp` seria falso.

const AGENT_BLOCK = [
  '## Si te falta una herramienta',
  '',
  'No te declares bloqueado: hay formas de conseguir herramientas nuevas. Instalar pide permiso al usuario, asi que decile que vas a instalar y por que antes de hacerlo.',
  '',
  '- **MCP del registro oficial** (empeza por aca): `search_mcp({ query })` busca en el registro oficial de MCP y `install_mcp({ registry })` lo instala. Queda disponible en el turno siguiente.',
  '- **MCP propio**: si el registro no tiene lo que hace falta, escribi un servidor MCP (JSON-RPC sobre stdio) en un `.mjs` del workspace con `write` y registralo con `install_mcp({ id, command: "node", args: ["ruta/servidor.mjs"] })`. Sus tools quedan como `mcp__<servidor>__<tool>`.',
  '- **Plugin** (tool propia del harness, sin proceso extra): un `.mjs` en `.tamnora/plugins/` que exporte `{ tools: [{ name, description, parameters, handler }] }`; queda como `plugin__<plugin>__<tool>`. Crealo con `install_plugin`.',
  '- **Skill** (instrucciones, no codigo): `install_skill({ id, content })` guarda un `SKILL.md` que se inyecta al prompt. Sirve para procesos y convenciones, no para hablar con APIs.',
  '- **Subagente**: `install_agent({ id, name, description, body })` registra un `AGENT.md` para delegar una tarea acotada con su propio toolset.',
  '- **Hook**: `install_hook({ id, events, content })` registra un observador del ciclo de vida del run.',
].join('\n');

const READ_ONLY_BLOCK = [
  '## Si te falta una herramienta',
  '',
  'En este modo solo investigas: `search_mcp`, `search_skills`, `list_mcp`, `list_skills` y `skill` te dejan buscar sin instalar nada.',
  'Si el plan necesita una tool que no existe, decilo explicito en el plan: en modo Agente se puede instalar con `install_mcp`, `install_skill` o `install_plugin`.',
].join('\n');

/**
 * Bloque de capacidades para el system prompt.
 *
 * @param {object} [opts]
 * @param {string} [opts.mode] - id del modo (`agent`, `plan`, `voice`)
 * @param {boolean} [opts.plugins] - el proyecto tiene plugins habilitados
 * @returns {string}
 */
export function buildCapabilitiesBlock({ mode = 'agent', plugins = false } = {}) {
  if (mode === 'plan' || mode === 'voice') return READ_ONLY_BLOCK;
  const extra = plugins
    ? ''
    : '\n\n- Este proyecto tiene los plugins deshabilitados: `install_plugin` los habilita para el proyecto actual.';
  return `${AGENT_BLOCK}${extra}`;
}
