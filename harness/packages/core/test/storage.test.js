import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, MAX_TOOL_CONTENT_CHARS } from '../src/storage/sqlite.js';

test('Store persists sessions and messages', () => {
  const store = new Store(':memory:');

  const sessionId = store.createSession({ title: 'test', provider: 'openrouter', model: 'm' });
  assert.ok(store.getSession(sessionId));

  store.addMessages(sessionId, [
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: 'qué tal' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', function: { name: 'x', arguments: '{}' } }],
    },
    { role: 'tool', tool_call_id: 'c1', name: 'x', content: 'ok' },
  ]);

  const messages = store.getMessages(sessionId);
  assert.equal(messages.length, 4);
  assert.equal(messages[0].content, 'hola');
  assert.equal(messages[2].tool_calls[0].function.name, 'x');
  assert.equal(messages[3].tool_call_id, 'c1');

  assert.equal(store.latestSession().id, sessionId);

  store.close();
});

test('Store upserts MCP servers', () => {
  const store = new Store(':memory:');
  store.saveMcpServer({ id: 'srv', name: 'Srv', url: 'http://localhost/mcp', enabled: true });
  store.saveMcpServer({ id: 'srv', name: 'Srv2', url: 'http://localhost/mcp', enabled: false });
  const servers = store.listMcpServers();
  assert.equal(servers.length, 1);
  assert.equal(servers[0].name, 'Srv2');
  assert.equal(servers[0].enabled, false);
  store.deleteMcpServer('srv');
  assert.equal(store.listMcpServers().length, 0);
  store.close();
});

test('getMessagesPage devuelve la ultima pagina y el cursor para las anteriores', () => {
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 'larga', provider: 'p', model: 'm' });
  for (let i = 0; i < 30; i++) {
    store.addMessage(sessionId, { role: i % 2 ? 'assistant' : 'user', content: `m${i}` });
  }

  const ultima = store.getMessagesPage(sessionId, { limit: 10 });
  assert.equal(ultima.messages.length, 10);
  assert.equal(ultima.hasMore, true);
  // Las ultimas, y en orden cronologico.
  assert.equal(ultima.messages[0].content, 'm20');
  assert.equal(ultima.messages[9].content, 'm29');

  const anteriores = store.getMessagesPage(sessionId, { limit: 10, before: ultima.oldestCursor });
  assert.equal(anteriores.messages.length, 10);
  assert.equal(anteriores.messages[0].content, 'm10');
  assert.equal(anteriores.hasMore, true);

  const primeras = store.getMessagesPage(sessionId, { limit: 10, before: anteriores.oldestCursor });
  assert.equal(primeras.messages.length, 10);
  assert.equal(primeras.messages[0].content, 'm0');
  assert.equal(primeras.hasMore, false, 'ya no quedan mas viejos');

  store.close();
});

test('getMessagesPage no se saltea mensajes con el mismo created_at', () => {
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 'lote', provider: 'p', model: 'm' });
  // Un turno inserta varios mensajes con el mismo `now()`: el borde de la
  // pagina no puede perder ni repetir los empatados.
  store.addMessages(
    sessionId,
    Array.from({ length: 6 }, (_, i) => ({ role: 'tool', tool_call_id: `c${i}`, name: 'x', content: `t${i}` }))
  );

  const vistos = [];
  let cursor = null;
  for (let vuelta = 0; vuelta < 10; vuelta++) {
    const page = store.getMessagesPage(sessionId, { limit: 2, before: cursor });
    vistos.unshift(...page.messages.map((m) => m.content));
    if (!page.hasMore) break;
    cursor = page.oldestCursor;
  }
  assert.deepEqual(vistos, ['t0', 't1', 't2', 't3', 't4', 't5']);

  store.close();
});

test('getToolMessage encuentra el resultado por callId', () => {
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 'tools', provider: 'p', model: 'm' });
  store.addMessage(sessionId, {
    role: 'assistant',
    content: null,
    tool_calls: [{ id: 'c1', function: { name: 'read', arguments: '{}' } }],
  });
  store.addMessage(sessionId, { role: 'tool', tool_call_id: 'c1', name: 'read', content: 'contenido' });

  assert.equal(store.getToolMessage(sessionId, 'c1').content, 'contenido');
  assert.equal(store.getToolMessage(sessionId, 'no-existe'), null);
  // No se cruza entre sesiones.
  const otra = store.createSession({ title: 'otra', provider: 'p', model: 'm' });
  assert.equal(store.getToolMessage(otra, 'c1'), null);

  store.close();
});

test('los resultados de tool se recortan al guardar y el resto no', () => {
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 'cap', provider: 'p', model: 'm' });

  const enorme = 'x'.repeat(MAX_TOOL_CONTENT_CHARS + 5000);
  store.addMessage(sessionId, { role: 'tool', tool_call_id: 'c1', name: 'bash', content: enorme });

  const [guardado] = store.getMessages(sessionId);
  assert.ok(guardado.content.length < enorme.length, 'el tool result se recorto');
  assert.match(guardado.content, /resultado recortado al guardar/);
  assert.match(guardado.content, new RegExp(String(enorme.length)));

  // El texto del usuario y del modelo viaja intacto aunque sea largo.
  store.addMessage(sessionId, { role: 'user', content: enorme });
  store.addMessage(sessionId, { role: 'assistant', content: enorme });
  const todos = store.getMessages(sessionId);
  assert.equal(todos[1].content, enorme);
  assert.equal(todos[2].content, enorme);

  store.close();
});

test('el canal de origen se guarda y se lee; sin el queda undefined', () => {
  const store = new Store(':memory:');
  const sessionId = store.createSession({ title: 'origen', provider: 'p', model: 'm' });
  store.addMessage(sessionId, { role: 'user', content: 'desde telegram', channel: 'telegram' });
  store.addMessage(sessionId, { role: 'user', content: 'viejo, sin canal' });
  const [conCanal, sinCanal] = store.getMessages(sessionId);
  assert.equal(conCanal.channel, 'telegram');
  assert.equal('channel' in sinCanal, false, 'sin canal no se inventa uno');
  // La paginacion tambien lo trae.
  const page = store.getMessagesPage(sessionId, { limit: 10 });
  assert.equal(page.messages[0].channel, 'telegram');
  store.close();
});
