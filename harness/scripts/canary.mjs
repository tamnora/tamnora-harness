#!/usr/bin/env node
// Canary de los servicios no oficiales (TTS de Edge, STT de Google): los prueba
// contra la red real, que es lo que la suite normal no hace. Corre con
// `pnpm canary` y lo agenda el workflow de GitHub (canary.yml).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const test = path.join(root, 'harness', 'packages', 'core', 'test', 'servicios-vivos.test.js');

console.log('Canary de servicios vivos (red real): TTS de Edge + STT de Google\n');
const hijo = spawn(
  process.execPath,
  ['--disable-warning=ExperimentalWarning', '--test', test],
  { stdio: 'inherit', env: { ...process.env, TAMNORA_LIVE: '1' } },
);
hijo.on('exit', (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
  if (process.exitCode) {
    console.error('\nEl canary fallo: un servicio externo cambio o esta caido.');
    console.error('Si es el TTS, revisa EDGE_VERSION/TRUSTED_CLIENT_TOKEN en core/src/tts/edge.js.');
  }
});
