import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registryServerToConfig, normalizeMcpConfig } from '../src/mcp/registry.js';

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
