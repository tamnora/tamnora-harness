import { useState, useEffect } from 'react';
import { buildMcpRegistry } from '@/lib/mcp';

/**
 * Connects to the enabled MCP servers and exposes their tools as
 * OpenAI-schema definitions plus a client that routes tool calls.
 *
 * @param {object[]} servers - MCP server configs ({ id, name, url, enabled })
 */
export function useMcp(servers = []) {
  const [registry, setRegistry] = useState(null);
  const [loading, setLoading] = useState(false);

  const key = JSON.stringify(
    servers.map(({ id, url, enabled }) => ({ id, url, enabled }))
  );

  useEffect(() => {
    let cancelled = false;
    const enabled = servers.filter((s) => s.enabled);

    if (enabled.length === 0) {
      setRegistry(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    buildMcpRegistry(servers)
      .then((reg) => {
        if (!cancelled) setRegistry(reg);
      })
      .catch(() => {
        if (!cancelled) setRegistry(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reconecta solo cuando cambia la config de servidores
  }, [key]);

  return {
    definitions: registry?.definitions ?? [],
    client: registry,
    errors: registry?.errors ?? [],
    loading,
  };
}
