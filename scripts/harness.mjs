#!/usr/bin/env node
// Headless agent harness entry point.
//
// Usage:
//   node scripts/harness.mjs tarea.json
//   pnpm harness tarea.json
//
// The task JSON can reference secrets with "env:VAR":
//   { "provider": "openai-compatible", "baseUrl": "https://api.groq.com/openai/v1",
//     "apiKey": "env:GROQ_API_KEY", "model": "llama-3.3-70b-versatile",
//     "input": "¿Cuánto es 2+2? Usa la calculadora.", "tools": true }

import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { runTask } from '../src/lib/harness.js';

async function main() {
  const [file] = process.argv.slice(2);
  if (!file) {
    console.error('Uso: node scripts/harness.mjs <tarea.json>');
    process.exit(1);
  }

  const task = JSON.parse(await readFile(file, 'utf8'));
  const startedAt = Date.now();

  const result = await runTask(task, {
    env: process.env,
    onEvent: (ev) => {
      if (ev.type === 'tool_call') {
        console.error(`[tool] ${ev.name} ${JSON.stringify(ev.args)}`);
      } else if (ev.type === 'tool_result') {
        console.error(`[tool] → ${String(ev.result).slice(0, 200)}`);
      }
    },
  });

  const toolCalls = result.messages
    .filter((m) => m.role === 'assistant' && Array.isArray(m.tool_calls))
    .flatMap((m) => m.tool_calls.map((c) => ({ name: c.function?.name, arguments: c.function?.arguments })));

  const report = {
    output: result.content,
    stopReason: result.stopReason,
    rounds: result.rounds,
    provider: result.provider,
    model: result.model,
    toolCalls,
    durationMs: Date.now() - startedAt,
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((err) => {
  console.error(err?.stack ?? String(err));
  process.exit(1);
});
