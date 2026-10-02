// Tools de administracion que el agente puede usar desde el chat: registrar
// MCP, instalar skills (contenido o URL) y listarlos. Pasarlas por permisos
// porque instalar MCP/skills puede ejecutar codigo.

import { parseSkillMarkdown } from './core.js';
import { SKILL_ID_PATTERN, skillsView, writeSkill, setSkillEnabled } from './skills.js';

const MCP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function definition(name, description, parameters, required = []) {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties: parameters, required } } };
}

const DEFINITIONS = [
  definition('list_mcp', 'Lista los servidores MCP configurados (de tamnora.json y de la base).', {}),
  definition(
    'install_mcp',
    'Registra un servidor MCP. stdio: pasá command (y args). http: pasá url.',
    {
      id: { type: 'string', description: 'Id corto, ej. "echo"' },
      name: { type: 'string' },
      transport: { type: 'string', enum: ['stdio', 'http'] },
      command: { type: 'string', description: 'Para stdio, ej. "node" o "npx"' },
      args: { type: 'array', items: { type: 'string' } },
      url: { type: 'string', description: 'Para http' },
      enabled: { type: 'boolean' },
    },
    ['id', 'transport']
  ),
  definition('remove_mcp', 'Elimina un servidor MCP guardado desde la consola.', { id: { type: 'string' } }, ['id']),
  definition('list_skills', 'Lista las skills instaladas y si están habilitadas.', {}),
  definition(
    'install_skill',
    'Crea o actualiza una skill en la casa. Pasá "content" (markdown, opcionalmente con frontmatter) o "url" para descargarla.',
    {
      id: { type: 'string', description: 'Slug de la skill, ej. "revisar-pr"' },
      name: { type: 'string' },
      description: { type: 'string' },
      content: { type: 'string', description: 'Contenido markdown de la skill' },
      url: { type: 'string', description: 'URL para descargar el contenido' },
      enabled: { type: 'boolean' },
    },
    ['id']
  ),
];

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  timer.unref?.();
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get('content-type') || '';
    if (type && !/text|json|markdown|xml|plain/i.test(type)) {
      throw new Error(`tipo de contenido no textual: ${type}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function decisionFor(ctx, name) {
  const perms = ctx.config.permissions ?? {};
  const value = perms[name];
  if (value === 'allow' || value === 'ask' || value === 'deny') return value;
  return name.startsWith('list_') ? 'allow' : 'ask';
}

/**
 * Crea las tools de administracion. `execute(name, args, { approve })`, donde
 * `approve(name, args)` resuelve true/false para los permisos "ask".
 */
export function createAgentTools(ctx) {
  function handles(name) {
    return DEFINITIONS.some((d) => d.function.name === name);
  }

  async function execute(name, args = {}, { approve } = {}) {
    const decision = decisionFor(ctx, name);
    if (decision === 'deny') return `Permiso denegado para "${name}".`;
    if (decision === 'ask') {
      const ok = approve ? await approve(name, args) : false;
      if (!ok) return `Permiso denegado para "${name}".`;
    }

    switch (name) {
      case 'list_mcp':
        return JSON.stringify(ctx.mergedMcpServers().map((s) => ({
          id: s.id,
          name: s.name,
          transport: s.url ? 'http' : 'stdio',
          enabled: s.enabled !== false,
          source: s.source ?? 'config',
        })), null, 2);

      case 'install_mcp': {
        const id = String(args.id ?? '').trim();
        if (!MCP_ID_PATTERN.test(id)) return 'Id de MCP inválido.';
        const transport = args.transport === 'http' || (!args.command && args.url) ? 'http' : 'stdio';
        const command = String(args.command ?? '').trim();
        const url = String(args.url ?? '').trim();
        if (transport === 'stdio' && !command) return 'Un MCP stdio necesita "command".';
        if (transport === 'http' && !url) return 'Un MCP http necesita "url".';
        ctx.store.saveMcpServer({
          id,
          name: String(args.name ?? id).trim() || id,
          transport,
          command: transport === 'stdio' ? command : null,
          url: transport === 'http' ? url : null,
          enabled: args.enabled !== false,
          config: { args: Array.isArray(args.args) ? args.args : [], env: args.env ?? null },
        });
        await ctx.reloadMcp();
        return `MCP "${id}" registrado (${transport}).`;
      }

      case 'remove_mcp': {
        const id = String(args.id ?? '').trim();
        if (!ctx.store.listMcpServers().some((s) => s.id === id)) return `No hay un MCP guardado con id "${id}".`;
        ctx.store.deleteMcpServer(id);
        await ctx.reloadMcp();
        return `MCP "${id}" eliminado.`;
      }

      case 'list_skills':
        return JSON.stringify(skillsView(ctx).map(({ id, name, enabled, description }) => ({ id, name, enabled, description })), null, 2);

      case 'install_skill': {
        const id = String(args.id ?? '').trim();
        if (!SKILL_ID_PATTERN.test(id)) return 'Id de skill inválido (a-z, 0-9, - y _).';
        let content = String(args.content ?? '');
        if (!content.trim() && args.url) {
          try {
            content = await fetchText(String(args.url));
          } catch (error) {
            return `No se pudo descargar la skill: ${error.message}`;
          }
        }
        if (!content.trim()) return 'Pasá "content" (markdown) o "url".';
        const parsed = parseSkillMarkdown(content, id);
        await writeSkill(id, {
          name: args.name || parsed.name || id,
          description: args.description || parsed.description,
          when: parsed.when,
          body: parsed.body || content,
        });
        if (args.enabled === false) setSkillEnabled(ctx.store, id, false);
        return `Skill "${id}" instalada.`;
      }

      default:
        return `Herramienta desconocida: ${name}`;
    }
  }

  return { definitions: DEFINITIONS, handles, execute };
}
