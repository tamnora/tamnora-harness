import { resolveProviderRuntime } from '../providers/index.js';
import { extractJson } from './scorers.js';

/**
 * Build an LLM-as-judge function. Returns null when no judge model is set.
 * The judge model receives the criteria and the candidate output and must
 * reply with JSON: { "passed": boolean, "reason": string }.
 *
 * @param {{providerId?:string, model?:string, baseUrl?:string, apiKey?:string, customProviders?:object[]}} opts
 */
export function createJudge({ providerId, model, baseUrl, apiKey, customProviders = [] } = {}) {
  if (!model) return null;
  const { provider, config } = resolveProviderRuntime({ providerId, apiKey, baseUrl, customProviders });

  return async ({ criteria, output, input }) => {
    const prompt =
      'Sos un evaluador estricto. Decidí si la RESPUESTA cumple el CRITERIO.\n\n' +
      `CRITERIO: ${criteria}\n` +
      `ENTRADA: ${input ?? ''}\n` +
      `RESPUESTA: ${output ?? ''}\n\n` +
      'Respondé SOLO un JSON: {"passed": true|false, "reason": "breve"}';

    try {
      const result = await provider.streamChat(config, {
        model,
        messages: [{ role: 'user', content: prompt }],
        tools: [],
        onEvent: () => {},
      });
      const { value, error } = extractJson(result.content ?? '');
      if (error || typeof value?.passed !== 'boolean') {
        return { passed: false, detail: `juez: respuesta inválida (${error ?? 'sin "passed"'})` };
      }
      return { passed: value.passed, detail: value.reason ?? 'juez' };
    } catch (err) {
      return { passed: false, detail: `juez error: ${err.message}` };
    }
  };
}
