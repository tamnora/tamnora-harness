# Contribuir

## Requisitos

- Node.js >= 22.13 (por `node:sqlite`).
- pnpm (hay `pnpm-lock.yaml`; no usar npm ni yarn para desarrollar).

## Puesta en marcha

```bash
pnpm install
pnpm tamnora        # TUI (o REPL si no hay TTY)
pnpm serve          # consola web
pnpm mock           # proveedor local de prueba
```

## Antes de cerrar un cambio

```bash
pnpm lint
pnpm test
```

Los tests usan `node:test`; deben pasar en Windows, Linux y macOS (ver CI).

## Convenciones

- JavaScript ESM puro (sin TypeScript), comillas simples.
- Comentarios y textos de usuario en espanol.
- **Dependencias**: el runtime usa solo modulos de Node. Agregar una dependencia
  es una decision de producto: justificala y evita hacerlo salvo que aporte un
  salto claro.
- No commitear `.tamnora/`, `tamnora.json`, `.env*` ni `.npmrc`.
- No hacer commit ni push salvo que se pida explicitamente.

## Release

Solo el dueno publica. El flujo vive en `scripts/release.mjs` (bump +
changelog + tag + push + `npm publish`), con guard de credenciales y `--dry-run`.
