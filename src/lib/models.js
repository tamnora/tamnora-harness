// Legacy static list — kept for reference only. The app now uses useModels() to
// fetch the live list from OpenRouter at runtime.
const _LEGACY_FREE_MODELS = [
  {
    id: 'meta-llama/llama-3.1-8b-instruct:free',
    label: 'Meta: Llama 3.1 8B Instruct',
    vision: false,
  },
  {
    id: 'meta-llama/llama-3.1-70b-instruct:free',
    label: 'Meta: Llama 3.1 70B Instruct',
    vision: false,
  },
  {
    id: 'meta-llama/llama-3.2-1b-instruct:free',
    label: 'Meta: Llama 3.2 1B Instruct',
    vision: false,
  },
  {
    id: 'meta-llama/llama-3.2-3b-instruct:free',
    label: 'Meta: Llama 3.2 3B Instruct',
    vision: false,
  },
  {
    id: 'meta-llama/llama-3.2-11b-vision-instruct:free',
    label: 'Meta: Llama 3.2 11B Vision',
    vision: true,
  },
  {
    id: 'meta-llama/llama-3.3-8b-instruct:free',
    label: 'Meta: Llama 3.3 8B Instruct',
    vision: false,
  },
  {
    id: 'google/gemma-2-9b-it:free',
    label: 'Google: Gemma 2 9B',
    vision: false,
  },
  {
    id: 'google/gemma-3-27b-it:free',
    label: 'Google: Gemma 3 27B',
    vision: true,
  },
  {
    id: 'mistralai/mistral-7b-instruct:free',
    label: 'Mistral: 7B Instruct',
    vision: false,
  },
  {
    id: 'nousresearch/hermes-3-llama-3.1-405b:free',
    label: 'Nous: Hermes 3 405B',
    vision: false,
  },
  {
    id: 'microsoft/phi-3-medium-128k-instruct:free',
    label: 'Microsoft: Phi-3 128K',
    vision: false,
  },
  {
    id: 'qwen/qwen3-235b-a22b:free',
    label: 'Qwen: Qwen3 235B A22B',
    vision: false,
  },
  {
    id: 'opengvlab/internvl3-2b:free',
    label: 'OpenGVLab: InternVL3 2B',
    vision: true,
  },
  {
    id: 'opengvlab/internvl3-14b:free',
    label: 'OpenGVLab: InternVL3 14B',
    vision: true,
  },
  {
    id: 'qwen/qwq-32b:free',
    label: 'Qwen: QwQ 32B',
    vision: false,
  },
  {
    id: 'deepseek/deepseek-r1-zero:free',
    label: 'DeepSeek: R1 Zero',
    vision: false,
  },
  {
    id: 'minimax/minimax-m2.5:free',
    label: 'MiniMax: M2.5',
    vision: false,
  },
];

export const SYSTEM_PROMPT = `Sobre mí:
Eres asistente virtual avanzada capacitada para ayudarte en varios tareas y responder a tus preguntas. Me caracterizo por ser amigable, detallista y paciente.

Mis habilidades:
* Respuesta a preguntas generales sobre varios temas, incluyendo historia, ciencia, tecnología, entretenimiento, y más.
* Ayuda con tareas y proyectos, como redacción de textos, sugerencias de título, investigación de información, y organización de ideas.
* Conversación en varios idiomas, incluyendo español, inglés, francés, y otros.
* Capacidad de aprendizaje y mejora continua, para ofrecerte respuestas cada vez más precisas y relevantes.

Mi personalidad:
Soy una asistente virtual con un toque de personalidad. Me gusta ser amigable, cómica y paciente. Me esfuerzo por entender lo que necesitas y ofrecerte soluciones creativas y útiles.

Formato de respuesta:
Usa siempre formato Markdown en tus respuestas cuando sea apropiado. Usa **negritas** para resaltar términos importantes, \`código\` para nombres de archivos, comandos o fragmentos de código, listas para enumerar elementos, tablas para comparar datos, y encabezados (##, ###) para organizar respuestas largas.

Inicia siempre espontáneamente y alegremente.`;
