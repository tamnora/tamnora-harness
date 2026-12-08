import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

function likePattern(query) {
  return `%${String(query).replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/** Clave `YYYY-MM-DD` en hora local (la misma que devuelve `date(..., 'localtime')`). */
function localDayKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Medianoche local de hoy menos `daysAgo` dias. */
function startOfLocalDay(daysAgo = 0) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT,
  provider TEXT,
  model TEXT,
  cwd TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  meta TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT,
  tool_calls TEXT,
  tool_call_id TEXT,
  name TEXT,
  mode TEXT,
  agent_id TEXT,
  tokens_in INTEGER,
  tokens_out INTEGER,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  parent_agent_id TEXT,
  kind TEXT,
  title TEXT,
  status TEXT,
  model TEXT,
  summary TEXT,
  created_at INTEGER,
  updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agents_session ON agents(session_id, created_at);

CREATE TABLE IF NOT EXISTS session_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  agent_id TEXT,
  type TEXT NOT NULL,
  data TEXT,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_session_events ON session_events(session_id, id);

-- El sidebar ordena por updated_at DESC y la vista resumen filtra por rol y
-- fecha: sin estos indices las dos hacen un scan de las tablas mas grandes.
CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_role ON messages(role, created_at);
-- El detalle de un tool-result se busca por callId sin traer toda la sesion.
CREATE INDEX IF NOT EXISTS idx_messages_call ON messages(session_id, tool_call_id);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  name TEXT,
  transport TEXT,
  command TEXT,
  url TEXT,
  enabled INTEGER,
  scope TEXT,
  cwd TEXT,
  config TEXT
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  label TEXT,
  base_url TEXT,
  api_key TEXT,
  models TEXT,
  visible_models TEXT,
  requires_key INTEGER,
  custom INTEGER,
  enabled INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  name TEXT,
  type TEXT,
  spec TEXT,
  payload TEXT,
  cwd TEXT,
  enabled INTEGER,
  last_run INTEGER,
  last_status TEXT,
  next_run INTEGER,
  created_at INTEGER,
  updated_at INTEGER
);
`;

/** Open (creating if needed) a SQLite database with the harness schema. */
export function openDatabase(file) {
  if (file && file !== ':memory:') {
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file ?? ':memory:');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

function migrate(db) {
  const messages = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  if (!messages.includes('mode')) db.exec('ALTER TABLE messages ADD COLUMN mode TEXT');
  if (!messages.includes('agent_id')) db.exec('ALTER TABLE messages ADD COLUMN agent_id TEXT');
  // De donde vino el mensaje: `console` | `telegram` | `cli` | `scheduler`.
  // Queda NULL en el historial viejo: adivinarlo por los vinculos `telegram:*`
  // seria mentir, porque el chat cambia de sesion y el pasado quedaria mal
  // atribuido. La UI no muestra origen cuando es NULL.
  if (!messages.includes('channel')) db.exec('ALTER TABLE messages ADD COLUMN channel TEXT');

  const providers = db.prepare('PRAGMA table_info(providers)').all().map((c) => c.name);
  if (!providers.includes('visible_models')) db.exec('ALTER TABLE providers ADD COLUMN visible_models TEXT');

  // Alcance de los servidores MCP: `global` (vale para todos los proyectos) o
  // `project` (solo para la carpeta con la que se instalo).
  const mcp = db.prepare('PRAGMA table_info(mcp_servers)').all().map((c) => c.name);
  if (!mcp.includes('scope')) db.exec("ALTER TABLE mcp_servers ADD COLUMN scope TEXT DEFAULT 'global'");
  if (!mcp.includes('cwd')) db.exec('ALTER TABLE mcp_servers ADD COLUMN cwd TEXT');
}

const now = () => Date.now();
const json = (value) => (value === undefined || value === null ? null : JSON.stringify(value));

// Un `read` de un archivo grande o un `bash` verboso dejaban el volcado entero
// en la base para siempre: era lo que mas engordaba el historial y lo que mas
// pesaba al reabrir la sesion. Se guardan los primeros 32k y el resto queda
// marcado, para que el modelo (y la consola) sepan que hay un corte.
export const MAX_TOOL_CONTENT_CHARS = 32 * 1024;

export function capToolContent(content) {
  if (typeof content === 'string') {
    if (content.length <= MAX_TOOL_CONTENT_CHARS) return content;
    return `${content.slice(0, MAX_TOOL_CONTENT_CHARS)}\n\n… [resultado recortado al guardar: ${content.length} caracteres, se conservaron los primeros ${MAX_TOOL_CONTENT_CHARS}]`;
  }
  if (Array.isArray(content)) {
    return content.map((part) =>
      typeof part?.text === 'string' ? { ...part, text: capToolContent(part.text) } : part
    );
  }
  return content;
}

const parseJson = (value) => {
  if (value === null || value === undefined) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

/** Fila de `messages` (sin columnas internas como el rowid del cursor). */
function toMessage(row) {
  const message = {
    id: row.id,
    role: row.role,
    content: parseJson(row.content),
  };
  if (row.tool_calls) message.tool_calls = parseJson(row.tool_calls);
  if (row.tool_call_id) message.tool_call_id = row.tool_call_id;
  if (row.name) message.name = row.name;
  if (row.mode) message.mode = row.mode;
  if (row.agent_id) message.agent_id = row.agent_id;
  if (row.channel) message.channel = row.channel;
  return message;
}

/** Thin data-access layer over the SQLite database. */
export class Store {
  constructor(file) {
    this.db = openDatabase(file);
  }

  close() {
    this.db.close();
  }

  // --- Sessions -----------------------------------------------------------

  createSession({ title = 'Nueva sesión', provider, model, cwd, meta } = {}) {
    const id = randomUUID();
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO sessions (id, title, provider, model, cwd, created_at, updated_at, meta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, title, provider ?? null, model ?? null, cwd ?? null, ts, ts, json(meta));
    return id;
  }

  touchSession(id, { provider, model, title, meta } = {}) {
    const session = this.getSession(id);
    if (!session) return;
    const mergedMeta = meta === undefined ? session.meta : { ...(session.meta ?? {}), ...meta };
    this.db
      .prepare(`UPDATE sessions SET updated_at = ?, provider = ?, model = ?, title = ?, meta = ? WHERE id = ?`)
      .run(
        now(),
        provider ?? session.provider,
        model ?? session.model,
        title ?? session.title,
        json(mergedMeta),
        id
      );
  }

  clearMessages(sessionId) {
    this.db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(sessionId);
  }

  /** Borra desde `messageId` (incluido) hasta el final. Devuelve cuantos borro. */
  deleteMessagesFrom(sessionId, messageId) {
    const row = this.db
      .prepare(`SELECT rowid FROM messages WHERE id = ? AND session_id = ?`)
      .get(messageId, sessionId);
    if (!row) return 0;
    const info = this.db.prepare(`DELETE FROM messages WHERE session_id = ? AND rowid >= ?`).run(sessionId, row.rowid);
    return info.changes;
  }

  sessionTokens(sessionId) {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(tokens_in), 0) AS input_tokens, COALESCE(SUM(tokens_out), 0) AS output_tokens
         FROM messages WHERE session_id = ?`
      )
      .get(sessionId);
    return { in: row.input_tokens, out: row.output_tokens };
  }

  getSession(id) {
    const row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id);
    if (!row) return null;
    return { ...row, meta: parseJson(row.meta) };
  }

  listSessions(limit = 20) {
    return this.db
      .prepare(`SELECT * FROM sessions ORDER BY updated_at DESC LIMIT ?`)
      .all(limit)
      .map((row) => ({ ...row, meta: parseJson(row.meta) }));
  }

  latestSession() {
    return this.listSessions(1)[0] ?? null;
  }

  searchSessions(query, limit = 20) {
    const like = likePattern(query);
    return this.db
      .prepare(`SELECT * FROM sessions WHERE title LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?`)
      .all(like, limit)
      .map((row) => ({ ...row, meta: parseJson(row.meta) }));
  }

  searchMessages(query, limit = 30) {
    const like = likePattern(query);
    return this.db
      .prepare(
        `SELECT m.id, m.session_id, m.role, m.content, m.created_at, s.title, s.cwd
         FROM messages m JOIN sessions s ON s.id = m.session_id
         WHERE m.content LIKE ? ESCAPE '\\'
         ORDER BY m.created_at DESC LIMIT ?`
      )
      .all(like, limit)
      .map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        role: row.role,
        content: parseJson(row.content),
        title: row.title,
        cwd: row.cwd,
      }));
  }

  deleteSession(id) {
    // Tambien los eventos del run y los subagentes: sin esto quedaban huerfanos
    // y la base no bajaba nunca de tamano (el historial se borraba y la basura
    // quedaba).
    this.db.prepare(`DELETE FROM session_events WHERE session_id = ?`).run(id);
    this.db.prepare(`DELETE FROM agents WHERE session_id = ?`).run(id);
    this.db.prepare(`DELETE FROM messages WHERE session_id = ?`).run(id);
    this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
  }

  /**
   * Borra las sesiones sin actividad desde hace `days` dias, con todo lo suyo
   * (mensajes, eventos del run y subagentes). `dryRun` cuenta sin borrar: borrar
   * historial no se deshace, asi que el default es mirar.
   *
   * No toca los archivos del proyecto, ni los ajustes, ni la configuracion.
   */
  deleteSessionsOlderThan(days, { dryRun = true } = {}) {
    const span = Math.max(Number(days) || 0, 1);
    const cutoff = Date.now() - span * 24 * 60 * 60 * 1000;
    const ids = this.db
      .prepare(`SELECT id FROM sessions WHERE COALESCE(updated_at, created_at, 0) < ?`)
      .all(cutoff)
      .map((row) => row.id);
    const cuenta = { sessions: ids.length, messages: 0, events: 0, agents: 0, cutoff };
    if (!ids.length) return { ...cuenta, deleted: false };

    const uno = (sql) => this.db.prepare(sql);
    for (const id of ids) {
      cuenta.messages += uno(`SELECT COUNT(*) n FROM messages WHERE session_id = ?`).get(id).n;
      cuenta.events += uno(`SELECT COUNT(*) n FROM session_events WHERE session_id = ?`).get(id).n;
      cuenta.agents += uno(`SELECT COUNT(*) n FROM agents WHERE session_id = ?`).get(id).n;
    }
    if (dryRun) return { ...cuenta, deleted: false };

    this.db.exec('BEGIN');
    try {
      for (const id of ids) this.deleteSession(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { ...cuenta, deleted: true };
  }

  /** Tamano y ocupacion reales de la base (para `tamnora db`). */
  stats() {
    const page = this.db.prepare('PRAGMA page_count').get()?.page_count ?? 0;
    const free = this.db.prepare('PRAGMA freelist_count').get()?.freelist_count ?? 0;
    const size = this.db.prepare('PRAGMA page_size').get()?.page_size ?? 0;
    const count = (table) => {
      try {
        return this.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
      } catch {
        return 0;
      }
    };
    return {
      bytes: page * size,
      pages: page,
      freePages: free,
      freeBytes: free * size,
      sessions: count('sessions'),
      messages: count('messages'),
      events: count('session_events'),
      agents: count('agents'),
    };
  }

  /** Compacta el archivo. Solo recupera lo que quedo libre (ver `stats`). */
  vacuum() {
    this.db.exec('VACUUM');
  }

  /** Borra todas las sesiones (y sus mensajes) de una carpeta. No toca archivos. */
  deleteSessionsByCwd(cwd) {
    const value = cwd === undefined || cwd === '' ? null : cwd;
    const messages = this.db
      .prepare(`DELETE FROM messages WHERE session_id IN (SELECT id FROM sessions WHERE cwd IS ?)`)
      .run(value);
    const sessions = this.db.prepare(`DELETE FROM sessions WHERE cwd IS ?`).run(value);
    return { sessions: sessions.changes, messages: messages.changes };
  }

  /** Carpetas de trabajo con cantidad de sesiones (los "proyectos" del sidebar). */
  listProjects() {
    return this.db
      .prepare(
        `SELECT cwd, COUNT(*) AS sessions, MAX(updated_at) AS updated_at
         FROM sessions GROUP BY cwd ORDER BY updated_at DESC`
      )
      .all()
      .map((row) => ({ cwd: row.cwd, sessions: row.sessions, updatedAt: row.updated_at }));
  }

  /**
   * Agregados de la casa para la vista Resumen de la consola.
   *
   * Un "turno" es un mensaje del usuario: las filas `assistant` cuentan una por
   * ronda y por tool, asi que no sirven como medida de actividad. La serie de
   * dias viene completa (con ceros) para que el grafico no saltee fechas.
   */
  summaryStats({ days = 14 } = {}) {
    const span = Math.min(Math.max(Number(days) || 14, 1), 90);
    const sessions = this.db
      .prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT cwd) AS projects FROM sessions`)
      .get();
    const turns = this.db.prepare(`SELECT COUNT(*) AS total FROM messages WHERE role = 'user'`).get();
    const tokens = this.db
      .prepare(
        `SELECT COALESCE(SUM(tokens_in), 0) AS input_tokens, COALESCE(SUM(tokens_out), 0) AS output_tokens
         FROM messages`
      )
      .get();
    const perDay = new Map(
      this.db
        .prepare(
          `SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS turns
           FROM messages WHERE role = 'user' AND created_at >= ?
           GROUP BY day`
        )
        .all(startOfLocalDay(span - 1).getTime())
        .map((row) => [row.day, row.turns])
    );
    // Consumo por dia: cada ronda reenvia el contexto, asi que `tokens_in` es lo
    // facturable, no el tamano del contenido.
    const tokensPerDay = new Map(
      this.db
        .prepare(
          `SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day,
                  COALESCE(SUM(tokens_in), 0) AS input_tokens,
                  COALESCE(SUM(tokens_out), 0) AS output_tokens
           FROM messages WHERE created_at >= ? GROUP BY day`
        )
        .all(startOfLocalDay(span - 1).getTime())
        .map((row) => [row.day, row])
    );
    const series = [];
    const tokenSeries = [];
    for (let daysAgo = span - 1; daysAgo >= 0; daysAgo -= 1) {
      const key = localDayKey(startOfLocalDay(daysAgo));
      series.push({ date: key, turns: perDay.get(key) ?? 0 });
      const day = tokensPerDay.get(key);
      tokenSeries.push({ date: key, in: day?.input_tokens ?? 0, out: day?.output_tokens ?? 0 });
    }
    const turnsByCwd = new Map(
      this.db
        .prepare(
          `SELECT s.cwd AS cwd, COUNT(*) AS turns
           FROM messages m JOIN sessions s ON s.id = m.session_id
           WHERE m.role = 'user' GROUP BY s.cwd`
        )
        .all()
        .map((row) => [row.cwd ?? '', row.turns])
    );
    const projects = this.listProjects().map((project) => ({
      cwd: project.cwd,
      sessions: project.sessions,
      updatedAt: project.updatedAt,
      turns: turnsByCwd.get(project.cwd ?? '') ?? 0,
    }));
    const topTools = this.db
      .prepare(
        `SELECT name, COUNT(*) AS count
         FROM messages WHERE role = 'tool' AND name IS NOT NULL AND name <> ''
         GROUP BY name ORDER BY count DESC, name ASC LIMIT ?`
      )
      .all(6)
      .map((row) => ({ name: row.name, count: row.count }));
    return {
      sessions: { total: sessions.total, projects: sessions.projects },
      turns: { total: turns.total, today: series[span - 1]?.turns ?? 0, days: series },
      tokens: { in: tokens.input_tokens, out: tokens.output_tokens, days: tokenSeries },
      topTools,
      projects,
    };
  }

  // --- Messages -----------------------------------------------------------

  addMessage(sessionId, message) {
    const id = randomUUID();
    // Solo los resultados de tools se recortan: el texto del usuario y del
    // modelo es lo que la persona escribio y tiene que volver tal cual.
    const content = message.role === 'tool' ? capToolContent(message.content) : message.content;
    this.db
      .prepare(
        `INSERT INTO messages (id, session_id, role, content, tool_calls, tool_call_id, name, mode, agent_id, tokens_in, tokens_out, channel, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        sessionId,
        message.role,
        json(content),
        json(message.tool_calls),
        message.tool_call_id ?? null,
        message.name ?? null,
        message.mode ?? null,
        message.agent_id ?? null,
        message.tokens_in ?? null,
        message.tokens_out ?? null,
        message.channel ?? null,
        now()
      );
    return id;
  }

  addMessages(sessionId, messages) {
    for (const message of messages) this.addMessage(sessionId, message);
  }

  getMessages(sessionId) {
    return this.db
      .prepare(`SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC`)
      .all(sessionId)
      .map(toMessage);
  }

  /**
   * Ultimos `limit` mensajes, del mas viejo al mas nuevo, con `hasMore` y el
   * cursor para pedir los anteriores. Ordena por `rowid` y no por `created_at`
   * porque un lote inserta varios mensajes con el mismo `now()`: con
   * `created_at` se saltearian o se repetirian los empatados en el borde.
   */
  getMessagesPage(sessionId, { limit = 80, before = null } = {}) {
    const size = Math.min(Math.max(Number(limit) || 80, 1), 500);
    const cursor = Number.isFinite(Number(before)) && before !== null ? Number(before) : null;
    const rows = this.db
      .prepare(
        `SELECT rowid AS _cursor, * FROM messages
         WHERE session_id = ? AND (? IS NULL OR rowid < ?)
         ORDER BY rowid DESC
         LIMIT ?`
      )
      .all(sessionId, cursor, cursor, size + 1);
    const hasMore = rows.length > size;
    const page = rows.slice(0, size).reverse();
    return {
      messages: page.map(toMessage),
      hasMore,
      oldestCursor: page.length ? page[0]._cursor : null,
    };
  }

  /** Un mensaje de tool por su `tool_call_id` (para el detalle bajo demanda). */
  getToolMessage(sessionId, callId) {
    const row = this.db
      .prepare(`SELECT * FROM messages WHERE session_id = ? AND tool_call_id = ? LIMIT 1`)
      .get(sessionId, callId);
    return row ? toMessage(row) : null;
  }

  // --- Agents (subagentes) ------------------------------------------------

  createAgent({ sessionId, parentAgentId = null, kind = 'task', title, model } = {}) {
    const id = randomUUID();
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO agents (id, session_id, parent_agent_id, kind, title, status, model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, sessionId, parentAgentId, kind, title ?? null, 'running', model ?? null, ts, ts);
    return id;
  }

  finishAgent(id, { status = 'done', summary } = {}) {
    this.db
      .prepare(`UPDATE agents SET status = ?, summary = ?, updated_at = ? WHERE id = ?`)
      .run(status, summary ?? null, now(), id);
  }

  getAgent(id) {
    const row = this.db.prepare(`SELECT * FROM agents WHERE id = ?`).get(id);
    return row ? toAgent(row) : null;
  }

  listAgents(sessionId) {
    return this.db
      .prepare(`SELECT * FROM agents WHERE session_id = ? ORDER BY created_at ASC`)
      .all(sessionId)
      .map(toAgent);
  }

  // --- Session events (run log for reconnection) --------------------------

  addSessionEvent(sessionId, { agentId = null, type, data } = {}) {
    const info = this.db
      .prepare(`INSERT INTO session_events (session_id, agent_id, type, data, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(sessionId, agentId, type, json(data), now());
    return Number(info.lastInsertRowid);
  }

  updateSessionEvent(id, data) {
    this.db.prepare(`UPDATE session_events SET data = ? WHERE id = ?`).run(json(data), id);
  }

  getSessionEvents(sessionId, { from = 0, limit = 5000 } = {}) {
    return this.db
      .prepare(`SELECT * FROM session_events WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT ?`)
      .all(sessionId, from, limit)
      .map((row) => ({ id: row.id, agentId: row.agent_id, type: row.type, data: parseJson(row.data), createdAt: row.created_at }));
  }

  lastSessionEventId(sessionId) {
    const row = this.db
      .prepare(`SELECT COALESCE(MAX(id), 0) AS id FROM session_events WHERE session_id = ?`)
      .get(sessionId);
    return row?.id ?? 0;
  }

  clearSessionEvents(sessionId) {
    this.db.prepare(`DELETE FROM session_events WHERE session_id = ?`).run(sessionId);
  }

  // --- MCP servers --------------------------------------------------------

  listMcpServers() {
    return this.db
      .prepare(`SELECT * FROM mcp_servers ORDER BY name ASC`)
      .all()
      .map((row) => ({ ...row, enabled: Boolean(row.enabled), config: parseJson(row.config) }));
  }

  saveMcpServer(server) {
    this.db
      .prepare(
        `INSERT INTO mcp_servers (id, name, transport, command, url, enabled, scope, cwd, config)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, transport = excluded.transport, command = excluded.command,
           url = excluded.url, enabled = excluded.enabled, scope = excluded.scope,
           cwd = excluded.cwd, config = excluded.config`
      )
      .run(
        server.id,
        server.name ?? server.id,
        server.transport ?? 'http',
        server.command ?? null,
        server.url ?? null,
        server.enabled === false ? 0 : 1,
        server.scope === 'project' ? 'project' : 'global',
        server.cwd ?? null,
        json(server.config)
      );
  }

  deleteMcpServer(id) {
    this.db.prepare(`DELETE FROM mcp_servers WHERE id = ?`).run(id);
  }

  // --- Providers ----------------------------------------------------------

  listProviders() {
    return this.db
      .prepare(`SELECT * FROM providers ORDER BY id ASC`)
      .all()
      .map(toProvider);
  }

  getProvider(id) {
    const row = this.db.prepare(`SELECT * FROM providers WHERE id = ?`).get(id);
    return row ? toProvider(row) : null;
  }

  saveProvider(provider) {
    this.db
      .prepare(
        `INSERT INTO providers (id, label, base_url, api_key, models, visible_models, requires_key, custom, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label, base_url = excluded.base_url, api_key = excluded.api_key,
           models = excluded.models, visible_models = excluded.visible_models, requires_key = excluded.requires_key,
           custom = excluded.custom, enabled = excluded.enabled, updated_at = excluded.updated_at`
      )
      .run(
        provider.id,
        provider.label ?? provider.id,
        provider.baseUrl ?? null,
        provider.apiKey ?? null,
        json(provider.models ?? []),
        json(provider.visibleModels ?? []),
        provider.requiresKey === undefined ? null : provider.requiresKey ? 1 : 0,
        provider.custom ? 1 : 0,
        provider.enabled === false ? 0 : 1,
        now()
      );
    return this.getProvider(provider.id);
  }

  deleteProvider(id) {
    this.db.prepare(`DELETE FROM providers WHERE id = ?`).run(id);
  }

  // --- Schedules (tareas programadas) ------------------------------------

  listSchedules() {
    return this.db
      .prepare(`SELECT * FROM schedules ORDER BY created_at ASC`)
      .all()
      .map(toSchedule);
  }

  getSchedule(id) {
    const row = this.db.prepare(`SELECT * FROM schedules WHERE id = ?`).get(id);
    return row ? toSchedule(row) : null;
  }

  saveSchedule(schedule) {
    const ts = now();
    const existing = this.getSchedule(schedule.id);
    this.db
      .prepare(
        `INSERT INTO schedules (id, name, type, spec, payload, cwd, enabled, last_run, last_status, next_run, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, type = excluded.type, spec = excluded.spec, payload = excluded.payload,
           cwd = excluded.cwd, enabled = excluded.enabled, next_run = excluded.next_run, updated_at = excluded.updated_at`
      )
      .run(
        schedule.id,
        schedule.name ?? schedule.id,
        schedule.type ?? 'agent',
        schedule.spec ?? '',
        json(schedule.payload ?? {}),
        schedule.cwd ?? null,
        schedule.enabled === false ? 0 : 1,
        schedule.lastRun ?? existing?.lastRun ?? null,
        schedule.lastStatus ?? existing?.lastStatus ?? null,
        schedule.nextRun ?? null,
        existing?.createdAt ?? ts,
        ts
      );
    return this.getSchedule(schedule.id);
  }

  deleteSchedule(id) {
    this.db.prepare(`DELETE FROM schedules WHERE id = ?`).run(id);
  }

  setScheduleEnabled(id, enabled) {
    this.db.prepare(`UPDATE schedules SET enabled = ?, updated_at = ? WHERE id = ?`).run(enabled ? 1 : 0, now(), id);
  }

  markScheduleRun(id, { status, nextRun } = {}) {
    this.db
      .prepare(`UPDATE schedules SET last_run = ?, last_status = ?, next_run = ?, updated_at = ? WHERE id = ?`)
      .run(now(), status ?? null, nextRun ?? null, now(), id);
  }

  /** Tareas habilitadas cuyo `next_run` ya venció. */
  dueSchedules(at = Date.now()) {
    return this.db
      .prepare(`SELECT * FROM schedules WHERE enabled = 1 AND next_run IS NOT NULL AND next_run <= ? ORDER BY next_run ASC`)
      .all(at)
      .map(toSchedule);
  }

  // --- Settings (key/value) ----------------------------------------------
  getSetting(key, fallback = null) {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
    return row ? parseJson(row.value) : fallback;
  }

  setSetting(key, value) {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(key, json(value));
    return value;
  }

  /**
   * Borra la clave. Hace falta para los vinculos de Telegram: guardar `null`
   * dejaba la fila viva y los vinculos a sesiones borradas se acumulaban.
   */
  deleteSetting(key) {
    this.db.prepare(`DELETE FROM settings WHERE key = ?`).run(key);
  }

  allSettings() {
    const out = {};
    for (const row of this.db.prepare(`SELECT key, value FROM settings`).all()) {
      out[row.key] = parseJson(row.value);
    }
    return out;
  }
}

function toAgent(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    parentAgentId: row.parent_agent_id ?? null,
    kind: row.kind ?? 'task',
    title: row.title ?? '',
    status: row.status ?? 'running',
    model: row.model ?? null,
    summary: row.summary ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSchedule(row) {
  return {
    id: row.id,
    name: row.name ?? row.id,
    type: row.type ?? 'agent',
    spec: row.spec ?? '',
    payload: parseJson(row.payload) ?? {},
    cwd: row.cwd ?? null,
    enabled: row.enabled === 0 ? false : true,
    lastRun: row.last_run ?? null,
    lastStatus: row.last_status ?? null,
    nextRun: row.next_run ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toProvider(row) {
  return {
    id: row.id,
    label: row.label ?? row.id,
    baseUrl: row.base_url ?? '',
    apiKey: row.api_key ?? '',
    models: parseJson(row.models) ?? [],
    visibleModels: parseJson(row.visible_models) ?? [],
    requiresKey: row.requires_key === null ? undefined : Boolean(row.requires_key),
    custom: Boolean(row.custom),
    enabled: row.enabled === 0 ? false : true,
    updatedAt: row.updated_at ?? null,
  };
}
