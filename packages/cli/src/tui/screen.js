// ANSI helpers for the full-screen console.

export const enterAltScreen = '\x1b[?1049h';
export const leaveAltScreen = '\x1b[?1049l';
export const hideCursor = '\x1b[?25l';
export const showCursor = '\x1b[?25h';
export const reset = '\x1b[0m';

export function moveTo(row, col = 1) {
  return `\x1b[${row};${col}H`;
}
