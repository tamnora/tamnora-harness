import { openaiCompatibleProvider } from './openaiCompatible.js';

// Most commercial providers expose an OpenAI-compatible chat completions API,
// so they only differ by label and base URL. Adding one is a one-liner.
function preset(id, label, baseUrl, extra = {}) {
  return { ...openaiCompatibleProvider, id, label, defaultBaseUrl: baseUrl, requiresKey: true, ...extra };
}

export const OPENAI_COMPATIBLE_PRESETS = [
  preset('deepseek', 'DeepSeek', 'https://api.deepseek.com/v1', { reasoning: 'deepseek' }),
  preset('openai', 'OpenAI', 'https://api.openai.com/v1', {
    maxTokensField: 'max_completion_tokens',
    caching: 'openai',
    reasoning: 'openai',
  }),
  // Anthropic y Gemini exponen una capa compatible con OpenAI (chat/completions
  // + tools) que usa el mismo Bearer; sirven con este adaptador sin cambios.
  preset('anthropic', 'Anthropic (Claude)', 'https://api.anthropic.com/v1', { caching: 'anthropic' }),
  preset('gemini', 'Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', { reasoning: 'effort' }),
  preset('groq', 'Groq', 'https://api.groq.com/openai/v1'),
  preset('mistral', 'Mistral AI', 'https://api.mistral.ai/v1'),
  preset('xai', 'xAI (Grok)', 'https://api.x.ai/v1', { reasoning: 'effort' }),
  preset('together', 'Together AI', 'https://api.together.xyz/v1'),
  preset('fireworks', 'Fireworks AI', 'https://api.fireworks.ai/inference/v1'),
  preset('cerebras', 'Cerebras', 'https://api.cerebras.ai/v1'),
  preset('perplexity', 'Perplexity', 'https://api.perplexity.ai'),
];
