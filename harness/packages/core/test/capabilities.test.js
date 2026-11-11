// Capacidades por modelo: heuristica por familia + lo que reporta el proveedor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelCapabilities, capabilityText } from '../src/providers/capabilities.js';
import { normalizeModel } from '../src/providers/utils.js';

test('la heuristica reconoce las familias conocidas', () => {
  const caps = (id) => modelCapabilities(id);
  assert.equal(caps('dall-e-3').image, true);
  assert.equal(caps('gpt-image-1').image, true);
  assert.equal(caps('gemini-2.5-flash-image-preview').image, true);
  assert.equal(caps('deepseek-chat').image, false);
  assert.equal(caps('whisper-1').stt, true);
  assert.equal(caps('whisper-1').tools, false);
  assert.equal(caps('tts-1-hd').tts, true);
  assert.equal(caps('gpt-4o-mini-tts').tts, true);
  assert.equal(caps('veo-3.0-generate-001').video, true);
  assert.equal(caps('sora-2').video, true);
  assert.equal(caps('gpt-4o').vision, true);
  assert.equal(caps('deepseek-reasoner').reasoning, true);
  assert.equal(caps('deepseek-chat').tools, true);
  assert.equal(caps('text-embedding-3-small').tools, false);
});

test('lo que reporta el proveedor manda sobre la heuristica', () => {
  // Sin reportar, 'flux-pro' pareceria imagen; reportado sin salida de imagen, no.
  const reported = modelCapabilities('flux-pro', {
    architecture: { input_modalities: ['text'], output_modalities: ['text'], modality: 'text->text' },
    supported_parameters: ['tools', 'reasoning'],
  });
  assert.equal(reported.image, false);
  assert.equal(reported.vision, false);
  assert.equal(reported.tools, true);
  assert.equal(reported.reasoning, true);

  assert.equal(modelCapabilities('otro', { output_modalities: ['text', 'image'] }).image, true);
  assert.equal(modelCapabilities('otro', { output_modalities: ['text', 'video'] }).video, true);
  assert.equal(modelCapabilities('otro', { output_modalities: ['text', 'audio'] }).tts, true);
  assert.equal(modelCapabilities('otro', { input_modalities: ['text', 'audio'] }).stt, true);
  // modality string tipo OpenRouter: text+image->text = ve imagenes
  assert.equal(modelCapabilities('x', { architecture: { modality: 'text+image->text' } }).vision, true);
});

test('normalizeModel expone capabilities sin perder el shape de siempre', () => {
  const model = normalizeModel({ id: 'gpt-4o', context_window: 128000 });
  assert.equal(model.vision, true);
  assert.equal(model.context, 128000);
  assert.equal(model.capabilities.vision, true);
  assert.equal(model.capabilities.image, false);
  assert.equal(capabilityText(model.capabilities), 'visión · tools');
});
