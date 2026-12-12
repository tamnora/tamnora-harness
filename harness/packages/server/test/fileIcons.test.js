// Iconos por tipo de archivo del explorador: clasificación pura por nombre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILE_ICON_NAMES, fileIconMeta } from '../public/fileIcons.js';

test('cada extensión cae en su tipo (y el nombre no importa las mayúsculas)', () => {
  const casos = [
    ['README.md', 'doc', 'file-text'],
    ['AGENTS.md', 'doc', 'file-text'],
    ['notas.txt', 'doc', 'file-text'],
    ['app.js', 'js', 'file-braces'],
    ['componente.TSX', 'js', 'file-braces'],
    ['main.ts', 'js', 'file-braces'],
    ['styles.css', 'css', 'file-hash'],
    ['index.html', 'html', 'file-code'],
    ['app.py', 'code', 'file-code'],
    ['Makefile', 'code', 'file-code'],
    ['package.json', 'config', 'file-code'],
    ['tsconfig.json', 'config', 'file-code'],
    ['config.yaml', 'config', 'file-code'],
    ['foto.PNG', 'image', 'file-image'],
    ['icono.svg', 'image', 'file-image'],
    ['tamnora.db', 'data', 'file-db'],
    ['tamnora.db-wal', 'data', 'file-db'],
    ['consultas.sql', 'data', 'file-db'],
    ['backup.tar.gz', 'archive', 'file-archive'],
    ['cancion.mp3', 'media', 'file-media'],
    ['video.mp4', 'media', 'file-media'],
    ['manual.pdf', 'pdf', 'file-text'],
    ['pnpm-lock.yaml', 'lock', 'file-lock'],
    ['yarn.lock', 'lock', 'file-lock'],
    ['.env', 'config', 'file-code'],
    ['.gitignore', 'config', 'file-code'],
    ['LICENSE', 'doc', 'file-text'],
    ['Dockerfile', 'code', 'file-code'],
    ['raro.xyz', 'file', 'file'],
    ['sin-extension', 'file', 'file'],
    ['', 'file', 'file'],
  ];
  for (const [name, kind, icon] of casos) {
    assert.deepEqual(fileIconMeta(name), { icon, kind }, `${name} deberia ser ${kind}`);
  }
});

test('cada glifo declarado existe en el registro de iconos de la consola', () => {
  const source = readFileSync(new URL('../public/core.js', import.meta.url), 'utf8');
  for (const name of FILE_ICON_NAMES) {
    const quoted = new RegExp(`'${name}': \\[`);
    const bare = new RegExp(`\\b${name}: \\[`);
    assert.ok(quoted.test(source) || bare.test(source), `falta el glifo ${name} en core.js`);
  }
});
