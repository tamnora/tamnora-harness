// Tools de administracion que el agente puede usar desde el chat: registrar
// MCP, instalar skills (contenido o URL), crear plugins, subagentes y hooks.
// Pasarlas por permisos porque instalar MCP/skills puede ejecutar codigo.

import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
  emptySchema,
  readSchema,
  writeSchema,
  upsertTable,
  removeTable,
  setColumn,
  dropColumn,
  setRelation,
  renderSchemaMarkdown,
  importSql,
  resolveMode,
} from './core.js';
import { SKILL_ID_PATTERN, skillsView, writeSkill, setSkillEnabled, findSkill } from './skills.js';
import { EXTENSION_SETTINGS, addProjectPattern } from './extensions.js';

function sanitizeId(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

const MCP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

/** Patron de plugins/hooks dentro del proyecto (los declares por proyecto). */
const PLUGIN_PATTERN = '.tamnora/plugins/*.mjs';
const HOOK_PATTERN = '.tamnora/hooks/*.mjs';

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
    'Registra un servidor MCP y verifica que arranque. stdio: pasá command (y args). http: pasá url. Para webs con JavaScript/Cloudflare (que fetch_url no lee) instalá un MCP de navegador, ej. command "npx" args ["-y","@playwright/mcp@latest"]. Con scope "project" el servidor solo queda activo en esta carpeta.',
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
      scope: { type: 'string', enum: ['global', 'project'], description: 'global (default) o project (solo esta carpeta)' },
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
    'Crea o actualiza una skill. Pasá "content" (markdown, opcionalmente con frontmatter) o "url" para descargarla. Con scope "project" queda en la carpeta actual; con "global" (default) en la casa, para todos los proyectos.',
    {
      id: { type: 'string', description: 'Slug de la skill, ej. "revisar-pr"' },
      name: { type: 'string' },
      description: { type: 'string' },
      content: { type: 'string', description: 'Contenido markdown de la skill' },
      url: { type: 'string', description: 'URL para descargar el contenido' },
      ref: { type: 'string', description: 'URL/id de skills.sh (https://skills.sh/owner/repo/skill)' },
      enabled: { type: 'boolean' },
      scope: { type: 'string', enum: ['global', 'project'], description: 'global (default) o project (solo esta carpeta)' },
    },
    []
  ),
  definition(
    'install_plugin',
    'Crea un plugin: un módulo .mjs en .tamnora/plugins/ que agrega herramientas propias. Debe exportar { name?, tools: [{ name, description, parameters, required?, handler(args, ctx) }] }. Habilita los plugins del proyecto y recarga al instante: las tools quedan como plugin__<plugin>__<tool>.',
    {
      id: { type: 'string', description: 'Id del plugin, ej. "mi-tool"' },
      content: { type: 'string', description: 'Código .mjs completo del plugin' },
      name: { type: 'string' },
    },
    ['id', 'content']
  ),
  definition(
    'install_agent',
    'Registra un subagente (AGENT.md) en la carpeta actual, para delegar una tarea acotada con su propio toolset. Frontmatter: name, description, mode (plan|agent|voice), tools, skills, maxRounds.',
    {
      id: { type: 'string', description: 'Id del subagente, ej. "revisor"' },
      name: { type: 'string' },
      description: { type: 'string' },
      mode: { type: 'string', enum: ['plan', 'agent', 'voice'] },
      tools: { type: 'array', items: { type: 'string' } },
      skills: { type: 'array', items: { type: 'string' } },
      maxRounds: { type: 'number' },
      body: { type: 'string', description: 'Instrucciones del subagente (markdown)' },
    },
    ['id', 'body']
  ),
  definition(
    'install_hook',
    'Registra un hook: un módulo .mjs en .tamnora/hooks/ que observa el ciclo de vida. Debe exportar { name?, events: { "run.start": fn, "tool.before": fn, ... } } (o una función para todos los eventos). Habilita los hooks del proyecto y recarga al instante.',
    {
      id: { type: 'string', description: 'Id del hook, ej. "auditar"' },
      content: { type: 'string', description: 'Código .mjs completo del hook' },
      name: { type: 'string' },
      events: { type: 'array', items: { type: 'string' }, description: 'Eventos a observar (informativo)' },
    },
    ['id', 'content']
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
  definition(
    'db_schema',
    'Ayuda memoria de la estructura de la base de datos del proyecto, guardada en .tamnora/db-schema/ (schema.json + schema.md). Acciones: read (índice de tablas, columnas y relaciones), table (crear o actualizar una tabla con sus columnas), remove_table, column (agregar o cambiar una columna), drop_column, relation (marcar una columna como FK de otra) e import_sql (leer un dump/DDL CREATE TABLE y volcarlo al esquema). Registrá ahí cómo está compuesta la base para no tener que redescubrirla en cada sesión.',
    {
      action: {
        type: 'string',
        enum: ['read', 'table', 'remove_table', 'column', 'drop_column', 'relation', 'import_sql'],
        description: 'Acción a ejecutar',
      },
      sql: { type: 'string', description: 'DDL o dump SQL con CREATE TABLE (action=import_sql)' },
      path: {
        type: 'string',
        description: 'Archivo .sql del workspace con el DDL, alternativa a "sql" (action=import_sql)',
      },
      mode: {
        type: 'string',
        enum: ['merge', 'replace'],
        description: 'import_sql: merge (default) agrega y actualiza sin borrar; replace arranca de cero',
      },
      table: { type: 'string', description: 'Nombre de la tabla (action=table, remove_table, column, drop_column)' },
      comment: { type: 'string', description: 'Para qué sirve la tabla (action=table)' },
      columns: {
        type: 'array',
        description: 'Columnas de la tabla (action=table). Actualiza las que ya existen con ese nombre y agrega las nuevas.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            type: { type: 'string', description: 'Tipo SQL, ej. INT, VARCHAR(255), DECIMAL(10,2), DATETIME' },
            pk: { type: 'boolean', description: 'Parte de la clave primaria' },
            nn: { type: 'boolean', description: 'NOT NULL' },
            unique: { type: 'boolean' },
          },
          required: ['name', 'type'],
        },
      },
      column: { type: 'string', description: 'Nombre de la columna (action=column, drop_column)' },
      type: { type: 'string', description: 'Tipo SQL de la columna (action=column)' },
      pk: { type: 'boolean' },
      nn: { type: 'boolean' },
      unique: { type: 'boolean' },
      from: { type: 'string', description: 'Columna que lleva la FK, en formato tabla.columna (action=relation)' },
      to: { type: 'string', description: 'Columna referenciada, en formato tabla.columna (action=relation)' },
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
  const perms = ctx.effectivePermissions?.() ?? ctx.config.permissions ?? {};
  const value = perms[name];
  if (value === 'allow' || value === 'ask' || value === 'deny') return value;
  if (name === 'memory') return String(args?.action ?? 'read').toLowerCase() === 'write' ? 'ask' : 'allow';
  if (name === 'db_schema') {
    const action = String(args?.action ?? 'read').toLowerCase();
    return action === 'read' || action === 'list' ? 'allow' : 'ask';
  }
  return name.startsWith('list_') || name.startsWith('search_') || name === 'skill' ? 'allow' : 'ask';
}

/**
 * Convierte a absoluta una ruta relativa al proyecto, si el archivo existe.
 * Sin esto, los `args` de un MCP stdio se resuelven contra el cwd del proceso
 * del server, no contra la carpeta de la sesion.
 */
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

/** Normaliza command/args de un MCP stdio contra la carpeta del proyecto. */
function normalizeMcpPaths(cfg, baseCwd) {
  if (!cfg || cfg.type === 'http' || !baseCwd) return cfg;
  const command = resolveLocalPath(cfg.command, baseCwd);
  const args = (cfg.args ?? []).map((arg) => resolveLocalPath(arg, baseCwd));
  return { ...cfg, command, args };
}

/** Conecta el servidor y devuelve el estado real (ok / error / nº de tools). */
async function verifyMcp(ctx, id, cwd) {
  try {
    const registry = await ctx.getMcp(cwd);
    if (!registry) return { ok: false, error: 'el server tiene los MCP desactivados', tools: 0 };
    const failure = (registry.errors ?? []).find((item) => item.server?.id === id);
    if (failure) return { ok: false, error: failure.error, tools: 0 };
    const tools = (registry.tools ?? []).filter((tool) => tool.server === id);
    if (!tools.length) return { ok: false, error: 'el servidor arrancó pero no expuso ninguna tool', tools: 0 };
    return { ok: true, error: '', tools: tools.length };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), tools: 0 };
  }
}

/** Escribe un markdown con frontmatter simple (skills, agentes). */
async function writeMarkdownFile(file, { name, description, when, mode, tools, skills, maxRounds, body }) {
  const lines = ['---', `name: ${name}`];
  if (description) lines.push(`description: ${description}`);
  if (when) lines.push(`when: ${when}`);
  if (mode) lines.push(`mode: ${mode}`);
  if (maxRounds > 0) lines.push(`maxRounds: ${Math.round(maxRounds)}`);
  if (Array.isArray(tools)) lines.push(`tools: ${tools.join(', ')}`);
  if (Array.isArray(skills)) lines.push(`skills: ${skills.join(', ')}`);
  lines.push('---', '', String(body ?? '').trim(), '');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, lines.join('\n'), 'utf8');
  return file;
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
          scope: s.scope ?? 'global',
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
            enabled: args.enabled !== false,
          };
        }
        if (!MCP_ID_PATTERN.test(cfg.id)) return 'Id de MCP inválido.';
        // Las rutas locales se absolutizan contra la carpeta de la sesion: si no,
        // el MCP stdio las resuelve contra el cwd del proceso del server.
        const normalized = normalizeMcpPaths(cfg, cwd);
        ctx.store.saveMcpServer({
          id: normalized.id,
          name: normalized.name,
          transport: normalized.type === 'http' ? 'http' : 'stdio',
          command: normalized.command ?? null,
          url: normalized.url ?? null,
          enabled: normalized.enabled !== false,
          scope,
          cwd: scope === 'project' ? cwd ?? null : null,
          config: {
            args: normalized.args ?? [],
            env: normalized.env ?? null,
            inheritEnv: normalized.inheritEnv === true,
          },
        });
        await ctx.reloadMcp(cwd);
        const check = await verifyMcp(ctx, normalized.id, cwd);
        const where = scope === 'project' ? ` (solo este proyecto)` : '';
        if (!check.ok) {
          return `MCP "${normalized.id}" registrado${where} pero NO se pudo conectar: ${check.error}. Revisá el comando, los args y el env.`;
        }
        const required = Object.entries(normalized.env ?? {})
          .filter(([, value]) => String(value ?? '').startsWith('env:'))
          .map(([key]) => key);
        const extra = required.length ? ` Requerí env: ${required.join(', ')}.` : '';
        return `MCP "${normalized.id}" registrado${where} y conectado: ${check.tools} tools disponibles.${extra}`;
      }

      case 'remove_mcp': {
        const id = String(args.id ?? '').trim();
        if (!ctx.store.listMcpServers().some((s) => s.id === id)) return `No hay un MCP guardado con id "${id}".`;
        ctx.store.deleteMcpServer(id);
        await ctx.reloadMcp(cwd);
        return `MCP "${id}" eliminado.`;
      }

      case 'list_skills':
        return JSON.stringify(skillsView(ctx, cwd).map(({ id, name, enabled, description }) => ({ id, name, enabled, description })), null, 2);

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
        const skill = findSkill(ctx, id, cwd);
        if (!skill) return `No existe la skill "${id}".`;
        return `# ${skill.name || skill.id}\n\n${skill.body}`;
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
          const imported = sanitizeId(remote.slug || ref.slug || ref.repo);
          if (!SKILL_ID_PATTERN.test(imported)) return 'No se pudo derivar un id de skill válido.';
          const dir =
            scope === 'project' && cwd
              ? path.join(cwd, '.tamnora', 'skills', imported)
              : path.join(homeDir(), 'skills', imported);
          await writeSkillFiles(dir, remote.files);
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
        const payload = {
          name: args.name || parsed.name || id,
          description: args.description || parsed.description,
          when: parsed.when,
          body: parsed.body || content,
        };
        if (scope === 'project') {
          if (!cwd) return 'No hay carpeta de trabajo para instalar la skill del proyecto.';
          const file = path.join(cwd, '.tamnora', 'skills', id, 'SKILL.md');
          await writeMarkdownFile(file, payload);
          setSkillEnabled(ctx.store, id, true);
          return `Skill "${id}" instalada en el proyecto.`;
        }
        await writeSkill(id, payload);
        if (args.enabled === false) setSkillEnabled(ctx.store, id, false);
        return `Skill "${id}" instalada.`;
      }

      case 'install_plugin': {
        const id = String(args.id ?? '').trim();
        if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(id)) return 'Id de plugin inválido (a-z, 0-9, - y _).';
        if (!cwd) return 'No hay carpeta de trabajo para instalar el plugin.';
        const content = String(args.content ?? '');
        if (!content.trim()) return 'Pasá "content" con el código .mjs del plugin.';
        const file = path.join(cwd, '.tamnora', 'plugins', `${id}.mjs`);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, content, 'utf8');
        addProjectPattern(ctx.store, EXTENSION_SETTINGS.plugins, cwd, PLUGIN_PATTERN);
        const loaded = await ctx.reloadPlugins(cwd);
        const names = loaded.list().filter((tool) => tool.plugin === id).map((tool) => tool.name);
        if (!names.length) {
          return `Plugin "${id}" escrito en ${file}, pero nocargo ninguna tool. Revisa que exporte { tools: [{ name, description, parameters, handler }] } y que el handler sea una funcion.`;
        }
        return `Plugin "${id}" instalado. Tools: ${names.join(', ')}.`;
      }

      case 'install_agent': {
        const id = String(args.id ?? '').trim();
        if (!AGENT_ID_PATTERN.test(id)) return 'Id de subagente inválido (a-z, 0-9, - y _).';
        if (!cwd) return 'No hay carpeta de trabajo para instalar el subagente.';
        const mode = args.mode ? resolveMode(String(args.mode)).id : 'plan';
        const file = path.join(cwd, '.tamnora', 'agents', `${id}.md`);
        await writeMarkdownFile(file, {
          name: String(args.name ?? id).trim() || id,
          description: String(args.description ?? '').trim(),
          mode,
          tools: Array.isArray(args.tools) ? args.tools.map(String) : null,
          skills: Array.isArray(args.skills) ? args.skills.map(String) : null,
          maxRounds: Number(args.maxRounds) || 0,
          body: String(args.body ?? ''),
        });
        return `Subagente "${id}" registrado. Delegalo con task({ agent: "${id}", prompt: "..." }).`;
      }

      case 'install_hook': {
        const id = String(args.id ?? '').trim();
        if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(id)) return 'Id de hook inválido (a-z, 0-9, - y _).';
        if (!cwd) return 'No hay carpeta de trabajo para instalar el hook.';
        const content = String(args.content ?? '');
        if (!content.trim()) return 'Pasá "content" con el código .mjs del hook.';
        const file = path.join(cwd, '.tamnora', 'hooks', `${id}.mjs`);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, content, 'utf8');
        addProjectPattern(ctx.store, EXTENSION_SETTINGS.hooks, cwd, HOOK_PATTERN);
        const loaded = await ctx.reloadHooks(cwd);
        const found = loaded.list().find((hook) => hook.id === id || hook.path.includes(id));
        if (!found) {
          return `Hook "${id}" escrito en ${file}, pero no cargo. Revisa que exporte { events: { ... } } (o una funcion).`;
        }
        return `Hook "${id}" instalado. Eventos: ${found.events.join(', ') || '*'}.`;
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

      case 'db_schema': {
        const root = cwd ?? ctx.cwd;
        const action = String(args.action ?? 'read').toLowerCase();
        const current = readSchema(root) ?? emptySchema();
        if (action === 'read' || action === 'list') {
          if (!current.tables.length) {
            return 'Todavía no hay esquema guardado para este proyecto. Creá la primera tabla con db_schema { action: "table", table: "nombre", columns: [{ name: "id", type: "INT", pk: true }] }.';
          }
          if (String(args.format ?? '').toLowerCase() === 'json') return JSON.stringify(current, null, 2);
          return renderSchemaMarkdown(current);
        }
        try {
          let summary = '';
          if (action === 'table') {
            const result = upsertTable(current, { name: args.table, comment: args.comment, columns: args.columns });
            const parts = [result.created ? 'creada' : 'actualizada'];
            if (result.added.length) parts.push(`columnas nuevas: ${result.added.join(', ')}`);
            if (result.updated.length) parts.push(`actualizadas: ${result.updated.join(', ')}`);
            summary = `Tabla "${result.table.name}" ${parts.join('; ')}.`;
          } else if (action === 'remove_table') {
            const result = removeTable(current, args.table);
            summary = `Tabla "${result.name}" eliminada (${result.columns} columnas).`;
          } else if (action === 'column') {
            const result = setColumn(current, {
              table: args.table,
              column: args.column,
              type: args.type,
              pk: args.pk,
              nn: args.nn,
              unique: args.unique,
            });
            summary = `Columna "${result.table}.${result.column}" ${result.created ? 'agregada' : 'actualizada'}.`;
          } else if (action === 'drop_column') {
            const result = dropColumn(current, { table: args.table, column: args.column });
            summary = `Columna "${result.table}.${result.column}" eliminada.`;
          } else if (action === 'relation') {
            const result = setRelation(current, { from: args.from, to: args.to });
            summary = `FK ${result.from} → ${result.to}.`;
          } else if (action === 'import_sql') {
            let sql = String(args.sql ?? '');
            if (!sql.trim() && args.path) {
              const file = path.resolve(root, String(args.path));
              const inside = file === root || file.startsWith(root + path.sep);
              if (!inside) return 'El archivo del DDL tiene que estar dentro de la carpeta de trabajo.';
              try {
                sql = await readFile(file, 'utf8');
              } catch (error) {
                return `No se pudo leer "${args.path}": ${error.message}`;
              }
            }
            if (!sql.trim()) return 'Pasá "sql" con el DDL o "path" a un archivo .sql del workspace.';
            const mode = args.mode === 'replace' ? 'replace' : 'merge';
            const imported = importSql(current, sql, { mode });
            const savedSchema = await writeSchema(root, imported.schema);
            const detalle = imported.warnings.length
              ? ` Avisos: ${imported.warnings.slice(0, 5).join(' ')}`
              : '';
            return `DDL importado (${mode}): ${imported.tables} tabla${imported.tables === 1 ? '' : 's'}, ${imported.columns} columnas, ${imported.relations} relación${imported.relations === 1 ? '' : 'es'}. Esquema guardado en .tamnora/db-schema/schema.json (${savedSchema.tables.length} tabla${savedSchema.tables.length === 1 ? '' : 's'}).${detalle}`;
          } else {
            return `Acción de db_schema desconocida: "${action}". Usá read, table, remove_table, column, drop_column, relation o import_sql.`;
          }
          const saved = await writeSchema(root, current);
          return `${summary} Esquema guardado en .tamnora/db-schema/schema.json (${saved.tables.length} tabla${saved.tables.length === 1 ? '' : 's'}).`;
        } catch (error) {
          return `No se pudo actualizar el esquema: ${error.message}`;
        }
      }

      default:
        return `Herramienta desconocida: ${name}`;
    }
  }

  // Tools de admin que no modifican nada (lístar/leer/buscar): disponibles en todo modo.
  const readOnly = new Set(['list_mcp', 'search_mcp', 'list_skills', 'search_skills', 'skill']);
  return { definitions: DEFINITIONS, handles, execute, readOnly };
}
