// Informe de `/evaluar-agents`: markdown para la tarjeta de la consola y el
// prompt que recibe el modelo. Puro (sin DOM ni fetch) para poder testearlo en
// node, igual que `chatFormat.js` o `settingsNav.js`.

/** Presupuesto que varios runtimes aplican a las instrucciones (64 KiB). */
export const INSTRUCTION_TRUNCATION_BYTES = 65536;

const LEVEL_LABEL = { ok: 'sanas', warn: 'conviene recortar', strong: 'demasiado grandes' };

function kb(bytes) {
  const n = Number(bytes) / 1024;
  return `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10} KB`;
}

function num(value) {
  return Math.round(Number(value) || 0).toLocaleString('es-AR');
}

function pct(value) {
  return Number(value).toLocaleString('es-AR', { maximumFractionDigits: 1 });
}

function cell(text) {
  return String(text ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

/**
 * Las secciones mas pesadas, de mayor a menor.
 *
 * Prefiere las **hojas** del arbol de titulos: un `##` que contiene todo el
 * archivo pesa mucho pero no dice donde cortar; sus `###` si. Acepta un archivo
 * (`{ tree, sections }`) o directamente una lista de secciones.
 */
export function heaviestSections(fileOrSections = {}, limit = 8) {
  const sections = Array.isArray(fileOrSections)
    ? fileOrSections
    : (fileOrSections.tree ?? []).filter((item) => item.leaf).length
      ? fileOrSections.tree.filter((item) => item.leaf)
      : (fileOrSections.sections ?? []);
  return [...sections]
    .filter((item) => item.level > 0 && item.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, limit);
}

function truncationLine(report) {
  const bytes = Number(report.bytes) || 0;
  if (bytes <= INSTRUCTION_TRUNCATION_BYTES) return null;
  const lost = Math.round(((bytes - INSTRUCTION_TRUNCATION_BYTES) / bytes) * 100);
  return `Un runtime que corta en 64 KiB se come el **${lost} %** del archivo: las últimas ${kb(
    bytes - INSTRUCTION_TRUNCATION_BYTES
  )} no llegan al modelo.`;
}

/** Markdown de la tarjeta que se agrega al chat antes de pedir el plan. */
export function agentsReportMarkdown(report = {}) {
  const files = Array.isArray(report.files) ? report.files : [];
  const lines = [`### Instrucciones ${LEVEL_LABEL[report.level] ?? 'del proyecto'}`];
  const ventana =
    report.percent === null || report.percent === undefined ? '' : ` · ${pct(report.percent)} % de la ventana`;
  lines.push(`**${kb(report.bytes)} · ~${num(report.tokens)} tokens${ventana}**`);

  if (files.length > 1) {
    lines.push('', '| archivo | KB | tokens | líneas |', '| --- | --- | --- | --- |');
    for (const file of files) {
      lines.push(`| \`${cell(file.file ?? file.path)}\` | ${kb(file.bytes)} | ${num(file.tokens)} | ${num(file.lines)} |`);
    }
  } else if (files[0]) {
    const file = files[0];
    lines.push(
      `\`${cell(file.file ?? file.path)}\` · ${num(file.lines)} líneas · ${num(file.fences)} bloques de código` +
        (file.duplicates?.length ? ` · ${file.duplicates.length} título(s) repetido(s)` : '')
    );
  }

  const truncation = truncationLine(report);
  if (truncation) lines.push('', `⚠ ${truncation}`);

  const heavy = files
    .flatMap((file) => heaviestSections(file, 8))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 8);
  if (heavy.length) {
    lines.push('', '| sección más pesada | desde | KB | tokens |', '| --- | --- | --- | --- |');
    for (const item of heavy) {
      lines.push(`| ${cell(item.heading)} | línea ${num(item.startLine)} | ${kb(item.bytes)} | ${num(item.tokens)} |`);
    }
  }

  const rules = Array.isArray(report.rules) ? report.rules : [];
  if (rules.length) {
    lines.push('', `Reglas por path declaradas: ${rules.map((rule) => `\`${rule.id}\``).join(', ')}.`);
  }

  if (report.level === 'ok') {
    lines.push('', 'Está en un tamaño sano: no hace falta partirlo. Igual conviene revisar que todo aplique a cada turno.');
  } else {
    lines.push(
      '',
      '**Siguiente paso**: el modelo arma el plan (índice corto en `AGENTS.md` + detalle en `docs/` + reglas por path en `.tamnora/rules/`). No escribe nada hasta que le des el OK.'
    );
  }
  return lines.join('\n');
}

function fileSummary(file) {
  return `- \`${file.file ?? file.path}\`: ${kb(file.bytes)} (~${num(file.tokens)} tokens), ${num(
    file.lines
  )} líneas, ${num(file.fences)} bloques de código.`;
}

function sectionsSummary(file, limit = 6) {
  const heavy = heaviestSections(file, limit);
  if (!heavy.length) return '';
  return heavy.map((item) => `  - «${item.heading}» (desde la línea ${item.startLine}, ${kb(item.bytes)})`).join('\n');
}

/**
 * Prompt para el modelo. Sin `apply` pide un plan y prohibe escribir; con
 * `apply` ejecuta el corte que la persona ya aprobo.
 */
export function agentsSplitPrompt(report = {}, { apply = false } = {}) {
  const files = Array.isArray(report.files) ? report.files : [];
  const rules = Array.isArray(report.rules) ? report.rules : [];
  const blocks = [apply ? 'Aprobé el plan: aplicá el corte de las instrucciones del proyecto.' : 'Quiero achicar las instrucciones del proyecto sin perder información.'];
  blocks.push('');
  blocks.push('Medición actual:');
  for (const file of files) {
    blocks.push(fileSummary(file));
    const sections = sectionsSummary(file);
    if (sections) blocks.push(sections);
  }
  if (report.percent !== null && report.percent !== undefined) {
    blocks.push(`- Ocupan ${pct(report.percent)} % de la ventana del modelo activo.`);
  }
  blocks.push(
    rules.length
      ? `- Reglas por path ya declaradas: ${rules.map((rule) => `\`${rule.id}\` (${rule.paths.join(', ')})`).join('; ')}.`
      : '- No hay reglas por path declaradas todavía (`.tamnora/rules/*.md`).'
  );
  blocks.push('');
  if (apply) {
    blocks.push(
      'Pasos:',
      '1. Leé el archivo por tramos con `read` (offset/limit) en vez de cargarlo entero.',
      '2. Reescribí `AGENTS.md` como índice corto: comandos, mapa del repo y las reglas que valen en todos los turnos.',
      '3. Mové el detalle que sacaste a `docs/<tema>.md` (se lee cuando hace falta) o a `.tamnora/rules/<tema>.md` con frontmatter `paths:` (se inyecta solo cuando una tool toca esos archivos).',
      '4. No borres contenido: cada sección que saca de `AGENTS.md` tiene que quedar en algún archivo nuevo. Si dudás, preguntá con `ask_user`.',
      '5. Al final mostrame el antes/después (KB y tokens) y qué archivo quedó con qué.'
    );
  } else {
    blocks.push(
      'Armá un plan para partirlo, sin escribir nada todavía:',
      '1. Leé el archivo por tramos con `read` (offset/limit) — no lo cargues entero.',
      '2. Decidí qué tiene que quedar en `AGENTS.md` (índice corto + lo que aplica a cada turno) y qué se va a `docs/<tema>.md`, a `.tamnora/rules/<tema>.md` con frontmatter `paths:` o a una skill.',
      '3. Mostrame el plan con `show_plan`: archivos a crear, qué se mueve y cuánto baja `AGENTS.md`.',
      'No edites ni crees archivos hasta que te dé el OK.'
    );
  }
  return blocks.join('\n');
}
