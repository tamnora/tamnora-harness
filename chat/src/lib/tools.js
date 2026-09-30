/**
 * MCP-style tool definitions and execution engine.
 *
 * Each tool follows the OpenAI/OpenRouter "function calling" schema
 * so it works with any provider that supports tools.
 *
 * Tools are split into two categories:
 *   - BUILT_IN_TOOLS: browser tools that execute locally or call free public APIs
 *   - User-defined webhook tools: configured in settings, executed via HTTP POST
 */

import { listFiles as listLocalFiles, readFile as readLocalFile } from './localFiles.js';

// ---------------------------------------------------------------------------
// Tool definitions (OpenAI function-calling schema)
// ---------------------------------------------------------------------------

export const BUILT_IN_TOOLS = [
  {
    id: 'get_user_location',
    enabled: false,
    builtIn: true,
    description: 'Detecta tu ubicación (ciudad, provincia, país, coordenadas): usa tu ubicación configurada en ⚙ Configuración, o GPS/IP como respaldo',
    definition: {
      type: 'function',
      function: {
        name: 'get_user_location',
        description:
          'Detects the user\'s location (city, region, country, latitude, longitude) to answer local questions. ' +
          'Use BEFORE get_weather or any local-info question when the user asks about "my location", "here", or names no city. ' +
          'Precedence: user-configured location, then browser GPS, then IP-based approximation.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
  },
  {
    id: 'get_datetime',
    enabled: false,
    builtIn: true,
    description: 'Obtiene la fecha y hora actual del sistema',
    definition: {
      type: 'function',
      function: {
        name: 'get_datetime',
        description: 'Returns the current local date and time.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
  },
  {
    id: 'calculate',
    enabled: false,
    builtIn: true,
    description: 'Evalúa expresiones matemáticas de forma segura',
    definition: {
      type: 'function',
      function: {
        name: 'calculate',
        description: 'Evaluates a safe mathematical expression and returns the numeric result.',
        parameters: {
          type: 'object',
          properties: {
            expression: {
              type: 'string',
              description: 'A safe math expression, e.g. "2 + 2", "sqrt(9)", "sin(PI/2)"',
            },
          },
          required: ['expression'],
        },
      },
    },
  },
  {
    id: 'get_weather',
    enabled: false,
    builtIn: true,
    description: 'Consulta el clima actual de una ciudad (requiere Open-Meteo, sin API key)',
    definition: {
      type: 'function',
      function: {
        name: 'get_weather',
        description:
          'Returns current weather (temperature, wind speed, description) for a given city using the free Open-Meteo API. ' +
          'If the user asks about weather "here" or in their location without naming a city, call get_user_location first to obtain the city.',
        parameters: {
          type: 'object',
          properties: {
            city: { type: 'string', description: 'City name, e.g. "Buenos Aires"' },
          },
          required: ['city'],
        },
      },
    },
  },
  {
    id: 'search_wikipedia',
    enabled: false,
    builtIn: true,
    description: 'Busca información en Wikipedia (sin API key, responde en el idioma solicitado)',
    definition: {
      type: 'function',
      function: {
        name: 'search_wikipedia',
        description:
          'Searches Wikipedia and returns a summary of the most relevant article. Use for factual questions about people, places, events, concepts, etc.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query, e.g. "Albert Einstein" or "French Revolution"' },
            language: { type: 'string', description: 'Wikipedia language code: "es" for Spanish, "en" for English, "fr" for French, etc. Default: "es"' },
          },
          required: ['query'],
        },
      },
    },
  },
  {
    id: 'get_exchange_rate',
    enabled: false,
    builtIn: true,
    description: 'Consulta tipos de cambio entre divisas en tiempo real (sin API key)',
    definition: {
      type: 'function',
      function: {
        name: 'get_exchange_rate',
        description:
          'Returns the current exchange rate between two currencies. Supports all major currencies (USD, EUR, ARS, BRL, GBP, JPY, etc.).',
        parameters: {
          type: 'object',
          properties: {
            from: { type: 'string', description: 'Source currency code, e.g. "USD"' },
            to: { type: 'string', description: 'Target currency code, e.g. "ARS". Can be a comma-separated list, e.g. "ARS,BRL,EUR"' },
          },
          required: ['from', 'to'],
        },
      },
    },
  },
  {
    id: 'convert_units',
    enabled: false,
    builtIn: true,
    description: 'Convierte entre unidades de medida (longitud, peso, temperatura, volumen, etc.)',
    definition: {
      type: 'function',
      function: {
        name: 'convert_units',
        description:
          'Converts a value from one unit to another. Supports: length (km, m, cm, mm, mi, ft, in, yd), weight (kg, g, mg, lb, oz, t), temperature (C, F, K), volume (l, ml, m3, gal, fl_oz, cup), area (m2, km2, cm2, ft2, in2, ha, acre), speed (km/h, m/s, mph, knot), data (B, KB, MB, GB, TB).',
        parameters: {
          type: 'object',
          properties: {
            value: { type: 'number', description: 'The numeric value to convert' },
            from: { type: 'string', description: 'Source unit, e.g. "km"' },
            to: { type: 'string', description: 'Target unit, e.g. "mi"' },
          },
          required: ['value', 'from', 'to'],
        },
      },
    },
  },
  {
    id: 'read_webpage',
    enabled: false,
    builtIn: true,
    description: 'Lee el contenido de una página web y lo devuelve como texto/markdown',
    definition: {
      type: 'function',
      function: {
        name: 'read_webpage',
        description:
          'Fetches a web page by URL and returns its content as markdown text. ' +
          'Use when the user asks about the content of a specific link or wants up-to-date info from a known page. ' +
          'Prefer specific article/post URLs over homepages: for very long pages only the beginning and end of the content are returned, so a news homepage may not include complete headlines.',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'The full URL of the page to read, e.g. "https://example.com/article"',
            },
          },
          required: ['url'],
        },
      },
    },
  },
  {
    id: 'list_local_files',
    enabled: false,
    builtIn: true,
    description: 'Lista los archivos de la carpeta local que compartiste en ⚙ Configuración → Tools',
    definition: {
      type: 'function',
      function: {
        name: 'list_local_files',
        description:
          'Lists files and subfolders inside the local folder the user shared with the app. ' +
          'Use it to discover what is available before reading a file with read_local_file.',
        parameters: {
          type: 'object',
          properties: {
            subpath: {
              type: 'string',
              description: 'Optional subfolder to list, relative to the shared folder, e.g. "src"',
            },
          },
          required: [],
        },
      },
    },
  },
  {
    id: 'read_local_file',
    enabled: false,
    builtIn: true,
    description: 'Lee el contenido de un archivo de la carpeta local compartida',
    definition: {
      type: 'function',
      function: {
        name: 'read_local_file',
        description:
          'Reads a text file from the local folder the user shared with the app and returns its content. ' +
          'The path is relative to the shared folder, e.g. "notes.txt" or "src/index.js". ' +
          'Reads are capped at 100 KB.',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'File path relative to the shared folder, e.g. "README.md"',
            },
          },
          required: ['path'],
        },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Tool execution
// ---------------------------------------------------------------------------

/**
 * Execute a tool by name with the given arguments.
 * Webhook tools are executed by POSTing to their configured URL.
 *
 * @param {string} name
 * @param {object} args
 * @param {object[]} webhookTools - user-defined webhook tools from settings
 * @param {string} userLocation - user-configured location
 * @param {object} [mcp] - MCP client: { handles(name), call(name, args) }
 * @returns {Promise<string>} result as a string to be sent back to the model
 */
export async function executeTool(name, args, webhookTools = [], userLocation = '', mcp = null) {
  // MCP tools (namespaced names) take precedence when registered
  if (mcp?.handles?.(name)) {
    return mcp.call(name, args);
  }

  // Check webhook tools first
  const webhook = webhookTools.find((t) => t.definition?.function?.name === name);
  if (webhook) {
    return executeWebhook(webhook.url, args);
  }

  switch (name) {
    case 'get_user_location':
      return fetchUserLocation(userLocation);

    case 'get_datetime':
      return new Date().toLocaleString('es-AR', {
        weekday: 'long', year: 'numeric', month: 'long',
        day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
      });

    case 'calculate':
      return safeCalculate(args.expression ?? '');

    case 'get_weather':
      return fetchWeather(args.city ?? '');

    case 'search_wikipedia':
      return searchWikipedia(args.query ?? '', args.language ?? 'es');

    case 'get_exchange_rate':
      return fetchExchangeRate(args.from ?? 'USD', args.to ?? 'EUR');

    case 'convert_units':
      return convertUnits(args.value, args.from ?? '', args.to ?? '');

    case 'read_webpage':
      return readWebpage(args.url ?? '');

    case 'list_local_files':
      return listLocalFiles(args.subpath ?? '');

    case 'read_local_file':
      return readLocalFile(args.path ?? '');

    default:
      return `Error: herramienta desconocida "${name}"`;
  }
}

// ---------------------------------------------------------------------------
// Safe math evaluator — no arbitrary code execution
// ---------------------------------------------------------------------------

const SAFE_MATH_PATTERN = /^[0-9\s+*/().%^,-]+$/;
const MATH_FUNCS = { sqrt: Math.sqrt, abs: Math.abs, pow: Math.pow, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log, log2: Math.log2, log10: Math.log10, floor: Math.floor, ceil: Math.ceil, round: Math.round, PI: Math.PI, E: Math.E };

function safeCalculate(expression) {
  try {
    // Replace named constants and functions, then evaluate only safe numeric expressions
    let expr = expression
      .replace(/\bPI\b/g, Math.PI)
      .replace(/\bE\b/g, Math.E)
      .replace(/\bsqrt\b/g, 'Math.sqrt')
      .replace(/\babs\b/g, 'Math.abs')
      .replace(/\bpow\b/g, 'Math.pow')
      .replace(/\bsin\b/g, 'Math.sin')
      .replace(/\bcos\b/g, 'Math.cos')
      .replace(/\btan\b/g, 'Math.tan')
      .replace(/\blog2\b/g, 'Math.log2')
      .replace(/\blog10\b/g, 'Math.log10')
      .replace(/\blog\b/g, 'Math.log')
      .replace(/\bfloor\b/g, 'Math.floor')
      .replace(/\bceil\b/g, 'Math.ceil')
      .replace(/\bround\b/g, 'Math.round')
      .replace(/\^/g, '**');

    // Only allow safe characters after substitution
    if (/[a-zA-Z_$]/.test(expr.replace(/Math\.\w+/g, ''))) {
      return 'Error: expresión no permitida (solo se aceptan operaciones matemáticas)';
    }

    const result = new Function(`return (${expr})`)();
    if (typeof result !== 'number' || !isFinite(result)) return 'Error: resultado no numérico';
    return String(result);
  } catch {
    return 'Error: no se pudo evaluar la expresión';
  }
}

// ---------------------------------------------------------------------------
// User location, in order of reliability:
//   1. Location configured manually by the user in settings (most reliable)
//   2. Browser GPS + reverse geocoding (precise, asks permission once,
//      cached for 24h to avoid re-prompting)
//   3. IP geolocation (no permission, but ISPs route through hubs —
//      e.g. in Argentina many IPs resolve to Buenos Aires, not the real city)
// All free, no API key.
// ---------------------------------------------------------------------------

const GEO_CACHE_KEY = 'tamnora-geo';
const GEO_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 h

async function fetchUserLocation(userLocation = '') {
  // 1. Ubicación manual configurada
  const manual = (userLocation ?? '').trim();
  if (manual) {
    return JSON.stringify({ source: 'manual', city: manual });
  }

  // 2. Cache de la última detección GPS (evita re-pedir permiso)
  try {
    const cached = JSON.parse(localStorage.getItem(GEO_CACHE_KEY) ?? 'null');
    if (cached?.ts && cached?.data && Date.now() - cached.ts < GEO_CACHE_TTL) {
      return JSON.stringify({ ...cached.data, cached: true });
    }
  } catch { /* caché inválida, se ignora */ }

  // 3. GPS del navegador + reverse geocoding
  try {
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        timeout: 8000,
        maximumAge: 600000,
      });
    });
    const { latitude, longitude } = pos.coords;
    const rev = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=es`
    );
    if (!rev.ok) throw new Error(`HTTP ${rev.status}`);
    const data = await rev.json();
    const place = {
      source: 'gps',
      city: data.city || data.locality,
      region: data.principalSubdivision,
      country: data.countryName,
      latitude,
      longitude,
    };
    localStorage.setItem(GEO_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: place }));
    return JSON.stringify(place);
  } catch {
    // GPS no disponible o permiso denegado → seguir con IP
  }

  // 4. Último recurso: geolocalización por IP
  try {
    const res = await fetch('https://ipapi.co/json/');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    if (d.error) throw new Error(d.reason ?? 'ipapi error');
    return JSON.stringify({
      source: 'ip',
      note:
        'Ubicación aproximada por IP: puede apuntar al hub de tu ISP y no a tu ciudad real. ' +
        'Si esta ubicación es incorrecta, pedile al usuario que la configure en ⚙ Configuración → Ubicación.',
      city: d.city,
      region: d.region,
      country: d.country_name,
      latitude: d.latitude,
      longitude: d.longitude,
    });
  } catch {
    return 'Error: no se pudo detectar la ubicación (sin conexión o permiso denegado)';
  }
}

// ---------------------------------------------------------------------------
// Weather via Open-Meteo (free, no API key)
// ---------------------------------------------------------------------------

async function fetchWeather(city) {
  try {
    // Quedarse solo con la ciudad: "Cipolletti, Río Negro, Argentina" → "Cipolletti"
    const query = String(city).split(',')[0].trim();
    // Geocode city first
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=es&format=json`
    );
    const geoData = await geoRes.json();
    const loc = geoData.results?.[0];
    if (!loc) return `No se encontró la ciudad: ${city}`;

    const { latitude, longitude, name, country } = loc;
    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
        `&current=temperature_2m,wind_speed_10m,weather_code&timezone=auto`
    );
    const wxData = await wxRes.json();
    const cur = wxData.current;
    const desc = weatherCodeToText(cur.weather_code);
    return `${name}, ${country}: ${desc}, temperatura ${cur.temperature_2m}°C, viento ${cur.wind_speed_10m} km/h`;
  } catch {
    return 'Error al consultar el clima';
  }
}

function weatherCodeToText(code) {
  if (code === 0) return 'despejado';
  if (code <= 3) return 'parcialmente nublado';
  if (code <= 48) return 'niebla';
  if (code <= 57) return 'llovizna';
  if (code <= 67) return 'lluvia';
  if (code <= 77) return 'nieve';
  if (code <= 82) return 'chubascos';
  if (code <= 99) return 'tormenta';
  return 'desconocido';
}

// ---------------------------------------------------------------------------
// Wikipedia search
// ---------------------------------------------------------------------------

async function searchWikipedia(query, language = 'es') {
  try {
    const lang = language.trim().toLowerCase() || 'es';
    const searchUrl =
      `https://${lang}.wikipedia.org/w/api.php?action=query&list=search` +
      `&srsearch=${encodeURIComponent(query)}&srlimit=1&format=json&origin=*`;
    const searchRes = await fetch(searchUrl);
    if (!searchRes.ok) throw new Error(`HTTP ${searchRes.status}`);
    const searchData = await searchRes.json();
    const firstResult = searchData.query?.search?.[0];
    if (!firstResult) return `No se encontraron resultados en Wikipedia para: "${query}"`;

    const title = firstResult.title;
    const summaryUrl =
      `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
    const summaryRes = await fetch(summaryUrl);
    if (!summaryRes.ok) throw new Error(`HTTP ${summaryRes.status}`);
    const summaryData = await summaryRes.json();

    const extract = summaryData.extract ?? summaryData.description ?? 'Sin descripción disponible.';
    return `**${summaryData.title}**\n${extract}\nFuente: ${summaryData.content_urls?.desktop?.page ?? ''}`.trim();
  } catch {
    return 'Error al consultar Wikipedia';
  }
}

// ---------------------------------------------------------------------------
// Exchange rates via frankfurter.app (free, no API key, CORS-enabled)
// ---------------------------------------------------------------------------

async function fetchExchangeRate(from, to) {
  try {
    const toList = to.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    const fromCode = from.trim().toUpperCase();
    const url = `https://api.frankfurter.app/latest?from=${fromCode}&to=${toList.join(',')}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) return `Error: ${data.error}`;
    const rates = data.rates;
    const lines = Object.entries(rates).map(
      ([currency, rate]) => `1 ${fromCode} = ${rate} ${currency}`
    );
    return `Tipos de cambio (${data.date}):\n${lines.join('\n')}`;
  } catch {
    return 'Error al consultar el tipo de cambio';
  }
}

// ---------------------------------------------------------------------------
// Unit converter (local, no external call)
// ---------------------------------------------------------------------------

const UNIT_FACTORS = {
  // Length → meters
  length: { m: 1, km: 1e3, cm: 1e-2, mm: 1e-3, mi: 1609.344, ft: 0.3048, in: 0.0254, yd: 0.9144 },
  // Weight → kilograms
  weight: { kg: 1, g: 1e-3, mg: 1e-6, lb: 0.45359237, oz: 0.02834952, t: 1e3 },
  // Volume → liters
  volume: { l: 1, ml: 1e-3, m3: 1e3, gal: 3.785411784, fl_oz: 0.02957353, cup: 0.2365882 },
  // Area → m²
  area: { m2: 1, km2: 1e6, cm2: 1e-4, ft2: 0.09290304, in2: 6.4516e-4, ha: 1e4, acre: 4046.8564 },
  // Speed → m/s
  speed: { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704, knot: 0.514444 },
  // Data → bytes
  data: { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 },
};

function findCategory(unit) {
  const u = unit.toLowerCase();
  for (const [cat, map] of Object.entries(UNIT_FACTORS)) {
    const match = Object.keys(map).find((k) => k.toLowerCase() === u);
    if (match) return { cat, canonical: match };
  }
  return null;
}

function convertUnits(value, from, to) {
  if (typeof value !== 'number' || !isFinite(value)) return 'Error: valor inválido';

  // Temperature special case
  const fromLow = from.trim().toUpperCase();
  const toLow = to.trim().toUpperCase();
  const tempUnits = ['C', 'F', 'K'];
  if (tempUnits.includes(fromLow) && tempUnits.includes(toLow)) {
    let celsius;
    if (fromLow === 'C') celsius = value;
    else if (fromLow === 'F') celsius = (value - 32) * 5 / 9;
    else celsius = value - 273.15;

    let result;
    if (toLow === 'C') result = celsius;
    else if (toLow === 'F') result = celsius * 9 / 5 + 32;
    else result = celsius + 273.15;

    return `${value} ${fromLow} = ${+result.toFixed(6)} ${toLow}`;
  }

  const fromEntry = findCategory(from.trim());
  const toEntry = findCategory(to.trim());

  if (!fromEntry) return `Unidad desconocida: "${from}"`;
  if (!toEntry) return `Unidad desconocida: "${to}"`;
  if (fromEntry.cat !== toEntry.cat) return `No se puede convertir de ${from} (${fromEntry.cat}) a ${to} (${toEntry.cat})`;

  const map = UNIT_FACTORS[fromEntry.cat];
  const inBase = value * map[fromEntry.canonical];
  const result = inBase / map[toEntry.canonical];
  return `${value} ${fromEntry.canonical} = ${+result.toPrecision(8)} ${toEntry.canonical}`;
}

// ---------------------------------------------------------------------------
// Webpage reader via Jina Reader (free, no API key, CORS-enabled)
// ---------------------------------------------------------------------------

const MAX_WEBPAGE_CHARS = 12000;

async function readWebpage(url) {
  // Normalizar: aceptar "infobae.com" además de "https://infobae.com"
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  try {
    const res = await fetch(`https://r.jina.ai/${url}`, {
      headers: { Accept: 'text/plain' },
    });
    if (!res.ok) {
      if (res.status === 429) {
        return 'Error: límite de peticiones alcanzado en el lector web (HTTP 429). Esperá unos segundos y volvé a intentar.';
      }
      if (res.status === 403 || res.status === 404 || res.status === 410) {
        return `Error: la página no existe o no permite ser leída (HTTP ${res.status}).`;
      }
      return `Error HTTP ${res.status} al leer la página`;
    }
    const text = await res.text();
    if (!text.trim()) return 'La página no devolvió contenido legible.';
    if (text.length <= MAX_WEBPAGE_CHARS) return text;

    // Página larga: los primeros KB suelen ser menús de navegación.
    // Devolver prioridad al contenido útil y conservar también el final.
    // Total ≈ 11.7 KB para no saturar el contexto del modelo.
    const kbTotal = Math.round(text.length / 1024);
    const head = text.slice(0, MAX_WEBPAGE_CHARS - 1500);
    const tail = text.slice(-1200);
    return (
      `${head}\n\n[... contenido intermedio omitido — la página completa tiene ${kbTotal} KB ...]\n\n` +
      `${tail}\n\n[Si no encontrás lo que se busca en este extracto, sugerí al usuario una URL más específica (un artículo puntual) en lugar de la portada.]`
    );
  } catch {
    return 'Error: no se pudo leer la página web (revisá la URL y tu conexión)';
  }
}

// ---------------------------------------------------------------------------
// Webhook tool executor
// ---------------------------------------------------------------------------

async function executeWebhook(url, args) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!res.ok) return `Error HTTP ${res.status} desde el webhook`;
    const text = await res.text();
    return text.slice(0, 2000); // guard against huge responses
  } catch {
    return 'Error: no se pudo conectar con el webhook';
  }
}
