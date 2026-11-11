// Capacidades por modelo: hibrido entre lo que reporta el proveedor (las
// modalidades del API de OpenRouter) y un mapa heuristico por familia de id
// para los proveedores que no reportan nada (OpenAI-compatible, Ollama,
// modelos manuales). Cuando el proveedor habla, manda el; la heuristica solo
// rellena huecos.
//
// Con esto la consola puede mostrar que sabe hacer cada modelo y las tools
// pueden resolver con el mismo modelo del chat (imagen, voz, ...) en vez de
// pedirle a un proveedor aparte.

export const CAPABILITIES = ['vision', 'image', 'video', 'tts', 'stt', 'tools', 'reasoning'];

export const CAPABILITY_LABELS = {
  vision: 'visión',
  image: 'imagen',
  video: 'video',
  tts: 'voz',
  stt: 'escucha',
  tools: 'tools',
  reasoning: 'razona',
};

const RE = {
  vision: /vision|llava|moondream|bakllava|minicpm-v|pixtral|gemma-3|gpt-4o|gpt-4\.1|gpt-5|^o[134](?:-|$)|gemini|claude-(?:3|sonnet-4|opus-4|haiku-4)|qwen[23](?:\.\d+)?-vl|internvl/i,
  image: /dall-e|gpt-image|imagen-|-image(?:[-/]|$)|stable-diffusion|(?:^|[-/])(?:flux|seedream|sdxl|sd3)/i,
  video: /sora|veo-|kling|pika|runway|luma-|hunyuan-video|cogvideo|minimax.*video|wan2/i,
  tts: /(?:^|[-/])tts|gpt-4o-mini-tts|kokoro|bark-|eleven|(?:^|[-/])(?:speech|voice)(?!-to)/i,
  stt: /whisper|speech-to-text|distil-whisper|parakeet|moonshine|(?:^|[-/])stt/i,
  reasoning: /deepseek-reasoner|(?:^|[-/])r1(?:[-/]|$)|^o[134](?:-|$)|-think|thinking|qwq|glm-.*think|magistral/i,
  nonChat: /embedding|moderation|rerank|whisper|dall-e|gpt-image|imagen-|stable-diffusion|(?:^|[-/])(?:tts|stt|flux|sora|veo)|-image(?:[-/]|$)/i,
};

function modalities(raw, which) {
  const direct = raw?.[`${which}_modalities`];
  const arch = raw?.architecture?.[`${which}_modalities`];
  const list = Array.isArray(direct) && direct.length ? direct : Array.isArray(arch) && arch.length ? arch : null;
  return list ? list.map((m) => String(m).toLowerCase()) : null;
}

/**
 * Capacidades de un modelo: `{ vision, image, video, tts, stt, tools,
 * reasoning }`. `raw` es el payload del proveedor (si lo hay).
 */
export function modelCapabilities(id, raw = {}) {
  const name = String(id ?? raw?.id ?? '').toLowerCase();
  const inputs = modalities(raw, 'input');
  const outputs = modalities(raw, 'output');
  const params =
    Array.isArray(raw?.supported_parameters) && raw.supported_parameters.length ? raw.supported_parameters : null;
  const modality = String(raw?.architecture?.modality ?? raw?.modality ?? '').split('->')[0];
  return {
    vision: inputs ? inputs.includes('image') : RE.vision.test(name) || modality.includes('image'),
    image: outputs ? outputs.includes('image') : RE.image.test(name),
    video: outputs ? outputs.includes('video') : RE.video.test(name),
    tts: outputs ? outputs.includes('audio') : RE.tts.test(name),
    stt: inputs ? inputs.includes('audio') : RE.stt.test(name),
    tools: params ? params.includes('tools') || params.includes('tool_choice') : !RE.nonChat.test(name),
    reasoning: params ? params.includes('reasoning') : RE.reasoning.test(name),
  };
}

/** `'visión · imagen · voz'` para badges/tooltips; '' si no se sabe nada. */
export function capabilityText(caps = {}) {
  return CAPABILITIES.filter((key) => caps[key])
    .map((key) => CAPABILITY_LABELS[key])
    .join(' · ');
}
