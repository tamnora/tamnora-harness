import { useState, useEffect } from 'react';
import { listProviderModels } from '@/lib/providers';

/**
 * Fetches the model list from the active provider (OpenRouter,
 * OpenAI-compatible, Ollama or a custom provider). Re-runs when the provider
 * settings change.
 *
 * @param {{providerId?:string, providerApiKey?:string, providerBaseUrl?:string,
 *          customProviders?:object[]}} providerSettings
 */
export function useModels({
  providerId,
  providerApiKey,
  providerBaseUrl,
  customProviders = [],
  providerModels = {},
} = {}) {
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const customKey = JSON.stringify(customProviders);
  const modelsKey = JSON.stringify(providerModels);

  useEffect(() => {
    let cancelled = false;
    setModels([]);
    setLoading(true);
    setError(null);

    listProviderModels({
      providerId,
      apiKey: providerApiKey,
      baseUrl: providerBaseUrl,
      customProviders,
      providerModels,
    })
      .then((list) => {
        if (!cancelled) setModels(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setModels([]);
          setError(err?.message ?? 'No se pudieron cargar los modelos');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- customProviders/providerModels se comparan por JSON key
  }, [providerId, providerApiKey, providerBaseUrl, customKey, modelsKey]);

  return { models, loading, error };
}
