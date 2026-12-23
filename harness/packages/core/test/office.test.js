// Lectura de documentos de oficina sin dependencias: `.docx`, `.xlsx` y `.pdf`.
// Los fixtures se arman aca mismo (ZIP reales con deflate y PDFs escritos a
// mano), asi no hay binarios en el repo y se ve exactamente que se espera leer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync, deflateSync, crc32 } from 'node:zlib';
import { readDocx } from '../src/office/docx.js';
import { readXlsx } from '../src/office/xlsx.js';
import { readPdf } from '../src/office/pdf.js';
import { readDocumentTool } from '../src/tools/executors.js';
import { createToolRegistry, TOOL_NAMES, evaluatePermission } from '../src/tools/index.js';
import { summarizeToolCall } from '../src/tools/labels.js';

/* --- armado de un ZIP (para .docx y .xlsx) -------------------------------- */

function makeZip(files) {
  const nombres = Object.keys(files);
  const partes = [];
  const central = [];
  let offset = 0;
  for (const nombre of nombres) {
    const data = Buffer.isBuffer(files[nombre]) ? files[nombre] : Buffer.from(files[nombre], 'utf8');
    const comp = deflateRawSync(data);
    const nameBuf = Buffer.from(nombre, 'utf8');
    const suma = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(suma, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    partes.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(suma, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, nameBuf]));
    offset += local.length + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(nombres.length, 8);
  eocd.writeUInt16LE(nombres.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, centralBuf, eocd]);
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/></Types>';

function docxFixture() {
  const cuerpo = [
    '<w:p><w:r><w:t>Presupuesto de obra</w:t></w:r></w:p>',
    '<w:p><w:r><w:t>Total: </w:t></w:r><w:r><w:t>1.250.000 ARS</w:t></w:r></w:p>',
    '<w:tbl>',
    '<w:tr><w:tc><w:p><w:r><w:t>Concepto</w:t></w:r></w:p></w:tc>',
    '<w:tc><w:p><w:r><w:t>Importe</w:t></w:r></w:p></w:tc></w:tr>',
    '<w:tr><w:tc><w:p><w:r><w:t>Materiales</w:t></w:r></w:p></w:tc>',
    '<w:tc><w:p><w:r><w:t>850.000</w:t></w:r></w:p></w:tc></w:tr>',
    '</w:tbl>',
    '<w:p><w:r><w:t>Gracias &amp; saludos</w:t></w:r></w:p>',
  ].join('');
  return makeZip({
    '[Content_Types].xml': CONTENT_TYPES,
    'word/document.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body>${cuerpo}</w:body></w:document>`,
  });
}

function xlsxFixture() {
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Ventas" sheetId="1" r:id="rId1"/><sheet name="Resumen" sheetId="2" r:id="rId2"/></sheets>' +
    '</workbook>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '</Relationships>';
  const shared =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<si><t>Producto</t></si><si><t>Importe</t></si><si><t>Cuota marzo</t></si></sst>';
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
  const sheet1 =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
    // 46023 es el 2026-01-01 en el serial de Excel; s="1" es el formato de fecha
    '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>45000</v></c><c r="C2" s="1"><v>46023</v></c></row>' +
    '</sheetData></worksheet>';
  const sheet2 =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Total</t></is></c><c r="B1"><v>99</v></c></row>' +
    '</sheetData></worksheet>';
  return makeZip({
    '[Content_Types].xml': CONTENT_TYPES,
    'xl/workbook.xml': workbook,
    'xl/_rels/workbook.xml.rels': rels,
    'xl/sharedStrings.xml': shared,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet1,
    'xl/worksheets/sheet2.xml': sheet2,
  });
}

/* --- armado de PDFs ------------------------------------------------------- */

function pdf(objetos) {
  const partes = ['%PDF-1.4\n'];
  objetos.forEach((cuerpo, i) => partes.push(`${i + 1} 0 obj\n${cuerpo}\nendobj\n`));
  partes.push('trailer\n<< /Root 1 0 R >>\n%%EOF\n');
  return Buffer.from(partes.join(''), 'latin1');
}

function streamPdf(contenido, { comprimido = false } = {}) {
  const datos = Buffer.from(contenido, 'latin1');
  const cuerpo = comprimido ? deflateSync(datos) : datos;
  return {
    dict: `<< /Length ${cuerpo.length}${comprimido ? ' /Filter /FlateDecode' : ''} >>`,
    stream: cuerpo,
  };
}

function armarPdf({ fuente, contenido, comprimido = false }) {
  const s = streamPdf(contenido, { comprimido });
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `${s.dict}\nstream\n${s.stream.toString('latin1')}\nendstream`,
    fuente.dict,
    ...fuente.otros,
  ];
  return pdf(objetos);
}

/* --- tests ---------------------------------------------------------------- */

test('readDocx saca parrafos, tablas y entidades', () => {
  const { lines } = readDocx(docxFixture());
  assert.deepEqual(lines, [
    'Presupuesto de obra',
    'Total: 1.250.000 ARS',
    'Concepto | Importe',
    'Materiales | 850.000',
    'Gracias & saludos',
  ]);
});

test('readDocx avisa si no es un .docx', () => {
  assert.throws(() => readDocx(makeZip({ 'otra.xml': '<a/>' })), /word\/document\.xml/);
});

test('readXlsx lee las hojas, los sharedStrings y las fechas', () => {
  const { sheets } = readXlsx(xlsxFixture());
  assert.deepEqual(
    sheets.map((s) => s.name),
    ['Ventas', 'Resumen']
  );
  assert.deepEqual(sheets[0].rows[0], ['Producto', 'Importe', 'Cuota marzo']);
  assert.deepEqual(sheets[0].rows[1], ['Cuota marzo', '45000', '2026-01-01']);
  assert.deepEqual(sheets[1].rows[0], ['Total', '99']);
});

test('readPdf lee una fuente simple con strings literales', () => {
  const data = armarPdf({
    fuente: { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', otros: [] },
    contenido: 'BT /F1 12 Tf 72 720 Td (Hola mundo) Tj ET',
  });
  const { pages } = readPdf(data);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].text.trim(), 'Hola mundo');
});

test('readPdf mapea glifos Identity-H con la CMap ToUnicode', () => {
  // "Hola mundo" en un subset: 0048=H 006F=o 006C=l 0061=a 0003=espacio 006D=m 0075=u 006E=n 0064=d
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    '9 beginbfchar',
    '<0003> <0020>',
    '<0048> <0048>',
    '<0061> <0061>',
    '<0064> <0064>',
    '<006C> <006C>',
    '<006D> <006D>',
    '<006E> <006E>',
    '<006F> <006F>',
    '<0075> <0075>',
    'endbfchar',
    'endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const cmapStream = streamPdf(cmap);
  const data = armarPdf({
    fuente: {
      dict: '<< /Type /Font /Subtype /Type0 /BaseFont /AAAA+H /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>',
      otros: [
        '<< /Type /Font /Subtype /CIDFontType2 /DW 500 /W [ 3 [ 277 ] 72 117 555 ] >>',
        `${cmapStream.dict}\nstream\n${cmapStream.stream.toString('latin1')}\nendstream`,
      ],
    },
    contenido: 'BT /F1 12 Tf 72 720 Td <0048006F006C00610003006D0075006E0064006F> Tj ET',
    comprimido: true,
  });
  const { pages } = readPdf(data);
  assert.equal(pages[0].text.trim(), 'Hola mundo');
});

test('readPdf devuelve la pagina vacia en un PDF escaneado (solo imagen)', () => {
  const data = pdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Img1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 >>',
    '<< /Length 4 >>\nstream\nq Q \nendstream',
  ]);
  const { pages } = readPdf(data);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].text.trim(), '');
});

test('readPdf rechaza lo que no es un PDF', () => {
  assert.throws(() => readPdf(Buffer.from('no soy un pdf')), /%PDF/);
});

async function workspace() {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-office-'));
  await mkdir(path.join(root, 'docs'), { recursive: true });
  await writeFile(path.join(root, 'docs', 'presupuesto.docx'), docxFixture());
  await writeFile(path.join(root, 'docs', 'ventas.xlsx'), xlsxFixture());
  await writeFile(
    path.join(root, 'docs', 'nota.pdf'),
    armarPdf({
      fuente: { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', otros: [] },
      contenido: 'BT /F1 12 Tf 72 720 Td (Hola mundo) Tj ET',
    })
  );
  await writeFile(path.join(root, 'notas.txt'), 'texto plano\n');
  return root;
}

test('read_document formatea docx, xlsx y pdf', async () => {
  const root = await workspace();

  const docx = await readDocumentTool(root, { path: 'docs/presupuesto.docx' });
  assert.match(docx, /docs\/presupuesto\.docx \(docx · 5 párrafos\)/);
  assert.match(docx, /1\| Presupuesto de obra/);
  assert.match(docx, /3\| Concepto \| Importe/);

  const xlsx = await readDocumentTool(root, { path: 'docs/ventas.xlsx' });
  assert.match(xlsx, /hoja "Ventas" · 2 filas × 3 columnas/);
  assert.match(xlsx, / · hojas: 1\) Ventas, 2\) Resumen/);
  assert.match(xlsx, /1\| Producto \| Importe \| Cuota marzo/);
  assert.match(xlsx, /2\| Cuota marzo \| 45000 \| 2026-01-01/);

  const hoja = await readDocumentTool(root, { path: 'docs/ventas.xlsx', sheet: 'Resumen' });
  assert.match(hoja, /hoja "Resumen"/);
  assert.match(hoja, /1\| Total \| 99/);

  const pdfDoc = await readDocumentTool(root, { path: 'docs/nota.pdf' });
  assert.match(pdfDoc, /docs\/nota\.pdf \(pdf · 1 página\)/);
  assert.match(pdfDoc, /--- página 1 ---/);
  assert.match(pdfDoc, /Hola mundo/);
});

test('read_document elige hoja por numero y avisa si no existe', async () => {
  const root = await workspace();
  const porNumero = await readDocumentTool(root, { path: 'docs/ventas.xlsx', sheet: 2 });
  assert.match(porNumero, /hoja "Resumen"/);

  const noExiste = await readDocumentTool(root, { path: 'docs/ventas.xlsx', sheet: 'Otra' });
  assert.match(noExiste, /No existe la hoja "Otra"/);
  assert.match(noExiste, /1\) Ventas, 2\) Resumen/);
});

test('read_document limita las lineas y lo avisa', async () => {
  const root = await workspace();
  const salida = await readDocumentTool(root, { path: 'docs/presupuesto.docx', limit: 2 });
  assert.match(salida, /\[\.\.\. truncado en 2 de 5 líneas\]/);
});

test('read_document rechaza extensiones que no maneja y archivos que no estan', async () => {
  const root = await workspace();
  const texto = await readDocumentTool(root, { path: 'notas.txt' });
  assert.match(texto, /read_document lee \.docx, \.xlsx, \.pdf/);
  assert.match(texto, /usá read/);

  const falta = await readDocumentTool(root, { path: 'docs/no-existe.pdf' });
  assert.match(falta, /Error leyendo/);
});

test('read_document esta en el catalogo, es solo lectura y puede leer un vecino', async () => {
  assert.ok(TOOL_NAMES.includes('read_document'));
  assert.equal(evaluatePermission('read_document', {}, {}), 'allow');
  assert.equal(summarizeToolCall('read_document', { path: 'docs/ventas.xlsx' }), 'docs/ventas.xlsx');

  const outer = await mkdtemp(path.join(tmpdir(), 'tamnora-office-outer-'));
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-office-ws-'));
  await mkdir(path.join(outer, 'vecino'), { recursive: true });
  await writeFile(path.join(outer, 'vecino', 'doc.docx'), docxFixture());

  const pedidos = [];
  const registry = createToolRegistry({
    root,
    outerRoot: outer,
    permissions: { read_outer: 'allow' },
    onAsk: async (name) => {
      pedidos.push(name);
      return true;
    },
  });
  const salida = await registry.execute('read_document', { path: path.join(outer, 'vecino', 'doc.docx') });
  assert.match(salida, /Presupuesto de obra/);
  assert.deepEqual(pedidos, []);
});
