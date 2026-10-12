// Tools de administracion que el agente puede usar desde el chat: registrar
// MCP, instalar skills (contenido o URL) y listarlos. Pasarlas por permisos
// porque instalar MCP/skills puede ejecutar codigo.

import path from 'node:path';
import {
  parseSkillMarkdown,
  parseSkillRef,
  fetchSkillFromGithub,
  searchSkillsGithub,
  writeSkillFiles,
  getMcpRegistryServer,
  registryServerToConfig,
  registryServerToCandidate,
  searchMcpRegistry,
  normalizeMcpConfig,
  homeDir,
  envValue,
  memorySlug,
  listMemoryTopics,
  readMemoryIndex,
  readMemoryTopic,
  writeMemory,
  searchMemory,
} from './core.js';
import { SKILL_ID_PATTERN, skillsView, writeSkill, setSkillEnabled, findSkill } from './skills.js';

function sanitizeId(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

const MCP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function definition(name, description, parameters, required = []) {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties: parameters, required } } };
}

const DEFINITIONS = [
  definition('list_mcp', 'Lista los servidores MCP configurados (de tamnora.json y de la base).', {}),
  definition(
    'search_mcp',
    'Busca servidores en el registro oficial de MCP y devuelve candidatos (id, nombre, descripción y env requerido) sin instalarlos. Para registrar uno, usá install_mcp con el nombre del registro.',
    { query: { type: 'string', description: 'Texto a buscar, ej. "github" o "postgres"' } },
    ['query']
  ),
  definition(
    'install_mcp',
    'Registra un servidor MCP. stdio: pasá command (y args). http: pasá url. Para webs con JavaScript/Cloudflare (que fetch_url no lee) instalá un MCP de navegador, ej. command "npx" args ["-y","@playwright/mcp@latest"].',
    {
      id: { type: 'string', description: 'Id corto, ej. "echo"' },
      name: { type: 'string' },
      registry: { type: 'string', description: 'Nombre en el registro oficial de MCP, ej. "io.github.foo/bar"' },
      json: { type: 'string', description: 'Snippet JSON (bloque mcpServers o {command,args}/{url})' },
      transport: { type: 'string', enum: ['stdio', 'http'] },
      command: { type: 'string', description: 'Para stdio, ej. "node" o "npx"' },
      args: { type: 'array', items: { type: 'string' } },
      env: { type: 'object', description: 'Variables para el MCP (usá "env:VAR" para no hardcodear secretos)' },
      inheritEnv: { type: 'boolean', description: 'Heredar process.env (solo MCPs de confianza; default false)' },
      url: { type: 'string', description: 'Para http' },
      enabled: { type: 'boolean' },
    },
    []
  ),
  definition('remove_mcp', 'Elimina un servidor MCP guardado desde la consola.', { id: { type: 'string' } }, ['id']),
  definition('list_skills', 'Lista las skills instaladas y si están habilitadas.', {}),
  definition(
    'search_skills',
    'Busca skills en GitHub y devuelve refs instalables (owner/repo/slug). Para instalarlas, usá install_skill con "ref".',
    { query: { type: 'string', description: 'Texto a buscar, ej. "testing" o "react"' } },
    ['query']
  ),
  definition(
    'skill',
    'Carga el contenido completo de una skill por su id. Usala cuando una skill del índice aplique a la tarea.',
    { name: { type: 'string', description: 'id de la skill (ver el índice de skills)' } },
    ['name']
  ),
  definition(
    'install_skill',
    'Crea o actualiza una skill en la casa. Pasá "content" (markdown, opcionalmente con frontmatter) o "url" para descargarla.',
    {
      id: { type: 'string', description: 'Slug de la skill, ej. "revisar-pr"' },
      name: { type: 'string' },
      description: { type: 'string' },
      content: { type: 'string', description: 'Contenido markdown de la skill' },
      url: { type: 'string', description: 'URL para descargar el contenido' },
      ref: { type: 'string', description: 'URL/id de skills.sh (https://skills.sh/owner/repo/skill)' },
      enabled: { type: 'boolean' },
    },
    []
  ),
  definition(
    'memory',
    'Memoria durable del proyecto, persiste entre sesiones. Acciones: list (temas), read (índice o un tema), search (busca) y write (crea/actualiza un tema). Guardá ahí lo que valga la pena recordar del proyecto.',
    {
      action: { type: 'string', enum: ['list', 'read', 'search', 'write'], description: 'Acción a ejecutar' },
      topic: { type: 'string', description: 'Tema (slug) para read/write' },
      query: { type: 'string', description: 'Texto a buscar (action=search)' },
      title: { type: 'string', description: 'Título del tema (action=write)' },
      content: { type: 'string', description: 'Contenido markdown (action=write)' },
    },
    ['action']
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

function decisionFor(ctx, name, args) {
  const perms = ctx.config.permissions ?? {};
  const value = perms[name];
  if (value === 'allow' || value === 'ask' || value === 'deny') return value;
  if (name === 'memory') return String(args?.action ?? 'read').toLowerCase() === 'write' ? 'ask' : 'allow';
  return name.startsWith('list_') || name.startsWith('search_') || name === 'skill' ? 'allow' : 'ask';
}

/**
 * Crea las tools de administracion. `execute(name, args, { approve, cwd })`,
 * donde `approve(name, args)` resuelve true/false para los permisos "ask" y
 * `cwd` es la carpeta de la sesion (para la memoria del proyecto).
 */
export function createAgentTools(ctx) {
  function handles(name) {
    return DEFINITIONS.some((d) => d.function.name === name);
  }

  async function execute(name, args = {}, { approve, cwd } = {}) {
    const decision = decisionFor(ctx, name, args);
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

      case 'search_mcp': {
        const query = String(args.query ?? '').trim();
        if (!query) return 'Pasá "query" para buscar en el registro MCP.';
        let servers;
        try {
          servers = await searchMcpRegistry(query, { limit: 10 });
        } catch (error) {
          return `No se pudo consultar el registro MCP: ${error.message}`;
        }
        if (!servers.length) return `Sin resultados para "${query}".`;
        return JSON.stringify(servers.map(registryServerToCandidate), null, 2);
      }

      case 'install_mcp': {
        if (args.registry || args.name) {
          let server;
          try {
            server = await getMcpRegistryServer(String(args.registry || args.name), { strict: true });
          } catch (error) {
            return `No se pudo consultar el registro MCP: ${error.message}`;
          }
          if (!server) return 'No encontré ese servidor en el registro oficial.';
          const cfg = registryServerToConfig(server);
          ctx.store.saveMcpServer({
            id: cfg.id,
            name: cfg.name,
            transport: cfg.type === 'http' ? 'http' : 'stdio',
            command: cfg.command ?? null,
            url: cfg.url ?? null,
            enabled: true,
            config: { args: cfg.args ?? [], env: cfg.env ?? null, inheritEnv: cfg.inheritEnv === true },
          });
          await ctx.reloadMcp();
          const required = (cfg.requiredEnv ?? []).length ? ` Requiere env: ${cfg.requiredEnv.join(', ')}.` : '';
          return `MCP "${cfg.id}" importado del registro oficial.${required}`;
        }
        if (args.json || args.config) {
          let cfg;
          try {
            cfg = normalizeMcpConfig(args.json ?? args.config, args.id);
          } catch (error) {
            return `Config MCP inválida: ${error.message}`;
          }
          if (!MCP_ID_PATTERN.test(cfg.id)) return 'Id de MCP inválido.';
          ctx.store.saveMcpServer({
            id: cfg.id,
            name: cfg.name,
            transport: cfg.type === 'http' ? 'http' : 'stdio',
            command: cfg.command ?? null,
            url: cfg.url ?? null,
            enabled: cfg.enabled !== false,
            config: { args: cfg.args ?? [], env: cfg.env ?? null, inheritEnv: cfg.inheritEnv === true },
          });
          await ctx.reloadMcp();
          return `MCP "${cfg.id}" importado.`;
        }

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
          config: {
            args: Array.isArray(args.args) ? args.args : [],
            env: args.env ?? null,
            inheritEnv: args.inheritEnv === true,
          },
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

      case 'search_skills': {
        const query = String(args.query ?? '').trim();
        if (!query) return 'Pasá "query" para buscar skills.';
        let results;
        try {
          results = await searchSkillsGithub(query, { token: envValue(['GITHUB_TOKEN', 'GH_TOKEN']) });
        } catch (error) {
          return `No se pudo buscar en GitHub: ${error.message}`;
        }
        if (!results.length) return `Sin resultados para "${query}".`;
        return JSON.stringify(results, null, 2);
      }

      case 'skill': {
        const id = String(args.name ?? args.id ?? '').trim();
        const skill = findSkill(ctx, id);
        if (!skill) return `No existe la skill "${id}".`;
        return `# ${skill.name || skill.id}\n\n${skill.body}`;
      }

      case 'install_skill': {
        const ref = parseSkillRef(args.ref ?? args.url ?? '');
        if (ref && (args.ref || (args.url && !/\.md(\?|$)/i.test(String(args.url))))) {
          let remote;
          try {
            remote = await fetchSkillFromGithub(ref);
          } catch (error) {
            return `No se pudo importar desde GitHub: ${error.message}`;
          }
          const imported = sanitizeId(remote.slug || ref.slug || ref.repo);
          if (!SKILL_ID_PATTERN.test(imported)) return 'No se pudo derivar un id de skill válido.';
          await writeSkillFiles(path.join(homeDir(), 'skills', imported), remote.files);
          setSkillEnabled(ctx.store, imported, true);
          return `Skill "${imported}" importada desde ${remote.source}.`;
        }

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

      case 'memory': {
        const root = cwd ?? ctx.cwd;
        const action = String(args.action ?? 'read').toLowerCase();
        if (action === 'list') {
          const topics = listMemoryTopics(root);
          if (!topics.length) return 'No hay memoria guardada todavía para este proyecto.';
          return JSON.stringify(topics.map(({ name, title, bytes }) => ({ name, title, bytes })), null, 2);
        }
        if (action === 'search') {
          const query = String(args.query ?? '').trim();
          if (!query) return 'Pasá "query" para buscar en la memoria.';
          const hits = searchMemory(root, query);
          if (!hits.length) return `Sin resultados para "${query}".`;
          return hits.map((h) => `### ${h.title} (${h.name})\n${h.snippet}`).join('\n\n');
        }
        if (action === 'write') {
          const content = String(args.content ?? '').trim();
          if (!content) return 'Pasá "content" para guardar en memoria.';
          try {
            const saved = await writeMemory(root, { topic: args.topic ?? args.title, title: args.title, content });
            return `Guardado en memoria: ${saved.name} (${saved.title}).`;
          } catch (error) {
            return `No se pudo guardar la memoria: ${error.message}`;
          }
        }
        const topic = String(args.topic ?? '').trim();
        if (topic) {
          const name = topic.endsWith('.md') ? topic : `${memorySlug(topic)}.md`;
          const read = readMemoryTopic(root, name);
          if (!read) return `No hay memoria del tema "${topic}".`;
          return read.body;
        }
        return readMemoryIndex(root).trim() || 'No hay índice de memoria todavía.';
      }

      default:
        return `Herramienta desconocida: ${name}`;
    }
  }

  // Tools de admin que no modifican nada (lístar/leer/buscar): disponibles en todo modo.
  const readOnly = new Set(['list_mcp', 'search_mcp', 'list_skills', 'search_skills', 'skill']);
  return { definitions: DEFINITIONS, handles, execute, readOnly };
}
