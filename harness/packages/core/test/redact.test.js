import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REDACTED,
  isSecretName,
  isSensitiveEnvName,
  maskEnv,
  maskSecret,
  redactDeep,
  redactSecrets,
  scrubEnv,
  secretValues,
} from '../src/redact.js';

test('isSecretName detecta nombres sensibles', () => {
  assert.equal(isSecretName('NPM_TOKEN'), true);
  assert.equal(isSecretName('MYSQL_PASSWORD'), true);
  assert.equal(isSecretName('OPENAI_API_KEY'), true);
  assert.equal(isSecretName('PATH'), false);
  assert.equal(isSecretName('USERNAME'), false);
});

test('secretValues toma valores de nombres sensibles (>= 8 chars)', () => {
  const values = secretValues({ NPM_TOKEN: 'npm_abcdefgh', PATH: '/usr/bin', SHORT: 'x' });
  assert.deepEqual(values, ['npm_abcdefgh']);
});

test('redactSecrets tapa valores de env y patrones conocidos', () => {
  const env = { NPM_TOKEN: 'npm_secretvalue123456' };
  assert.equal(redactSecrets('token= npm_secretvalue123456', { env }), `token= ${REDACTED}`);
  assert.equal(redactSecrets('ghp_abcdefghijklmnopqrst'), REDACTED);
  assert.equal(redactSecrets('hola mundo'), 'hola mundo');
});

test('redactDeep tapa claves sensibles dentro de objetos', () => {
  const result = redactDeep({ user: 'ana', password: 'hunter2', nested: { apiKey: 'abc123' } });
  assert.deepEqual(result, { user: 'ana', password: REDACTED, nested: { apiKey: REDACTED } });
});

test('maskSecret y maskEnv enmascaran sin exponer el valor', () => {
  assert.equal(maskSecret('supersecret'), '••••cret');
  assert.equal(maskSecret('env:NPM_TOKEN'), 'env:NPM_TOKEN');
  assert.deepEqual(maskEnv({ MYSQL_HOST: 'db.local', MYSQL_PASSWORD: 'supersecret' }), {
    MYSQL_HOST: 'db.local',
    MYSQL_PASSWORD: '••••cret',
  });
});

test('scrubEnv quita credenciales pero conserva vars legitimas', () => {
  const env = {
    PATH: '/usr/bin',
    HOME: '/home/ana',
    OPENROUTER_API_KEY: 'sk-xxx',
    GITHUB_TOKEN: 'ghp_yyy',
    MYSQL_PASSWORD: 'zzz',
    SSH_AUTH_SOCK: '/tmp/agent.sock',
  };
  const clean = scrubEnv(env);
  assert.equal(clean.PATH, '/usr/bin');
  assert.equal(clean.HOME, '/home/ana');
  assert.equal(clean.SSH_AUTH_SOCK, '/tmp/agent.sock');
  assert.equal(clean.OPENROUTER_API_KEY, undefined);
  assert.equal(clean.GITHUB_TOKEN, undefined);
  assert.equal(clean.MYSQL_PASSWORD, undefined);
  assert.equal(isSensitiveEnvName('SSH_AUTH_SOCK'), false);
  assert.equal(isSensitiveEnvName('OPENAI_API_KEY'), true);
});
