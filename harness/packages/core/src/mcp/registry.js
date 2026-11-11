// Cliente del registro oficial de MCP (registry.modelcontextprotocol.io) y
// normalizador de configs para importar servidores desde JSON.

import { providerFetch } from '../providers/utils.js';

const REGISTRY = 'https://registry.modelcontextprotocol.io';
const OFFICIAL_META = 'io.modelcontextprotocol.registry/official';

function slugifyId(name) {
  return String(name ?? '')
    .split('/')
    .pop()
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40);
}

/**
 * Autor/editor del servidor a partir del namespace del id: `io.github.firecrawl/x`
 * -> `github.com/firecrawl`.
 */
export function publisherOf(name) {
  const ns = String(name ?? '').split('/')[0];
  const gh = /^io\.github\.(.+)$/i.exec(ns);
  return gh ? `github.com/${gh[1]}` : ns;
}

/**
 * El registro devuelve una entrada por cada version publicada del servidor. Se
 * queda con la vigente (`isLatest`) por nombre y preserva el orden del registro
 * (que es el orden de relevancia de la busqueda).
 */
export function dedupeRegistryServers(entries = []) {
  const best = new Map();
  for (const entry of entries) {
    const raw = entry?.server ?? entry;
    const name = raw?.name;
    if (!name) continue;
    const meta = entry?._meta ?? raw?._meta ?? {};
    const prev = best.get(name);
    const official = meta[OFFICIAL_META] ?? null;
    if (!prev || (official?.isLatest && !prev._meta[OFFICIAL_META]?.isLatest)) {
      best.set(name, { ...raw, _meta: meta });
    }
  }
  return [...best.values()];
}

/** Busca servidores en el registro oficial. Devuelve la lista de `server`. */
export async function searchMcpRegistry(query, { limit = 10 } = {}) {
  const url = new URL(`${REGISTRY}/v0/servers`);
  if (query) url.searchParams.set('search', String(query));
  // Se pide el doble para que, tras deduplicar versiones por nombre, sigan
  // quedando al menos `limit` servidores distintos.
  url.searchParams.set('limit', String(Math.min(50, limit * 2)));
  const res = await providerFetch(url.toString(), {
    headers: { 'User-Agent': 'tamnora-harness', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`El registro MCP respondio HTTP ${res.status}`);
  const data = await res.json();
  return dedupeRegistryServers(data.servers ?? []).slice(0, limit);
}

/** Busca por nombre exacto; con `strict` no cae en el primer resultado difuso. */
export async function getMcpRegistryServer(query, { strict = false } = {}) {
  const servers = await searchMcpRegistry(query, { limit: 10 });
  const exact = servers.find(
    (s) => s.name === query || s.title === query || slugifyId(s.name) === slugifyId(query)
  );
  if (exact) return exact;
  return strict ? null : servers[0] ?? null;
}

/** Mapea un server del registro oficial a nuestra config de `mcp[]`. */
export function registryServerToConfig(server) {
  if (!server?.name) throw new Error('El servidor no tiene nombre.');
  const id = slugifyId(server.name) || 'mcp';
  const remote = (server.remotes ?? [])[0];
  if (remote?.url) {
    return { id, name: server.title || server.name, type: 'http', url: remote.url, enabled: true };
  }
  const pkg = (server.packages ?? [])[0];
  if (pkg) {
    const runtime = pkg.runtimeHint || (pkg.registryType === 'npm' ? 'npx' : 'uvx');
    const args = [];
    for (const arg of pkg.runtimeArguments ?? []) if (arg.type === 'positional' && arg.value) args.push(arg.value);
    if (runtime === 'npx' && !args.includes('-y')) args.unshift('-y');
    args.push(`${pkg.identifier}${pkg.version ? `@${pkg.version}` : ''}`);
    const env = {};
    for (const variable of pkg.environmentVariables ?? []) {
      env[variable.name] = variable.isRequired ? `env:${variable.name}` : '';
    }
    const requiredEnv = (pkg.environmentVariables ?? []).filter((v) => v.isRequired).map((v) => v.name);
    return {
      id,
      name: server.title || server.name,
      type: 'stdio',
      command: runtime,
      args,
      env,
      requiredEnv,
      enabled: true,
    };
  }
  throw new Error('El servidor del registro no tiene remotes ni packages compatibles.');
}

/** Vista liviana de un server del registro, para mostrar candidatos sin instalar. */
export function registryServerToCandidate(server) {
  const id = slugifyId(server?.name) || 'mcp';
  const remote = (server?.remotes ?? [])[0];
  const pkg = (server?.packages ?? [])[0];
  const official = server?._meta?.[OFFICIAL_META] ?? null;
  const runtime = pkg ? pkg.runtimeHint || (pkg.registryType === 'npm' ? 'npx' : 'uvx') : '';
  const requiredEnv = (pkg?.environmentVariables ?? []).filter((v) => v.isRequired).map((v) => v.name);
  const args = pkg
    ? [
        ...(pkg.runtimeArguments ?? []).filter((a) => a.type === 'positional' && a.value).map((a) => a.value),
        `${pkg.identifier}${pkg.version ? `@${pkg.version}` : ''}`,
      ]
    : [];
  return {
    id,
    name: server?.title || server?.name || id,
    description: server?.description ?? '',
    registry: server?.name ?? null,
    publisher: publisherOf(server?.name),
    version: server?.version ?? pkg?.version ?? null,
    repository: server?.repository?.url ?? null,
    official: official?.status === 'active',
    status: official?.status ?? null,
    isLatest: Boolean(official?.isLatest),
    transport: remote?.url ? 'http' : 'stdio',
    url: remote?.url ?? null,
    command: runtime || null,
    args,
    requiredEnv,
  };
}

/**
 * Normaliza un snippet JSON a nuestra config. Acepta:
 *  - `{ command, args, env }` o `{ url }`
 *  - `{ mcpServers: { nombre: {...} } }` (formato Claude Desktop / mcpservers.org)
 */
export function normalizeMcpConfig(input, fallbackId = 'mcp') {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('El JSON no es valido.');
    }
  }
  if (!value || typeof value !== 'object') throw new Error('Falta la config del servidor.');

  let id = fallbackId;
  let def = value;
  const servers = value.mcpServers ?? value.mcp_servers;
  if (servers && typeof servers === 'object') {
    const key = Object.keys(servers)[0];
    if (!key) throw new Error('El bloque "mcpServers" esta vacio.');
    id = key;
    def = servers[key];
  }
  if (value.id) id = String(value.id);
  if (!def || typeof def !== 'object') throw new Error('Config invalida.');

  const url = def.url ?? def.serverUrl;
  const command = def.command;
  if (!url && !command) throw new Error('La config necesita "command" (stdio) o "url" (http).');

  const rawArgs = def.args ?? def.arguments ?? [];
  const args = Array.isArray(rawArgs) ? rawArgs.map(String) : String(rawArgs).split(/\s+/).filter(Boolean);
  return {
    id: slugifyId(id) || fallbackId,
    name: def.name || id,
    type: url ? 'http' : 'stdio',
    command: url ? undefined : String(command),
    args: url ? [] : args,
    url: url ? String(url) : undefined,
    env: def.env && typeof def.env === 'object' ? def.env : undefined,
    inheritEnv: def.inheritEnv === true,
    enabled: def.enabled !== false,
  };
}
