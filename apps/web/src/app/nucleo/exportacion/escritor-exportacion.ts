import { Zip, ZipDeflate } from 'fflate';

/**
 * Escritor de archivos de exportación (CSV o Excel .xlsx) por partes: recibe las filas en bloques y
 * va produciendo el archivo sin tener todo en memoria a la vez, para listados de cientos de miles de
 * filas. Sin dependencias del navegador más allá de TextEncoder y Blob: corre en un Web Worker (ver
 * exportacion.worker.ts) o, si no hay, en la página.
 */

export type FormatoExportacion = 'excel' | 'csv';

export type TipoColumnaExportacion = 'texto' | 'numero' | 'fecha' | 'fechaHora';

export interface ColumnaExportacion {
  titulo: string;
  tipo: TipoColumnaExportacion;
}

/** Fecha como texto local 'YYYY-MM-DD' o 'YYYY-MM-DD HH:mm:ss' (nunca UTC). */
export interface CeldaFecha {
  f: string;
}

export type Celda = string | number | CeldaFecha | null;

const codificador = new TextEncoder();

export interface EscritorExportacion {
  agregar(filas: readonly Celda[][]): void;
  terminar(): Blob;
}

export function crearEscritor(
  formato: FormatoExportacion,
  columnas: readonly ColumnaExportacion[],
): EscritorExportacion {
  return formato === 'csv' ? escritorCsv(columnas) : escritorXlsx(columnas);
}

// ---------------------------------------------------------------- CSV

/**
 * CSV para el Excel en español de Colombia: separador punto y coma, coma decimal y BOM UTF-8 (sin
 * él Excel no reconoce las tildes).
 */
function escritorCsv(columnas: readonly ColumnaExportacion[]): EscritorExportacion {
  const partes: BlobPart[] = ['﻿' + columnas.map((c) => textoCsv(c.titulo)).join(';') + '\r\n'];
  return {
    agregar(filas) {
      let bloque = '';
      for (const fila of filas) bloque += fila.map(celdaCsv).join(';') + '\r\n';
      partes.push(bloque);
    },
    terminar() {
      return new Blob(partes, { type: 'text/csv;charset=utf-8' });
    },
  };
}

function celdaCsv(v: Celda): string {
  if (v === null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
  if (typeof v === 'object') return v.f;
  return textoCsv(v);
}

function textoCsv(t: string): string {
  return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

// ---------------------------------------------------------------- XLSX

const ESTILO_TITULO = 1;
const ESTILO_FECHA = 2;
const ESTILO_FECHA_HORA = 3;
const ESTILO_NUMERO = 4;

/**
 * Libro .xlsx mínimo (una hoja) armado a mano y comprimido por partes con fflate: la hoja se
 * escribe fila a fila. Títulos en negrita con filtro y fila fija, números como números, fechas como
 * fechas de Excel.
 */
function escritorXlsx(columnas: readonly ColumnaExportacion[]): EscritorExportacion {
  const trozos: Uint8Array[] = [];
  let error: Error | null = null;
  const zip = new Zip((e, trozo) => {
    if (e) error = e;
    else trozos.push(trozo);
  });
  const hoja = new ZipDeflate('xl/worksheets/sheet1.xml', { level: 6 });
  zip.add(hoja);
  let fila = 1;
  const anchos = columnas.map((c) => Math.min(60, Math.max(10, c.titulo.length + 2)));

  const escribir = (xml: string, final = false) => hoja.push(codificador.encode(xml), final);

  escribir(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" ' +
      'activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols>' +
      anchos.map((a, i) => `<col min="${i + 1}" max="${i + 1}" width="${a}" customWidth="1"/>`).join('') +
      '</cols><sheetData>' +
      `<row r="1">${columnas.map((c, i) => celdaTexto(i, 1, c.titulo, ESTILO_TITULO)).join('')}</row>`,
  );

  return {
    agregar(filas) {
      let xml = '';
      for (const valores of filas) {
        fila++;
        xml += `<row r="${fila}">`;
        for (let i = 0; i < columnas.length; i++) {
          xml += celdaXlsx(i, fila, valores[i] ?? null, columnas[i]!.tipo);
        }
        xml += '</row>';
      }
      if (xml) escribir(xml);
    },
    terminar() {
      const ultima = referencia(Math.max(columnas.length - 1, 0), Math.max(fila, 1));
      escribir(`</sheetData><autoFilter ref="A1:${ultima}"/></worksheet>`, true);
      for (const [nombre, contenido] of Object.entries(partesFijas())) {
        const parte = new ZipDeflate(nombre, { level: 6 });
        zip.add(parte);
        parte.push(codificador.encode(contenido), true);
      }
      zip.end();
      if (error) throw error;
      return new Blob(trozos as BlobPart[], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    },
  };
}

function celdaXlsx(col: number, fila: number, v: Celda, tipo: TipoColumnaExportacion): string {
  if (v === null || v === '') return '';
  const r = referencia(col, fila);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    return `<c r="${r}" s="${tipo === 'numero' ? ESTILO_NUMERO : 0}"><v>${v}</v></c>`;
  }
  if (typeof v === 'object') {
    const serie = serieExcel(v.f);
    if (serie === null) return celdaTexto(col, fila, v.f);
    const conHora = v.f.length > 10 && !v.f.endsWith('00:00:00');
    return `<c r="${r}" s="${conHora ? ESTILO_FECHA_HORA : ESTILO_FECHA}"><v>${serie}</v></c>`;
  }
  return celdaTexto(col, fila, v);
}

function celdaTexto(col: number, fila: number, t: string, estilo = 0): string {
  const s = estilo ? ` s="${estilo}"` : '';
  return `<c r="${referencia(col, fila)}" t="inlineStr"${s}><is><t xml:space="preserve">${xmlSeguro(t)}</t></is></c>`;
}

/** 'A', 'B', …, 'Z', 'AA'… + número de fila. */
export function referencia(col: number, fila: number): string {
  let letras = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letras = String.fromCharCode(65 + ((n - 1) % 26)) + letras;
  }
  return `${letras}${fila}`;
}

/** 'YYYY-MM-DD[ HH:mm[:ss]]' → número de serie de Excel (días desde 1899-12-30). */
export function serieExcel(f: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(f);
  if (!m) return null;
  const [, a, mes, d, h = '0', mi = '0', s = '0'] = m;
  const ms = Date.UTC(+a!, +mes! - 1, +d!, +h, +mi, +s) - Date.UTC(1899, 11, 30);
  return Math.round((ms / 86_400_000) * 1e8) / 1e8;
}

/** Quita los caracteres que XML no admite y escapa los especiales. */
function xmlSeguro(t: string): string {
  return t
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function partesFijas(): Record<string, string> {
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return {
    '[Content_Types].xml':
      cab +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
    '_rels/.rels':
      cab +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
    'xl/workbook.xml':
      cab +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="Datos" sheetId="1" r:id="rId1"/></sheets>' +
      '</workbook>',
    'xl/_rels/workbook.xml.rels':
      cab +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>',
    'xl/styles.xml':
      cab +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>' +
      '<numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/>' +
      '<numFmt numFmtId="166" formatCode="#,##0.##"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="5">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>',
  };
}
