// Tools de administracion para el CLI: registrar MCP e instalar skills.
//
// Son las mismas capacidades que tiene el agente en la consola, pero como
// tools del CLI: el `run`/`repl`/`tui` pueden buscar e instalar un MCP o una
// skill sin salir de la conversacion.

import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  homeDir,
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
  mergeMcpServers,
  loadAllSkills,
  buildSkillsIndex,
  envValue,
} from './core.js';

const MCP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const SKILL_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function definition(name, description, parameters, required = []) {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties: parameters, required } } };
}

const DEFINITIONS = [
  definition('list_mcp', 'Lista los servidores MCP configurados (de tamnora.json y de la base).', {}),
  definition(
    'search_mcp',
    'Busca servidores en el registro oficial de MCP y devuelve candidatos sin instalarlos. Para instalar, usá install_mcp con el nombre del registro.',
    { query: { type: 'string' } },
    ['query']
  ),
  definition(
    'install_mcp',
    'Registra un servidor MCP y verifica que arranque. stdio: pasá command (y args). http: pasá url. Con scope "project" el servidor solo queda activo en esta carpeta.',
    {
      id: { type: 'string' },
      name: { type: 'string' },
      registry: { type: 'string' },
      json: { type: 'string' },
      transport: { type: 'string', enum: ['stdio', 'http'] },
      command: { type: 'string' },
      args: { type: 'array', items: { type: 'string' } },
      env: { type: 'object' },
      inheritEnv: { type: 'boolean' },
      url: { type: 'string' },
      scope: { type: 'string', enum: ['global', 'project'] },
    },
    []
  ),
  definition('remove_mcp', 'Elimina un servidor MCP guardado.', { id: { type: 'string' } }, ['id']),
  definition('list_skills', 'Lista las skills instaladas y si están habilitadas.', {}),
  definition(
    'search_skills',
    'Busca skills en GitHub y devuelve refs instalables (owner/repo/slug).',
    { query: { type: 'string' } },
    ['query']
  ),
  definition(
    'skill',
    'Carga el contenido completo de una skill por su id.',
    { name: { type: 'string' } },
    ['name']
  ),
  definition(
    'install_skill',
    'Crea o actualiza una skill. Pasá "content" (markdown) o "url". Con scope "project" queda en la carpeta actual; con "global" (default) en la casa.',
    {
      id: { type: 'string' },
      name: { type: 'string' },
      description: { type: 'string' },
      content: { type: 'string' },
      url: { type: 'string' },
      ref: { type: 'string' },
      scope: { type: 'string', enum: ['global', 'project'] },
    },
    []
  ),
];

/** Convierte a absoluta una ruta relativa al proyecto, si el archivo existe. */
function resolveLocalPath(value, baseCwd) {
  const text = String(value ?? '');
  if (!text || !baseCwd) return text;
  if (path.isAbsolute(text)) return text;
  if (!/[\\/]/.test(text)) return text;
  try {
    const full = path.resolve(baseCwd, text);
    return existsSync(full) ? full : text;
  } catch {
    return text;
  }
}

function normalizeMcpPaths(cfg, baseCwd) {
  if (!cfg || cfg.type === 'http' || !baseCwd) return cfg;
  return {
    ...cfg,
    command: resolveLocalPath(cfg.command, baseCwd),
    args: (cfg.args ?? []).map((arg) => resolveLocalPath(arg, baseCwd)),
  };
}

/**
 * Crea las tools de administracion del CLI.
 *
 * @param {object} opts
 * @param {object} opts.store - `Store` de la base global
 * @param {string} opts.cwd - carpeta de trabajo
 * @param {(cwd:string)=>Promise<object|null>} [opts.getMcp] - registro MCP activo
 * @param {()=>Promise<void>} [opts.reloadMcp] - recarga el registro
 */
export function createCliAdminTools({ store, cwd, getMcp, reloadMcp }) {
  const servers = () => mergeMcpServers({ configServers: [], storeServers: store.listMcpServers(), cwd });
  const skills = () => loadAllSkills(cwd);

  async function verifyMcp(id) {
    try {
      const registry = await getMcp?.(cwd);
      if (!registry) return { ok: false, error: 'no hay servidores MCP habilitados', tools: 0 };
      const failure = (registry.errors ?? []).find((item) => item.server?.id === id);
      if (failure) return { ok: false, error: failure.error, tools: 0 };
      const found = (registry.tools ?? []).filter((tool) => tool.server === id);
      if (!found.length) return { ok: false, error: 'el servidor arrancó pero no expuso ninguna tool', tools: 0 };
      return { ok: true, error: '', tools: found.length };
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error), tools: 0 };
    }
  }

  async function execute(name, args = {}) {
    switch (name) {
      case 'list_mcp':
        return JSON.stringify(
          servers().map((s) => ({
            id: s.id,
            name: s.name,
            transport: s.url ? 'http' : 'stdio',
            enabled: s.enabled !== false,
            scope: s.scope ?? 'global',
          })),
          null,
          2
        );

      case 'search_mcp': {
        const query = String(args.query ?? '').trim();
        if (!query) return 'Pasá "query" para buscar en el registro MCP.';
        let found;
        try {
          found = await searchMcpRegistry(query, { limit: 10 });
        } catch (error) {
          return `No se pudo consultar el registro MCP: ${error.message}`;
        }
        if (!found.length) return `Sin resultados para "${query}".`;
        return JSON.stringify(found.map(registryServerToCandidate), null, 2);
      }

      case 'install_mcp': {
        const scope = args.scope === 'project' ? 'project' : 'global';
        let cfg = null;
        if (args.registry || args.name) {
          let server;
          try {
            server = await getMcpRegistryServer(String(args.registry || args.name), { strict: true });
          } catch (error) {
            return `No se pudo consultar el registro MCP: ${error.message}`;
          }
          if (!server) return 'No encontré ese servidor en el registro oficial.';
          cfg = registryServerToConfig(server);
        } else if (args.json || args.config) {
          try {
            cfg = normalizeMcpConfig(args.json ?? args.config, args.id);
          } catch (error) {
            return `Config MCP inválida: ${error.message}`;
          }
        } else {
          const id = String(args.id ?? '').trim();
          if (!MCP_ID_PATTERN.test(id)) return 'Id de MCP inválido.';
          const transport = args.transport === 'http' || (!args.command && args.url) ? 'http' : 'stdio';
          const command = String(args.command ?? '').trim();
          const url = String(args.url ?? '').trim();
          if (transport === 'stdio' && !command) return 'Un MCP stdio necesita "command".';
          if (transport === 'http' && !url) return 'Un MCP http necesita "url".';
          cfg = {
            id,
            name: String(args.name ?? id).trim() || id,
            type: transport,
            command: transport === 'stdio' ? command : undefined,
            args: Array.isArray(args.args) ? args.args.map(String) : [],
            url: transport === 'http' ? url : undefined,
            env: args.env ?? null,
            inheritEnv: args.inheritEnv === true,
            enabled: true,
          };
        }
        if (!MCP_ID_PATTERN.test(cfg.id)) return 'Id de MCP inválido.';
        const normalized = normalizeMcpPaths(cfg, cwd);
        store.saveMcpServer({
          id: normalized.id,
          name: normalized.name,
          transport: normalized.type === 'http' ? 'http' : 'stdio',
          command: normalized.command ?? null,
          url: normalized.url ?? null,
          enabled: normalized.enabled !== false,
          scope,
          cwd: scope === 'project' ? cwd : null,
          config: { args: normalized.args ?? [], env: normalized.env ?? null, inheritEnv: normalized.inheritEnv === true },
        });
        await reloadMcp?.();
        const check = await verifyMcp(normalized.id);
        const where = scope === 'project' ? ' (solo este proyecto)' : '';
        if (!check.ok) return `MCP "${normalized.id}" registrado${where} pero NO se pudo conectar: ${check.error}.`;
        return `MCP "${normalized.id}" registrado${where} y conectado: ${check.tools} tools disponibles.`;
      }

      case 'remove_mcp': {
        const id = String(args.id ?? '').trim();
        if (!store.listMcpServers().some((s) => s.id === id)) return `No hay un MCP guardado con id "${id}".`;
        store.deleteMcpServer(id);
        await reloadMcp?.();
        return `MCP "${id}" eliminado.`;
      }

      case 'list_skills':
        return JSON.stringify(
          skills().map((s) => ({ id: s.id, name: s.name || s.id, description: s.description })),
          null,
          2
        );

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
        const found = skills().find((s) => s.id === id);
        if (!found) return `No existe la skill "${id}".`;
        return `# ${found.name || found.id}\n\n${found.body}`;
      }

      case 'install_skill': {
        const scope = args.scope === 'project' ? 'project' : 'global';
        const ref = parseSkillRef(args.ref ?? args.url ?? '');
        if (ref && (args.ref || (args.url && !/\.md(\?|$)/i.test(String(args.url))))) {
          let remote;
          try {
            remote = await fetchSkillFromGithub(ref);
          } catch (error) {
            return `No se pudo importar desde GitHub: ${error.message}`;
          }
          const imported = String(remote.slug || ref.slug || ref.repo)
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40);
          if (!SKILL_ID_PATTERN.test(imported)) return 'No se pudo derivar un id de skill válido.';
          const dir =
            scope === 'project' ? path.join(cwd, '.tamnora', 'skills', imported) : path.join(homeDir(), 'skills', imported);
          await writeSkillFiles(dir, remote.files);
          return `Skill "${imported}" importada desde ${remote.source}.`;
        }
        const id = String(args.id ?? '').trim();
        if (!SKILL_ID_PATTERN.test(id)) return 'Id de skill inválido (a-z, 0-9, - y _).';
        let content = String(args.content ?? '');
        if (!content.trim() && args.url) {
          try {
            const res = await fetch(String(args.url));
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            content = await res.text();
          } catch (error) {
            return `No se pudo descargar la skill: ${error.message}`;
          }
        }
        if (!content.trim()) return 'Pasá "content" (markdown) o "url".';
        const parsed = parseSkillMarkdown(content, id);
        const payload = {
          name: args.name || parsed.name || id,
          description: args.description || parsed.description,
          when: parsed.when,
          body: parsed.body || content,
        };
        const dir = scope === 'project' ? path.join(cwd, '.tamnora', 'skills', id) : path.join(homeDir(), 'skills', id);
        await mkdir(dir, { recursive: true });
        const lines = ['---', `name: ${payload.name}`];
        if (payload.description) lines.push(`description: ${payload.description}`);
        if (payload.when) lines.push(`when: ${payload.when}`);
        lines.push('---', '', String(payload.body).trim(), '');
        await writeFile(path.join(dir, 'SKILL.md'), lines.join('\n'), 'utf8');
        return `Skill "${id}" instalada (${scope}).`;
      }

      default:
        return `Herramienta desconocida: ${name}`;
    }
  }

  return {
    definitions: DEFINITIONS,
    handles: (name) => DEFINITIONS.some((d) => d.function.name === name),
    execute,
    // Solo lectura: disponibles tambien en los modos restringidos (plan/voz).
    readOnly: new Set(['list_mcp', 'search_mcp', 'list_skills', 'search_skills', 'skill']),
  };
}

/** Indice compacto de skills para el prompt (carga diferida). */
export function skillsIndex(cwd) {
  return buildSkillsIndex(loadAllSkills(cwd));
}
