const enabled = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

const wrap = (code) => (text) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : String(text));

export const color = {
  bold: wrap('1'),
  dim: wrap('2'),
  red: wrap('31'),
  green: wrap('32'),
  yellow: wrap('33'),
  magenta: wrap('35'),
  cyan: wrap('36'),
};

export const colorsEnabled = enabled;
