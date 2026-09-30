import { useState, useEffect, useCallback } from 'react';
import { SYSTEM_PROMPT } from '@/lib/models';
import { BUILT_IN_SKILLS } from '@/lib/skills';
import { BUILT_IN_TOOLS } from '@/lib/tools';

const STORAGE_KEY = 'tamnora-settings-v2';

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function buildInitialState(saved) {
  const providerId = saved?.providerId ?? 'openrouter';

  // Per-provider API keys / base URL overrides (migrates the old single-key shape).
  const providerApiKeys = { ...(saved?.providerApiKeys ?? {}) };
  const providerBaseUrls = { ...(saved?.providerBaseUrls ?? {}) };
  if (saved?.providerApiKey && !providerApiKeys[providerId]) {
    providerApiKeys[providerId] = saved.providerApiKey;
  }
  if (saved?.providerBaseUrl && !providerBaseUrls[providerId]) {
    providerBaseUrls[providerId] = saved.providerBaseUrl;
  }

  return {
    systemPrompt: saved?.systemPrompt ?? SYSTEM_PROMPT,
    activeSkillId: saved?.activeSkillId ?? 'default',
    customSkills: saved?.customSkills ?? [],
    // Tools: merge built-in enabled state with saved preferences
    tools: BUILT_IN_TOOLS.map((t) => {
      const savedTool = saved?.tools?.find((s) => s.id === t.id);
      return savedTool ? { ...t, enabled: savedTool.enabled } : t;
    }),
    // User-defined webhook tools
    webhookTools: saved?.webhookTools ?? [],
    // MCP servers (Streamable HTTP)
    mcpServers: saved?.mcpServers ?? [],
    // User-defined custom providers (url + manual model list)
    customProviders: saved?.customProviders ?? [],
    // AI provider configuration
    providerId,
    providerApiKeys,
    providerBaseUrls,
    // Manual model lists per provider (id -> string[])
    providerModels: saved?.providerModels ?? {},
    // User-configured location for local-aware answers (empty = auto-detect)
    userLocation: saved?.userLocation ?? '',
    // Font size (px), range 12-22
    fontSize: saved?.fontSize ?? 16,
  };
}

/**
 * Manages all user-configurable settings:
 *   - systemPrompt: the active system prompt sent to the model
 *   - skills: built-in + custom presets for quick prompt switching
 *   - tools: enabled MCP-style tools (built-in + webhook)
 * Settings are persisted to localStorage.
 */
export function useSettings() {
  const [state, setState] = useState(() => buildInitialState(loadFromStorage()));

  // Persist to localStorage on every change
  useEffect(() => {
    const toSave = {
      systemPrompt: state.systemPrompt,
      activeSkillId: state.activeSkillId,
      customSkills: state.customSkills,
      tools: state.tools.map(({ id, enabled }) => ({ id, enabled })),
      webhookTools: state.webhookTools,
      mcpServers: state.mcpServers,
      customProviders: state.customProviders,
      providerId: state.providerId,
      providerApiKeys: state.providerApiKeys,
      providerBaseUrls: state.providerBaseUrls,
      providerModels: state.providerModels,
      userLocation: state.userLocation,
      fontSize: state.fontSize,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  }, [state]);

  const setSystemPrompt = useCallback((prompt) => {
    setState((s) => ({ ...s, systemPrompt: prompt, activeSkillId: 'custom' }));
  }, []);

  const applySkill = useCallback((skillId) => {
    const allSkills = [...BUILT_IN_SKILLS, ...(loadFromStorage()?.customSkills ?? [])];
    const skill = allSkills.find((s) => s.id === skillId);
    if (!skill) return;
    setState((s) => ({
      ...s,
      systemPrompt: skill.prompt,
      activeSkillId: skillId,
    }));
  }, []);

  const saveCustomSkill = useCallback((skill) => {
    setState((s) => {
      const existing = s.customSkills.findIndex((c) => c.id === skill.id);
      const updated =
        existing >= 0
          ? s.customSkills.map((c) => (c.id === skill.id ? skill : c))
          : [...s.customSkills, { ...skill, builtIn: false }];
      return { ...s, customSkills: updated };
    });
  }, []);

  const deleteCustomSkill = useCallback((skillId) => {
    setState((s) => ({
      ...s,
      customSkills: s.customSkills.filter((c) => c.id !== skillId),
      activeSkillId: s.activeSkillId === skillId ? 'default' : s.activeSkillId,
    }));
  }, []);

  const setToolEnabled = useCallback((toolId, enabled) => {
    setState((s) => ({
      ...s,
      tools: s.tools.map((t) => (t.id === toolId ? { ...t, enabled } : t)),
    }));
  }, []);

  const saveWebhookTool = useCallback((tool) => {
    setState((s) => {
      const existing = s.webhookTools.findIndex((t) => t.id === tool.id);
      const updated =
        existing >= 0
          ? s.webhookTools.map((t) => (t.id === tool.id ? tool : t))
          : [...s.webhookTools, tool];
      return { ...s, webhookTools: updated };
    });
  }, []);

  const deleteWebhookTool = useCallback((toolId) => {
    setState((s) => ({
      ...s,
      webhookTools: s.webhookTools.filter((t) => t.id !== toolId),
    }));
  }, []);

  const setProviderId = useCallback((providerId) => {
    setState((s) => ({ ...s, providerId }));
  }, []);

  const setProviderKey = useCallback((providerId, key) => {
    setState((s) => ({
      ...s,
      providerApiKeys: { ...s.providerApiKeys, [providerId]: key },
    }));
  }, []);

  const setProviderBaseUrl = useCallback((providerId, url) => {
    setState((s) => ({
      ...s,
      providerBaseUrls: { ...s.providerBaseUrls, [providerId]: url },
    }));
  }, []);

  const setProviderModels = useCallback((providerId, models) => {
    setState((s) => ({
      ...s,
      providerModels: { ...s.providerModels, [providerId]: models },
    }));
  }, []);

  const saveMcpServer = useCallback((server) => {
    setState((s) => {
      const existing = s.mcpServers.findIndex((m) => m.id === server.id);
      const mcpServers =
        existing >= 0
          ? s.mcpServers.map((m) => (m.id === server.id ? server : m))
          : [...s.mcpServers, server];
      return { ...s, mcpServers };
    });
  }, []);

  const deleteMcpServer = useCallback((serverId) => {
    setState((s) => ({
      ...s,
      mcpServers: s.mcpServers.filter((m) => m.id !== serverId),
    }));
  }, []);

  const saveCustomProvider = useCallback((provider) => {
    setState((s) => {
      const existing = s.customProviders.findIndex((c) => c.id === provider.id);
      const customProviders =
        existing >= 0
          ? s.customProviders.map((c) => (c.id === provider.id ? provider : c))
          : [...s.customProviders, provider];
      return { ...s, customProviders };
    });
  }, []);

  const deleteCustomProvider = useCallback((providerId) => {
    setState((s) => {
      const providerApiKeys = { ...s.providerApiKeys };
      const providerBaseUrls = { ...s.providerBaseUrls };
      delete providerApiKeys[providerId];
      delete providerBaseUrls[providerId];
      return {
        ...s,
        customProviders: s.customProviders.filter((c) => c.id !== providerId),
        providerId: s.providerId === providerId ? 'openrouter' : s.providerId,
        providerApiKeys,
        providerBaseUrls,
      };
    });
  }, []);

  const setUserLocation = useCallback((location) => {
    setState((s) => ({ ...s, userLocation: location }));
  }, []);

  const setFontSize = useCallback((size) => {
    setState((s) => ({ ...s, fontSize: Math.min(22, Math.max(12, size)) }));
  }, []);

  // The full list of active tool definitions to send to the API
  const activeToolDefinitions = [
    ...state.tools.filter((t) => t.enabled).map((t) => t.definition),
    ...state.webhookTools.filter((t) => t.enabled).map((t) => t.definition),
  ];

  const allSkills = [...BUILT_IN_SKILLS, ...state.customSkills];

  return {
    systemPrompt: state.systemPrompt,
    activeSkillId: state.activeSkillId,
    allSkills,
    customSkills: state.customSkills,
    tools: state.tools,
    webhookTools: state.webhookTools,
    mcpServers: state.mcpServers,
    customProviders: state.customProviders,
    providerId: state.providerId,
    providerApiKey: state.providerApiKeys[state.providerId] ?? '',
    providerBaseUrl: state.providerBaseUrls[state.providerId] ?? '',
    providerApiKeys: state.providerApiKeys,
    providerBaseUrls: state.providerBaseUrls,
    providerModels: state.providerModels,
    activeToolDefinitions,
    userLocation: state.userLocation,
    fontSize: state.fontSize,
    setSystemPrompt,
    applySkill,
    saveCustomSkill,
    deleteCustomSkill,
    setToolEnabled,
    saveWebhookTool,
    deleteWebhookTool,
    saveMcpServer,
    deleteMcpServer,
    saveCustomProvider,
    deleteCustomProvider,
    setProviderId,
    setProviderKey,
    setProviderBaseUrl,
    setProviderModels,
    setUserLocation,
    setFontSize,
  };
}
