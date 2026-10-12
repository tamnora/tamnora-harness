import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTools,
  useLazyMcp,
  buildMcpIndex,
  planMcpTools,
  mcpRouterDefinition,
  MCP_ROUTER_NAME,
  MCP_AUTO_THRESHOLD,
} from '../src/index.js';

function fakeMcp(names) {
  const definitions = names.map((name) => ({
    type: 'function',
    function: { name, description: `hace ${name}`, parameters: { type: 'object', properties: {} } },
  }));
  const tools = names.map((name) => ({ name, server: 'srv', serverName: 'Servidor', description: `hace ${name}` }));
  const handlers = new Map(names.map((name) => [name, async (args) => `ok:${name}:${JSON.stringify(args)}`]));
  return {
    definitions,
    tools,
    handles: (name) => handlers.has(name),
    call: (name, args) => handlers.get(name)(args),
  };
}

test('useLazyMcp decide por modo y umbral', () => {
  assert.equal(useLazyMcp('eager', 100), false);
  assert.equal(useLazyMcp('lazy', 1), true);
  assert.equal(useLazyMcp('lazy', 0), false);
  assert.equal(useLazyMcp('auto', MCP_AUTO_THRESHOLD), false);
  assert.equal(useLazyMcp('auto', MCP_AUTO_THRESHOLD + 1), true);
});

test('buildMcpIndex agrupa por servidor y recorta la descripcion', () => {
  const index = buildMcpIndex([
    { name: 'mcp__a__x', server: 'a', serverName: 'Alpha', description: 'x'.repeat(400) },
    { name: 'mcp__a__y', server: 'a', serverName: 'Alpha', description: 'corta' },
    { name: 'mcp__b__z', server: 'b', serverName: 'Beta', description: '' },
  ]);
  assert.match(index, /## Alpha/);
  assert.match(index, /## Beta/);
  assert.match(index, /- mcp__a__x — x+…/);
  assert.match(index, /- mcp__b__z$/m);
  assert.equal(buildMcpIndex([]), '');
});

test('planMcpTools: eager y auto chico conservan todos los esquemas', () => {
  const mcp = fakeMcp(['mcp__srv__a', 'mcp__srv__b']);
  const eager = planMcpTools(mcp, { mode: 'eager' });
  assert.equal(eager.routed, false);
  assert.equal(eager.definitions.length, 2);
  assert.equal(planMcpTools(mcp, { mode: 'auto' }).routed, false);
  assert.deepEqual(planMcpTools(null, { mode: 'lazy' }), { definitions: [], routed: false });
});

test('planMcpTools: lazy expone las fijadas + el router', () => {
  const names = Array.from({ length: 20 }, (_, i) => `mcp__srv__t${i}`);
  const mcp = fakeMcp(names);
  const plan = planMcpTools(mcp, { mode: 'lazy', pinned: ['mcp__srv__t3', 'srv'] });
  assert.equal(plan.routed, true);
  const exposed = plan.definitions.map((d) => d.function.name);
  // 'srv' fija todas las del servidor
  assert.equal(exposed.filter((n) => n !== MCP_ROUTER_NAME).length, 20);
  assert.ok(exposed.includes(MCP_ROUTER_NAME));

  const one = planMcpTools(mcp, { mode: 'auto', pinned: ['mcp__srv__t5'], threshold: 10 });
  assert.equal(one.routed, true);
  assert.deepEqual(one.definitions.map((d) => d.function.name).sort(), ['mcp__srv__t5', MCP_ROUTER_NAME].sort());
});

test('createTools enruta mcp_call solo cuando esta diferido', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `mcp__srv__t${i}`);
  const mcp = fakeMcp(names);
  const lazy = createTools({ root: '/tmp', mcp, mcpMode: 'lazy', yes: true });
  assert.ok(lazy.definitions.some((d) => d.function.name === MCP_ROUTER_NAME));
  assert.equal(await lazy.execute(MCP_ROUTER_NAME, { tool: 'mcp__srv__t7', args: { q: 1 } }), 'ok:mcp__srv__t7:{"q":1}');
  assert.match(await lazy.execute(MCP_ROUTER_NAME, { tool: 'nope' }), /desconocida/);

  const eager = createTools({ root: '/tmp', mcp, mcpMode: 'eager', yes: true });
  assert.ok(!eager.definitions.some((d) => d.function.name === MCP_ROUTER_NAME));
  assert.equal(await eager.execute('mcp__srv__t7', { q: 1 }), 'ok:mcp__srv__t7:{"q":1}');
});

test('las tools MCP pasan por permisos (default ask)', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `mcp__srv__t${i}`);
  const mcp = fakeMcp(names);

  // Sin onAsk y sin yes: denegado (como cualquier 'ask' en headless).
  const denied = createTools({ root: '/tmp', mcp, mcpMode: 'eager' });
  assert.match(await denied.execute('mcp__srv__t7', { q: 1 }), /denegado/);

  // allow explicito por tool.
  const allowed = createTools({ root: '/tmp', mcp, mcpMode: 'eager', permissions: { mcp__srv__t7: 'allow' } });
  assert.equal(await allowed.execute('mcp__srv__t7', { q: 1 }), 'ok:mcp__srv__t7:{"q":1}');

  // El router consulta con el nombre real de la tool.
  const asked = [];
  const routed = createTools({
    root: '/tmp',
    mcp,
    mcpMode: 'lazy',
    onAsk: async (name, args) => {
      asked.push([name, args]);
      return true;
    },
  });
  assert.equal(await routed.execute(MCP_ROUTER_NAME, { tool: 'mcp__srv__t2', args: { x: 1 } }), 'ok:mcp__srv__t2:{"x":1}');
  assert.deepEqual(asked, [['mcp__srv__t2', { x: 1 }]]);
});

test('mcpRouterDefinition usa el nombre reservado', () => {
  assert.equal(mcpRouterDefinition().function.name, MCP_ROUTER_NAME);
});
