// Parse raw terminal input into high-level actions (pure, testable).

const ESCAPE_ACTIONS = {
  '\x1b[A': 'up',
  '\x1bOA': 'up',
  '\x1b[B': 'down',
  '\x1bOB': 'down',
  '\x1b[C': 'right',
  '\x1bOC': 'right',
  '\x1b[D': 'left',
  '\x1bOD': 'left',
  '\x1b[H': 'home',
  '\x1bOH': 'home',
  '\x1b[1~': 'home',
  '\x1b[F': 'end',
  '\x1bOF': 'end',
  '\x1b[4~': 'end',
  '\x1b[3~': 'delete',
  '\x1b[5~': 'pageup',
  '\x1b[6~': 'pagedown',
  // Ctrl+. (Kitty keyboard protocol / xterm modifyOtherKeys)
  '\x1b[46;5u': 'toggle-mode',
  '\x1b[27;5;46~': 'toggle-mode',
};

const FINAL_BYTE = /[@-~]/;

// Reads one escape sequence starting at `i` (chars is a code-point array).
function readEscape(chars, i) {
  if (chars[i + 1] === '[') {
    let j = i + 2;
    while (j < chars.length && !FINAL_BYTE.test(chars[j])) j += 1;
    if (j < chars.length) j += 1;
    return { seq: chars.slice(i, j).join(''), len: j - i };
  }
  if (chars[i + 1] === 'O' && i + 2 < chars.length) {
    return { seq: chars.slice(i, i + 3).join(''), len: 3 };
  }
  return { seq: '\x1b', len: 1 };
}

export function parseKeys(input) {
  const chars = Array.from(input);
  const actions = [];
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];

    if (ch === '\x1b') {
      const { seq, len } = readEscape(chars, i);
      if (seq === '\x1b[200~') {
        const remaining = chars.slice(i + len).join('');
        const end = remaining.indexOf('\x1b[201~');
        if (end !== -1) {
          const value = remaining.slice(0, end);
          actions.push({ type: 'paste', value });
          i = i + len + Array.from(value).length + 6;
          continue;
        }
      }
      const mapped = ESCAPE_ACTIONS[seq];
      if (mapped) actions.push({ type: mapped });
      i += len;
      continue;
    }

    if (ch === '\r' || ch === '\n') actions.push({ type: 'enter' });
    else if (ch === '\x7f' || ch === '\b') actions.push({ type: 'backspace' });
    else if (ch === '\x03') actions.push({ type: 'interrupt' });
    else if (ch === '\x04') actions.push({ type: 'eof' });
    else if (ch === '\x0c') actions.push({ type: 'clear' });
    else if (ch === '\x15') actions.push({ type: 'kill-line' });
    else if (ch === '\x01') actions.push({ type: 'home' });
    else if (ch === '\x05') actions.push({ type: 'end' });
    else if (ch >= ' ') actions.push({ type: 'char', value: ch });
    i += 1;
  }

  return actions;
}
