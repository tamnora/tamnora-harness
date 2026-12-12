// Icono por tipo de archivo del explorador (estructura). Puro: nombre -> glifo.
// El glifo vive en ICON_PATHS (core.js); acá solo se clasifica por extensión.

const GROUPS = [
  { kind: 'image', icon: 'file-image', extensions: 'png jpg jpeg gif webp avif svg ico bmp tif tiff heic' },
  { kind: 'html', icon: 'file-code', extensions: 'html htm' },
  { kind: 'js', icon: 'file-braces', extensions: 'js mjs cjs jsx ts tsx mts cts' },
  { kind: 'css', icon: 'file-hash', extensions: 'css scss sass less' },
  { kind: 'code', icon: 'file-code', extensions: 'vue svelte astro py rb go rs java kt kts c h cpp hpp cc cxx cs php swift sh bash zsh fish ps1 bat cmd lua pl r dart scala clj ex exs erl hs ml fs sol' },
  { kind: 'config', icon: 'file-code', extensions: 'json jsonc json5 yaml yml toml ini env conf config cfg properties xml plist csv tsv' },
  { kind: 'data', icon: 'file-db', extensions: 'db sqlite sqlite3 sql db3 db-shm db-wal mdb accdb parquet' },
  { kind: 'archive', icon: 'file-archive', extensions: 'zip tar gz tgz bz2 xz 7z rar jar war' },
  { kind: 'media', icon: 'file-media', extensions: 'mp3 wav ogg m4a flac aac opus mp4 webm mov mkv avi m4v mpg mpeg' },
  { kind: 'pdf', icon: 'file-text', extensions: 'pdf' },
  { kind: 'doc', icon: 'file-text', extensions: 'md markdown mdx txt rst log adoc org tex' },
];

// Nombres sin extensión que igual tienen un tipo claro.
const NAMED = {
  readme: 'doc',
  agents: 'doc',
  changelog: 'doc',
  tareas: 'doc',
  license: 'doc',
  security: 'doc',
  contributing: 'doc',
  authors: 'doc',
  notice: 'doc',
  dockerfile: 'code',
  makefile: 'code',
  procfile: 'code',
  gemfile: 'code',
  rakefile: 'code',
};

const LOCKS = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'npm-shrinkwrap.json',
  'cargo.lock',
  'poetry.lock',
  'gemfile.lock',
  'composer.lock',
  'bun.lockb',
]);

const BY_EXT = new Map();
for (const group of GROUPS) {
  for (const extension of group.extensions.split(' ')) BY_EXT.set(extension, group);
}

/** Nombres de glifos que usa este módulo (los paths están en core.js). */
export const FILE_ICON_NAMES = ['file', 'file-text', 'file-code', 'file-braces', 'file-hash', 'file-image', 'file-db', 'file-lock', 'file-archive', 'file-media'];

/**
 * Clasifica un nombre de archivo. Devuelve `{ icon, kind }`: `icon` es el glifo
 * y `kind` la clase de color (`kind-code`, `kind-doc`, ...).
 */
export function fileIconMeta(name) {
  const base = String(name ?? '').toLowerCase();
  if (!base) return { icon: 'file', kind: 'file' };
  if (LOCKS.has(base) || base.endsWith('.lock')) return { icon: 'file-lock', kind: 'lock' };

  const dot = base.lastIndexOf('.');
  const hasExt = dot > 0 && dot < base.length - 1;
  const stem = hasExt ? base.slice(0, dot) : base;
  const extension = hasExt ? base.slice(dot + 1) : '';

  const named = NAMED[stem];
  if (named === 'doc') return { icon: 'file-text', kind: 'doc' };
  if (named === 'code') return { icon: 'file-code', kind: 'code' };

  const group = BY_EXT.get(extension);
  if (group) return { icon: group.icon, kind: group.kind };

  // Dotfiles sin extensión (.env, .gitignore, .editorconfig): configuración.
  if (!hasExt && base.startsWith('.')) return { icon: 'file-code', kind: 'config' };
  return { icon: 'file', kind: 'file' };
}
