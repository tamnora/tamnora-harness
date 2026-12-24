# pdf.js (vendorizado)

PDF.js **4.10.38**, de `pdfjs-dist` (Mozilla, licencia Apache-2.0 — ver
`LICENSE`), copiado sin modificar. Son solo los dos builds que usa el visor:

- `pdf.min.mjs` — la librería (la importa `public/explorer.js`).
- `pdf.worker.min.mjs` — el worker que parsea el PDF (`GlobalWorkerOptions.workerSrc`).

Está vendorizado y no es una dependencia de `package.json`: la consola no tiene
build ni `node_modules`, y el harness solo depende de módulos de Node. Se eligió
pdf.js porque **Chrome en Android no trae visor de PDF**: un `<iframe>` con
`application/pdf` queda en "este contenido está bloqueado". pdf.js dibuja las
páginas en un `<canvas>`, así que se ve en cualquier dispositivo y sin red.

No se copiaron `cmaps/` ni `standard_fonts/` (1,5 MB): las fuentes base-14 salen
del sistema (`useSystemFonts`, que es el default en el navegador). Un PDF con
fuentes CJK incrustadas por nombre puede avisar que le falta el CMap.

Para actualizar: `npm pack pdfjs-dist@<version>`, copiar `build/pdf.min.mjs`,
`build/pdf.worker.min.mjs` y `LICENSE`, y correr `pnpm test`.
