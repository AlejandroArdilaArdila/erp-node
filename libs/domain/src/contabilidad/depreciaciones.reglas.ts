import { Decimal } from '@erp/shared';
import type { Foto } from './informacion-tributaria.reglas.js';
import { type AsientoPorCuenta, dosDecimales, valorAuditoria } from './notas-contables.reglas.js';

/** doc_type de los asientos de depreciación (piece_num = rowid del período del cronograma). */
export const DOC_TYPE_DEPRECIACION = 'depreciacion_activo';

export const METODOS_DEPRECIACION: Record<string, string> = {
  linea_recta: 'Línea recta',
  suma_digitos: 'Suma dígitos',
  saldo_decreciente: 'Saldo decreciente',
  por_produccion: 'Por producción',
};

export const etiquetaMetodo = (m: string): string => METODOS_DEPRECIACION[m] ?? m;

export type EstadoDepreciacion = 'completo' | 'pendiente' | 'parcial' | 'omitido';

/**
 * Estado de un activo (o de un año) según sus períodos: sin pendientes, completo; sin ninguno
 * contabilizado, pendiente (u omitido si el año ya pasó); si no, parcial.
 */
export function estadoDepreciacion(
  pendientes: number,
  contabilizados: number,
  anioYaPaso = false,
): EstadoDepreciacion {
  if (pendientes === 0) return 'completo';
  if (contabilizados === 0) return anioYaPaso ? 'omitido' : 'pendiente';
  return 'parcial';
}

/** doc_ref del asiento: PTE-AA-PP-NNNN (año de la cuota, período y activo con ceros a la izquierda). */
export function refAsientoDepreciacion(
  fechaFin: string,
  periodo: number,
  idActivo: number,
): string {
  return `PTE-${fechaFin.slice(2, 4)}-${String(periodo).padStart(2, '0')}-${String(idActivo).padStart(4, '0')}`;
}

export function conceptoDepreciacion(periodo: number, ref: string, label: string): string {
  return `Deprec. período ${periodo} — ${ref} ${label}`.slice(0, 255);
}

/** Un período del cronograma de depreciación (montos DECIMAL en texto, null si no se conocen). */
export interface PeriodoDepreciacion {
  id: number;
  periodo: number;
  fechaInicio: string;
  fechaFin: string;
  valorLibrosInicio: string | null;
  depreciacionPeriodo: string | null;
  depreciacionAcumulada: string | null;
  valorLibrosFin: string | null;
  tasa: string | null;
  unidades: string | null;
  /** 0 pendiente, 1 contabilizado. */
  estado: number;
}

const conMonto = (p: PeriodoDepreciacion) =>
  p.depreciacionPeriodo !== null &&
  Decimal.desdeTexto(p.depreciacionPeriodo).mayorQue(Decimal.CERO);

/** Orden de las cuotas: fecha de fin y rowid (como el preview y el revertir de integros). */
const anterior = (a: PeriodoDepreciacion, b: PeriodoDepreciacion) =>
  a.fechaFin < b.fechaFin || (a.fechaFin === b.fechaFin && a.id < b.id);

/**
 * Cuota que se puede contabilizar: la primera pendiente con monto de todo el cronograma (no solo
 * del año que se mira). Corrige integros: solo la pantalla imponía el orden; la API dejaba
 * contabilizar cualquier cuota y saltarse las anteriores.
 */
export function primeraContabilizable(periodos: readonly PeriodoDepreciacion[]): number | null {
  let r: PeriodoDepreciacion | null = null;
  for (const p of periodos) {
    if (p.estado === 0 && conMonto(p) && (!r || anterior(p, r))) r = p;
  }
  return r?.id ?? null;
}

/** Cuota que se puede revertir: la última contabilizada (de atrás hacia adelante). */
export function ultimaRevertible(periodos: readonly PeriodoDepreciacion[]): number | null {
  let r: PeriodoDepreciacion | null = null;
  for (const p of periodos) {
    if (p.estado === 1 && (!r || anterior(r, p))) r = p;
  }
  return r?.id ?? null;
}

/** Por producción: el primer período pendiente sin unidades (el siguiente a registrar). */
export function primeraSinUnidades(periodos: readonly PeriodoDepreciacion[]): number | null {
  let r: PeriodoDepreciacion | null = null;
  for (const p of periodos) {
    if (p.estado === 0 && p.unidades === null && (!r || p.periodo < r.periodo)) r = p;
  }
  return r?.id ?? null;
}

export interface ValoresUnidades {
  id: number;
  unidades: string;
  depreciacionPeriodo: string;
  depreciacionAcumulada: string;
  valorLibrosInicio: string;
  valorLibrosFin: string;
}

/**
 * registrarUnidadesProduccion de integros: depreciación = tasa por unidad × unidades; valor en
 * libros inicial = el final del período anterior (o el costo en el primero); acumulada = la suma de
 * los períodos anteriores más esta.
 *
 * Corrige integros: la cuota no baja el valor en libros por debajo del salvamento (integros dejaba
 * la depreciación completa y solo topaba el valor final, y el asiento iba por más de lo que bajaba
 * el libro); exige las unidades del período anterior (sin ellas tomaba 0 como valor inicial); no
 * cambia un período si hay posteriores contabilizados; y recalcula en cadena los posteriores que ya
 * tenían unidades (integros los dejaba con el valor en libros viejo).
 */
export function recalcularUnidades(
  periodos: readonly PeriodoDepreciacion[],
  id: number,
  unidades: Decimal,
  costo: Decimal,
  salvamento: Decimal,
): ValoresUnidades[] | { error: string } {
  const orden = [...periodos].sort((a, b) => a.periodo - b.periodo || a.id - b.id);
  const i = orden.findIndex((p) => p.id === id);
  const p = orden[i];
  if (!p) return { error: 'Período no encontrado.' };
  if (p.estado === 1) return { error: 'El período ya está contabilizado.' };
  if (orden.slice(i + 1).some((x) => x.estado === 1)) {
    return {
      error: 'No se pueden cambiar las unidades: hay períodos posteriores ya contabilizados.',
    };
  }
  const previo = i > 0 ? orden[i - 1] : undefined;
  if (previo && previo.valorLibrosFin === null) {
    return { error: `Registre primero las unidades del período ${previo.periodo}.` };
  }
  let acumulada = orden
    .slice(0, i)
    .reduce(
      (s, x) =>
        s.sumar(
          x.depreciacionPeriodo === null ? Decimal.CERO : Decimal.desdeTexto(x.depreciacionPeriodo),
        ),
      Decimal.CERO,
    );
  let libros = previo?.valorLibrosFin ? Decimal.desdeTexto(previo.valorLibrosFin) : costo;
  const r: ValoresUnidades[] = [];
  for (let k = i; k < orden.length; k++) {
    const x = orden[k];
    if (!x) break;
    const u = k === i ? unidades : x.unidades === null ? null : Decimal.desdeTexto(x.unidades);
    if (u === null) break;
    const tasa = x.tasa === null ? Decimal.CERO : Decimal.desdeTexto(x.tasa);
    const tope = libros.restar(salvamento);
    let dep = tasa.multiplicar(u).redondear(2);
    if (dep.mayorQue(tope)) dep = Decimal.CERO.mayorQue(tope) ? Decimal.CERO : tope.redondear(2);
    const fin = libros.restar(dep).redondear(2);
    acumulada = acumulada.sumar(dep);
    r.push({
      id: x.id,
      unidades: u.redondear(2).toString(),
      depreciacionPeriodo: dosDecimales(dep),
      depreciacionAcumulada: dosDecimales(acumulada),
      valorLibrosInicio: dosDecimales(libros),
      valorLibrosFin: dosDecimales(fin),
    });
    libros = fin;
  }
  return r;
}

/** integrosContabilidadTabsRangos: [1,2,3,5] → "1-3, 5". */
export function rangosAuditoria(numeros: readonly number[]): string {
  const ns = [...new Set(numeros)].sort((a, b) => a - b);
  const partes: string[] = [];
  let ini: number | null = null;
  let fin = 0;
  for (const n of ns) {
    if (ini === null) {
      ini = fin = n;
    } else if (n === fin + 1) {
      fin = n;
    } else {
      partes.push(ini === fin ? String(ini) : `${ini}-${fin}`);
      ini = fin = n;
    }
  }
  if (ini !== null) partes.push(ini === fin ? String(ini) : `${ini}-${fin}`);
  return partes.join(', ');
}

/** integrosAuditoriaNumero: (string)(float) de PHP ('12.50' → '12.5'). */
const numeroAuditoria = (v: string | null): string =>
  v === null || v === '' ? '' : Decimal.desdeTexto(v).toString();

const fecha = (v: string): string => {
  const s = v.slice(0, 10);
  if (s === '' || s.startsWith('0000')) return '';
  const [a, m, d] = s.split('-');
  return `${d}/${m}/${a}`;
};

/**
 * La parte del cronograma y sus asientos de integrosActivoFijoTabsFoto (lo único que cambia al
 * contabilizar, revertir o registrar unidades; el resto de la ficha queda igual y no sale en la
 * diferencia).
 */
export function fotoDepreciacion(
  periodos: readonly PeriodoDepreciacion[],
  asientos: readonly AsientoPorCuenta[],
): Foto {
  const f: Foto = new Map();
  const poner = (campo: string, etiqueta: string, valor: string) =>
    f.set(campo, { etiqueta, valor: valor.trim() });
  const orden = [...periodos].sort(
    (a, b) =>
      (a.fechaFin < b.fechaFin ? -1 : a.fechaFin > b.fechaFin ? 1 : 0) ||
      a.periodo - b.periodo ||
      a.id - b.id,
  );
  let total = Decimal.CERO;
  let totalCont = Decimal.CERO;
  const contabilizados: number[] = [];
  for (const c of orden) {
    const dep =
      c.depreciacionPeriodo === null ? Decimal.CERO : Decimal.desdeTexto(c.depreciacionPeriodo);
    total = total.sumar(dep);
    if (c.estado === 1) {
      contabilizados.push(c.periodo);
      totalCont = totalCont.sumar(dep);
    }
    if (c.unidades !== null) {
      poner(
        `unidades_${c.periodo}`,
        `Unidades de producción período ${c.periodo}`,
        `${numeroAuditoria(c.unidades)} - Depreciación ${valorAuditoria(c.depreciacionPeriodo)}`,
      );
    }
  }
  const primero = orden[0];
  const ultimo = orden[orden.length - 1];
  poner(
    'cronograma',
    'Cronograma de depreciación',
    primero && ultimo
      ? `${orden.length} período(s) del ${fecha(primero.fechaInicio)} al ${fecha(ultimo.fechaFin)} - Depreciación total ${valorAuditoria(total.toString())}`
      : '',
  );
  poner('periodos_contabilizados', 'Períodos contabilizados', rangosAuditoria(contabilizados));
  poner(
    'depreciacion_contabilizada',
    'Depreciación contabilizada',
    contabilizados.length > 0 ? valorAuditoria(totalCont.toString()) : '',
  );
  const lineas = asientos.reduce((s, a) => s + a.lineas, 0);
  let d = Decimal.CERO;
  let c = Decimal.CERO;
  for (const a of asientos) {
    d = d.sumar(Decimal.desdeTexto(a.debito));
    c = c.sumar(Decimal.desdeTexto(a.credito));
  }
  poner(
    'asientos',
    'Asientos de depreciación',
    lineas > 0
      ? `${lineas} línea(s) - Débito ${valorAuditoria(d.toString())} - Crédito ${valorAuditoria(c.toString())}`
      : 'Sin contabilizar',
  );
  for (const a of asientos) {
    const valor: string[] = [];
    if (Number(a.debito) !== 0) valor.push(`Débito ${valorAuditoria(a.debito)}`);
    if (Number(a.credito) !== 0) valor.push(`Crédito ${valorAuditoria(a.credito)}`);
    poner(
      `asiento_${a.cuenta}`,
      `Asiento de depreciación ${`${a.cuenta} ${a.nombre.replace(/\s+/g, ' ').trim()}`.trim()}`,
      valor.join(' - '),
    );
  }
  return f;
}
