import { anchoTextoTcpdf, LienzoTcpdf, lineasTcpdf, type PapelTcpdf } from '@erp/dolibarr';
import { phpHtmlEntityDecode, phpNumberFormat, phpTrim } from '@erp/shared';

/** Datos de la nota contable para su PDF (Documentos::descargarDocumento tipo 3 de integros). */
export interface DatosNotaContablePdf {
  ref: string;
  /** fecha_recibido, 'AAAA-MM-DD'. */
  fecha: string;
  observacion: string | null;
  empresa: {
    nombre: string;
    nit: string;
    direccion: string;
    /** Nombre del departamento (MAIN_INFO_SOCIETE_STATE, tercera parte). */
    departamento: string;
    pais: string;
  };
  movimientos: Array<{
    cuenta: string;
    /** Nombre de la cuenta en el PUC; null: «SIN CUENTA». */
    nombreCuenta: string | null;
    tercero: string;
    /** label_operation de las líneas libres (sin documento amarrado). */
    detalle: string;
    debito: number;
    credito: number;
  }>;
}

export interface OpcionesNotaContablePdf {
  papel: PapelTcpdf;
  copias: 1 | 2;
  mostrarCuenta: boolean;
  mostrarDetalle: boolean;
  /** Tamaño en píxeles del logo (para su proporción); null: sin logo. */
  logo: { ancho: number; alto: number } | null;
}

const pesos = (v: number) => `$ ${phpNumberFormat(v, 0, '.', ',')}`;

/** integros_pdf_getLogoSize: cabe en maxW × maxH conservando la proporción. */
export function medidaLogo(px: { ancho: number; alto: number }, maxW: number, maxH: number) {
  if (!(px.ancho > 0 && px.alto > 0)) return { w: maxW, h: maxH };
  const r = px.ancho / px.alto;
  let w = maxW;
  let h = w / r;
  if (h > maxH) {
    h = maxH;
    w = h * r;
  }
  return { w, h };
}

interface DefColumna {
  titulo: string;
  fijo: number | null;
  minimo?: number;
  peso: number;
  tope: number;
}
type Clave = 'cuenta' | 'nombre' | 'tercero' | 'facturas' | 'detalle' | 'debito' | 'credito';

const ancho8 = (t: string) => anchoTextoTcpdf(t, 'helvetica', 8);
const lineas8 = (t: string, w: number) => lineasTcpdf(t, w, 'helvetica', 8).length;

/** anchosProporcionales de integros: reparte en proporción a lo pedido, sin bajar del mínimo. */
function anchosProporcionales(
  flex: Clave[],
  pide: Partial<Record<Clave, number>>,
  min: Partial<Record<Clave, number>>,
  disponible: number,
): Partial<Record<Clave, number>> {
  const anchos: Partial<Record<Clave, number>> = {};
  let pendientes = [...flex];
  let bajo: Clave[];
  do {
    const suma = pendientes.reduce((s, k) => s + pide[k]!, 0);
    bajo = pendientes.filter((k) => (disponible * pide[k]!) / suma < min[k]!);
    for (const k of bajo) {
      anchos[k] = min[k]!;
      disponible -= min[k]!;
    }
    pendientes = pendientes.filter((k) => !bajo.includes(k));
  } while (bajo.length > 0 && pendientes.length > 0);
  const suma = pendientes.reduce((s, k) => s + pide[k]!, 0);
  for (const k of pendientes) anchos[k] = suma > 0 ? (disponible * pide[k]!) / suma : 0;
  return anchos;
}

/**
 * anchosColumnasAsientos de integros: las columnas fijas (cuenta, débito, crédito) toman el ancho
 * de su contenido hasta su ancho de siempre; las de texto piden el de su texto más largo (entre un
 * mínimo y un tope) y reparten lo que sobra por peso, o, si no cabe, se elige entre quitarle todo
 * el faltante a una sola o repartirlo en proporción, la opción con la tabla más baja.
 */
export function anchosColumnasAsientos(
  defs: Partial<Record<Clave, DefColumna>>,
  textos: Partial<Record<Clave, string[]>>,
  anchoTotal: number,
): Partial<Record<Clave, number>> {
  const claves = Object.keys(defs) as Clave[];
  const anchos: Partial<Record<Clave, number>> = {};
  const flex: Clave[] = [];
  let restante = anchoTotal;
  for (const k of claves) {
    const d = defs[k]!;
    if (d.fijo !== null) {
      let largo = ancho8(d.titulo);
      for (const t of textos[k] ?? []) largo = Math.max(largo, ancho8(t));
      anchos[k] = Math.min(d.fijo, Math.max(d.minimo ?? 0, largo + 5));
      restante -= anchos[k];
    } else {
      flex.push(k);
    }
  }
  if (flex.length === 0) return anchos;
  const min: Partial<Record<Clave, number>> = {};
  const pide: Partial<Record<Clave, number>> = {};
  for (const k of flex) {
    min[k] = Math.max(16, ancho8(defs[k]!.titulo) + 4);
    let largo = 0;
    for (const t of textos[k] ?? []) largo = Math.max(largo, ancho8(t));
    pide[k] = Math.min(Math.max(largo + 4, min[k]), defs[k]!.tope);
  }
  const sumaPide = flex.reduce((s, k) => s + pide[k]!, 0);
  if (sumaPide <= restante) {
    const sobra = restante - sumaPide;
    const sumaPeso = flex.reduce((s, k) => s + defs[k]!.peso, 0);
    for (const k of flex) anchos[k] = pide[k]! + (sobra * defs[k]!.peso) / sumaPeso;
  } else {
    const faltante = sumaPide - restante;
    const candidatos: Array<Partial<Record<Clave, number>>> = [];
    for (const k of flex) {
      if (pide[k]! - faltante < min[k]!) continue;
      const c: Partial<Record<Clave, number>> = {};
      for (const k2 of flex) c[k2] = k2 === k ? pide[k2]! - faltante : pide[k2]!;
      candidatos.push(c);
    }
    candidatos.push(anchosProporcionales(flex, pide, min, restante));
    let filas = 0;
    for (const k of flex) filas = Math.max(filas, (textos[k] ?? []).length);
    filas = Math.min(filas, 200);
    let mejor = candidatos[0];
    let mejorAlto = Number.MAX_SAFE_INTEGER;
    for (const c of candidatos) {
      let alto = 0;
      for (let r = 0; r < filas; r++) {
        let n = 1;
        for (const k of flex) {
          const t = textos[k]?.[r] ?? '';
          if (t !== '') n = Math.max(n, lineas8(t, c[k]!));
        }
        alto += n;
      }
      if (alto < mejorAlto) {
        mejorAlto = alto;
        mejor = c;
      }
    }
    for (const k of flex) anchos[k] = mejor[k]!;
  }
  const ordenados: Partial<Record<Clave, number>> = {};
  for (const k of claves) ordenados[k] = anchos[k]!;
  return ordenados;
}

/** Un movimiento del asiento en la tabla del PDF. */
export interface FilaAsientoPdf {
  cuenta: string;
  /** Nombre de la cuenta en el PUC; null: «SIN CUENTA». */
  nombreCuenta: string | null;
  tercero: string;
  /** Facturas (o documentos) que cruza la línea; vacío en la nota contable. */
  facturas: string;
  /** label_operation de las líneas libres (sin documento amarrado). */
  detalle: string;
  debito: number;
  credito: number;
}

/**
 * imprimirAsientosContables de integros. `titulo` («Notas Contables») va encima de la tabla; la
 * columna Tercero solo en la nota contable, y la cuenta mide 20 en la nota y 22 en recibos y
 * egresos. Devuelve la y siguiente.
 */
export function tablaAsientosPdf(
  pdf: LienzoTcpdf,
  movimientos: FilaAsientoPdf[],
  op: { mostrarCuenta: boolean; mostrarDetalle: boolean },
  y0: number,
  titulo: string | null,
): number {
  const esNota = titulo === 'Notas Contables';
  let y = y0;
  if (titulo) {
    pdf.setFont('helveticaB', 9);
    pdf.setY(y);
    pdf.x = 10;
    pdf.cell(195, 6, titulo, 0, 1, 'C');
    y += 8;
  }
  pdf.setFont('helvetica', 8);

  const filas = movimientos.map((m) => ({
    cuenta: m.cuenta,
    nombre: phpTrim(m.nombreCuenta ?? '') || 'SIN CUENTA',
    tercero: esNota ? m.tercero : '',
    facturas: phpTrim(m.facturas),
    detalle: phpTrim(m.detalle),
    debito: m.debito,
    credito: m.credito,
  }));
  const defs: Partial<Record<Clave, DefColumna>> = {};
  if (op.mostrarCuenta) {
    defs.cuenta = { titulo: 'Cuenta', fijo: esNota ? 20 : 22, peso: 0, tope: 0 };
  }
  defs.nombre = { titulo: 'Nombre', fijo: null, peso: 4, tope: 80 };
  if (esNota) defs.tercero = { titulo: 'Tercero', fijo: null, peso: 3, tope: 60 };
  defs.facturas = { titulo: 'Facturas', fijo: null, peso: 2, tope: 50 };
  if (op.mostrarDetalle) defs.detalle = { titulo: 'Detalle', fijo: null, peso: 4, tope: 90 };
  defs.debito = { titulo: 'Débito', fijo: 25, minimo: 20, peso: 0, tope: 0 };
  defs.credito = { titulo: 'Crédito', fijo: 25, minimo: 20, peso: 0, tope: 0 };
  const totalDebito = filas.reduce((s, f) => s + f.debito, 0);
  const totalCredito = filas.reduce((s, f) => s + f.credito, 0);
  const textos: Partial<Record<Clave, string[]>> = {};
  for (const k of ['cuenta', 'nombre', 'tercero', 'facturas', 'detalle'] as const) {
    if (defs[k]) textos[k] = filas.map((f) => f[k]);
  }
  textos.debito = [...filas.map((f) => pesos(f.debito)), pesos(totalDebito)];
  textos.credito = [...filas.map((f) => pesos(f.credito)), pesos(totalCredito)];
  const cols = anchosColumnasAsientos(defs, textos, 195);
  const claves = Object.keys(cols) as Clave[];

  const izquierda = 10;
  const altoMinimo = 5;
  const margenAbajo = 20;
  const arribaNuevas = 20;
  const encabezado = () => {
    pdf.setFont('helvetica', 8);
    pdf.setXY(izquierda, pdf.y);
    for (const k of claves) pdf.cell(cols[k]!, 5, defs[k]!.titulo, 1, 0, 'C', true);
    pdf.ln();
  };
  pdf.setY(y);
  encabezado();
  y = pdf.y;
  for (const f of filas) {
    const valores: Record<Clave, string> = {
      cuenta: f.cuenta,
      nombre: f.nombre,
      tercero: f.tercero,
      facturas: f.facturas,
      detalle: f.detalle,
      debito: pesos(f.debito),
      credito: pesos(f.credito),
    };
    let alto = altoMinimo;
    for (const k of claves) alto = Math.max(alto, pdf.altoTexto(cols[k]!, valores[k]));
    if (alto > pdf.alto - y - margenAbajo) {
      pdf.addPage();
      y = arribaNuevas;
      pdf.setY(y);
      encabezado();
      y = pdf.y;
    }
    let x = izquierda;
    for (const k of claves) {
      pdf.multiCellMedio(
        cols[k]!,
        alto,
        valores[k],
        k === 'debito' || k === 'credito' ? 'R' : 'L',
        x,
        y,
      );
      x += cols[k]!;
    }
    y += alto;
  }
  if (altoMinimo > pdf.alto - y - margenAbajo) {
    pdf.addPage();
    y = arribaNuevas;
    pdf.setY(y);
    encabezado();
    y = pdf.y;
  }
  let xDebito = izquierda;
  for (const k of claves) {
    if (k === 'debito') break;
    xDebito += cols[k]!;
  }
  pdf.setFont('helveticaB', 8);
  pdf.setXY(xDebito - 25, y);
  pdf.cell(25, altoMinimo, 'Total', 1, 0, 'R', true);
  pdf.cell(cols.debito!, altoMinimo, pesos(totalDebito), 1, 0, 'R');
  pdf.cell(cols.credito!, altoMinimo, pesos(totalCredito), 1, 0, 'R');
  return y + altoMinimo + 3;
}

/** El HTML de la celda de observaciones (html_entity_decode de la observación, como integros). */
export const htmlObservacion = (observacion: string | null) =>
  `Observaciones: <br>${phpHtmlEntityDecode(observacion ?? '')}`;

/**
 * Maqueta el PDF de la nota contable como Documentos::descargarDocumento (tipo 3) de integros:
 * cabecera de la empresa con el logo, «Nota contable No» y la ref, la fecha de elaboración, la
 * tabla de movimientos y las observaciones; con 2 copias, la segunda va debajo de la primera
 * separada por una línea.
 */
export function maquetarNotaContable(
  d: DatosNotaContablePdf,
  op: OpcionesNotaContablePdf,
): LienzoTcpdf {
  const pdf = new LienzoTcpdf(op.papel);
  for (let b = 1; b <= op.copias; b++) {
    let lugarImagen = 4;
    let lugarEmpresa = 8;
    let lugarNit = 12;
    let lugarDireccion = 16;
    let lugarCiudad = 20;
    let y = 30;
    // Corrige integros: la ref y la fecha de la segunda copia iban encima de las de la primera
    // (posición fija); van en la cabecera de su copia.
    let desplazamiento = 0;
    if (b > 1) {
      const base = pdf.y;
      lugarImagen = base + 29;
      lugarEmpresa = base + 27;
      lugarNit = base + 31;
      lugarDireccion = base + 35;
      lugarCiudad = base + 39;
      y = base + 49;
      desplazamiento = lugarEmpresa - 8;
      pdf.setY(lugarImagen - 8);
      pdf.setFont(pdf.fuente, pdf.puntos);
      pdf.cell(0, 0, '', 'T', 1, 'L');
    }
    if (op.logo) {
      const m = medidaLogo(op.logo, 40, 22);
      pdf.imagen(30, lugarImagen, m.w, m.h);
    }
    pdf.setFont('helvetica', 9.7);
    for (const [yy, t] of [
      [lugarEmpresa, d.empresa.nombre],
      [lugarNit, `NIT ${d.empresa.nit}`],
      [lugarDireccion, d.empresa.direccion],
      [lugarCiudad, `${d.empresa.departamento} - ${d.empresa.pais}`],
    ] as const) {
      pdf.setY(yy);
      pdf.cell(185, 0, t, 0, 0, 'C');
    }
    pdf.setY(y);
    pdf.colorRelleno = [230, 230, 230];
    pdf.setFont('helvetica', 7);
    pdf.setXY(158, 22 + desplazamiento);
    pdf.setFont('helvetica', 9.7);
    pdf.cell(45, 4, 'Nota contable No', 0, 0, 'R');
    pdf.setXY(158, 26 + desplazamiento);
    pdf.cell(45, 4, d.ref, 0, 0, 'R');
    pdf.setFont('helvetica', 8);
    pdf.setXY(153, 34 + desplazamiento);
    pdf.cell(29, 4, 'Fecha de elaboración', 1, 0, 'L', true);
    pdf.cell(23, 4, d.fecha, 1, 0, 'C');
    y += 4;
    pdf.setY(y);
    // La consulta de la nota no trae facturas: la columna sale vacía (como en integros).
    y = tablaAsientosPdf(
      pdf,
      d.movimientos.map((m) => ({ ...m, facturas: '' })),
      op,
      y,
      'Notas Contables',
    );
    pdf.setFont('helvetica', 8);
    y += 5;
    pdf.setY(y);
    pdf.celdaHtml(195, htmlObservacion(d.observacion));
  }
  return pdf;
}
