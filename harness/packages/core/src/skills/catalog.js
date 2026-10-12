// Catalogo curado de skills sugeridas. Se instalan (copian su SKILL.md a la
// casa) deshabilitadas; el usuario las habilita desde la consola.

export const SKILLS_CATALOG = [
  {
    id: 'browser-qa',
    name: 'QA de webs',
    description: 'Verifica una web en el navegador headless antes de darla por buena.',
    when: 'cuando toques HTML/CSS/JS de una web o necesites confirmar que renderiza',
    body: `# QA de webs

Cuando trabajes en una web, verificala en el navegador antes de dar el cambio por terminado.

1. Levantá el dev server (pestaña procs o \`bash\`) y anotá el puerto.
2. Sacá una captura con la tool \`screenshot\` sobre la URL local.
3. Revisá el resultado y los errores de consola con \`console_errors\`.
4. Si hay errores, corregí y repetí. No des por bueno un cambio sin una captura limpia.
5. Para webs con JavaScript o Cloudflare que \`fetch_url\` no puede leer, usá \`screenshot\`/\`console_errors\`.`,
  },
  {
    id: 'git-commits',
    name: 'Commits del repo',
    description: 'Convenciones de mensajes de commit y qué no commitear.',
    when: 'cuando vayas a proponer o preparar un commit',
    body: `# Commits

- Mensajes en español, con prefijos tipo \`feat:\`, \`fix:\`, \`docs:\`, \`chore(release):\`.
- Una unidad lógica por commit; no mezcles refactors con features.
- Antes de commitear, revisá \`git status\` y \`git diff\`; commiteá solo lo que corresponde.
- Nunca agregues \`.tamnora/\`, \`tamnora.json\`, \`.env*\`, \`.npmrc\` ni \`*.db\`.
- No commitees, hagas push ni abras PRs si el usuario no lo pidió.`,
  },
  {
    id: 'code-review',
    name: 'Revisión de cambios',
    description: 'Revisa el diff antes de commitear buscando riesgos y secretos.',
    when: 'antes de commitear o cuando el usuario pida una revisión',
    body: `# Revisión de cambios

- Leé el diff completo con \`git_diff\`.
- Buscá: secretos o claves hardcodeadas, rutas que se salen del workspace, cambios no pedidos, logs de datos sensibles.
- Confirmá que cada cambio responde al pedido; si hay refactors de más, señalalo.
- Verificá que el código nuevo tenga su test si el repo usa tests.
- Devolvé un resumen breve con hallazgos y, si está todo bien, decilo explícitamente.`,
  },
  {
    id: 'static-landing',
    name: 'Landing estática',
    description: 'Arma una página estática sin dependencias ni build.',
    when: 'cuando pidan una landing o página simple',
    body: `# Landing estática

- \`index.html\` + \`styles.css\` (y \`script.js\` solo si hace falta). Sin frameworks ni build.
- CSS moderno: variables, grid/flex, responsive con una columna en mobile.
- Accesibilidad: \`lang\`, \`alt\` en imágenes, contraste y foco visible.
- Sin errores de consola: verificalo con \`screenshot\`/\`console_errors\`.

## Cierre
Al terminar, levantá el sitio y confirmá con una captura que se ve bien en adaptable y en móvil.`,
  },
  {
    id: 'changelog',
    name: 'Changelog',
    description: 'Mantiene CHANGELOG.md con entradas claras.',
    when: 'cuando haya cambios que el usuario quiera registrar en el changelog',
    body: `# Changelog

- Mantené una sección \`## [No publicado]\` (o \`Unreleased\`) arriba con \`### Agregado\`, \`### Cambiado\`, \`### Corregido\`.
- Entradas en imperativo y orientadas al usuario, no al archivo tocado.
- Al publicar, mové lo de "No publicado" a la versión con fecha \`YYYY-MM-DD\`.
- No dupliques entradas ni describas detalles internos irrelevantes.`,
  },
];

/** Entrada del catalogo de skills por id. */
export function skillCatalogEntry(id) {
  return SKILLS_CATALOG.find((item) => item.id === id) ?? null;
}
