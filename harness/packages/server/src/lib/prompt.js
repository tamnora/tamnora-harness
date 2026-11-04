import { loadInstructions, loadRules, buildStaticRulesBlock, memoryPrompt } from './core.js';

export const DEFAULT_SYSTEM_PROMPT =
  'Eres Tamnora, un asistente útil. Responde en el idioma del usuario y usa las herramientas cuando aporten valor.';

function workspacePreamble(cwd) {
  return [
    'Eres Tamnora, un agente de código local que trabaja sobre una carpeta de trabajo.',
    '',
    `Carpeta de trabajo: ${cwd}`,
    '',
    'Reglas:',
    '- Tus herramientas locales son read, list, glob, grep, write, edit, bash, fetch_url y git_status/git_diff/git_log/git_commit. Las de archivos usan rutas relativas a la carpeta de trabajo; bash se ejecuta ahí.',
    '- Con fetch_url podés abrir una URL http(s) y leer su contenido (docs, APIs, archivos remotos): no digas que no podés acceder a la web.',
    '- No podés salir de la carpeta de trabajo.',
    '- Antes de afirmar algo sobre el proyecto, inspeccionalo con las herramientas (list, glob, grep, read). No inventes archivos ni contenido.',
    '- write, edit y bash pueden requerir aprobación del usuario; si una llamada se deniega, explicá qué querías hacer en vez de reintentar en bucle.',
    '- Respondé en el idioma del usuario, de forma concisa.',
  ].join('\n');
}

/**
 * Build a `systemPromptFor(cwd)` function that composes a workspace-aware
 * system prompt: a preamble naming the working directory plus that directory's
 * own instruction files (AGENTS.md by default). Results are cached per path.
 *
 * The server previously baked a single prompt from its own cwd, so chatting in
 * another folder still described the server's project. This keeps instructions
 * scoped to the folder the session actually works in.
 *
 * @param {object} opts
 * @param {string} opts.cwd - server default workspace
 * @param {string[]} opts.files - instruction file names (e.g. ['AGENTS.md'])
 * @param {() => string} [opts.profileText] - user profile block, re-read on every call
 * @param {() => string} [opts.skillsText] - skills block, re-read on every call
 * @param {() => string} [opts.agentsText] - subagent catalog block, re-read on every call
 * @param {() => string} [opts.mcpText] - MCP tool index block, re-read on every call
 * @param {() => string} [opts.scopeText] - strict-scope block, re-read on every call
 * @param {string[]} [opts.ruleFiles] - glob patterns of project rule files
 * @param {boolean} [opts.memory] - inject the project memory block
 */
export function createPromptBuilder({ cwd, files, profileText, skillsText, agentsText, mcpText, scopeText, ruleFiles = [], memory = false }) {
  const cache = new Map();

  async function buildFor(workspace) {
    const instructions = (await loadInstructions(workspace, files)).trim();
    const base = workspacePreamble(workspace);
    let text = instructions ? `${base}\n\n---\n\n${instructions}` : base;
    if (ruleFiles.length) {
      const block = buildStaticRulesBlock(await loadRules(workspace, ruleFiles).catch(() => []));
      if (block) text = `${text}\n\n---\n\n${block}`;
    }
    return text;
  }

  return async function systemPromptFor(workspace = cwd, overrides = {}) {
    const key = workspace || cwd;
    if (!cache.has(key)) cache.set(key, buildFor(key));
    const base = await cache.get(key);
    const parts = [base];
    const profile = typeof profileText === 'function' ? String(profileText() ?? '').trim() : '';
    if (profile) parts.push(profile);
    // Un subagente puede reemplazar (o vaciar) el bloque de skills y el catálogo
    // de otros subagentes: las tools no se heredan automáticamente.
    const skillsSource = overrides.skillsText !== undefined ? overrides.skillsText : skillsText;
    const extra =
      typeof skillsSource === 'function' ? String(skillsSource() ?? '').trim() : String(skillsSource ?? '').trim();
    if (extra) parts.push(extra);
    const agentsSource = overrides.agentsText !== undefined ? overrides.agentsText : agentsText;
    const agents = typeof agentsSource === 'function' ? String(agentsSource() ?? '').trim() : String(agentsSource ?? '').trim();
    if (agents) parts.push(agents);
    const mcp = typeof mcpText === 'function' ? String(mcpText() ?? '').trim() : '';
    if (mcp) parts.push(mcp);
    if (memory) {
      const mem = memoryPrompt(key);
      if (mem) parts.push(mem);
    }
    const scope = typeof scopeText === 'function' ? String(scopeText() ?? '').trim() : '';
    if (scope) parts.push(scope);
    return parts.join('\n\n---\n\n');
  };
}
