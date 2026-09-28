# Integración de IA en Tamnora Chat

## 📋 Índice
1. [Introducción](#introducción)
2. [Arquitectura General](#arquitectura-general)
3. [Proveedor de IA: OpenRouter](#proveedor-de-ia-openrouter)
4. [Sistema de Modelos](#sistema-de-modelos)
5. [Sistema de Chat](#sistema-de-chat)
6. [Sistema de Herramientas (Tools)](#sistema-de-herramientas-tools)
7. [Sistema de Habilidades (Skills)](#sistema-de-habilidades-skills)
8. [Configuración y Personalización](#configuración-y-personalización)
9. [Flujo Completo de una Conversación](#flujo-completo-de-una-conversación)

---

## Introducción

**Tamnora Chat** es una aplicación web de chat construida con React + Vite que se integra con **OpenRouter** para acceder a modelos de IA gratuitos (Llama, Gemma, Mistral, DeepSeek, Qwen, etc.).

La aplicación implementa:
- ✅ Streaming de respuestas en tiempo real
- ✅ Function calling (herramientas/tools)
- ✅ Múltiples "skills" (perfiles de personalidad/expertise)
- ✅ Soporte para imágenes (visión)
- ✅ Dictado por voz con auto-reinicio
- ✅ Persistencia de configuración en localStorage

---

## Arquitectura General

```
┌─────────────────────────────────────────────────────┐
│                    Frontend (React)                 │
│                                                     │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐ │
│  │  App.jsx │→ │ useChat  │→ │  OpenRouter API  │ │
│  └──────────┘  └──────────┘  └──────────────────┘ │
│       ↓             ↓                               │
│  ┌──────────┐  ┌──────────┐                        │
│  │ Settings │  │ useModels│                        │
│  └──────────┘  └──────────┘                        │
└─────────────────────────────────────────────────────┘
                      ↓
          ┌───────────┴───────────┐
          ↓                       ↓
┌─────────────────┐    ┌──────────────────────────┐
│  OpenRouter API │    │ APIs gratuitas de tools  │
│  (Cloud)        │    │ (Open-Meteo, Wikipedia,  │
│                 │    │  Frankfurter, Jina, etc.)│
└─────────────────┘    └──────────────────────────┘
```

### Componentes Clave

1. **Frontend (React + Vite)**
   - `App.jsx`: Componente principal que orquesta todo
   - `useChat`: Hook personalizado para manejar conversaciones
   - `useModels`: Hook para obtener lista de modelos disponibles
   - `useSettings`: Hook para gestionar configuración y herramientas

La app es 100% web: no requiere backend propio ni procesos locales.

---

## Proveedor de IA: OpenRouter

**OpenRouter** es un servicio que agrega múltiples proveedores de IA (OpenAI, Anthropic, Meta, Google, etc.) bajo una única API compatible con OpenAI.

### Configuración

```javascript
// src/hooks/useChat.js
const OPENROUTER_API_KEY = import.meta.env.VITE_OPENROUTER_API_KEY ?? '';
const SITE_URL = import.meta.env.VITE_SITE_URL ?? 'https://tamnora.com';
const SITE_NAME = import.meta.env.VITE_SITE_NAME ?? 'Tamnora Chat';
```

### Variables de entorno requeridas

Crea un archivo `.env` en la raíz del proyecto:

```bash
VITE_OPENROUTER_API_KEY=sk-or-v1-xxxxxxxxxxxxx
VITE_SITE_URL=https://tamnora.com
VITE_SITE_NAME=Tamnora Chat
```

### Endpoint utilizado

```javascript
POST https://openrouter.ai/api/v1/chat/completions
Headers:
  - Authorization: Bearer ${OPENROUTER_API_KEY}
  - HTTP-Referer: ${SITE_URL}
  - X-Title: ${SITE_NAME}
  - Content-Type: application/json
```

### Modelos disponibles

La aplicación busca **solo modelos gratuitos**:

```javascript
// src/hooks/useModels.js
const free = data.filter((m) =>
  m.id.endsWith(':free') ||
  (m.pricing?.prompt === '0' && m.pricing?.completion === '0')
)
```

Ejemplos de modelos gratuitos:
- `meta-llama/llama-3.1-70b-instruct:free`
- `google/gemma-3-27b-it:free`
- `deepseek/deepseek-r1-zero:free`
- `qwen/qwq-32b:free`

---

## Sistema de Modelos

### Hook: `useModels`

Este hook obtiene la lista de modelos gratuitos disponibles en OpenRouter.

```javascript
const { models, loading } = useModels();
```

#### Retorno
- `models`: Array de objetos con la estructura:
  ```javascript
  {
    id: 'meta-llama/llama-3.1-8b-instruct:free',
    label: 'Meta: Llama 3.1 8B Instruct',
    vision: false      // Soporta imágenes
  }
  ```
- `loading`: Boolean que indica si está cargando

El modelo elegido se persiste en `localStorage` (`tamnora-preferred-model`) y, si no hay guardado, se prefiere el "Free Models Router".

---

## Sistema de Chat

### Hook: `useChat`

Este es el **corazón** de la aplicación. Maneja:
- Historial de mensajes
- Streaming de respuestas
- Function calling (herramientas)
- Manejo de errores

```javascript
const { 
  messages,           // Array de mensajes
  streaming,          // Boolean: está generando respuesta
  error,              // String con error (si existe)
  sendMessage,        // Función para enviar mensaje
  reset,              // Función para limpiar chat
  downloadConversation // Función para descargar chat
} = useChat(systemPrompt, toolDefinitions, webhookTools);
```

### Estructura de mensajes

```javascript
{
  role: 'user' | 'assistant' | 'system' | 'tool',
  content: string | object[],  // Texto o array (si incluye imágenes)
  tool_calls?: [...],           // Llamadas a herramientas
  tool_call_id?: string,        // ID de la tool call (solo role=tool)
  name?: string                 // Nombre de la tool (solo role=tool)
}
```

### Flujo de `sendMessage`

```javascript
async function sendMessage({ text, imageUrl, modelId }) {
  // 1. Construir mensaje del usuario (con imagen si hay)
  const userContent = imageUrl
    ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: imageUrl } }]
    : text;

  // 2. Construir historial completo con system prompt
  let workingHistory = [
    { role: 'system', content: systemPrompt },
    ...messages,
    { role: 'user', content: userContent }
  ];

  // 3. Loop de tool calling (máx 5 rounds)
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await callOpenRouter({ history: workingHistory, modelId, tools, controller, onChunk });

    // Si no hay tool calls, terminar
    if (!result.toolCalls || result.toolCalls.length === 0) break;

    // 4. Ejecutar cada tool call y agregar resultados al historial
    for (const call of result.toolCalls) {
      const toolResult = await executeTool(fnName, fnArgs, webhookTools);
      workingHistory.push({ role: 'tool', tool_call_id: call.id, name: fnName, content: toolResult });
    }
  }
}
```

### Streaming de respuestas

OpenRouter usa **SSE (Server-Sent Events)**:

```javascript
async function readSSEStream(response, onChunk) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let fullContent = '';
  let toolCalls = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    
    const lines = decoder.decode(value, { stream: true }).split('\n');
    for (const line of lines) {
      const trimmed = line.replace(/^data: /, '').trim();
      if (!trimmed || trimmed === '[DONE]') continue;
      
      const parsed = JSON.parse(trimmed);
      const delta = parsed.choices?.[0]?.delta;
      
      if (delta?.content) {
        fullContent += delta.content;
        onChunk(fullContent); // Actualiza UI en tiempo real
      }
      // ... acumulación de deltas de tool_calls
    }
  }

  return { content: fullContent, toolCalls };
}
```

---

## Sistema de Herramientas (Tools)

Las **herramientas** permiten que la IA ejecute funciones específicas (cálculos, búsquedas web, clima, etc.).

### Arquitectura MCP-style

```
┌─────────────────────────────────────────────┐
│           Tool Definitions (Schema)         │
│  Define qué tools existen y sus parámetros  │
└─────────────────────┬───────────────────────┘
                      ↓
┌─────────────────────────────────────────────┐
│        API Call con tools habilitadas       │
│   El modelo decide cuándo usar cada tool   │
└─────────────────────┬───────────────────────┘
                      ↓
┌─────────────────────────────────────────────┐
│           Tool Execution Engine             │
│    Ejecuta la función y retorna resultado  │
└─────────────────────────────────────────────┘
```

### Definición de herramientas

Todas las tools siguen el **schema de OpenAI Function Calling**:

```javascript
// src/lib/tools.js
{
  id: 'calculate',                // ID único
  enabled: false,                 // Activada o no
  builtIn: true,                  // Es built-in o webhook
  description: 'Evalúa expresiones matemáticas',
  definition: {
    type: 'function',
    function: {
      name: 'calculate',
      description: 'Evaluates a safe mathematical expression',
      parameters: { /* JSON Schema */ }
    }
  }
}
```

### Herramientas Built-in

La aplicación incluye **8 herramientas integradas** (todas gratuitas y sin API key):

| Tool | Descripción | Servicio |
|------|-------------|----------|
| `get_user_location` | Detecta tu ubicación (configurada en ⚙ Ubicación > GPS con caché 24h > por IP) | Config / BigDataCloud / ipapi.co |
| `get_datetime` | Fecha y hora actual | Navegador |
| `calculate` | Evaluador seguro de expresiones matemáticas | Navegador |
| `get_weather` | Clima actual de una ciudad (se encadena con `get_user_location` para "mi ubicación") | Open-Meteo |
| `read_webpage` | Lee el contenido de una URL y lo devuelve como markdown; en páginas largas devuelve principio y final (Jina Reader) | Jina Reader |
| `search_wikipedia` | Búsqueda y resumen en Wikipedia | Wikipedia API |
| `get_exchange_rate` | Tipos de cambio entre divisas | Frankfurter |
| `convert_units` | Conversión de unidades (longitud, peso, temp, etc.) | Navegador |

### Ejecución de herramientas

```javascript
// src/lib/tools.js
export async function executeTool(name, args, webhookTools) {
  // 1. Buscar si es webhook personalizada
  const webhook = webhookTools.find((t) => t.definition?.function?.name === name);
  if (webhook) return executeWebhook(webhook.url, args);

  // 2. Built-in por nombre
  switch (name) {
    case 'get_datetime':
      return new Date().toLocaleString('es-AR', { /* formato */ });

    case 'get_weather':
      return fetchWeather(args.city);   // geocodifica + consulta Open-Meteo

    case 'read_webpage':
      return readWebpage(args.url);     // https://r.jina.ai/<url> → markdown

    // ... más tools
  }
}
```

### Webhook Tools (Herramientas personalizadas)

Los usuarios pueden definir sus propias herramientas que se ejecutan mediante HTTP POST:

```javascript
// Ejemplo de webhook tool
{
  id: 'my_custom_tool',
  enabled: true,
  builtIn: false,
  description: 'Mi herramienta personalizada',
  url: 'https://mi-servidor.com/api/tool',
  definition: { /* OpenAI function schema */ }
}
```

Cuando la IA llama a esta tool:
1. Se envía un POST a la URL configurada con los argumentos como body JSON
2. El servidor responde con texto plano
3. La respuesta se incluye en el historial del chat

---

## Sistema de Habilidades (Skills)

Las **skills** son perfiles predefinidos que cambian el `systemPrompt`, dando personalidad/expertise a la IA.

### Skills Built-in

| Skill | Propósito |
|-------|-----------|
| `default` | Asistente general amigable |
| `coder` | Programación, debugging, arquitectura |
| `writer` | Redacción, storytelling, corrección de estilo |
| `translator` | Traducciones con contexto cultural |
| `analyst` | Análisis de datos, SQL, Python, estadística |
| `teacher` | Explicaciones pedagógicas y tutorías |

### Custom Skills

Los usuarios pueden crear skills personalizadas que se guardan en localStorage.

---

## Configuración y Personalización

### Hook: `useSettings`

Centraliza toda la configuración del usuario:

```javascript
const {
  systemPrompt,              // System prompt activo
  activeSkillId,             // ID del skill activo
  allSkills,                 // Skills built-in + custom
  tools,                     // Tools built-in
  webhookTools,              // Tools personalizadas
  activeToolDefinitions,     // Tools habilitadas (para enviar a API)
  userLocation,              // Ubicación configurada por el usuario (⚙ Ubicación)
  fontSize,                  // Tamaño de fuente (12-22px)
  setSystemPrompt,           // Cambiar system prompt manualmente
  applySkill,                // Aplicar un skill
  saveCustomSkill,           // Guardar skill personalizada
  deleteCustomSkill,         // Eliminar skill personalizada
  setToolEnabled,            // Habilitar/deshabilitar tool
  saveWebhookTool,           // Guardar webhook tool
  deleteWebhookTool,         // Eliminar webhook tool
  setUserLocation,           // Configurar la ubicación del usuario
  setFontSize                // Cambiar tamaño de fuente
} = useSettings();
```

> La tool `get_user_location` además guarda el último resultado del GPS en
> `tamnora-geo` (localStorage) con una validez de 24 h para no re-pedir permiso
> al navegador en cada consulta.

### Persistencia en localStorage

Toda la configuración se guarda automáticamente en `tamnora-settings-v2`:

```javascript
localStorage.setItem('tamnora-settings-v2', JSON.stringify({
  systemPrompt,
  activeSkillId,
  customSkills,
  tools: tools.map(({ id, enabled }) => ({ id, enabled })),
  webhookTools,
  userLocation,
  fontSize
}));
```

---

## Flujo Completo de una Conversación

### Ejemplo: Usuario envía "¿Cuál es el clima en Buenos Aires?"

1. **Usuario escribe el mensaje** → `ChatInput.jsx` llama a `sendMessage`
2. **`useChat` construye el historial** con el system prompt + mensajes previos
3. **Se envía a OpenRouter** con las tools habilitadas (`stream: true`)
4. **La IA decide usar `get_weather`** → responde con `tool_calls` en el stream
5. **Se ejecuta la tool** → `executeTool('get_weather', { city: 'Buenos Aires' })` consulta Open-Meteo
6. **El resultado se agrega al historial** (`role: 'tool'`)
7. **Se vuelve a llamar a OpenRouter** con el resultado
8. **La IA genera la respuesta final** en streaming
9. **La UI se actualiza en tiempo real** con `onChunk`
10. **Resultado en el chat**: "En Buenos Aires el clima actual es de 28°C..."

### Límite de Tool Calling Loops

Para evitar loops infinitos, se limita a 5 rondas (`MAX_TOOL_ROUNDS = 5`).

---

## Características Avanzadas

### 1. Soporte para Imágenes (Visión)

Si el modelo soporta visión, el usuario puede adjuntar imágenes. La imagen se sube a Cloudinary (preset `imatamnora`) y se envía como URL:

```javascript
const userContent = imageUrl
  ? [
      { type: 'text', text: 'Describe esta imagen' },
      { type: 'image_url', image_url: { url: imageUrl } }
    ]
  : 'Describe esta imagen';
```

### 2. Dictado por Voz

`ChatInput.jsx` implementa dictado con la Web Speech API, robusto contra los déficits de la API en Chrome (sobre todo Android):

- **Deduplicación por contenido (`smartMerge`)**: la API de voz entrega los finales de formas incompatibles entre plataformas — finales acumulativos ("Qué" → "Qué sabes" → "Qué sabes sobre"), re-entregas del mismo enunciado con `resultIndex` inconsistente, y re-escucha del final de la frase anterior al reiniciar. Concatenar a lo bruto produce el clásico "qué qué sabes qué sabes sobre…". `smartMerge` fusiona cada fragmento una sola vez: ignora re-entregas (texto ya presente en el tramo reciente), reemplaza por el final acumulativo más largo y detecta solapamientos para continuar frases.
- **Instancia nueva por reinicio**: Android corta la escucha tras cada frase; en `onend` se crea un objeto `SpeechRecognition` nuevo (resultados limpios garantizados) mientras el usuario tenga el micrófono activo (`shouldListenRef`).
- **Interinos en vivo**: los resultados parciales se muestran mientras se hablan, sin contaminar el texto final.
- **Errores recuperables**: `no-speech` y `aborted` se reintentan solos; permisos denegados detienen el dictado.

### 3. Audio de Respuestas

Cada respuesta completa tiene un botón "Audio" que usa `speechSynthesis` priorizando voces en español latinoamericano.

### 4. Modelos de Razonamiento (reasoning)

Algunos modelos gratuitos vía OpenRouter (ej. `ling-3.0-flash-fin:free` vía Novita) responden **todo por el campo `delta.reasoning`** y cierran la stream con `content` vacío. El parser SSE (`readSSEStream` en `useChat.js`) acumula `delta.reasoning` y lo usa como fallback si no llega `content`, evitando falsos errores de "respuesta vacía".

### 5. Descarga de Conversaciones

Exporta el chat como `.txt` con timestamp.

---

## Resumen de la Integración

### ✅ Características

1. **Cloud puro**: OpenRouter con 20+ modelos gratuitos, sin backend propio
2. **Function Calling**: Sistema robusto de herramientas con 7 tools built-in + webhooks personalizadas
3. **Streaming**: Respuestas en tiempo real con actualización progresiva de UI
4. **Skills**: 6 perfiles predefinidos + skills personalizadas del usuario
5. **Visión**: Soporte para modelos multimodales (imágenes)
6. **Voz**: Dictado con auto-reinicio + lectura de respuestas
7. **Configuración persistente**: localStorage
8. **PWA**: Instalable como app (vite-plugin-pwa)

### 🛠️ Stack Tecnológico

- **Frontend**: React 19 + Vite 8
- **Styling**: Tailwind CSS 3
- **Estado**: React Hooks (sin Redux/Zustand)
- **Markdown**: react-markdown + rehype-highlight
- **HTTP**: Fetch API nativa
- **PWA**: vite-plugin-pwa

---

## Próximos Pasos

### Posibles Mejoras

1. **Multimodalidad avanzada**: audio (transcripción), generación de imágenes
2. **Más herramientas**: búsqueda web general, scraping, integración con APIs
3. **Historial persistente**: guardar conversaciones en IndexedDB, exportar/importar
4. **UI/UX**: atajos de teclado, temas personalizados

---

**Autor**: Tamnora  
**Fecha**: Septiembre 2026  
**Versión**: 1.1
