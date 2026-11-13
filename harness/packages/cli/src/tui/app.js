// Full-screen terminal console (opencode/codex-like), zero dependencies.
// Alt-screen + raw input + incremental rendering; reuses the harness engine.

import { readFileSync } from 'node:fs';
import { createTools, diffRows, resolveInRoot, normalizeEffort } from '../lib/core.js';
import { runTurn } from '../lib/runtime.js';
import { parseKeys } from './keys.js';
import { render } from './layout.js';
import * as screen from './screen.js';

export function runTui({
  providerId,
  model,
  baseUrl,
  apiKey,
  customProviders = [],
  modeId = 'agent',
  modeContext,
  onModeChange,
  strict = false,
  onStrictChange,
  systemPrompt,
  maxRounds,
  maxTokens,
  maxDurationMs,
  maxOutputTokens,
  promptCaching,
  reasoningEffort,
  toolOptions,
  cliToolset,
  store,
  sessionId,
}) {
  let mode = modeId;
  const readMode = (id) =>
    modeContext
      ? modeContext(id)
      : { systemPrompt, enabled: toolOptions.enabled, label: id };
  let activeMode = readMode(mode);
  let modePrompt = activeMode.systemPrompt ?? systemPrompt;
  let modeEnabled = activeMode.enabled;
  let effort = reasoningEffort || '';
  const state = {
    header: { provider: providerId, model, cwd: toolOptions.root, effort },
    messages: [],
    input: '',
    inputCursor: 0,
    streaming: false,
    pendingAsk: null,
    scroll: 0,
    follow: true,
    tokens: null,
  };

  const history = [];
  let historyIndex = -1;
  let conv = [];
  let controller = null;
  let closed = false;
  let resolveExit = () => {};

  if (sessionId) {
    for (const message of store.getMessages(sessionId)) {
      if (message.role === 'user') {
        state.messages.push({ role: 'user', text: typeof message.content === 'string' ? message.content : '', tools: [] });
      } else if (message.role === 'assistant' && message.content) {
        state.messages.push({ role: 'assistant', text: String(message.content), tools: [] });
      }
    }
    conv = store.getMessages(sessionId);
  }
  state.messages.push({
    role: 'assistant',
    text: `Consola Tamnora · ${providerId}/${model}\nEscribí un mensaje o /salir. Ctrl+C cancela la generación.`,
    tools: [],
  });

  const readWorkspaceFile = (rel) => {
    if (!rel) return '';
    try {
      return readFileSync(resolveInRoot(toolOptions.root, rel), 'utf8');
    } catch {
      return '';
    }
  };

  const onAsk = (name, args) =>
    new Promise((resolve) => {
      state.pendingAsk = { name, detail: args?.command ?? args?.path ?? '', resolve };
      draw();
    });

  const buildTools = () =>
    createTools({ ...toolOptions, enabled: modeEnabled, writeExtensions: activeMode.writeExtensions, onAsk });
  // Con el toolset del CLI (MCP de la base + tools de administracion) se
  // recalcula el set de tools al cambiar de modo.
  let toolset = cliToolset ?? buildTools();

  function setMode(id) {
    mode = id;
    activeMode = readMode(id);
    modePrompt = activeMode.systemPrompt ?? systemPrompt;
    modeEnabled = activeMode.enabled;
    if (cliToolset) {
      // Los modos con lista de tools (plan/voz) dejan solo las tools de
      // administracion que solo leen.
      cliToolset.setEnabled(modeEnabled, { readOnly: Boolean(activeMode.tools) });
    } else {
      toolset = buildTools();
    }
    onModeChange?.(id);
  }

  function toggleMode() {
    setMode(mode === 'plan' ? 'agent' : 'plan');
    addMessage('assistant', `Modo ${activeMode.label ?? mode}${mode === 'plan' ? ' (solo lectura)' : ''}.`);
    draw();
  }

  function setStrict(value) {
    strict = value;
    onStrictChange?.(value);
    setMode(mode);
  }

  function toggleStrict(value) {
    setStrict(value == null ? !strict : value);
    addMessage('assistant', `Solo lo pedido: ${strict ? 'activado' : 'desactivado'}.`);
    draw();
  }

  function draw() {
    if (closed) return;
    const { frame, cursor } = render(state, {
      cols: process.stdout.columns || 80,
      rows: process.stdout.rows || 24,
    });
    process.stdout.write(frame);
    process.stdout.write(screen.moveTo(cursor.row, cursor.col));
  }

  function addMessage(role, text) {
    const message = { role, text, tools: [] };
    state.messages.push(message);
    return message;
  }

  function setInput(value, cursor) {
    state.input = value;
    state.inputCursor = cursor == null ? Array.from(value).length : cursor;
  }

  function insertText(text) {
    const value = String(text).replace(/\r\n?/g, '\n').replace(/\n/g, ' ');
    const chars = Array.from(state.input);
    chars.splice(state.inputCursor, 0, ...Array.from(value));
    setInput(chars.join(''), state.inputCursor + Array.from(value).length);
  }

  function pageSize() {
    return Math.max(1, (process.stdout.rows || 24) - 5);
  }

  function resolveAsk(answer) {
    const pending = state.pendingAsk;
    state.pendingAsk = null;
    pending?.resolve(answer);
  }

  async function submit() {
    if (state.streaming) return;
    const text = state.input.trim();
    if (!text) return;
    if (text === '/salir' || text === '/exit' || text === '/quit') return shutdown(0);
    if (text === '/modo' || text === '/mode') return toggleMode();
    const modeArg = text.match(/^\/(?:modo|mode)\s+(plan|agent|build)$/i);
    if (modeArg) {
      const id = modeArg[1].toLowerCase() === 'build' ? 'agent' : modeArg[1].toLowerCase();
      setMode(id);
      addMessage('assistant', `Modo ${activeMode.label ?? id}.`);
      draw();
      return;
    }
    if (text === '/estricto') return toggleStrict();
    const strictArg = text.match(/^\/estricto\s+(on|off|si|sí|no)$/i);
    if (strictArg) {
      toggleStrict(/^(on|si|sí)$/i.test(strictArg[1]));
      return;
    }
    const effortArg = text.match(/^\/(?:esfuerzo|effort)(?:\s+(\S+))?$/i);
    if (effortArg) {
      if (effortArg[1]) {
        const next = normalizeEffort(effortArg[1]);
        if (!next && !/^(auto|default)$/i.test(effortArg[1])) {
          addMessage('assistant', 'Nivel inválido: off | low | medium | high | max | auto.');
          draw();
          return;
        }
        effort = next;
        state.header.effort = effort;
        store.setSetting('activeEffort', effort || null);
      }
      addMessage('assistant', `Esfuerzo: ${effort || 'auto'}.`);
      draw();
      return;
    }
    if (text === '/limpiar' || text === '/clear') {
      state.input = '';
      state.messages = [];
      return;
    }

    setInput('');
    state.scroll = 0;
    state.follow = true;
    history.push(text);
    historyIndex = -1;
    addMessage('user', text);
    const assistant = addMessage('assistant', '');
    state.streaming = true;
    controller = new AbortController();
    let sawText = false;
    draw();

    try {
      const { result, newMessages } = await runTurn({
        providerId,
        model,
        baseUrl,
        apiKey,
        customProviders,
        systemPrompt: modePrompt,
        history: conv,
        input: text,
        maxRounds,
        maxTokens,
        maxDurationMs,
        maxOutputTokens,
        promptCaching,
        reasoningEffort: effort,
        signal: controller.signal,
        tools: toolset.definitions,
        execute: toolset.execute,
        onEvent(event) {
          if (event.type === 'text') {
            sawText = true;
            assistant.text = event.full;
          } else if (event.type === 'reasoning') {
            if (!sawText) assistant.reasoning = event.full;
          } else if (event.type === 'stall') {
            if (!sawText) assistant.text = `⚠ ${event.seconds} s sin respuesta del modelo (proveedor caído o muy lento). Sigo esperando...`;
          } else if (event.type === 'tool_call') {
            const tool = { name: event.name, args: JSON.stringify(event.args), path: event.args?.path };
            if (event.name === 'write' || event.name === 'edit') {
              tool.oldContent = readWorkspaceFile(event.args?.path);
            }
            assistant.tools.push(tool);
          } else if (event.type === 'tool_result') {
            const tool = assistant.tools[assistant.tools.length - 1];
            if (tool) {
              tool.result = String(event.result).slice(0, 2000);
              if (tool.oldContent !== undefined) {
                tool.diff = diffRows(tool.oldContent, readWorkspaceFile(tool.path), { maxRows: 400 });
              }
            }
          }
          draw();
        },
      });
      conv = conv.concat(newMessages);
      store.addMessages(sessionId, newMessages);
      store.touchSession(sessionId, { provider: providerId, model });
      if (result?.usage) {
        state.tokens = {
          prompt: result.usage.last_prompt_tokens ?? result.usage.prompt_tokens,
          completion: result.usage.last_completion_tokens ?? result.usage.completion_tokens,
        };
      }
      if (!assistant.text && !sawText) assistant.text = '(sin texto)';
    } catch (error) {
      if (error?.name === 'AbortError') {
        assistant.text = assistant.text ? `${assistant.text}\n[cancelado]` : '[cancelado]';
      } else {
        assistant.text = `Error: ${error?.message ?? error}`;
      }
    } finally {
      state.streaming = false;
      controller = null;
      draw();
    }
  }

  function handleAction(action) {
    if (state.pendingAsk) {
      if (action.type === 'char' && /[yYsS]/.test(action.value)) resolveAsk(true);
      else if (action.type === 'interrupt' || action.type === 'enter' || (action.type === 'char' && /[nN]/.test(action.value)))
        resolveAsk(false);
      draw();
      return;
    }

    switch (action.type) {
      case 'char':
      case 'paste':
        insertText(action.value);
        break;
      case 'backspace': {
        const chars = Array.from(state.input);
        if (state.inputCursor > 0) {
          chars.splice(state.inputCursor - 1, 1);
          setInput(chars.join(''), state.inputCursor - 1);
        }
        break;
      }
      case 'delete': {
        const chars = Array.from(state.input);
        if (state.inputCursor < chars.length) {
          chars.splice(state.inputCursor, 1);
          setInput(chars.join(''), state.inputCursor);
        }
        break;
      }
      case 'left':
        setInput(state.input, Math.max(0, state.inputCursor - 1));
        break;
      case 'right':
        setInput(state.input, Math.min(Array.from(state.input).length, state.inputCursor + 1));
        break;
      case 'home':
        setInput(state.input, 0);
        break;
      case 'end':
        setInput(state.input, Array.from(state.input).length);
        break;
      case 'kill-line':
        setInput('');
        break;
      case 'pageup':
        state.follow = false;
        state.scroll = Math.max(0, (state.scroll ?? 0) + pageSize());
        break;
      case 'pagedown':
        state.scroll = Math.max(0, (state.scroll ?? 0) - pageSize());
        if (state.scroll === 0) state.follow = true;
        break;
      case 'up':
        if (history.length) {
          historyIndex = historyIndex <= 0 ? history.length - 1 : historyIndex - 1;
          setInput(history[historyIndex] ?? '');
        }
        break;
      case 'down':
        if (history.length && historyIndex !== -1) {
          historyIndex += 1;
          setInput(historyIndex >= history.length ? ((historyIndex = -1), '') : history[historyIndex]);
        }
        break;
      case 'clear':
        state.messages = [];
        break;
      case 'toggle-mode':
        toggleMode();
        return;
      case 'enter':
        submit();
        return;
      case 'interrupt':
      case 'eof':
        if (state.streaming) controller?.abort();
        else shutdown(0);
        return;
      default:
        break;
    }
    draw();
  }

  function onData(chunk) {
    for (const action of parseKeys(String(chunk))) handleAction(action);
  }

  function shutdown(code) {
    if (closed) return;
    closed = true;
    try {
      process.stdin.setRawMode(false);
    } catch {
      // stdin may not be a TTY (tests)
    }
    process.stdin.off('data', onData);
    process.stdout.off('resize', draw);
    process.stdin.pause();
    toolOptions.mcp?.close?.();
    cliToolset?.close?.();
    store.close?.();
    process.stdout.write(screen.disableBracketedPaste + screen.showCursor + screen.leaveAltScreen);
    resolveExit(code);
  }

  // Restaura la terminal aunque el proceso muera por una señal o excepcion.
  process.once('exit', () => {
    try {
      process.stdout.write(screen.disableBracketedPaste + screen.showCursor + screen.leaveAltScreen);
    } catch {
      /* nada */
    }
  });
  process.once('SIGTERM', () => shutdown(0));

  process.stdout.write(screen.enterAltScreen + screen.hideCursor + screen.enableBracketedPaste);
  if (process.stdin.setRawMode) process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.resume();
  process.stdin.on('data', onData);
  process.stdout.on('resize', draw);
  draw();

  return new Promise((resolve) => {
    resolveExit = resolve;
  });
}
