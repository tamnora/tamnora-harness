import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registryServerToConfig, registryServerToCandidate, normalizeMcpConfig } from '../src/mcp/registry.js';
import { MCP_CATALOG, mcpCatalogEntry } from '../src/mcp/catalog.js';

test('registryServerToConfig maps a remote server to http', () => {
  const cfg = registryServerToConfig({
    name: 'ac.inference.sh/mcp',
    title: 'inference.sh',
    remotes: [{ type: 'streamable-http', url: 'https://sh.inference.ac' }],
  });
  assert.equal(cfg.type, 'http');
  assert.equal(cfg.url, 'https://sh.inference.ac');
  assert.equal(cfg.id, 'mcp');
});

test('registryServerToConfig maps an npm package to stdio and lists required env', () => {
  const cfg = registryServerToConfig({
    name: 'com.pulsemcp/remote-filesystem',
    title: 'Remote Filesystem',
    packages: [
      {
        registryType: 'npm',
        identifier: 'remote-filesystem-mcp-server',
        version: '0.1.2',
        runtimeHint: 'npx',
        runtimeArguments: [{ value: '-y', type: 'positional' }],
        environmentVariables: [{ name: 'GCS_BUCKET', isRequired: true }, { name: 'GCS_PROJECT_ID' }],
      },
    ],
  });
  assert.equal(cfg.type, 'stdio');
  assert.equal(cfg.command, 'npx');
  assert.deepEqual(cfg.args, ['-y', 'remote-filesystem-mcp-server@0.1.2']);
  assert.deepEqual(cfg.requiredEnv, ['GCS_BUCKET']);
  assert.equal(cfg.env.GCS_BUCKET, 'env:GCS_BUCKET');
});

test('registryServerToCandidate arma una vista liviana sin instalar', () => {
  const candidate = registryServerToCandidate({
    name: 'com.pulsemcp/remote-filesystem',
    title: 'Remote Filesystem',
    description: 'Archivos remotos',
    packages: [
      {
        registryType: 'npm',
        identifier: 'remote-filesystem-mcp-server',
        version: '0.1.2',
        runtimeHint: 'npx',
        runtimeArguments: [{ value: '-y', type: 'positional' }],
        environmentVariables: [{ name: 'GCS_BUCKET', isRequired: true }],
      },
    ],
  });
  assert.equal(candidate.id, 'remote-filesystem');
  assert.equal(candidate.name, 'Remote Filesystem');
  assert.equal(candidate.registry, 'com.pulsemcp/remote-filesystem');
  assert.equal(candidate.transport, 'stdio');
  assert.deepEqual(candidate.requiredEnv, ['GCS_BUCKET']);
  assert.deepEqual(candidate.args, ['-y', 'remote-filesystem-mcp-server@0.1.2']);
});

test('el catálogo de MCP trae entradas deshabilitadas y copias', () => {
  assert.ok(MCP_CATALOG.length > 0);
  assert.ok(MCP_CATALOG.every((entry) => entry.enabled === false));
  const entry = mcpCatalogEntry('playwright');
  assert.equal(entry.command, 'npx');
  entry.args.push('mutado');
  assert.ok(!MCP_CATALOG.find((e) => e.id === 'playwright').args.includes('mutado'));
  assert.equal(mcpCatalogEntry('nope'), null);
});

test('normalizeMcpConfig handles mcpServers snippets and plain configs', () => {
  const wrapped = normalizeMcpConfig('{"mcpServers":{"files":{"command":"npx","args":["-y","pkg"]}}}', 'fallback');
  assert.equal(wrapped.id, 'files');
  assert.equal(wrapped.type, 'stdio');
  assert.deepEqual(wrapped.args, ['-y', 'pkg']);

  const http = normalizeMcpConfig({ url: 'https://x/mcp' }, 'web');
  assert.equal(http.type, 'http');
  assert.equal(http.url, 'https://x/mcp');

  assert.throws(() => normalizeMcpConfig('{bad json}', 'x'), /no es valido/);
  assert.throws(() => normalizeMcpConfig({}, 'x'), /command|url/);
});
