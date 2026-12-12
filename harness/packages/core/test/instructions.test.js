import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  estimateTextTokens,
  inspectInstructions,
  instructionLevel,
  instructionWarning,
  normalizeInstructionWarn,
} from '../src/index.js';

test('estimateTextTokens usa la misma heuristica que el contexto', () => {
  assert.equal(estimateTextTokens('x'.repeat(400)), 100);
  assert.equal(estimateTextTokens(''), 0);
  assert.equal(estimateTextTokens(null), 0);
});

test('normalizeInstructionWarn completa defaults y ordena los umbrales', () => {
  assert.deepEqual(normalizeInstructionWarn(), { tokens: 8000, hardTokens: 16000, contextPercent: 10 });
  assert.deepEqual(normalizeInstructionWarn({ tokens: 5000, hardTokens: 1000 }), {
    tokens: 5000,
    hardTokens: 5000,
    contextPercent: 10,
  });
  assert.equal(normalizeInstructionWarn({ tokens: -1 }).tokens, 8000);
  assert.equal(normalizeInstructionWarn({ contextPercent: 999 }).contextPercent, 100);
});

test('inspectInstructions mide los archivos y avisa por tokens', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-instr-'));
  try {
    await writeFile(path.join(cwd, 'AGENTS.md'), 'x'.repeat(400));
    await writeFile(path.join(cwd, 'REGLAS.md'), 'y'.repeat(400));
    const ok = await inspectInstructions(cwd, ['AGENTS.md'], { warn: { tokens: 1000, hardTokens: 2000 } });
    assert.equal(ok.level, 'ok');
    assert.equal(ok.files.length, 1);
    assert.equal(ok.tokens, 100);
    assert.equal(ok.missing.length, 0);

    const warn = await inspectInstructions(cwd, ['AGENTS.md', 'REGLAS.md'], {
      warn: { tokens: 150, hardTokens: 500 },
    });
    assert.equal(warn.level, 'warn');
    assert.equal(warn.files.length, 2);
    assert.equal(warn.tokens, 200);
    assert.equal(warn.bytes, 800);

    const strong = await inspectInstructions(cwd, ['AGENTS.md'], { warn: { tokens: 10, hardTokens: 20 } });
    assert.equal(strong.level, 'strong');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('inspectInstructions informa los archivos que faltan sin romper', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-instr-'));
  try {
    const report = await inspectInstructions(cwd, ['AGENTS.md', 'NO-EXISTE.md']);
    assert.deepEqual(report.files, []);
    assert.deepEqual(report.missing, ['AGENTS.md', 'NO-EXISTE.md']);
    assert.equal(report.level, 'ok');
    assert.equal(instructionWarning(report), null);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('el nivel tambien mira el porcentaje de la ventana del modelo', () => {
  assert.equal(instructionLevel({ tokens: 100 }, { contextTokens: 1000, warn: { tokens: 500 } }), 'warn');
  assert.equal(
    instructionLevel({ tokens: 200 }, { contextTokens: 1000, warn: { tokens: 500, contextPercent: 10 } }),
    'strong'
  );
  assert.equal(
    instructionLevel({ tokens: 50 }, { contextTokens: 100000, warn: { tokens: 500, contextPercent: 10 } }),
    'ok'
  );
});

test('instructionWarning nombra el archivo, el tamano y la salida', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-instr-'));
  try {
    await writeFile(path.join(cwd, 'AGENTS.md'), 'x'.repeat(40000));
    const report = await inspectInstructions(cwd, ['AGENTS.md'], { warn: { tokens: 1000, hardTokens: 2000 } });
    const text = instructionWarning(report);
    assert.match(text, /AGENTS\.md/);
    assert.match(text, /39 KB/);
    assert.match(text, /10000 tokens/);
    assert.match(text, /Partí el archivo/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
