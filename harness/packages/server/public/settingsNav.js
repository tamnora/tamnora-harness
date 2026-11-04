// Mapa de los ajustes de la consola: que secciones hay, como se agrupan y como
// se buscan. Es puro (sin DOM) para poder testearlo; el HTML de `index.html` y
// la palette (Ctrl+K) se alinean con esta lista, y un test cruza ambos.

export const SETTINGS_GROUPS = [
  {
    id: 'trabajo',
    label: 'Trabajo',
    sections: [
      { id: 'agente', label: 'Agente', keywords: 'modelo modo proveedor plan build aprobar automatico auto estricto alcance permisos' },
      { id: 'sesiones', label: 'Sesiones', keywords: 'carpeta predeterminada proyecto cwd nueva sesion directorio' },
      { id: 'tareas', label: 'Tareas', keywords: 'programadas cron schedule automatizar horario recurrente' },
      { id: 'limites', label: 'Límites', keywords: 'rondas tokens duracion presupuesto cache caching salida maximo' },
    ],
  },
  {
    id: 'contexto',
    label: 'Contexto',
    sections: [
      { id: 'perfil', label: 'Perfil', keywords: 'nombre idioma notas como llamarte usuario datos' },
      { id: 'memoria', label: 'Memoria', keywords: 'recuerdos proyecto notas durable indice' },
      { id: 'skills', label: 'Skills', keywords: 'habilidades instrucciones skill catalogo' },
      { id: 'agentes', label: 'Subagentes', keywords: 'agentes subagentes delegar task modelo skills esfuerzo' },
      { id: 'mcp', label: 'MCP', keywords: 'servidores herramientas tools conectores catalogo playwright' },
    ],
  },
  {
    id: 'canales',
    label: 'Voz y canales',
    sections: [
      { id: 'voz', label: 'Voz', keywords: 'tts hablar narrar leer audio locucion manos libres velocidad' },
      { id: 'transcripcion', label: 'Transcripción', keywords: 'stt dictado microfono whisper google audio a texto' },
      { id: 'asesor', label: 'Asesor', keywords: 'jarvis consejos resumen comentarios alertas' },
      { id: 'telegram', label: 'Telegram', keywords: 'bot mensajeria avisos notificaciones chat token' },
    ],
  },
  {
    id: 'interfaz',
    label: 'Interfaz',
    sections: [{ id: 'apariencia', label: 'Apariencia', keywords: 'tema colores oscuro claro tipografia fuente tamano escala' }],
  },
];

export const SETTINGS_SECTIONS = SETTINGS_GROUPS.flatMap((group) =>
  group.sections.map((section) => ({ ...section, groupId: group.id, groupLabel: group.label })),
);

/** Minusculas y sin acentos, para que "limites" encuentre "Límites". */
export function foldText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Secciones que coinciden con la busqueda; sin consulta, todas. Cada palabra de
 * la consulta tiene que aparecer en el nombre o en las palabras clave, y las que
 * coinciden por nombre van primero. El nombre del grupo solo cuenta si ninguna
 * seccion coincide por si misma: "voz" tiene que dar Voz, no todo "Voz y
 * canales", pero "contexto" si lista las secciones de ese grupo.
 */
export function filterSettings(query) {
  const tokens = foldText(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return SETTINGS_SECTIONS;
  const matches = (text) => tokens.every((token) => text.includes(token));

  const own = [];
  for (const section of SETTINGS_SECTIONS) {
    const name = foldText(section.label);
    if (!matches(`${name} ${foldText(section.keywords)}`)) continue;
    own.push({ section, byName: matches(name) });
  }
  if (own.length) return own.sort((a, b) => Number(b.byName) - Number(a.byName)).map((hit) => hit.section);

  return SETTINGS_SECTIONS.filter((section) => matches(foldText(section.groupLabel)));
}

export function hasSettingsSection(id) {
  return SETTINGS_SECTIONS.some((section) => section.id === id);
}
