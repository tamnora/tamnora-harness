// Tamnora console — dependency-free client for the harness server (terminal theme).

import {
  activePane,
  addImageFiles,
  attachInput,
  chatForm,
  chatInput,
  closeMessageMenus,
  controllers,
  interruptBtn,
  openMessageMenu,
  panesEl,
  positionMessageMenu,
  renderFooterActivity,
  scheduleScrollNav,
  scrollDownBtn,
  scrollMessages,
  scrollTopBtn,
  sendInterrupt,
  sendMessage,
  sendPresence,
  stopBtn,
  syncComposerCompact,
  toggleComposerTools,
  trackScrollFollow,
} from './chat.js';
import {
  activateTab,
  agentControlsSlot,
  buildAppearanceControls,
  closeCreateFolder,
  closeEffortMenu,
  closeFolderPicker,
  closeModeMenu,
  closeSettingsModal,
  createFolder,
  cwdPill,
  cycleTheme,
  effortMenu,
  effortPill,
  effortSelect,
  filterFolders,
  folderGoto,
  folderList,
  folderModal,
  folderNewName,
  folderParent,
  gotoFolder,
  hideMoreMenu,
  initLayout,
  isMobile,
  loadFolders,
  loadModels,
  loadModes,
  logout,
  modeMenu,
  modePill,
  modeSelect,
  modelPill,
  modelSelect,
  moreMenu,
  moreTab,
  moveAgentControls,
  objectivePill,
  editObjective,
  openCreateFolder,
  openFolderPicker,
  openSettingsModal,
  persistAgent,
  providerSelect,
  renderModePill,
  setCwd,
  setEffort,
  setMode,
  settingsModal,
  statusbarEl,
  strictInput,
  syncDefaultCwd,
  themeToggle,
  toggleMode,
  useFolder,
  writeDefaultCwd,
  yesInput,
} from './chrome.js';
import {
  handleMentionKey,
  handleSlashKey,
  hideMentionMenu,
  hideSlashMenu,
  onChatInputChanged,
  openPalette,
  palette,
  renderPalette,
  runPaletteItem,
  setPaletteIndex,
  toast,
} from './commands.js';
import { $, api, scrollBehavior, setCsrfToken, state, storage } from './core.js';
import { mdImageOpts } from './chatFormat.js';
import {
  PREVIEW_DEVICE_KEY,
  PREVIEW_URL_KEY,
  applyTreeFilter,
  createEntry,
  deleteCurrentFile,
  downloadFile,
  loadProcChips,
  explorerFilter,
  explorerMode,
  filePreviewState,
  filePreviewTools,
  gitEntries,
  gitFilterEl,
  gitModalEl,
  isLocalHost,
  loadPreview,
  localPortOf,
  openRemoteTunnel,
  pickUpload,
  previewFrame,
  previewTools,
  previewUrlInput,
  rawFileUrl,
  refreshExplorerMode,
  removeStoppedProcs,
  renameCurrentFile,
  renderCodeView,
  renderGitList,
  saveFileEdit,
  setExplorerMode,
  setExplorerOpen,
  setExplorerStatus,
  setFileTabUi,
  setGitDiffView,
  setPreviewStatus,
  setTunnelUi,
  startFileEdit,
  syncPreviewTunnel,
  uploadFiles,
} from './explorer.js';
import { lineFromHash, setupCodeView } from './codeView.js';
// El visor de imagenes del chat se engancha solo (delegacion de clic + modal).
import './imageViewer.js';
import { setMarkdown } from './markdown.js';
import { wireModelPicker } from './models.js';
import { restoreTabs, startNewSession } from './sessions.js';
import { wireSummary } from './summary.js';
import {
  addPerfilFieldRow,
  agentForm,
  agentModal,
  buildDbSchemaControls,
  closeAgentForm,
  closeMcpForm,
  closeMemoryForm,
  closeProviderForm,
  closeScheduleForm,
  closeSkillForm,
  importMcp,
  importSkill,
  jobsLimitsEls,
  jobsReportEl,
  limitsCachingEl,
  limitsDurationEl,
  limitsOutputEl,
  limitsRoundsEl,
  limitsTokensEl,
  mcpForm,
  mcpListEl,
  mcpModal,
  mcpModeEl,
  mcpPinnedEl,
  memoryForm,
  memoryModal,
  openAgentForm,
  openMcpForm,
  openMemoryForm,
  openProviderForm,
  openScheduleForm,
  openSkillForm,
  perfil,
  providerForm,
  providerModal,
  refreshLimits,
  refreshMcp,
  refreshMcpCatalog,
  refreshPermissions,
  refreshProviders,
  refreshSkillCatalog,
  refreshExtensions,
  reloadExtensions,
  resetPermissions,
  saveMemoryIndex,
  savePermissions,
  scheduleForm,
  scheduleModal,
  scheduleTypeFields,
  searchMcp,
  searchSkills,
  setStatus,
  skillForm,
  skillModal,
  submitAgent,
  submitChannel,
  submitEmailChannel,
  submitWhatsappChannel,
  submitMcp,
  submitMemory,
  submitProfile,
  submitProvider,
  syncProviderDefaults,
  submitSchedule,
  submitSkill,
  syncMcpFormFields,
  testChannel,
  testEmailChannel,
  testWhatsappChannel,
  testProvider,
  vozPitchEl,
  vozRateEl,
  wireAjustesNav,
  wireRunReader,
  wireXpConfig,
} from './settings.js';
import {
  brandVerEl,
  dismissUpdate,
  followEvents,
  forceUpdateCheck,
  reconcile,
  refreshUpdate,
  renderAlertSignals,
  runUpdate,
  setVersionLabel,
  watchLifecycle,
} from './system.js';
import {
  handsFreeBtn,
  micBtn,
  refreshTranscribe,
  refreshVoz,
  renderVozSliders,
  submitTranscribe,
  submitVoz,
  syncTranscribeMode,
  testVoz,
  toggleHandsFree,
  toggleMic,
  toggleTrTest,
  trModeEl,
  trTestBtn,
} from './voice.js';

moreTab.addEventListener('click', (event) => {
  event.stopPropagation();
  const open = moreMenu.hidden;
  moreMenu.hidden = !open;
  moreTab.setAttribute('aria-expanded', String(open));
});
document.querySelectorAll('#more-menu button').forEach((item) =>
  item.addEventListener('click', () => activateTab(item.dataset.tab))
);
document.addEventListener('click', (event) => {
  if (!moreMenu.hidden && !event.target.closest('.menu')) hideMoreMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !moreMenu.hidden) hideMoreMenu();
});

$('#back-chat')?.addEventListener('click', () => activateTab('chat'));

if (settingsModal) {
  $('#settings-toggle')?.addEventListener('click', openSettingsModal);
  $('#settings-close')?.addEventListener('click', closeSettingsModal);
  $('#settings-done')?.addEventListener('click', closeSettingsModal);
  $('#settings-providers')?.addEventListener('click', () => {
    closeSettingsModal();
    activateTab('providers');
  });
  $('#agent-settings-open')?.addEventListener('click', openSettingsModal);
  $('#agent-providers')?.addEventListener('click', () => activateTab('providers'));
  $('#default-cwd-pick')?.addEventListener('click', () => openFolderPicker('default'));
  $('#default-cwd-clear')?.addEventListener('click', () => {
    writeDefaultCwd('');
    syncDefaultCwd();
  });
  settingsModal.addEventListener('click', (event) => {
    if (event.target === settingsModal) closeSettingsModal();
  });
  settingsModal.addEventListener('close', () => moveAgentControls(agentControlsSlot));
}

if (statusbarEl) {
  statusbarEl.addEventListener('click', (event) => {
    if (event.target.closest('#sb-context')) return;
    openSettingsModal();
  });
  statusbarEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openSettingsModal();
    }
  });
}

if (palette.modal) {
  palette.input.addEventListener('input', () => {
    const q = palette.input.value;
    renderPalette(q);
    clearTimeout(palette.timer);
    palette.timer = setTimeout(async () => {
      if (q.trim().length < 2) {
        palette.results = { sessions: [], messages: [] };
        renderPalette(q);
        return;
      }
      const data = await api(`/api/search?q=${encodeURIComponent(q)}&limit=15`).catch(() => null);
      if (data) {
        palette.results = { sessions: data.sessions || [], messages: data.messages || [] };
        renderPalette(q);
      }
    }, 180);
  });
  palette.input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setPaletteIndex(palette.index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setPaletteIndex(palette.index - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = palette.items[palette.index];
      if (item) runPaletteItem(item);
    }
  });
  palette.modal.addEventListener('click', (event) => {
    if (event.target === palette.modal) palette.modal.close();
  });
  $('#search-toggle')?.addEventListener('click', openPalette);
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openPalette();
    }
  });
}

modeSelect.addEventListener('change', () => setMode(modeSelect.value));

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === '.') {
    event.preventDefault();
    toggleMode();
  }
});

cwdPill?.addEventListener('click', () => openFolderPicker('session'));
objectivePill?.addEventListener('click', () => editObjective());
modePill?.addEventListener('click', (event) => {
  event.stopPropagation();
  // En movil el modo se cambia en el modal: el menu del composer repetia a mano
  // los mismos cinco modos del <select> y habia que mantenerlos en sincronia.
  if (isMobile()) return openSettingsModal();
  if (!modeMenu) return;
  modeMenu.hidden = !modeMenu.hidden;
  modePill.setAttribute('aria-expanded', modeMenu.hidden ? 'false' : 'true');
});
modeMenu?.addEventListener('click', async (event) => {
  const item = event.target.closest('.ctrl-menu-item');
  if (!item) return;
  const kind = item.dataset.kind;
  closeModeMenu();
  if (kind === 'full') {
    await setMode('agent');
    if (yesInput) yesInput.checked = true;
  } else {
    if (yesInput) yesInput.checked = false;
    await setMode(kind === 'read' ? 'plan' : kind === 'voice' ? 'voice' : kind === 'autonomo' ? 'autonomo' : 'agent');
  }
  renderModePill();
});
document.addEventListener('click', (event) => {
  if (modeMenu && !modeMenu.hidden && !event.target.closest('.ctrl-wrap')) closeModeMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeModeMenu();
});
modelPill?.addEventListener('click', () => openSettingsModal());
effortPill?.addEventListener('click', (event) => {
  event.stopPropagation();
  // Igual que el modo: en movil el esfuerzo se elige en el modal, que ya tiene el
  // <select> con los seis niveles en un solo lugar.
  if (isMobile()) return openSettingsModal();
  if (!effortMenu) return;
  effortMenu.hidden = !effortMenu.hidden;
  effortPill.setAttribute('aria-expanded', effortMenu.hidden ? 'false' : 'true');
});
effortMenu?.addEventListener('click', async (event) => {
  const item = event.target.closest('.ctrl-menu-item');
  if (!item) return;
  closeEffortMenu();
  await setEffort(item.dataset.effort || '');
});
effortSelect?.addEventListener('change', () => setEffort(effortSelect.value));
document.addEventListener('click', (event) => {
  if (effortMenu && !effortMenu.hidden && !event.target.closest('.ctrl-wrap')) closeEffortMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeEffortMenu();
});
yesInput?.addEventListener('change', renderModePill);
strictInput?.addEventListener('change', () =>
  api('/api/settings', { method: 'PUT', body: { strictScope: strictInput.checked } }).catch(() => null)
);

themeToggle?.addEventListener('click', cycleTheme);

buildAppearanceControls();
buildDbSchemaControls();

if (logout) {
  logout.addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // igual salimos
    }
    location.href = '/landing';
  });
}

initLayout();

providerSelect.addEventListener('change', async () => {
  await loadModels({ save: false });
  await persistAgent({ provider: providerSelect.value, model: modelSelect.value || undefined });
});
modelSelect.addEventListener('change', () => persistAgent({ model: modelSelect.value }));

export let restorePreviewMax = null;

scrollTopBtn.addEventListener('click', () => activePane?.scrollTo({ top: 0, behavior: scrollBehavior() }));
// "Ir al final" es pedir el final: se reengancha el seguimiento en el acto.
scrollDownBtn.addEventListener('click', () => scrollMessages(activePane, { force: true }));
// `scroll` no burbujea: se escucha en captura desde el contenedor de los panes.
// Ademas de los saltos de scroll, aca se anota si el panel quedo pegado al
// final: si la persona subio a leer, los mensajes nuevos no la mueven.
panesEl.addEventListener(
  'scroll',
  (event) => {
    trackScrollFollow(event.target);
    scheduleScrollNav();
  },
  true
);
window.addEventListener('resize', scheduleScrollNav);
new MutationObserver(scheduleScrollNav).observe(panesEl, {
  childList: true,
  characterData: true,
  subtree: true,
});

document.addEventListener('click', (event) => {
  if (!openMessageMenu) return;
  if (event.target.closest('.msg-menu') || event.target.closest('.msg-menu-btn')) return;
  closeMessageMenus();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMessageMenus();
});
window.addEventListener('resize', positionMessageMenu);
document.addEventListener('scroll', positionMessageMenu, true);

panesEl.addEventListener('click', (event) => {
  const button = event.target.closest('.code-copy');
  if (!button) return;
  const pre = button.closest('.code-block')?.querySelector('pre');
  if (!pre || !navigator.clipboard) return;
  navigator.clipboard.writeText(pre.textContent).then(() => {
    button.textContent = 'copiado';
    setTimeout(() => (button.textContent = 'copiar'), 1200);
  });
});

/** Tool -> momento en que se aprobo por ultima vez. */
state.recentDecisions = new Map();

$('#new-session').addEventListener('click', startNewSession);
$('#new-session-top').addEventListener('click', startNewSession);

if (stopBtn) {
  stopBtn.addEventListener('click', async () => {
    const id = state.sessionId;
    if (!id || stopBtn.disabled) return;
    stopBtn.disabled = true;
    renderFooterActivity('stopping');
    // Abortamos el stream local (corta el seguimiento ya) y pedimos al server que
    // aborte el run: sin esto el run es durable y seguiria generando.
    controllers.get(id)?.abort();
    try {
      await api(`/api/sessions/${id}/stop`, { method: 'POST' });
    } catch (error) {
      toast(`No se pudo detener el run: ${error.message}`);
    } finally {
      stopBtn.disabled = false;
    }
  });
}

if (interruptBtn) interruptBtn.addEventListener('click', sendInterrupt);

chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage();
});
chatInput.addEventListener('keydown', (event) => {
  if (handleSlashKey(event)) return;
  if (handleMentionKey(event)) return;
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    sendInterrupt();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});
chatInput.addEventListener('input', () => {
  syncComposerCompact();
  onChatInputChanged();
});
// El composer se colapsa solo en movil cuando no hay nada que mostrar; el foco
// lo expande para que las pills y el estado esten donde se escriben las cosas.
chatInput.addEventListener('focus', syncComposerCompact);
chatInput.addEventListener('blur', () => setTimeout(syncComposerCompact, 120));
// Boton de 3 puntos (solo movil): despliega las pills y el estado sin enfocar el
// input, porque en movil enfocar abre el teclado y tapa justo lo que se quiere tocar.
$('#composer-tools')?.addEventListener('click', toggleComposerTools);
syncComposerCompact();

micBtn?.addEventListener('click', toggleMic);
handsFreeBtn?.addEventListener('click', toggleHandsFree);

$('#attach-image').addEventListener('click', () => attachInput.click());
attachInput.addEventListener('change', () => {
  addImageFiles([...attachInput.files]);
  attachInput.value = '';
});
chatInput.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  addImageFiles(files);
});
chatForm.addEventListener('dragover', (event) => {
  event.preventDefault();
  chatForm.classList.add('dragging');
});
chatForm.addEventListener('dragleave', () => chatForm.classList.remove('dragging'));
chatForm.addEventListener('drop', (event) => {
  // Cualquier archivo (no solo imagenes): si no se atiende aca, el navegador
  // navega al archivo y la consola se va de la pantalla.
  const files = [...(event.dataTransfer?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  chatForm.classList.remove('dragging');
  addImageFiles(files);
});

chatInput.addEventListener('blur', () => setTimeout(hideSlashMenu, 120));
chatInput.addEventListener('blur', () => setTimeout(hideMentionMenu, 120));

$('#folder-new').addEventListener('click', openCreateFolder);
$('#folder-new-cancel').addEventListener('click', closeCreateFolder);
$('#folder-new-create').addEventListener('click', createFolder);
folderNewName.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    createFolder();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeCreateFolder();
  }
});
$('#folder-roots').addEventListener('click', () => loadFolders(''));
$('#folder-home').addEventListener('click', () => loadFolders(state.home || ''));
$('#folder-close').addEventListener('click', closeFolderPicker);
$('#folder-cancel').addEventListener('click', () => {
  state.pendingInput = null;
  closeFolderPicker();
});
$('#folder-up').addEventListener('click', () => loadFolders(folderParent ?? ''));
$('#folder-use').addEventListener('click', useFolder);
$('#folder-go').addEventListener('click', gotoFolder);
folderGoto.addEventListener('input', filterFolders);
folderGoto.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    gotoFolder();
  }
});
folderList.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const items = [...folderList.querySelectorAll('.folder-item')];
  if (!items.length) return;
  event.preventDefault();
  const current = items.indexOf(document.activeElement);
  const next = event.key === 'ArrowDown' ? Math.min(items.length - 1, current + 1) : Math.max(0, current - 1);
  items[current === -1 ? 0 : next].focus();
});
folderModal.addEventListener('click', (event) => {
  if (event.target === folderModal) {
    state.pendingInput = null;
    closeFolderPicker();
  }
});

$('#provider-new').addEventListener('click', () => openProviderForm());
$('#pf-cancel').addEventListener('click', closeProviderForm);
$('#pf-close').addEventListener('click', closeProviderForm);
$('#pf-test').addEventListener('click', testProvider);
providerForm.addEventListener('submit', submitProvider);
$('#pf-id')?.addEventListener('input', syncProviderDefaults);
providerModal.addEventListener('click', (event) => {
  if (event.target === providerModal) closeProviderForm();
});

wireAjustesNav();
wireXpConfig();
wireSummary();

$('#limits-save')?.addEventListener('click', async () => {
  const body = {
    maxRounds: Math.max(0, Number(limitsRoundsEl?.value) || 0),
    maxTokens: Math.max(0, Number(limitsTokensEl?.value) || 0),
    maxDurationMs: Math.max(0, Math.round((Number(limitsDurationEl?.value) || 0) * 1000)),
    maxOutputTokens: Math.max(0, Number(limitsOutputEl?.value) || 0),
    promptCaching: Boolean(limitsCachingEl?.checked),
  };
  try {
    await api('/api/settings', { method: 'PUT', body });
    refreshLimits();
    setStatus('#limits-msg', 'guardado', 'ok');
  } catch (error) {
    setStatus('#limits-msg', error.message, 'err');
  }
});

$('#jobs-limits-save')?.addEventListener('click', async () => {
  const value = (node) => Math.max(0, Number(node?.value) || 0);
  const body = {
    jobs: {
      maxActive: value(jobsLimitsEls.maxActive),
      maxActiveTotal: value(jobsLimitsEls.maxActiveTotal),
      maxPerTurn: value(jobsLimitsEls.maxPerTurn),
      maxPerSession: value(jobsLimitsEls.maxPerSession),
      maxDurationMs: Math.round(value(jobsLimitsEls.maxMinutes) * 60000),
      maxTokensPerSession: value(jobsLimitsEls.maxTokensPerSession),
      report: jobsReportEl?.value === 'manual' ? 'manual' : 'auto',
    },
  };
  try {
    await api('/api/settings', { method: 'PUT', body });
    refreshLimits();
    setStatus('#jobs-limits-msg', 'guardado', 'ok');
  } catch (error) {
    setStatus('#jobs-limits-msg', error.message, 'err');
  }
});

$('#tr-save')?.addEventListener('click', submitTranscribe);
trModeEl?.addEventListener('change', syncTranscribeMode);

trTestBtn?.addEventListener('click', toggleTrTest);

$('#permissions-save')?.addEventListener('click', savePermissions);
$('#permissions-reset')?.addEventListener('click', resetPermissions);

perfil.add?.addEventListener('click', () => addPerfilFieldRow());
perfil.save?.addEventListener('click', submitProfile);

if (mcpListEl) {
  $('#mcp-new').addEventListener('click', () => openMcpForm());
  $('#mcp-import-btn')?.addEventListener('click', importMcp);
  $('#mcp-import')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      importMcp();
    }
  });
  $('#skill-import-btn')?.addEventListener('click', importSkill);
  $('#skill-import')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      importSkill();
    }
  });
  $('#mcp-search-btn')?.addEventListener('click', searchMcp);
  $('#mcp-search')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchMcp();
    }
  });
  $('#skill-search-btn')?.addEventListener('click', searchSkills);
  $('#skill-search')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchSkills();
    }
  });
  refreshMcpCatalog();
  refreshSkillCatalog();
  refreshExtensions();
  $('#ext-reload')?.addEventListener('click', reloadExtensions);
  $('#mcp-reload').addEventListener('click', () => refreshMcp({ connect: true }));
  mcpModeEl?.addEventListener('change', async () => {
    try {
      await api('/api/settings', { method: 'PUT', body: { mcpMode: mcpModeEl.value } });
      await refreshMcp({ connect: true });
    } catch (error) {
      toast(error.message);
    }
  });
  const savePinnedMcp = async () => {
    try {
      await api('/api/settings', { method: 'PUT', body: { mcpPinned: String(mcpPinnedEl.value || '') } });
      await refreshMcp({ connect: true });
    } catch (error) {
      toast(error.message);
    }
  };
  $('#mcp-pinned-save')?.addEventListener('click', savePinnedMcp);
  mcpPinnedEl?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      savePinnedMcp();
    }
  });
  $('#tg-save')?.addEventListener('click', submitChannel);
$('#mail-save')?.addEventListener('click', submitEmailChannel);
$('#mail-test')?.addEventListener('click', testEmailChannel);
$('#wa-save')?.addEventListener('click', submitWhatsappChannel);
$('#wa-test')?.addEventListener('click', testWhatsappChannel);
  $('#tg-test')?.addEventListener('click', testChannel);
$('#voz-save')?.addEventListener('click', submitVoz);
$('#voz-test')?.addEventListener('click', testVoz);
vozRateEl?.addEventListener('input', renderVozSliders);
vozPitchEl?.addEventListener('input', renderVozSliders);
  $('#mcp-close').addEventListener('click', closeMcpForm);
  $('#mf-cancel').addEventListener('click', closeMcpForm);
  $('#mf-transport').addEventListener('change', syncMcpFormFields);
  mcpForm.addEventListener('submit', submitMcp);
  mcpModal.addEventListener('click', (event) => {
    if (event.target === mcpModal) closeMcpForm();
  });

  $('#skill-new').addEventListener('click', () => openSkillForm());
  $('#skill-close').addEventListener('click', closeSkillForm);
  $('#sf-cancel').addEventListener('click', closeSkillForm);
  skillForm.addEventListener('submit', submitSkill);
  skillModal.addEventListener('click', (event) => {
    if (event.target === skillModal) closeSkillForm();
  });

  $('#agent-new')?.addEventListener('click', () => openAgentForm());
  $('#agent-close')?.addEventListener('click', closeAgentForm);
  $('#af-cancel')?.addEventListener('click', closeAgentForm);
  agentForm?.addEventListener('submit', submitAgent);
  agentModal?.addEventListener('click', (event) => {
    if (event.target === agentModal) closeAgentForm();
  });

  $('#memory-new')?.addEventListener('click', () => openMemoryForm());
  $('#memory-close')?.addEventListener('click', closeMemoryForm);
  $('#mem-cancel')?.addEventListener('click', closeMemoryForm);
  memoryForm?.addEventListener('submit', submitMemory);
  $('#memory-save-index')?.addEventListener('click', saveMemoryIndex);
  memoryModal?.addEventListener('click', (event) => {
    if (event.target === memoryModal) closeMemoryForm();
  });

  $('#sc-type')?.addEventListener('change', scheduleTypeFields);
  $('#schedule-new')?.addEventListener('click', () => openScheduleForm());
  $('#schedule-close')?.addEventListener('click', closeScheduleForm);
  $('#sc-cancel')?.addEventListener('click', closeScheduleForm);
  scheduleForm?.addEventListener('submit', submitSchedule);
  scheduleModal?.addEventListener('click', (event) => {
    if (event.target === scheduleModal) closeScheduleForm();
  });
  wireRunReader();
}

/* --- pestañas del visor de archivos (código / vista previa) --------------- */

// Mismo componente que el visor de artefactos (`#viewer-tabs`): dos pestañas en
// vez del botón que alternaba, así los dos visores se ven y se usan igual.

const FILE_TABS = ['code', 'preview'];


/** Muestra una pestaña del archivo abierto. `preview` necesita un `kind`. */
async function setFileTab(tab) {
  const current = filePreviewState.current;
  if (!current) return;
  const kind = filePreviewState.kind;
  const preview = tab === 'preview' && Boolean(kind);
  const code = $('#file-code');
  const stage = $('#file-stage');
  const frame = $('#file-frame');
  const render = $('#file-render');
  const image = $('#file-image');
  const device = $('#file-device');
  const maxButton = $('#file-max');
  const tabs = $('#file-tabs');

  if (tabs) tabs.hidden = !kind;
  filePreviewState.open = preview;
  setFileTabUi(preview ? 'preview' : 'code');
  code.hidden = preview;

  if (!preview) {
    image.hidden = true;
    stage.hidden = true;
    render.hidden = true;
    device.hidden = true;
    maxButton.hidden = false;
    $('#file-modal')?.classList.remove('preview-maximized');
    // La imagen abre en la vista previa; su código (svg) se dibuja al pedirlo.
    if (kind === 'image') renderCodeView(filePreviewState.content, filePreviewState.lang);
    return;
  }

  if (kind === 'image') {
    image.hidden = false;
    stage.hidden = true;
    render.hidden = true;
    device.hidden = true;
    maxButton.hidden = false;
    return;
  }

  image.hidden = true;
  if (kind === 'markdown') {
    // Las imagenes relativas del .md se resuelven contra su carpeta.
    const dir = String(current.relPath ?? '').split('/').slice(0, -1).join('/');
    setMarkdown(render, filePreviewState.content, mdImageOpts(state.cwd, dir));
    stage.hidden = true;
    render.hidden = false;
    device.hidden = true;
    maxButton.hidden = false;
    return;
  }

  // HTML: el propio server sirve el archivo y sus assets relativos, sin dev server.
  render.hidden = true;
  device.hidden = false;
  maxButton.hidden = false;
  if (!filePreviewState.loaded) {
    const data = await api('/api/files/preview-inline', {
      method: 'POST',
      body: { root: state.cwd, path: current.relPath },
    }).catch((error) => ({ error: error.message }));
    if (data?.error) {
      setExplorerStatus(data.error, true);
      filePreviewState.loaded = false;
      return setFileTab('code');
    }
    frame.src = data.url;
    filePreviewState.loaded = true;
    filePreviewTools.applyDevice();
  }
  stage.hidden = false;
}

// Buscar (Ctrl/Cmd+F), ajustar el ancho y permalinks de linea (#L12).
const fileCodeView = setupCodeView({
  modal: $('#file-modal'),
  codeView: $('#file-code'),
  gutter: $('#file-gutter'),
  source: $('#file-content'),
  searchBox: $('#file-search'),
  searchInput: $('#file-search-input'),
  searchCount: $('#file-search-count'),
  wrapButton: $('#file-wrap'),
});

// Un enlace `#L12` abre el archivo ya en su linea (lo abre el explorador).
document.addEventListener('tamnora:file-opened', () => {
  const linea = lineFromHash();
  if (linea) fileCodeView.gotoLine(linea);
});

for (const tab of FILE_TABS) {
  $(`#file-tab-${tab}`)?.addEventListener('click', () => setFileTab(tab));
}

/**
 * Refresca la vista previa sin cerrar el modal. Un archivo servido por
 * `/api/preview/:id/*` se reabre (id nuevo) para no pelearse con la cache.
 */
function refreshFilePreview() {
  const kind = filePreviewState.kind;
  if (!filePreviewState.open || !kind) return;
  if (kind === 'markdown') return setFileTab('preview');
  if (kind === 'image') {
    const current = filePreviewState.current;
    if (current) $('#file-image').src = `${rawFileUrl(current.relPath)}?v=${Date.now()}`;
    return undefined;
  }
  filePreviewState.loaded = false;
  $('#file-frame').src = 'about:blank';
  return setFileTab('preview');
}

// Guardar en el visor de archivos (explorer.js) avisa por evento: así el refresco
// vive con las pestañas y no hay import circular entre los dos modulos.
document.addEventListener('tamnora:file-saved', () => refreshFilePreview());

document.querySelectorAll('.xtab').forEach((tab) => tab.addEventListener('click', () => setExplorerMode(tab.dataset.xp)));

restorePreviewMax = () => previewTools.setMax(false);

/**
 * Abre una URL en la vista previa. Desde otro dispositivo un loopback
 * (`127.0.0.1:5173`) apunta al dispositivo, no al server: se publica por túnel
 * en vez de dejar el iframe en blanco.
 */
function openPreviewUrl(value) {
  const url = String(value ?? '').trim();
  if (!url) return setPreviewStatus('Poné una URL (p. ej. http://127.0.0.1:5173).', true);
  const port = isLocalHost() ? 0 : localPortOf(url);
  if (port) return openRemoteTunnel(port);
  return loadPreview(url);
}

$('#preview-open')?.addEventListener('click', () => openPreviewUrl(previewUrlInput.value));
previewUrlInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    openPreviewUrl(previewUrlInput.value);
  }
});
previewFrame?.addEventListener('load', () => {
  if (previewFrame.src) setPreviewStatus(previewFrame.src);
  const newTab = $('#preview-newtab');
  if (newTab) newTab.hidden = !previewFrame.src || previewFrame.src === 'about:blank';
});
$('#preview-newtab')?.addEventListener('click', () => {
  const url = previewFrame?.src;
  if (url && url !== 'about:blank') window.open(url, '_blank', 'noopener');
});
$('#preview-tunnel')?.addEventListener('click', () => {
  const match = String(previewUrlInput.value).match(/:(\d+)/);
  const port = match ? Number(match[1]) : 0;
  if (!port) return setPreviewStatus('Poné una URL con puerto (p. ej. http://127.0.0.1:5173).', true);
  openRemoteTunnel(port);
});
$('#preview-close')?.addEventListener('click', async () => {
  await api('/api/preview/tunnel', { method: 'DELETE' }).catch(() => null);
  setTunnelUi(null);
  setPreviewStatus('acceso remoto cerrado.');
});
$('#preview-device')?.addEventListener('change', (event) => storage.set(PREVIEW_DEVICE_KEY, event.target.value));

// Restaurar lo tipeado y el tamano elegido: en la tablet la pagina se recarga
// sola (iOS la descarta en background) y antes se perdia todo el estado.
(function restorePreview() {
  const savedDevice = storage.get(PREVIEW_DEVICE_KEY, '');
  if (savedDevice && $('#preview-device')) $('#preview-device').value = savedDevice;
  previewTools.applyDevice();
  const savedUrl = storage.get(PREVIEW_URL_KEY, '');
  if (savedUrl) previewUrlInput.value = savedUrl;
  // Un loopback guardado en la tablet apunta a la tablet: cargarlo deja el iframe
  // en blanco sin explicacion, asi que se avisa y se ofrece publicarlo.
  const savedIsLoopback = Boolean(savedUrl) && !isLocalHost() && Boolean(localPortOf(savedUrl));
  if (savedIsLoopback) {
    setPreviewStatus('esa URL es de la otra máquina: tocá "túnel" para verla desde acá.');
  } else if (savedUrl) {
    loadPreview(savedUrl);
  }
  syncPreviewTunnel({ load: savedIsLoopback || !savedUrl });
})();

$('#procs-detect')?.addEventListener('click', loadProcChips);
$('#procs-clean')?.addEventListener('click', removeStoppedProcs);

gitFilterEl?.addEventListener('input', () => {
  if (explorerMode === 'git' && gitEntries.length) renderGitList();
});

$('#explorer-handle')?.addEventListener('click', () => setExplorerOpen(true));
$('#explorer-close').addEventListener('click', () => setExplorerOpen(false));
$('#explorer-refresh').addEventListener('click', refreshExplorerMode);
explorerFilter.addEventListener('input', applyTreeFilter);
$('#files-new-file').addEventListener('click', () => createEntry('', 'file'));
$('#files-new-dir').addEventListener('click', () => createEntry('', 'dir'));
$('#files-upload').addEventListener('click', () => pickUpload(''));
$('#files-upload-input').addEventListener('change', (event) => {
  uploadFiles([...event.target.files]);
  event.target.value = '';
});
$('#file-edit').addEventListener('click', startFileEdit);
$('#file-save').addEventListener('click', saveFileEdit);
$('#file-download').addEventListener('click', downloadFile);
$('#file-rename').addEventListener('click', renameCurrentFile);
$('#file-delete').addEventListener('click', deleteCurrentFile);
$('#file-close').addEventListener('click', () => $('#file-modal').close());
$('#file-modal').addEventListener('click', (event) => {
  if (event.target === $('#file-modal')) $('#file-modal').close();
});
$('#git-close')?.addEventListener('click', () => gitModalEl?.close());
$('#git-view-sides')?.addEventListener('click', () => setGitDiffView('sides'));
$('#git-view-unified')?.addEventListener('click', () => setGitDiffView('unified'));
gitModalEl?.addEventListener('click', (event) => {
  if (event.target === gitModalEl) gitModalEl.close();
});

try {
  setExplorerOpen(storage.get('tamnora-explorer-open') === '1');
} catch {
  setExplorerOpen(false);
}

$('#update-run')?.addEventListener('click', runUpdate);
$('#update-later')?.addEventListener('click', dismissUpdate);

if (brandVerEl) {
  brandVerEl.title = 'buscar actualización';
  brandVerEl.classList.add('ver-action');
  brandVerEl.addEventListener('click', forceUpdateCheck);
}

/* --- boot ---------------------------------------------------------------- */

async function boot() {
  wireModelPicker();
  const auth = await api('/api/auth/me').catch(() => null);
  if (auth?.enabled && !auth.authenticated) {
    location.replace('/landing');
    return;
  }
  setCsrfToken(auth?.csrf || '');
  document.documentElement.dataset.auth = 'ok';

  const health = await api('/api/health').catch(() => null);
  if (health?.cwd) {
    document.title = `Tamnora Console · ${health.cwd}`;
    setCwd(health.cwd);
  }
  // El server mide las instrucciones del proyecto y avisa si pesan demasiado.
  // Un toast por tamano (no en cada recarga): el aviso accionable es "partí
  // AGENTS.md", no repetirlo cada vez que abrís la consola.
  if (health?.instructions?.level && health.instructions.level !== 'ok') {
    const stamp = `${health.instructions.bytes}:${health.instructions.tokens}`;
    if (storage.get('tamnora-instructions-warned') !== stamp) {
      storage.set('tamnora-instructions-warned', stamp);
      toast(
        health.instructions.warning ||
          `Instrucciones: ${Math.round(health.instructions.bytes / 1024)} KB (~${health.instructions.tokens} tokens).`
      );
    }
  }
  if (health?.home) state.home = health.home;
  if (health?.version) setVersionLabel(health.version);
  refreshUpdate();
  await refreshProviders();
  await refreshPermissions();
  await loadModes();
  await loadModels();
  await refreshTranscribe();
  // La config de voz se carga al boot (sin `await`, para no bloquear con el
  // fetch del catálogo de voces): si no, `voz.settings.enabled` queda en el
  // default `false` hasta abrir Ajustes y la narración no arranca al entrar.
  refreshVoz();
  await reconcile();
  await restoreTabs();
  renderAlertSignals();
  followEvents();
  watchLifecycle();
  // Latido de presencia: mantiene frescas las pestañas abiertas (TTL del server).
  setInterval(sendPresence, 30000);
}

/**
 * Quita el splash de arranque. La consola se revela recien aca: si se mostrara
 * al responder /api/auth/me, entre ese momento y el fin de `boot()` se ve la UI
 * a medio pintar (dos paneles partidos, listas vacias), que en un 4G lento
 * dura lo que tarden las sesiones y los modelos.
 */
function hideBootSplash() {
  document.getElementById('boot-splash')?.remove();
  document.documentElement.dataset.boot = 'ok';
}

// Si algo se cuelga (una request que nunca responde) no dejamos al usuario
// mirando el logo para siempre: a los 10 s se revela igual.
const splashGuard = setTimeout(hideBootSplash, 10000);

boot()
  .catch((error) => {
    hideBootSplash();
    throw error;
  })
  .finally(() => {
    clearTimeout(splashGuard);
    hideBootSplash();
  });
