import { Decimal } from '@erp/shared';
import type { BonoVigenteFila, DeduccionFila } from './conceptos.repositorio.js';

/** Fechas del período: la base común de nómina (comun/fechas). */
export {
  esFecha as esFechaIso,
  fechaPeriodoIso,
  periodoDeNomina,
  rangoVigencia,
} from '../comun/fechas.js';

/** _aplicaEnPeriodo: ¿la vigencia [fi, ff] se solapa con el período? Sin período, sí. */
export function aplicaEnPeriodo(
  fi: string | null,
  ff: string | null,
  periodo: [string, string] | null,
): boolean {
  if (!periodo) return true;
  const [inicio, fin] = periodo;
  return (!fi || fi <= fin) && (!ff || ff >= inicio);
}

/**
 * Valor de un concepto (DECIMAL(22,2) de la base): número o texto decimal, mayor o igual que
 * cero, redondeado a 2 decimales. null si no es válido.
 */
export function valorConcepto(v: unknown): Decimal | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  if (typeof v === 'number' && !Number.isFinite(v)) return null;
  const s = String(v).trim();
  if (!/^\d{1,20}(\.\d+)?$/.test(s)) return null;
  return Decimal.desdeTexto(s).redondear(2);
}

/**
 * parseValorMoneda de api_nomina: los valores de los bonos llegan con formato de pesos
 * ('$ 1.234.567,50'): se quitan los puntos de miles y la coma pasa a punto decimal. Un número
 * de JSON se toma tal cual (Corrige Dolibarr: 1500.5 se volvía 15005).
 */
export function valorMoneda(v: unknown): Decimal | null {
  if (typeof v === 'number') return valorConcepto(v);
  if (typeof v !== 'string') return null;
  const limpio = v
    .replace(/[^\d,.-]/g, '')
    .replaceAll('.', '')
    .replace(',', '.');
  return valorConcepto(limpio === '' ? '0' : limpio);
}

export interface BonoVigente {
  rowid: number;
  label: string;
  value: string;
  valueSet: string;
  cuenta_contable: string;
}

/**
 * getListBonuses + getSumBonuses: bonos vigentes por concepto; dos vigencias del mismo bono
 * dentro del período se suman para que el detalle cuadre con el total.
 */
export function bonosVigentes(filas: BonoVigenteFila[]): {
  lista: Record<string, BonoVigente>;
  suma: Decimal;
} {
  const lista: Record<string, BonoVigente> = {};
  const valores = new Map<number, Decimal>();
  let suma = Decimal.CERO;
  for (const f of filas) {
    const v = Decimal.desdeTexto(f.valor);
    suma = suma.sumar(v);
    const total = (valores.get(f.id) ?? Decimal.CERO).sumar(v);
    valores.set(f.id, total);
    lista[String(f.id)] = {
      rowid: f.id,
      label: lista[String(f.id)]?.label ?? f.label,
      value: total.toString(),
      valueSet: total.toString(),
      cuenta_contable: lista[String(f.id)]?.cuenta_contable ?? f.cuenta ?? '',
    };
  }
  return { lista, suma };
}

export interface DeduccionVigente {
  rowid: number;
  global: string | null;
  fk_user: string | null;
  label: string;
  cuenta_contable: string;
  /** Valor del catálogo (texto, como está en la base). */
  value: string | null;
  /** Valor que se descuenta al empleado. */
  valueSet: string;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  /** Solo en las asignadas: motivo por el que no se edita ('' si se puede). */
  bloqueo?: string;
  cuenta_nombre: string;
}

/**
 * Liquidador::getRetListAdditional: deducciones del empleado vigentes en el período: las
 * asignadas (sumando dos vigencias del mismo concepto), las globales sin asignación y las
 * antiguas con fk_user en el catálogo. El valor del catálogo es texto: se toma como (float) PHP.
 */
export function deduccionesVigentes(
  asignadas: DeduccionFila[],
  globales: DeduccionFila[],
  antiguas: DeduccionFila[],
  protegidas: Map<number, string>,
  nombresCuentas: Map<string, string>,
): { aResult: Record<string, DeduccionVigente>; sum: string } {
  const aResult: Record<string, DeduccionVigente> = {};
  let suma = Decimal.CERO;
  const base = (f: DeduccionFila, valueSet: Decimal): DeduccionVigente => ({
    rowid: f.id,
    global: f.global,
    fk_user: f.idUsuario,
    label: f.label,
    cuenta_contable: f.cuenta ?? '',
    value: f.valor,
    valueSet: valueSet.toString(),
    fecha_inicio: f.fechaInicio,
    fecha_fin: f.fechaFin,
    cuenta_nombre: '',
  });
  for (const f of asignadas) {
    const v =
      f.valorAsignado === null
        ? Decimal.desdeValorPhp(f.valor)
        : Decimal.desdeTexto(f.valorAsignado);
    suma = suma.sumar(v);
    const previa = aResult[String(f.id)];
    if (previa) {
      previa.valueSet = Decimal.desdeTexto(previa.valueSet).sumar(v).toString();
      continue;
    }
    aResult[String(f.id)] = { ...base(f, v), bloqueo: protegidas.get(f.id) ?? '' };
  }
  for (const f of globales) {
    const v = Decimal.desdeValorPhp(f.valor);
    aResult[String(f.id)] = base({ ...f, fechaInicio: null, fechaFin: null }, v);
    suma = suma.sumar(v);
  }
  for (const f of antiguas) {
    if (aResult[String(f.id)]) continue;
    const v = Decimal.desdeValorPhp(f.valor);
    aResult[String(f.id)] = base({ ...f, fechaInicio: null, fechaFin: null }, v);
    suma = suma.sumar(v);
  }
  for (const d of Object.values(aResult)) {
    d.cuenta_nombre = nombresCuentas.get(d.cuenta_contable) ?? '';
  }
  return { aResult, sum: suma.toString() };
}
