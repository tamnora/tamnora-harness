// Agent modes: preset tool sets + system-prompt guidance. `agent` can change
// the workspace; `plan` is read-only and answers with a plan.

export const MODES = {
  agent: {
    id: 'agent',
    label: 'Build',
    description: 'Lee, escribe y ejecuta comandos en el workspace.',
    tools: null,
    systemPrompt: '',
  },
  plan: {
    id: 'plan',
    label: 'Plan',
    description: 'Solo lectura: investiga y propone un plan, sin modificar nada.',
    tools: [
      'read',
      'list',
      'glob',
      'grep',
      'fetch_url',
      'speak',
      'screenshot',
      'console_errors',
      'preview_url',
      'ask_user',
      'offer_choices',
      'show_plan',
      'show_chart',
      'git_status',
      'git_diff',
      'git_log',
    ],
    systemPrompt:
      'Estás en modo PLAN: no modifiques archivos ni ejecutes comandos. Investigá el proyecto con las herramientas de solo lectura y respondé con un plan concreto y accionable.',
  },
  voice: {
    id: 'voice',
    label: 'Voz',
    description: 'Conversación por voz y notas: como Plan, pero solo crea/edita .md y .json.',
    tools: [
      'read',
      'list',
      'glob',
      'grep',
      'fetch_url',
      'speak',
      'screenshot',
      'console_errors',
      'preview_url',
      'ask_user',
      'offer_choices',
      'show_plan',
      'show_chart',
      'git_status',
      'git_diff',
      'git_log',
      'write',
      'edit',
    ],
    writeExtensions: ['.md', '.json'],
    systemPrompt:
      'Estás en modo VOZ: una conversación hablada con el usuario, breve y natural (tus respuestas se leen en voz alta). ' +
      'No ejecutes comandos. Podés investigar el proyecto con las herramientas de solo lectura y SOLO podés crear o editar archivos .md y .json ' +
      '(notas, ideas, listas, datos). Nunca toques otro tipo de archivo; si el usuario pide modificar código, decíselo y ofrecele hacerlo en modo Build.',
  },
};

export const MODE_IDS = Object.keys(MODES);

export function resolveMode(id) {
  return MODES[id] ?? MODES.agent;
}
