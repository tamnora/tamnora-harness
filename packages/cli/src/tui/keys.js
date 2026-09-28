// Parse raw terminal input into high-level actions (pure, testable).

export function parseKeys(input) {
  const chars = Array.from(input);
  const actions = [];
  let i = 0;

  while (i < chars.length) {
    const ch = chars[i];

    if (ch === '\x1b') {
      const seq = chars.slice(i, i + 3).join('');
      if (seq === '\x1b[A') {
        actions.push({ type: 'up' });
        i += 3;
        continue;
      }
      if (seq === '\x1b[B') {
        actions.push({ type: 'down' });
        i += 3;
        continue;
      }
      if (seq === '\x1b[C') {
        actions.push({ type: 'right' });
        i += 3;
        continue;
      }
      if (seq === '\x1b[D') {
        actions.push({ type: 'left' });
        i += 3;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === '\r' || ch === '\n') actions.push({ type: 'enter' });
    else if (ch === '\x7f' || ch === '\b') actions.push({ type: 'backspace' });
    else if (ch === '\x03') actions.push({ type: 'interrupt' });
    else if (ch === '\x04') actions.push({ type: 'eof' });
    else if (ch === '\x0c') actions.push({ type: 'clear' });
    else if (ch === '\x15') actions.push({ type: 'kill-line' });
    else if (ch >= ' ') actions.push({ type: 'char', value: ch });
    i += 1;
  }

  return actions;
}
