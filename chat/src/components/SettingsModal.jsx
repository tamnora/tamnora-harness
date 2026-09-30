import { useState, useId, useRef } from 'react';
import { X, Plus, Trash2, Save, Zap, BookOpen, Wrench, RotateCcw, MapPin, Server, RefreshCw, FolderOpen, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Modal } from '@/components/ui/modal';
import { cn } from '@/lib/utils';
import { SYSTEM_PROMPT } from '@/lib/models';
import { PROVIDER_META, testProviderConnection } from '@/lib/providers';
import { connectMcpServer } from '@/lib/mcp';
import { useLocalFiles } from '@/hooks/useLocalFiles';

const TABS = [
  { id: 'provider', label: 'Proveedor', icon: Server },
  { id: 'prompt', label: 'System Prompt', icon: BookOpen },
  { id: 'skills', label: 'Skills', icon: Zap },
  { id: 'tools', label: 'Tools (MCP)', icon: Wrench },
  { id: 'location', label: 'Ubicación', icon: MapPin },
];

// ---------------------------------------------------------------------------
// Root modal
// ---------------------------------------------------------------------------
export function SettingsModal({
  open,
  onClose,
  systemPrompt,
  setSystemPrompt,
  activeSkillId,
  allSkills,
  applySkill,
  saveCustomSkill,
  deleteCustomSkill,
  tools,
  webhookTools,
  setToolEnabled,
  saveWebhookTool,
  deleteWebhookTool,
  mcpServers,
  saveMcpServer,
  deleteMcpServer,
  providerId,
  providerApiKeys,
  providerBaseUrls,
  providerModels,
  customProviders,
  saveCustomProvider,
  deleteCustomProvider,
  setProviderId,
  setProviderKey,
  setProviderBaseUrl,
  setProviderModels,
  userLocation,
  setUserLocation,
}) {
  const [tab, setTab] = useState('provider');
  const localFiles = useLocalFiles();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />

      {/* Dialog */}
      <div className="relative z-10 w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-xl border border-border bg-background shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
          <h2 className="text-base font-semibold">Configuración</h2>
          <Button variant="icon" size="icon" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-5 pt-3 shrink-0">
          {TABS.map(({ id, label, icon }) => {
            const Icon = icon;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors',
                  tab === id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'provider' && (
            <ProviderTab
              providerId={providerId}
              providerApiKeys={providerApiKeys}
              providerBaseUrls={providerBaseUrls}
              providerModels={providerModels}
              customProviders={customProviders}
              saveCustomProvider={saveCustomProvider}
              deleteCustomProvider={deleteCustomProvider}
              setProviderId={setProviderId}
              setProviderKey={setProviderKey}
              setProviderBaseUrl={setProviderBaseUrl}
              setProviderModels={setProviderModels}
            />
          )}
          {tab === 'prompt' && (
            <PromptTab
              systemPrompt={systemPrompt}
              setSystemPrompt={setSystemPrompt}
            />
          )}
          {tab === 'skills' && (
            <SkillsTab
              allSkills={allSkills}
              activeSkillId={activeSkillId}
              applySkill={applySkill}
              saveCustomSkill={saveCustomSkill}
              deleteCustomSkill={deleteCustomSkill}
            />
          )}
          {tab === 'tools' && (
            <ToolsTab
              tools={tools}
              webhookTools={webhookTools}
              setToolEnabled={setToolEnabled}
              saveWebhookTool={saveWebhookTool}
              deleteWebhookTool={deleteWebhookTool}
              mcpServers={mcpServers}
              saveMcpServer={saveMcpServer}
              deleteMcpServer={deleteMcpServer}
              localFiles={localFiles}
            />
          )}
          {tab === 'location' && (
            <LocationTab
              userLocation={userLocation}
              setUserLocation={setUserLocation}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Proveedor
// ---------------------------------------------------------------------------
function ProviderTab({
  providerId,
  providerApiKeys,
  providerBaseUrls,
  providerModels,
  customProviders,
  saveCustomProvider,
  deleteCustomProvider,
  setProviderId,
  setProviderKey,
  setProviderBaseUrl,
  setProviderModels,
}) {
  const [formId, setFormId] = useState(null); // id del proveedor con el formulario abierto
  const [customEditor, setCustomEditor] = useState(null); // null | 'new' | proveedor

  const allProviders = [
    ...PROVIDER_META,
    ...customProviders.map((c) => ({
      id: c.id,
      label: c.label,
      defaultBaseUrl: c.baseUrl,
      requiresKey: true,
      custom: true,
    })),
  ];
  const formMeta = allProviders.find((p) => p.id === formId);

  function openProviderForm(p) {
    if (p.custom) {
      setFormId(null);
      setCustomEditor(customProviders.find((c) => c.id === p.id) ?? null);
    } else {
      setCustomEditor(null);
      setFormId(p.id);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        Elegí el backend de IA. OpenRouter ofrece modelos gratuitos; DeepSeek, Groq,
        Mistral, OpenAI y otros usan su API compatible; Ollama usa tus modelos locales.
        La clave y la URL se guardan por proveedor. Hacé click en uno para configurarlo.
      </p>

      <div role="radiogroup" className="flex flex-col gap-2">
        {allProviders.map((p) => {
          const active = providerId === p.id;
          return (
            <div
              key={p.id}
              role="radio"
              aria-checked={active}
              tabIndex={0}
              onClick={() => openProviderForm(p)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openProviderForm(p);
                }
              }}
              className={cn(
                'flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-muted-foreground/40'
              )}
            >
              <span
                className={cn(
                  'size-4 shrink-0 rounded-full border-2 flex items-center justify-center',
                  active ? 'border-primary' : 'border-muted-foreground/40'
                )}
              >
                {active && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{p.label}</span>
                  {p.custom && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                      personalizado
                    </span>
                  )}
                  {active && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                      activo
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground truncate">{p.defaultBaseUrl}</div>
              </div>
              {p.custom && (
                <div className="flex gap-1 shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    title="Editar proveedor"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFormId(null);
                      setCustomEditor(customProviders.find((c) => c.id === p.id));
                    }}
                  >
                    <Save className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 text-destructive hover:text-destructive"
                    title="Eliminar proveedor"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteCustomProvider(p.id);
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => {
          setFormId(null);
          setCustomEditor('new');
        }}
      >
        <Plus className="size-3.5 mr-1" />
        Agregar proveedor personalizado
      </Button>

      {formMeta && (
        <Modal
          key={formMeta.id}
          onClose={() => setFormId(null)}
          title={formMeta.label}
          description={formMeta.defaultBaseUrl}
          footer={
            <>
              <Button variant="outline" size="sm" onClick={() => setFormId(null)}>
                Cerrar
              </Button>
              {providerId === formMeta.id ? (
                <span className="text-xs text-muted-foreground">Ya es el proveedor activo</span>
              ) : (
                <Button
                  size="sm"
                  onClick={() => {
                    setProviderId(formMeta.id);
                    setFormId(null);
                  }}
                >
                  <Check className="size-3.5 mr-1" />
                  Usar este proveedor
                </Button>
              )}
            </>
          }
        >
          <ProviderForm
            meta={formMeta}
            apiKey={providerApiKeys[formMeta.id] ?? ''}
            baseUrl={providerBaseUrls[formMeta.id] ?? ''}
            models={providerModels[formMeta.id] ?? []}
            onKeyChange={(key) => setProviderKey(formMeta.id, key)}
            onBaseUrlChange={(url) => setProviderBaseUrl(formMeta.id, url)}
            onModelsChange={(models) => setProviderModels(formMeta.id, models)}
            customProviders={customProviders}
            providerModels={providerModels}
          />
        </Modal>
      )}

      {customEditor !== null && (
        <Modal
          onClose={() => setCustomEditor(null)}
          title={customEditor === 'new' ? 'Nuevo proveedor' : 'Editar proveedor'}
          description={customEditor === 'new' ? undefined : customEditor.label}
        >
          <CustomProviderEditor
            provider={customEditor === 'new' ? null : customEditor}
            apiKey={customEditor === 'new' ? '' : providerApiKeys[customEditor.id] ?? ''}
            onSave={(def, apiKey) => {
              saveCustomProvider(def);
              if (apiKey !== undefined) setProviderKey(def.id, apiKey);
              setProviderId(def.id);
              setCustomEditor(null);
            }}
            onDelete={
              customEditor === 'new'
                ? null
                : () => {
                    deleteCustomProvider(customEditor.id);
                    setCustomEditor(null);
                  }
            }
            onCancel={() => setCustomEditor(null)}
          />
        </Modal>
      )}
    </div>
  );
}

function ProviderForm({
  meta,
  apiKey,
  baseUrl,
  models,
  onKeyChange,
  onBaseUrlChange,
  onModelsChange,
  customProviders,
  providerModels,
}) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const keyId = useId();
  const urlId = useId();

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(
        await testProviderConnection({
          providerId: meta.id,
          apiKey,
          baseUrl,
          customProviders,
          providerModels,
        })
      );
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {meta.requiresKey && (
        <div className="flex flex-col gap-1">
          <label htmlFor={keyId} className="text-xs font-medium">
            API Key de {meta.label}
          </label>
          <input
            id={keyId}
            type="password"
            autoComplete="new-password"
            name="tamnora-provider-key"
            value={apiKey}
            onChange={(e) => onKeyChange(e.target.value)}
            placeholder={meta.id === 'openrouter' ? 'Vacío = usa la clave del .env' : 'sk-...'}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className="text-xs text-muted-foreground">
            Se guarda en el localStorage de este navegador.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={urlId} className="text-xs font-medium">Base URL (opcional)</label>
        <input
          id={urlId}
          value={baseUrl}
          onChange={(e) => onBaseUrlChange(e.target.value)}
          placeholder={meta.defaultBaseUrl}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="text-xs text-muted-foreground">
          Dejá vacío para usar el valor por defecto del proveedor.
        </p>
      </div>

      <ProviderModelsField models={models} onChange={onModelsChange} />

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleTest} disabled={testing}>
            <RefreshCw className={cn('size-3.5 mr-1', testing && 'animate-spin')} />
            Probar conexión
          </Button>
          {testResult && (
            <span
              className={cn(
                'text-xs',
                testResult.ok ? 'text-green-600' : 'text-destructive'
              )}
            >
              {testResult.ok
                ? testResult.source === 'manual'
                  ? `Sin endpoint /models, pero hay ${testResult.count} modelo(s) manual(es)`
                  : `Conexión OK · ${testResult.count} modelo(s)`
                : `Error: ${testResult.error}`}
            </span>
          )}
        </div>
        {testResult?.note && (
          <p className="text-xs text-muted-foreground">{testResult.note}</p>
        )}
      </div>
    </div>
  );
}

function ProviderModelsField({ models, onChange }) {
  const modelsId = useId();
  const [text, setText] = useState(models.join('\n'));

  function handleChange(value) {
    setText(value);
    onChange(
      value
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={modelsId} className="text-xs font-medium">
        Modelos (opcional)
      </label>
      <Textarea
        id={modelsId}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        rows={4}
        className="font-mono text-xs"
        placeholder={'deepseek-chat\ndeepseek-reasoner'}
      />
      <p className="text-xs text-muted-foreground">
        Si los indicás, no se consulta <code>/models</code> (útil cuando el endpoint no existe
        o da 401). Uno por línea o separados por coma. Dejá vacío para obtenerlos automáticamente.
      </p>
    </div>
  );
}

function CustomProviderEditor({ provider, apiKey, onSave, onDelete, onCancel }) {
  const nameId = useId();
  const urlId = useId();
  const keyId = useId();
  const modelsId = useId();
  const [draft, setDraft] = useState(
    () => provider ?? { id: `custom-${Date.now()}`, label: '', baseUrl: '', models: [] }
  );
  const [key, setKey] = useState(apiKey ?? '');
  const [modelsText, setModelsText] = useState((provider?.models ?? []).join('\n'));

  const valid = draft.label.trim() && draft.baseUrl.trim();

  function handleSave() {
    const models = modelsText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    onSave({ ...draft, label: draft.label.trim(), baseUrl: draft.baseUrl.trim(), models }, key.trim());
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs font-medium">Nombre</label>
        <input
          id={nameId}
          value={draft.label}
          onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="Mi proveedor"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={urlId} className="text-xs font-medium">Base URL</label>
        <input
          id={urlId}
          value={draft.baseUrl}
          onChange={(e) => setDraft((d) => ({ ...d, baseUrl: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="https://mi-proveedor.com/v1"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={keyId} className="text-xs font-medium">API Key (opcional)</label>
        <input
          id={keyId}
          type="password"
          autoComplete="new-password"
          name="tamnora-custom-provider-key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="sk-..."
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={modelsId} className="text-xs font-medium">Modelos (uno por línea o separados por coma)</label>
        <Textarea
          id={modelsId}
          value={modelsText}
          onChange={(e) => setModelsText(e.target.value)}
          rows={5}
          className="font-mono text-xs"
          placeholder={'mimo-7b\nmimo-32b'}
        />
        <p className="text-xs text-muted-foreground">
          Si los indicás, la app no consulta el endpoint /models. Dejá vacío para obtenerlos automáticamente.
        </p>
      </div>
      <div className="flex gap-2 justify-end">
        {onDelete && (
          <Button
            variant="outline"
            size="sm"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={onDelete}
          >
            <Trash2 className="size-3.5 mr-1" />
            Eliminar
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onCancel}>Cancelar</Button>
        <Button size="sm" disabled={!valid} onClick={handleSave}>
          <Save className="size-3.5 mr-1" />
          Guardar
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: System Prompt
// ---------------------------------------------------------------------------
function PromptTab({ systemPrompt, setSystemPrompt }) {
  const [draft, setDraft] = useState(systemPrompt);
  const dirty = draft !== systemPrompt;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Este texto se envía como mensaje de sistema al comienzo de cada conversación.
      </p>
      <Textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={14}
        className="font-mono text-xs leading-relaxed"
        placeholder="Escribe las instrucciones del sistema..."
      />
      <div className="flex gap-2 justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setDraft(SYSTEM_PROMPT)}
          title="Restaurar al prompt por defecto"
        >
          <RotateCcw className="size-3.5 mr-1" />
          Restaurar
        </Button>
        <Button
          size="sm"
          disabled={!dirty}
          onClick={() => setSystemPrompt(draft)}
        >
          <Save className="size-3.5 mr-1" />
          Guardar
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Skills
// ---------------------------------------------------------------------------
function SkillsTab({ allSkills, activeSkillId, applySkill, saveCustomSkill, deleteCustomSkill }) {
  const [editing, setEditing] = useState(null); // null | skill object

  if (editing !== null) {
    return (
      <SkillEditor
        skill={editing}
        onSave={(s) => { saveCustomSkill(s); setEditing(null); applySkill(s.id); }}
        onCancel={() => setEditing(null)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Un Skill es un system prompt predefinido. Selecciona uno para aplicarlo instantáneamente.
      </p>

      <div className="grid gap-2">
        {allSkills.map((skill) => (
          <div
            key={skill.id}
            className={cn(
              'flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors',
              activeSkillId === skill.id
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-muted-foreground/40'
            )}
            onClick={() => applySkill(skill.id)}
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{skill.name}</span>
                {skill.builtIn && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                    built-in
                  </span>
                )}
                {activeSkillId === skill.id && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/20 text-primary">
                    activo
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 truncate">{skill.description}</p>
            </div>
            {!skill.builtIn && (
              <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                <Button variant="ghost" size="icon" className="size-7" onClick={() => setEditing(skill)}>
                  <Save className="size-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="size-7 text-destructive hover:text-destructive" onClick={() => deleteCustomSkill(skill.id)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>

      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() =>
          setEditing({ id: `custom-${Date.now()}`, name: '', description: '', prompt: '', builtIn: false })
        }
      >
        <Plus className="size-3.5 mr-1" />
        Nuevo skill
      </Button>
    </div>
  );
}

function SkillEditor({ skill, onSave, onCancel }) {
  const [draft, setDraft] = useState(skill);
  const nameId = useId();
  const descId = useId();
  const valid = draft.name.trim() && draft.prompt.trim();

  return (
    <div className="flex flex-col gap-3">
      <button className="text-xs text-muted-foreground hover:text-foreground self-start" onClick={onCancel}>
        ← Volver
      </button>
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs font-medium">Nombre</label>
        <input
          id={nameId}
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="Nombre del skill"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={descId} className="text-xs font-medium">Descripción (opcional)</label>
        <input
          id={descId}
          value={draft.description}
          onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="Breve descripción"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium">System Prompt</label>
        <Textarea
          value={draft.prompt}
          onChange={(e) => setDraft((d) => ({ ...d, prompt: e.target.value }))}
          rows={10}
          className="font-mono text-xs"
          placeholder="Instrucciones del sistema para este skill..."
        />
      </div>
      <div className="flex gap-2 justify-end">
        <Button variant="outline" size="sm" onClick={onCancel}>Cancelar</Button>
        <Button size="sm" disabled={!valid} onClick={() => onSave(draft)}>
          <Save className="size-3.5 mr-1" />
          Guardar
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Tools (MCP)
// ---------------------------------------------------------------------------
function ToolsTab({
  tools,
  webhookTools,
  setToolEnabled,
  saveWebhookTool,
  deleteWebhookTool,
  mcpServers,
  saveMcpServer,
  deleteMcpServer,
  localFiles,
}) {
  const [addingWebhook, setAddingWebhook] = useState(false);
  const [editingWebhook, setEditingWebhook] = useState(null);
  const [addingMcp, setAddingMcp] = useState(false);
  const [editingMcp, setEditingMcp] = useState(null);
  const folderInputRef = useRef(null);

  if (addingWebhook || editingWebhook) {
    return (
      <WebhookEditor
        tool={editingWebhook}
        onSave={(t) => { saveWebhookTool(t); setAddingWebhook(false); setEditingWebhook(null); }}
        onCancel={() => { setAddingWebhook(false); setEditingWebhook(null); }}
      />
    );
  }

  if (addingMcp || editingMcp) {
    return (
      <McpEditor
        server={editingMcp}
        onSave={(s) => { saveMcpServer(s); setAddingMcp(false); setEditingMcp(null); }}
        onCancel={() => { setAddingMcp(false); setEditingMcp(null); }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        Las tools permiten que el modelo ejecute acciones en tu nombre (function calling / MCP).
        Los tools habilitados se envían al modelo en cada petición.
      </p>

      {/* Local files */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
          Archivos locales
        </h3>
        <p className="text-xs text-muted-foreground mb-2">
          Compartí una carpeta para que el modelo pueda listar y leer archivos con
          <code className="mx-1">list_local_files</code> y
          <code className="mx-1">read_local_file</code>. El acceso es de solo lectura y
          dura lo que la sesión del navegador.
        </p>
        {localFiles.name ? (
          <div className="flex items-center gap-2 p-3 rounded-lg border border-border">
            <FolderOpen className="size-4 text-primary shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{localFiles.name}</div>
              <div className="text-xs text-muted-foreground">
                Carpeta compartida (solo lectura)
                {localFiles.mode === 'files' ? ' · modo alternativo' : ''}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={localFiles.clear}>
              Quitar
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {localFiles.supported && (
              <Button variant="outline" size="sm" onClick={localFiles.pick}>
                <FolderOpen className="size-3.5 mr-1" />
                Compartir carpeta…
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => folderInputRef.current?.click()}>
              <FolderOpen className="size-3.5 mr-1" />
              {localFiles.supported ? 'Elegir carpeta (alternativa)' : 'Elegir carpeta…'}
            </Button>
            <input
              ref={folderInputRef}
              type="file"
              webkitdirectory=""
              directory=""
              multiple
              className="hidden"
              onChange={(e) => {
                localFiles.pickFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        )}
        {!localFiles.supported && (
          <p className="text-xs text-muted-foreground mt-2">
            Este navegador no soporta el acceso directo a carpetas; usá «Elegir carpeta…»
            (solo lectura, funciona en todos los navegadores).
          </p>
        )}
        {localFiles.error && (
          <p className="text-xs text-destructive mt-2">{localFiles.error}</p>
        )}
      </section>

      {/* Built-in tools */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
          Tools integradas
        </h3>
        <div className="flex flex-col gap-2">
          {tools.map((tool) => (
            <label key={tool.id} className="flex items-start gap-3 p-3 rounded-lg border border-border cursor-pointer hover:border-muted-foreground/40 transition-colors">
              <input
                type="checkbox"
                checked={tool.enabled}
                onChange={(e) => setToolEnabled(tool.id, e.target.checked)}
                className="mt-0.5 accent-primary"
              />
              <div>
                <div className="text-sm font-medium">{tool.definition.function.name}</div>
                <div className="text-xs text-muted-foreground">{tool.description}</div>
              </div>
            </label>
          ))}
        </div>
      </section>

      {/* MCP servers */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
          Servidores MCP (HTTP)
        </h3>
        {mcpServers.length === 0 && (
          <p className="text-xs text-muted-foreground mb-2">
            Conecta servidores MCP remotos (Streamable HTTP) y sus tools se exponen al modelo.
            Los servidores stdio requieren un proxy local y no funcionan en el navegador.
          </p>
        )}
        <div className="flex flex-col gap-2">
          {mcpServers.map((server) => (
            <div key={server.id} className="flex items-start gap-3 p-3 rounded-lg border border-border">
              <input
                type="checkbox"
                checked={server.enabled}
                onChange={(e) => saveMcpServer({ ...server, enabled: e.target.checked })}
                className="mt-0.5 accent-primary"
              />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{server.name || server.id}</div>
                <div className="text-xs text-muted-foreground truncate">{server.url}</div>
              </div>
              <div className="flex gap-1 shrink-0">
                <Button variant="ghost" size="icon" className="size-7" onClick={() => setEditingMcp(server)}>
                  <Save className="size-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="size-7 text-destructive hover:text-destructive" onClick={() => deleteMcpServer(server.id)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
        <Button variant="outline" size="sm" className="mt-2 self-start" onClick={() => setAddingMcp(true)}>
          <Plus className="size-3.5 mr-1" />
          Agregar servidor MCP
        </Button>
      </section>

      {/* Webhook tools */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
          Tools webhook (personalizadas)
        </h3>
        {webhookTools.length === 0 && (
          <p className="text-xs text-muted-foreground mb-2">
            Conecta cualquier API o servicio propio como herramienta accesible por el modelo.
          </p>
        )}
        <div className="flex flex-col gap-2">
          {webhookTools.map((tool) => (
            <div key={tool.id} className="flex items-start gap-3 p-3 rounded-lg border border-border">
              <input
                type="checkbox"
                checked={tool.enabled}
                onChange={(e) => saveWebhookTool({ ...tool, enabled: e.target.checked })}
                className="mt-0.5 accent-primary"
              />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{tool.definition?.function?.name ?? tool.id}</div>
                <div className="text-xs text-muted-foreground truncate">{tool.url}</div>
              </div>
              <div className="flex gap-1 shrink-0">
                <Button variant="ghost" size="icon" className="size-7" onClick={() => setEditingWebhook(tool)}>
                  <Save className="size-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="size-7 text-destructive hover:text-destructive" onClick={() => deleteWebhookTool(tool.id)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
        <Button variant="outline" size="sm" className="mt-2 self-start" onClick={() => setAddingWebhook(true)}>
          <Plus className="size-3.5 mr-1" />
          Agregar webhook
        </Button>
      </section>
    </div>
  );
}

function McpEditor({ server, onSave, onCancel }) {
  const nameId = useId();
  const urlId = useId();
  const [draft, setDraft] = useState(
    server ?? { id: `mcp-${Date.now()}`, name: '', url: '', enabled: true }
  );
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState(null);

  const valid = draft.url.trim().length > 0;

  async function handleCheck() {
    setChecking(true);
    setCheckResult(null);
    try {
      const session = await connectMcpServer(draft);
      setCheckResult({ ok: true, count: session.tools.length });
    } catch (err) {
      setCheckResult({ ok: false, error: err?.message ?? 'Error de conexión' });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <button className="text-xs text-muted-foreground hover:text-foreground self-start" onClick={onCancel}>
        ← Volver
      </button>
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs font-medium">Nombre</label>
        <input
          id={nameId}
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="Mi servidor MCP"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={urlId} className="text-xs font-medium">URL del servidor (Streamable HTTP)</label>
        <input
          id={urlId}
          value={draft.url}
          onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="https://mi-servidor.com/mcp"
        />
      </div>
      {checkResult && (
        <p className={cn('text-xs', checkResult.ok ? 'text-green-600' : 'text-destructive')}>
          {checkResult.ok
            ? `Conexión OK · ${checkResult.count} tool(s) disponibles`
            : `Error: ${checkResult.error}`}
        </p>
      )}
      <div className="flex gap-2 justify-end">
        <Button variant="outline" size="sm" onClick={handleCheck} disabled={!valid || checking}>
          <RefreshCw className={cn('size-3.5 mr-1', checking && 'animate-spin')} />
          Probar conexión
        </Button>
        <Button size="sm" disabled={!valid} onClick={() => onSave(draft)}>
          <Save className="size-3.5 mr-1" />
          Guardar
        </Button>
      </div>
    </div>
  );
}

function WebhookEditor({ tool, onSave, onCancel }) {  const nameId = useId();
  const descId = useId();
  const urlId = useId();
  const autoId = useId();
  const [draft, setDraft] = useState(
    tool ?? {
      id: `webhook-${autoId}`,
      enabled: true,
      url: '',
      definition: {
        type: 'function',
        function: {
          name: '',
          description: '',
          parameters: { type: 'object', properties: {}, required: [] },
        },
      },
    }
  );
  const [paramsJson, setParamsJson] = useState(
    JSON.stringify(draft.definition.function.parameters, null, 2)
  );
  const [jsonError, setJsonError] = useState('');

  const valid =
    draft.definition.function.name.trim() &&
    draft.url.trim() &&
    !jsonError;

  function handleSave() {
    try {
      const params = JSON.parse(paramsJson);
      onSave({ ...draft, definition: { ...draft.definition, function: { ...draft.definition.function, parameters: params } } });
    } catch {
      setJsonError('JSON inválido');
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <button className="text-xs text-muted-foreground hover:text-foreground self-start" onClick={onCancel}>
        ← Volver
      </button>
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs font-medium">Nombre de la función</label>
        <input
          id={nameId}
          value={draft.definition.function.name}
          onChange={(e) =>
            setDraft((d) => ({
              ...d,
              definition: { ...d.definition, function: { ...d.definition.function, name: e.target.value } },
            }))
          }
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="my_tool_name"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={descId} className="text-xs font-medium">Descripción (el modelo la usa para decidir cuándo invocar)</label>
        <input
          id={descId}
          value={draft.definition.function.description}
          onChange={(e) =>
            setDraft((d) => ({
              ...d,
              definition: { ...d.definition, function: { ...d.definition.function, description: e.target.value } },
            }))
          }
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="Descripción breve de lo que hace esta herramienta"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={urlId} className="text-xs font-medium">URL del webhook (POST)</label>
        <input
          id={urlId}
          value={draft.url}
          onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="https://mi-servidor.com/tool"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium">Parámetros (JSON Schema)</label>
        <Textarea
          value={paramsJson}
          onChange={(e) => { setParamsJson(e.target.value); setJsonError(''); }}
          rows={6}
          className="font-mono text-xs"
        />
        {jsonError && <p className="text-xs text-destructive">{jsonError}</p>}
      </div>
      <div className="flex gap-2 justify-end">
        <Button variant="outline" size="sm" onClick={onCancel}>Cancelar</Button>
        <Button size="sm" disabled={!valid} onClick={handleSave}>
          <Save className="size-3.5 mr-1" />
          Guardar
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Ubicación
// ---------------------------------------------------------------------------
function LocationTab({ userLocation, setUserLocation }) {
  const [draft, setDraft] = useState(userLocation ?? '');
  const dirty = draft !== (userLocation ?? '');
  const locId = useId();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        Configurá tu ciudad para que la IA pueda responder con información local
        (clima, hora, etc.) cuando preguntes por <em>&laquo;mi ubicación&raquo;</em>.
      </p>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Tu ubicación
        </h3>
        <div className="flex flex-col gap-1">
          <label htmlFor={locId} className="text-xs font-medium">Ciudad (con provincia/país si querés más precisión)</label>
          <input
            id={locId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="Ej: Cipolletti, Río Negro, Argentina"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Dejalo vacío y la app intenta detectarla automáticamente (GPS del navegador
          o, como último recurso, por IP — que puede apuntar al hub de tu ISP y no a tu ciudad real).
        </p>
        <div className="flex gap-2 justify-end">
          <Button
            variant="outline"
            size="sm"
            disabled={!dirty}
            onClick={() => setDraft(userLocation ?? '')}
          >
            <RotateCcw className="size-3.5 mr-1" />
            Descartar
          </Button>
          <Button
            size="sm"
            disabled={!dirty}
            onClick={() => setUserLocation(draft.trim())}
          >
            <Save className="size-3.5 mr-1" />
            Guardar
          </Button>
        </div>
      </section>
    </div>
  );
}
