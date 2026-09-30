// Full-screen terminal console (opencode/codex-like), zero dependencies.
// Alt-screen + raw input + incremental rendering; reuses the harness engine.

import { createTools } from '../lib/core.js';
import { runTurn } from '../lib/runtime.js';
import { parseKeys } from './keys.js';
import { render } from './layout.js';
import * as screen from './screen.js';

export function runTui({
  providerId,
  model,
  baseUrl,
  apiKey,
  systemPrompt,
  maxRounds,
  toolOptions,
  store,
  sessionId,
}) {
  const state = {
    header: { provider: providerId, model, cwd: toolOptions.root },
    messages: [],
    input: '',
    streaming: false,
    pendingAsk: null,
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

  const onAsk = (name, args) =>
    new Promise((resolve) => {
      state.pendingAsk = { name, detail: args?.command ?? args?.path ?? '', resolve };
      draw();
    });

  const { definitions, execute } = createTools({ ...toolOptions, onAsk });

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
    if (text === '/limpiar' || text === '/clear') {
      state.input = '';
      state.messages = [];
      return;
    }

    state.input = '';
    history.push(text);
    historyIndex = -1;
    addMessage('user', text);
    const assistant = addMessage('assistant', '');
    state.streaming = true;
    controller = new AbortController();
    let sawText = false;
    draw();

    try {
      const { newMessages } = await runTurn({
        providerId,
        model,
        baseUrl,
        apiKey,
        systemPrompt,
        history: conv,
        input: text,
        maxRounds,
        signal: controller.signal,
        tools: definitions,
        execute,
        onEvent(event) {
          if (event.type === 'text') {
            sawText = true;
            assistant.text = event.full;
          } else if (event.type === 'reasoning') {
            if (!sawText) assistant.reasoning = event.full;
          } else if (event.type === 'stall') {
            if (!sawText) assistant.text = `⚠ ${event.seconds} s sin respuesta del modelo (proveedor caído o muy lento). Sigo esperando...`;
          } else if (event.type === 'tool_call') {
            assistant.tools.push({ name: event.name, args: JSON.stringify(event.args) });
          } else if (event.type === 'tool_result') {
            const tool = assistant.tools[assistant.tools.length - 1];
            if (tool) tool.result = String(event.result).slice(0, 2000);
          }
          draw();
        },
      });
      conv = conv.concat(newMessages);
      store.addMessages(sessionId, newMessages);
      store.touchSession(sessionId, { provider: providerId, model });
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
        state.input += action.value;
        break;
      case 'backspace':
        state.input = Array.from(state.input).slice(0, -1).join('');
        break;
      case 'kill-line':
        state.input = '';
        break;
      case 'up':
        if (history.length) {
          historyIndex = historyIndex <= 0 ? history.length - 1 : historyIndex - 1;
          state.input = history[historyIndex] ?? '';
        }
        break;
      case 'down':
        if (history.length && historyIndex !== -1) {
          historyIndex += 1;
          state.input = historyIndex >= history.length ? ((historyIndex = -1), '') : history[historyIndex];
        }
        break;
      case 'clear':
        state.messages = [];
        break;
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
    store.close?.();
    process.stdout.write(screen.showCursor + screen.leaveAltScreen);
    resolveExit(code);
  }

  process.stdout.write(screen.enterAltScreen + screen.hideCursor);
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
