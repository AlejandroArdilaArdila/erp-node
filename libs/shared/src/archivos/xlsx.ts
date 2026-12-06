import { crearZip, leerZip } from './zip.js';

/* ---------- Escritura ---------- */

/** Estilos de celda disponibles (los de StreamXlsxWriter de integros que se usan). */
export type EstiloXlsx =
  | 'normal'
  | 'encabezado'
  | 'moneda'
  | 'negrita'
  | 'negritaMoneda'
  | 'titulo'
  | 'subtitulo'
  | 'derecha';

const ESTILOS: Record<EstiloXlsx, number> = {
  normal: 0,
  encabezado: 1,
  moneda: 2,
  negrita: 3,
  negritaMoneda: 4,
  titulo: 5,
  subtitulo: 6,
  derecha: 7,
};

/**
 * Estilo a la medida de una celda (además de los fijos de EstiloXlsx). Colores en hexadecimal RGB
 * sin '#' (p. ej. 'D03030').
 */
export interface EstiloCeldaXlsx {
  negrita?: boolean;
  /** Tamaño de letra en puntos (10 por defecto). */
  tamano?: number;
  color?: string;
  fondo?: string;
  /** entero: #,##0; decimal: #,##0.00; porcentaje: 0.00% (el valor va en fracción). */
  formato?: 'entero' | 'decimal' | 'porcentaje';
  horizontal?: 'izquierda' | 'centro' | 'derecha';
  vertical?: 'centro';
  ajustar?: boolean;
  /** Borde fino gris en los cuatro lados. */
  borde?: boolean;
}

export interface CeldaXlsx {
  v: string | number | null;
  estilo?: EstiloXlsx | EstiloCeldaXlsx;
}

export interface FilaXlsx {
  celdas: CeldaXlsx[];
  /** Alto de la fila en puntos. */
  alto?: number;
  /** Combina las celdas de la fila desde la primera columna hasta esta (0 = A). */
  combinarHasta?: number;
  /** Rangos de columnas a combinar en la fila ([desde, hasta], 0 = A). */
  combinar?: Array<[number, number]>;
}

export interface HojaXlsx {
  nombre: string;
  /** Ancho de cada columna en caracteres. */
  anchos?: number[];
  /** Fija las filas por encima de esta (1 = la primera) al desplazarse. */
  fijarFila?: number;
  filas: FilaXlsx[];
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Texto para XML, sin los caracteres de control que Excel rechaza. */
function escaparXml(texto: string): string {
  return texto
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Índice de columna (0 = A) → letras. */
export function letraColumna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

/** Nombre de hoja válido para Excel: sin []:*?/\ y de máximo 31 caracteres. */
function nombreHoja(nombre: string): string {
  return nombre.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Hoja';
}

/** Los estilos a la medida del libro: índice de cellXfs de cada uno (después de los 8 fijos). */
class RegistroEstilos {
  private readonly indices = new Map<string, number>();
  readonly lista: EstiloCeldaXlsx[] = [];

  indice(e: EstiloXlsx | EstiloCeldaXlsx | undefined): number {
    if (e === undefined) return 0;
    if (typeof e === 'string') return ESTILOS[e];
    const clave = JSON.stringify(e, Object.keys(e).sort());
    let i = this.indices.get(clave);
    if (i === undefined) {
      i = 8 + this.lista.length;
      this.lista.push(e);
      this.indices.set(clave, i);
    }
    return i;
  }

  /** Las fuentes, rellenos, bordes y cellXfs extra (se suman a los fijos de ESTILOS_XML). */
  xml(): { fuentes: string[]; rellenos: string[]; xfs: string[] } {
    const fuentes: string[] = [];
    const rellenos: string[] = [];
    const xfs: string[] = [];
    const formatos = { entero: 3, decimal: 4, porcentaje: 10 } as const;
    const horizontal = { izquierda: 'left', centro: 'center', derecha: 'right' } as const;
    for (const e of this.lista) {
      const font = 4 + fuentes.length;
      fuentes.push(
        `<font>${e.negrita ? '<b/>' : ''}<sz val="${e.tamano ?? 10}"/>` +
          `${e.color ? `<color rgb="FF${e.color.toUpperCase()}"/>` : ''}<name val="Arial"/></font>`,
      );
      let fill = 0;
      if (e.fondo) {
        fill = 3 + rellenos.length;
        rellenos.push(
          `<fill><patternFill patternType="solid"><fgColor rgb="FF${e.fondo.toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`,
        );
      }
      const numFmt = e.formato ? formatos[e.formato] : 0;
      const alinea =
        e.horizontal || e.vertical || e.ajustar
          ? `<alignment${e.horizontal ? ` horizontal="${horizontal[e.horizontal]}"` : ''}` +
            `${e.vertical ? ' vertical="center"' : ''}${e.ajustar ? ' wrapText="1"' : ''}/>`
          : '';
      xfs.push(
        `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${e.borde ? 1 : 0}" xfId="0"` +
          ` applyFont="1"${fill ? ' applyFill="1"' : ''}${numFmt ? ' applyNumberFormat="1"' : ''}` +
          `${e.borde ? ' applyBorder="1"' : ''}${alinea ? ` applyAlignment="1">${alinea}</xf>` : '/>'}`,
      );
    }
    return { fuentes, rellenos, xfs };
  }
}

function estilosXml(registro: RegistroEstilos): string {
  const { fuentes, rellenos, xfs } = registro.xml();
  return ESTILOS_XML.replace('<fonts count="4">', `<fonts count="${4 + fuentes.length}">`)
    .replace('</fonts>', `${fuentes.join('')}</fonts>`)
    .replace('<fills count="3">', `<fills count="${3 + rellenos.length}">`)
    .replace('</fills>', `${rellenos.join('')}</fills>`)
    .replace('<cellXfs count="8">', `<cellXfs count="${8 + xfs.length}">`)
    .replace('</cellXfs>', `${xfs.join('')}</cellXfs>`);
}

const ESTILOS_XML =
  XML +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;\\ #,##0.00;\\-&quot;$&quot;\\ #,##0.00"/></numFmts>' +
  '<fonts count="4">' +
  '<font><sz val="10"/><name val="Arial"/></font>' +
  '<font><b/><sz val="10"/><name val="Arial"/></font>' +
  '<font><b/><sz val="14"/><color rgb="FF1F6B56"/><name val="Arial"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FF24323D"/><name val="Arial"/></font>' +
  '</fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F3EF"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
  '<border><left style="thin"><color rgb="FFD7E0E4"/></left><right style="thin"><color rgb="FFD7E0E4"/></right>' +
  '<top style="thin"><color rgb="FFD7E0E4"/></top><bottom style="thin"><color rgb="FFD7E0E4"/></bottom><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="8">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="right"/></xf>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

function hojaXml(h: HojaXlsx, registro: RegistroEstilos): string {
  const partes: string[] = [
    XML,
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
  ];
  if (h.fijarFila && h.fijarFila > 1) {
    const y = h.fijarFila - 1;
    partes.push(
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${y}" topLeftCell="A${h.fijarFila}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`,
    );
  }
  if (h.anchos?.length) {
    partes.push('<cols>');
    h.anchos.forEach((a, i) =>
      partes.push(`<col min="${i + 1}" max="${i + 1}" width="${a}" customWidth="1"/>`),
    );
    partes.push('</cols>');
  }
  partes.push('<sheetData>');
  const combinadas: string[] = [];
  h.filas.forEach((f, i) => {
    const r = i + 1;
    const alto = f.alto ? ` ht="${f.alto}" customHeight="1"` : '';
    partes.push(`<row r="${r}"${alto}>`);
    f.celdas.forEach((c, j) => {
      const ref = `${letraColumna(j)}${r}`;
      const s = registro.indice(c.estilo);
      const estilo = s ? ` s="${s}"` : '';
      if (c.v === null || c.v === '') partes.push(`<c r="${ref}"${estilo}/>`);
      else if (typeof c.v === 'number' && Number.isFinite(c.v)) {
        partes.push(`<c r="${ref}"${estilo}><v>${c.v}</v></c>`);
      } else {
        const texto = escaparXml(String(c.v));
        partes.push(
          `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${texto}</t></is></c>`,
        );
      }
    });
    partes.push('</row>');
    if (f.combinarHasta && f.combinarHasta > 0) {
      combinadas.push(`A${r}:${letraColumna(f.combinarHasta)}${r}`);
    }
    for (const [desde, hasta] of f.combinar ?? []) {
      if (hasta > desde) combinadas.push(`${letraColumna(desde)}${r}:${letraColumna(hasta)}${r}`);
    }
  });
  partes.push('</sheetData>');
  if (combinadas.length) {
    partes.push(`<mergeCells count="${combinadas.length}">`);
    for (const m of combinadas) partes.push(`<mergeCell ref="${m}"/>`);
    partes.push('</mergeCells>');
  }
  partes.push('</worksheet>');
  return partes.join('');
}

/**
 * Libro de Excel (.xlsx) con textos en línea (sin tabla de textos compartidos): suficiente para
 * informes de unas decenas de miles de filas.
 */
export function crearXlsx(hojas: readonly HojaXlsx[]): Buffer {
  const nombres = hojas.map((h) => nombreHoja(h.nombre));
  const registro = new RegistroEstilos();
  const hojasXml = hojas.map((h) => hojaXml(h, registro));
  const archivos = [
    {
      nombre: '[Content_Types].xml',
      xml:
        XML +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        hojas
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        '</Types>',
    },
    {
      nombre: '_rels/.rels',
      xml:
        XML +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    },
    {
      nombre: 'xl/workbook.xml',
      xml:
        XML +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        nombres
          .map((n, i) => `<sheet name="${escaparXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join('') +
        '</sheets></workbook>',
    },
    {
      nombre: 'xl/_rels/workbook.xml.rels',
      xml:
        XML +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        hojas
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join('') +
        `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>',
    },
    { nombre: 'xl/styles.xml', xml: estilosXml(registro) },
    ...hojasXml.map((xml, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, xml })),
  ];
  return crearZip(archivos.map((a) => ({ nombre: a.nombre, datos: Buffer.from(a.xml, 'utf8') })));
}

/* ---------- Lectura ---------- */

/** Valor de una celda leída: número, texto, booleano o vacía. */
export type ValorXlsx = string | number | boolean | null;

/** Tamaño máximo descomprimido de cada parte del libro que se lee. */
const MAX_PARTE = 200 * 1024 * 1024;

function desescaparXml(texto: string): string {
  return texto
    .replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, e: string) => {
      if (e === 'lt') return '<';
      if (e === 'gt') return '>';
      if (e === 'amp') return '&';
      if (e === 'quot') return '"';
      if (e === 'apos') return "'";
      const codigo = e.startsWith('#x') ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return String.fromCodePoint(codigo);
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
}

/** Texto de un <si> o <is>: todos sus <t> (el texto enriquecido viene en varias partes). */
function textoDe(xml: string): string {
  let s = '';
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g))
    s += m[1] ?? '';
  return desescaparXml(s);
}

function atributo(atributos: string, nombre: string): string | null {
  const m = new RegExp(`(?:^|\\s)${nombre}="([^"]*)"`).exec(atributos);
  return m ? (m[1] ?? '') : null;
}

/** Letras de una referencia ("BC12") → índice de columna (0 = A). */
function indiceColumna(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? '') n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Primera hoja de un .xlsx como matriz densa desde A1 (filas y celdas vacías en null), con los
 * valores crudos sin formato: como `toArray(null, false, false, false)` de PhpSpreadsheet. Las
 * fechas llegan como su número de serie. Lanza si no es un libro de Excel.
 */
export function leerPrimeraHojaXlsx(datos: Buffer): ValorXlsx[][] {
  const partes = new Map(leerZip(datos).map((e) => [e.nombre.replace(/^\//, ''), e]));
  const leer = (nombre: string): string | null => {
    const e = partes.get(nombre);
    if (!e) return null;
    if (e.tamano > MAX_PARTE) throw new Error('El libro es demasiado grande');
    return e.leer().toString('utf8');
  };
  const libro = leer('xl/workbook.xml');
  if (libro === null) throw new Error('No es un libro de Excel');
  let rutaHoja = 'xl/worksheets/sheet1.xml';
  const idHoja = /<sheet\b[^>]*?\br:id="([^"]+)"/.exec(libro)?.[1];
  const relaciones = leer('xl/_rels/workbook.xml.rels');
  if (idHoja && relaciones) {
    for (const m of relaciones.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      if (atributo(m[1] ?? '', 'Id') !== idHoja) continue;
      const destino = atributo(m[1] ?? '', 'Target') ?? '';
      rutaHoja = destino.startsWith('/') ? destino.slice(1) : `xl/${destino}`;
    }
  }
  const hoja = leer(rutaHoja);
  if (hoja === null) throw new Error('El libro no tiene hojas');
  const compartidos: string[] = [];
  const textos = leer('xl/sharedStrings.xml');
  if (textos) {
    for (const m of textos.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g))
      compartidos.push(textoDe(m[1] ?? ''));
  }

  const filas: ValorXlsx[][] = [];
  let maxColumna = -1;
  let filaActual = 0;
  for (const mf of hoja.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(atributo(mf[1] ?? '', 'r'));
    filaActual = Number.isInteger(r) && r > 0 ? r : filaActual + 1;
    const fila: ValorXlsx[] = [];
    let columna = -1;
    for (const mc of (mf[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const atr = mc[1] ?? '';
      const ref = atributo(atr, 'r');
      columna = ref ? indiceColumna(ref) : columna + 1;
      const cuerpo = mc[2] ?? '';
      const tipo = atributo(atr, 't') ?? 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
      let valor: ValorXlsx;
      if (tipo === 'inlineStr') valor = textoDe(/<is>([\s\S]*?)<\/is>/.exec(cuerpo)?.[1] ?? '');
      else if (v === undefined) valor = null;
      else if (tipo === 's') valor = compartidos[Number(v)] ?? null;
      else if (tipo === 'str' || tipo === 'e' || tipo === 'd') valor = desescaparXml(v);
      else if (tipo === 'b') valor = v === '1';
      else valor = v.trim() === '' ? null : Number(v);
      fila[columna] = valor;
      if (columna > maxColumna) maxColumna = columna;
    }
    filas[filaActual - 1] = fila;
  }
  const densa: ValorXlsx[][] = [];
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i] ?? [];
    densa.push(Array.from({ length: maxColumna + 1 }, (_, j) => f[j] ?? null));
  }
  return densa;
}
