// Perfil del usuario: datos que el agente conoce de la persona (cómo llamarla,
// idioma, notas y pares libres). Vive en app.json (la casa) como JSON legible y
// se inyecta en el system prompt de todas las corridas del server.

export const DEFAULT_PROFILE = {
  address: '',
  name: '',
  assistant: '',
  language: '',
  notes: '',
  fields: {},
};

const text = (value) => String(value ?? '').trim();
const clamp = (value, max) => text(value).slice(0, max);

/** Normaliza los pares clave/valor extra (claves y valores no vacíos, acotados). */
export function sanitizeFields(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const name = clamp(key, 60);
    if (!name) continue;
    const val = clamp(value, 500);
    if (val) out[name] = val;
  }
  return out;
}

/** Merge de defaults + lo guardado en app.json. */
export function resolveProfile(app) {
  const saved = app?.profile && typeof app.profile === 'object' ? app.profile : {};
  return {
    address: clamp(saved.address, 120),
    name: clamp(saved.name, 120),
    assistant: clamp(saved.assistant, 120),
    language: clamp(saved.language, 60),
    notes: clamp(saved.notes, 2000),
    fields: sanitizeFields(saved.fields),
  };
}

/** Aplica un body de PUT sobre el perfil actual. */
export function sanitizeProfile(body, current = DEFAULT_PROFILE) {
  const value = body && typeof body === 'object' ? body : {};
  const next = { ...current };
  if ('address' in value) next.address = clamp(value.address, 120);
  if ('name' in value) next.name = clamp(value.name, 120);
  if ('assistant' in value) next.assistant = clamp(value.assistant, 120);
  if ('language' in value) next.language = clamp(value.language, 60);
  if ('notes' in value) next.notes = clamp(value.notes, 2000);
  if ('fields' in value) next.fields = sanitizeFields(value.fields);
  return next;
}

/** Bloque de system prompt con lo que el agente sabe del usuario ('' si vacío). */
export function profilePrompt(profile) {
  const blocks = [];
  const assistant = text(profile.assistant);
  if (assistant) blocks.push(`## Cómo te llaman\n- El usuario te llama "${assistant}".`);
  const lines = [];
  if (profile.address) lines.push(`- Dirigite a la persona como: "${profile.address}".`);
  if (profile.name) lines.push(`- Nombre: ${profile.name}.`);
  if (profile.language) lines.push(`- Idioma preferido: ${profile.language}.`);
  if (profile.notes) lines.push(`- Notas: ${profile.notes}`);
  for (const [key, value] of Object.entries(profile.fields ?? {})) lines.push(`- ${key}: ${value}`);
  if (lines.length) blocks.push(`## Sobre el usuario\n${lines.join('\n')}`);
  return blocks.join('\n\n');
}
