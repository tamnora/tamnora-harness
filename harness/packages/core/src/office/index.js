// Lectura de documentos de oficina (`.docx`, `.xlsx`, `.pdf`) sin dependencias:
// el texto sale de Node puro, asi que la tool `read_document` puede leerlos en
// cualquier plataforma. Los tres devuelven datos; el formato lo pone la tool.

export { readDocx } from './docx.js';
export { readXlsx } from './xlsx.js';
export { readPdf } from './pdf.js';
export { readZip } from './zip.js';

/** Extensiones que entiende `read_document`. */
export const DOCUMENT_EXTENSIONS = ['.docx', '.xlsx', '.pdf'];
