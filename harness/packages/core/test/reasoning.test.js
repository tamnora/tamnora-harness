import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEffort, applyReasoningEffort, EFFORT_LEVELS } from '../src/providers/reasoning.js';

test('normalizeEffort accepts the common vocabulary and aliases', () => {
  for (const level of EFFORT_LEVELS) assert.equal(normalizeEffort(level), level);
  assert.equal(normalizeEffort(' HIGH '), 'high');
  assert.equal(normalizeEffort('none'), 'off');
  assert.equal(normalizeEffort('minimal'), 'low');
  assert.equal(normalizeEffort('xhigh'), 'max');
  assert.equal(normalizeEffort('ultra'), 'max');
  assert.equal(normalizeEffort('auto'), '');
  assert.equal(normalizeEffort(''), '');
  assert.equal(normalizeEffort(null), '');
  assert.equal(normalizeEffort('inventado'), '');
});

test('applyReasoningEffort maps the level to each provider shape', () => {
  const deepseek = applyReasoningEffort({}, 'high', { reasoning: 'deepseek' });
  assert.equal(deepseek.reasoning_effort, 'high');
  assert.deepEqual(deepseek.thinking, { type: 'enabled' });

  const off = applyReasoningEffort({}, 'off', { reasoning: 'deepseek' });
  assert.equal(off.reasoning_effort, 'none');
  assert.deepEqual(off.thinking, { type: 'disabled' });

  const openai = applyReasoningEffort({}, 'max', { reasoning: 'openai' });
  assert.equal(openai.reasoning_effort, 'high', 'OpenAI no llega a max');

  const openrouter = applyReasoningEffort({}, 'max', { reasoning: 'effort' });
  assert.equal(openrouter.reasoning_effort, 'max');

  const ollama = applyReasoningEffort({}, 'low', { reasoning: 'think' });
  assert.equal(ollama.think, 'low');
  const ollamaOff = applyReasoningEffort({}, 'off', { reasoning: 'think' });
  assert.equal(ollamaOff.think, false);
});

test('applyReasoningEffort leaves unsupported providers untouched', () => {
  assert.deepEqual(applyReasoningEffort({ model: 'x' }, 'high', { reasoning: 'none' }), { model: 'x' });
  assert.deepEqual(applyReasoningEffort({ model: 'x' }, 'high', {}), { model: 'x' });
  assert.deepEqual(applyReasoningEffort({ model: 'x' }, '', { reasoning: 'effort' }), { model: 'x' });
});
