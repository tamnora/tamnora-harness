import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Header } from '@/components/Header';
import { ChatMessages } from '@/components/ChatMessages';
import { ChatInput } from '@/components/ChatInput';
import { SettingsModal } from '@/components/SettingsModal';
import { useChat } from '@/hooks/useChat';
import { useTheme } from '@/hooks/useTheme';
import { useModels } from '@/hooks/useModels';
import { useSettings } from '@/hooks/useSettings';
import { useMcp } from '@/hooks/useMcp';
import { PROVIDER_META } from '@/lib/providers';

export default function App() {
  const { dark, toggle } = useTheme();
  const [modelId, setModelId] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const settings = useSettings();

  // Apply font size to the entire document
  useEffect(() => {
    document.documentElement.style.fontSize = `${settings.fontSize}px`;
  }, [settings.fontSize]);

  const { models, loading: modelsLoading, error: modelsError } = useModels({
    providerId: settings.providerId,
    providerApiKey: settings.providerApiKey,
    providerBaseUrl: settings.providerBaseUrl,
    customProviders: settings.customProviders,
    providerModels: settings.providerModels,
  });

  const mcp = useMcp(settings.mcpServers);

  const providerOptions = useMemo(
    () => [
      ...PROVIDER_META.map((p) => ({ id: p.id, label: p.label })),
      ...settings.customProviders.map((c) => ({ id: c.id, label: c.label || c.baseUrl })),
    ],
    [settings.customProviders]
  );

  const { messages, streaming, sendMessage, reset, downloadConversation } = useChat({
    systemPrompt: settings.systemPrompt,
    toolDefinitions: [...settings.activeToolDefinitions, ...mcp.definitions],
    webhookTools: settings.webhookTools,
    userLocation: settings.userLocation,
    mcp: mcp.client,
    provider: {
      providerId: settings.providerId,
      apiKey: settings.providerApiKey,
      baseUrl: settings.providerBaseUrl,
      customProviders: settings.customProviders,
    },
  });

  // Persist model choice and prefer "Free Models Router" on first load
  const handleModelChange = useCallback((id) => {
    setModelId(id);
    localStorage.setItem('tamnora-preferred-model', id);
  }, []);

  useEffect(() => {
    if (!modelsLoading && models.length > 0) {
      const saved = localStorage.getItem('tamnora-preferred-model');
      const preferred = saved && models.find((m) => m.id === saved)
        ? saved
        : models.find((m) => /router/i.test(m.label))?.id ?? models[0].id;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza con la carga async de modelos
      setModelId(preferred);
    } else if (!modelsLoading) {
      setModelId('');
    }
  }, [models, modelsLoading]);

  // Reset chat when model changes (but not on initial mount)
  const prevModelRef = useRef(null);
  useEffect(() => {
    if (prevModelRef.current !== null && prevModelRef.current !== modelId) {
      reset();
    }
    prevModelRef.current = modelId;
  }, [modelId, reset]);

  // Reset chat when system prompt changes (but not on initial mount)
  const prevPromptRef = useRef(settings.systemPrompt);
  useEffect(() => {
    if (prevPromptRef.current !== settings.systemPrompt) {
      prevPromptRef.current = settings.systemPrompt;
      reset();
    }
  }, [settings.systemPrompt, reset]);

  const effectiveModelId = modelId || models[0]?.id || '';
  const hasMessages = messages.filter((m) => m.role !== 'system').length > 0;

  return (
    <div className="flex flex-col h-dvh max-w-4xl mx-auto">
      <Header
        dark={dark}
        onToggleTheme={toggle}
        modelId={effectiveModelId}
        onModelChange={handleModelChange}
        onReset={reset}
        onDownload={downloadConversation}
        hasMessages={hasMessages}
        models={models}
        modelsLoading={modelsLoading}
        modelsError={modelsError}
        providers={providerOptions}
        providerId={settings.providerId}
        onProviderChange={settings.setProviderId}
        onOpenSettings={() => setSettingsOpen(true)}
        activeSkillName={settings.allSkills.find((s) => s.id === settings.activeSkillId)?.name}
        fontSize={settings.fontSize}
        onFontSizeChange={settings.setFontSize}
      />

      <ChatMessages messages={messages} streaming={streaming} />

      <ChatInput onSend={sendMessage} streaming={streaming} modelId={effectiveModelId} models={models} />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        systemPrompt={settings.systemPrompt}
        setSystemPrompt={settings.setSystemPrompt}
        activeSkillId={settings.activeSkillId}
        allSkills={settings.allSkills}
        applySkill={settings.applySkill}
        saveCustomSkill={settings.saveCustomSkill}
        deleteCustomSkill={settings.deleteCustomSkill}
        tools={settings.tools}
        webhookTools={settings.webhookTools}
        setToolEnabled={settings.setToolEnabled}
        saveWebhookTool={settings.saveWebhookTool}
        deleteWebhookTool={settings.deleteWebhookTool}
        mcpServers={settings.mcpServers}
        saveMcpServer={settings.saveMcpServer}
        deleteMcpServer={settings.deleteMcpServer}
        providerId={settings.providerId}
        providerApiKey={settings.providerApiKey}
        providerBaseUrl={settings.providerBaseUrl}
        providerApiKeys={settings.providerApiKeys}
        providerModels={settings.providerModels}
        customProviders={settings.customProviders}
        saveCustomProvider={settings.saveCustomProvider}
        deleteCustomProvider={settings.deleteCustomProvider}
        setProviderId={settings.setProviderId}
        setProviderKey={settings.setProviderKey}
        setProviderBaseUrl={settings.setProviderBaseUrl}
        setProviderModels={settings.setProviderModels}
        userLocation={settings.userLocation}
        setUserLocation={settings.setUserLocation}
      />
    </div>
  );
}

