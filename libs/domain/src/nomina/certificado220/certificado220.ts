import { type Decimal } from '@erp/shared';
import { CERO, dec } from '../prestaciones/redondeo.js';

/**
 * Certificado de Ingresos y Retenciones por Rentas de Trabajo y de Pensiones (Formulario 220 DIAN,
 * Resolución 000022 de 2024), como Certificado220.service.php de custom/nomina: reglas puras.
 *
 * De dónde sale cada casilla (año gravable = año de periodo_fin de la nómina, o año del egreso
 * validado para lo pagado fuera de nómina):
 *   36 Salarios      = salario devengado + horas extras y recargos + licencias + sueldo de la
 *                      liquidación de contrato + domingos y festivos de anticipos de vacaciones
 *   41 Comisiones, 42 Prestaciones (prima y vacaciones), 46 Otros pagos (auxilio de transporte y
 *   bonos), 47 Cesantías e intereses pagados al empleado, 49 Cesantías consignadas al fondo,
 *   53 Salud, 54 Pensión + solidaridad, 59 Promedio de seis meses, 60 Retención.
 */

/** Primera y última casilla del formulario que se guardan. */
export const PRIMERA_CASILLA = 36;
export const ULTIMA_CASILLA = 75;
/** Casillas de ingresos que suman en la 52. */
export const CASILLAS_INGRESOS = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51];
/** Totales: no se digitan, se calculan. */
export const CASILLAS_TOTALES = [52, 67, 74, 75];
/** Contratos que no son renta de trabajo laboral (106 prestación de servicios, 109 honorarios). */
export const CONTRATOS_NO_APLICA = [106, 109];

export type Casillas = Map<number, Decimal>;

/** Casillas 36 a 75 en cero. */
export function casillasVacias(): Casillas {
  const c: Casillas = new Map();
  for (let n = PRIMERA_CASILLA; n <= ULTIMA_CASILLA; n++) c.set(n, CERO);
  return c;
}

const MIL = dec(1000);

/** Al múltiplo de mil más cercano, la mitad alejándose de cero (`round($v, -3)` de PHP). */
export function aMiles(v: Decimal): Decimal {
  return v.dividir(MIL).redondear(0).multiplicar(MIL);
}

/**
 * Redondea cada casilla a miles (instructivo DIAN) y vuelve a calcular los totales 52, 67, 74 y 75
 * con los valores ya redondeados, para que las sumas cuadren (Certificado220::recalcularTotales).
 */
export function recalcularTotales(entrada: Casillas): Casillas {
  const c: Casillas = new Map();
  for (const [n, v] of entrada) c.set(n, aMiles(v));
  const suma = (ns: number[]) => ns.reduce((s, n) => s.sumar(c.get(n) ?? CERO), CERO);
  c.set(52, suma(CASILLAS_INGRESOS));
  c.set(67, suma([61, 62, 63, 64, 65, 66]));
  c.set(74, suma([68, 69, 70, 71, 72, 73]));
  c.set(75, (c.get(60) ?? CERO).sumar(c.get(74) ?? CERO));
  return c;
}

/** Sumas de nómina del año (solo nóminas liquidadas). */
export interface NominaAnio {
  desde: string | null;
  hasta: string | null;
  salario: Decimal;
  extras: Decimal;
  vacaciones: Decimal;
  licencias: Decimal;
  comision: Decimal;
  prima: Decimal;
  auxilio: Decimal;
  bonos: Decimal;
  intereses: Decimal;
  salud: Decimal;
  pension: Decimal;
  retencion: Decimal;
}

/** Liquidación de contrato pagada en el año, con los valores que se guardaron al pagarla. */
export interface LiquidacionAnio {
  fechaRetiro: string;
  sueldo: Decimal;
  auxilio: Decimal;
  prima: Decimal;
  vacaciones: Decimal;
  cesantias: Decimal;
  intereses: Decimal;
  bono: Decimal;
  salud: Decimal;
  pension: Decimal;
}

/** Todo lo que entra en las casillas del año. */
export interface InsumosCertificado {
  nomina: NominaAnio | null;
  /** Prima y vacaciones pagadas por egreso validado en el año (llx_prima, llx_vacaciones). */
  primaEgreso: Decimal;
  vacacionesEgreso: Decimal;
  /** Cesantías consignadas al fondo con egreso validado en el año (llx_cesantias). */
  cesantiasEgreso: Decimal;
  anticipoVacaciones: { descanso: Decimal; salud: Decimal; pension: Decimal; retencion: Decimal };
  anticipoPrima: { valor: Decimal; retencion: Decimal };
  liquidacion: LiquidacionAnio | null;
  /** Promedio de los seis meses hasta el fin del período (se pide solo si hubo cesantías). */
  promedioSeisMeses: (hasta: string) => Promise<Decimal>;
}

/** Casillas calculadas (ya redondeadas a miles y con totales), como Certificado220::getDatos. */
export async function calcularCasillas(e: InsumosCertificado): Promise<Casillas> {
  const c = casillasVacias();
  const mas = (n: number, ...vs: Decimal[]) =>
    c.set(
      n,
      vs.reduce((s, v) => s.sumar(v), c.get(n) ?? CERO),
    );
  const nom = e.nomina;
  if (nom) {
    mas(36, nom.salario, nom.extras, nom.licencias);
    mas(41, nom.comision);
    mas(42, nom.prima, nom.vacaciones);
    mas(46, nom.auxilio, nom.bonos);
    mas(47, nom.intereses);
    mas(53, nom.salud);
    mas(54, nom.pension);
    mas(60, nom.retencion);
  }
  mas(42, e.primaEgreso, e.vacacionesEgreso);
  mas(49, e.cesantiasEgreso);
  const av = e.anticipoVacaciones;
  mas(36, av.descanso);
  mas(53, av.salud);
  mas(54, av.pension);
  mas(60, av.retencion);
  mas(42, e.anticipoPrima.valor);
  mas(60, e.anticipoPrima.retencion);
  const liq = e.liquidacion;
  if (liq) {
    mas(36, liq.sueldo);
    mas(42, liq.prima, liq.vacaciones);
    mas(46, liq.auxilio, liq.bono);
    mas(47, liq.cesantias, liq.intereses);
    mas(53, liq.salud);
    mas(54, liq.pension);
  }
  const cesantias = (c.get(47) ?? CERO).sumar(c.get(48) ?? CERO).sumar(c.get(49) ?? CERO);
  if (cesantias.mayorQue(CERO) && nom?.hasta) c.set(59, await e.promedioSeisMeses(nom.hasta));
  return recalcularTotales(c);
}

/** Período certificado: de la primera a la última nómina del año, o hasta el retiro. */
export function periodoCertificado(
  anio: number,
  nomina: NominaAnio | null,
  liquidacion: LiquidacionAnio | null,
): { desde: string; hasta: string } {
  const ini = `${anio}-01-01`;
  const fin = `${anio}-12-31`;
  const desde = nomina?.desde && nomina.desde > ini ? nomina.desde : ini;
  let hasta = nomina?.hasta && nomina.hasta < fin ? nomina.hasta : fin;
  if (liquidacion?.fechaRetiro.startsWith(String(anio))) hasta = liquidacion.fechaRetiro;
  return { desde, hasta };
}

/**
 * Casillas que llegan de la pantalla sobre las calculadas: solo las del formulario (36 a 75), al
 * peso; luego se recalculan los totales. Null si alguna no es un número válido o es negativa.
 *
 * Corrige Dolibarr: aceptaba cualquier valor (texto → 0, negativos) sin avisar.
 */
export function aplicarCasillas(base: Casillas, enviadas: unknown): Casillas | null {
  const c: Casillas = new Map(base);
  if (enviadas === undefined || enviadas === null) return recalcularTotales(c);
  if (typeof enviadas !== 'object' || Array.isArray(enviadas)) return null;
  for (const [k, v] of Object.entries(enviadas as Record<string, unknown>)) {
    const n = Number(k);
    if (!c.has(n)) continue;
    const t = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    c.set(n, dec(t).redondear(0));
  }
  return recalcularTotales(c);
}

/** Casillas como objeto { "36": 1234000, … } para la respuesta. */
export function casillasJson(c: Casillas): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [n, v] of [...c].sort((a, b) => a[0] - b[0])) out[String(n)] = v.aNumero();
  return out;
}
