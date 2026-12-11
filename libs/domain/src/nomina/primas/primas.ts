import { Decimal } from '@erp/shared';
import { ddmm, fechaMayor, fechaMenor } from '../comun/fechas.js';
import {
  aPesos,
  basePrimaCesantias,
  CERO,
  dec,
  diasCalendario,
  esBisiesto,
  esContratoCivil,
  type NovedadNoComputable,
  noNegativo,
  type Prima,
  primaSemestre,
  proporcion,
  rangoSemestre,
  salarioPromedio,
  type Semestre,
  TREINTA,
} from '../prestaciones/index.js';

/**
 * Reglas de la pantalla de primas (custom/nomina/class/api_primas.class.php y
 * nomina_prima_anticipos.class.php) que no son fórmulas de la prestación: armar la base con lo
 * liquidado en el semestre, el detalle de novedades para la grilla y el anticipo. Las fórmulas
 * (días 360, días no computables, base, prima, redondeo) salen de `../prestaciones`.
 */

/** Una fila de nómina del empleado dentro del semestre (llx_nomina_liquidador, status 1 o 2). */
export interface FilaNominaPrima {
  inicio: string;
  fin: string;
  /** dias_trabajados + dias_descanso_vacaciones. */
  dias: number;
  /** total_devengado. */
  devengado: Decimal;
  /** valor_vacaciones_periodo (pago de vacaciones: sus días no están en `dias`). */
  vacaciones: Decimal;
  /** valor_prima_periodo (prima pagada en esa nómina: no es salario, art. 307). */
  prima: Decimal;
  /** auxilio_transporte pagado (se suma aparte como auxilio mensual, Ley 1 de 1963). */
  auxilio: Decimal;
  /** basico: salario básico con el que se liquidó la fila. */
  basico: Decimal;
}

/** Inasistencia no remunerada o suspensión (llx_inasistencias con remunerado = 0 o suspendido = 1). */
export interface InasistenciaPrima {
  desde: string;
  hasta: string;
  suspension: boolean;
}

/** Rango de una novedad con fechas (licencia no remunerada o vacaciones). */
export interface RangoPrima {
  desde: string;
  hasta: string;
}

/** Datos de un empleado para calcular su prima del semestre. */
export interface EntradaPrima {
  anio: number;
  semestre: Semestre;
  ingreso: string;
  /** u.salary. */
  salario: Decimal;
  tipoContrato: number | null;
  /** Bonos recurrentes vigentes al cierre (llx_user_bonus de conceptos activos). */
  bonosRecurrentes: Decimal;
  /** Auxilio de transporte mensual si le aplica (0 si no). */
  auxilioMensual: Decimal;
  nominas: readonly FilaNominaPrima[];
  inasistencias: readonly InasistenciaPrima[];
  licencias: readonly RangoPrima[];
  /** Pagado por anticipado en el semestre (anticipos con egreso validado). */
  anticipado: Decimal;
  /** Hasta dónde se calcula (anticipo); por omisión, el fin del semestre. */
  corte?: string;
}

/** Base de la prima y cómo se armó. */
export interface BasePrima {
  /** Salario mensual promedio sin auxilio (o salario + bonos si aún no hay nóminas). */
  salario: Decimal;
  auxilio: Decimal;
  /** salario + auxilio: con esto se calcula la prima. */
  base: Decimal;
  /** Días ya liquidados en nómina dentro del semestre. */
  diasLiquidados: number;
  /** Días del semestre que aún no están en una nómina (se proyectan a la tasa vigente). */
  diasProyectados: number;
}

const iguales = (a: Decimal, b: Decimal): boolean => !a.mayorQue(b) && !b.mayorQue(a);

const devengadoSalarial = (f: FilaNominaPrima): Decimal =>
  f.devengado.restar(f.vacaciones).restar(f.prima).restar(f.auxilio);

/**
 * Base de la prima del semestre (PrimasApi::listPrimasUsuarios y NominaPrimaAnticipos::causado,
 * que la armaban distinto):
 *
 * - Con nóminas liquidadas: promedio mensual de lo devengado SIN el pago de vacaciones (sus días
 *   no están en `dias_trabajados`), sin la prima pagada y sin el auxilio. Los días del tramo que
 *   aún no están en una nómina se proyectan con la tasa diaria real de las nóminas liquidadas al
 *   salario vigente (o salario + bonos recurrentes / 30 si no hay ninguna a ese salario).
 * - Sin nóminas: salario + bonos recurrentes.
 * - Más el auxilio de transporte mensual si le aplica (`basePrimaCesantias`).
 *
 * Unifica Dolibarr: la grilla de primas no restaba la prima pagada en nómina y el anticipo sí; el
 * anticipo no proyectaba los días sin liquidar y la grilla sí. Corrige Dolibarr: el auxilio de
 * transporte solo entraba en la base cuando había nóminas (venía dentro de total_devengado); sin
 * nóminas la base era salario + bonos, sin auxilio.
 */
export function basePrima(entrada: {
  salario: Decimal;
  bonosRecurrentes: Decimal;
  auxilioMensual: Decimal;
  nominas: readonly FilaNominaPrima[];
  /** Días 360 del tramo (antes de descontar novedades). */
  diasTramo: number;
}): BasePrima {
  const diasLiquidados = entrada.nominas.reduce((s, f) => s + f.dias, 0);
  const devengado = entrada.nominas.reduce((s, f) => s.sumar(devengadoSalarial(f)), CERO);
  let promedio: Decimal | null = null;
  let diasProyectados = 0;
  if (diasLiquidados > 0) {
    diasProyectados = Math.max(0, entrada.diasTramo - diasLiquidados);
    if (diasProyectados > 0) {
      const vigentes = entrada.nominas.filter((f) => iguales(f.basico, entrada.salario));
      const diasVig = vigentes.reduce((s, f) => s + f.dias, 0);
      const devVig = vigentes.reduce((s, f) => s.sumar(devengadoSalarial(f)), CERO);
      const proyeccion =
        diasVig > 0 && devVig.mayorQue(CERO)
          ? proporcion(devVig, diasProyectados, diasVig)
          : proporcion(entrada.salario.sumar(entrada.bonosRecurrentes), diasProyectados, TREINTA);
      promedio = salarioPromedio(devengado.sumar(proyeccion), diasLiquidados + diasProyectados);
    } else {
      promedio = salarioPromedio(devengado, diasLiquidados);
    }
  }
  const b = basePrimaCesantias({
    salarioActual: entrada.salario,
    promedioDevengado: promedio,
    // Como el PHP: con nóminas siempre el promedio (decisión pendiente, art. 253).
    salarioVariable: true,
    variablePromedio: entrada.bonosRecurrentes,
    auxilioMensual: entrada.auxilioMensual,
  });
  return {
    salario: b.salario,
    auxilio: b.auxilio,
    base: b.base,
    diasLiquidados,
    diasProyectados,
  };
}

/** Novedades que no causan prima, en el formato de la librería. */
export function noComputablesPrima(
  inasistencias: readonly InasistenciaPrima[],
  licencias: readonly RangoPrima[],
): NovedadNoComputable[] {
  return [
    ...inasistencias.map((i): NovedadNoComputable => ({
      tipo: i.suspension ? 'suspension' : 'inasistencia_no_remunerada',
      desde: i.desde,
      hasta: i.hasta,
    })),
    ...licencias.map((l): NovedadNoComputable => ({
      tipo: 'licencia_no_remunerada',
      desde: l.desde,
      hasta: l.hasta,
    })),
  ];
}

/** Prima de un empleado: días, base y valor (ningún cálculo propio: todo de `prestaciones`). */
export interface CalculoPrima {
  prima: Prima;
  base: BasePrima;
}

/** Motivo por el que un empleado no causa prima (null si sí causa). */
export function sinPrima(e: {
  ingreso: string | null;
  tipoContrato: number | null;
}): string | null {
  if (!e.ingreso) return 'El empleado no tiene fecha de ingreso.';
  if (esContratoCivil(e.tipoContrato)) {
    return 'Los contratos de prestación de servicios y por honorarios no tienen prima de servicios.';
  }
  return null;
}

export function calcularPrima(e: EntradaPrima): CalculoPrima {
  const rango = rangoSemestre(e.anio, e.semestre);
  const corte = e.corte && e.corte < rango.hasta ? e.corte : rango.hasta;
  const novedades = noComputablesPrima(e.inasistencias, e.licencias);
  // Primero los días (para proyectar la base), luego la prima con esa base
  const tramo = primaSemestre({
    anio: e.anio,
    semestre: e.semestre,
    ingreso: e.ingreso,
    base: CERO,
    corte,
    novedades,
  });
  const base = basePrima({
    salario: e.salario,
    bonosRecurrentes: e.bonosRecurrentes,
    auxilioMensual: e.auxilioMensual,
    nominas: e.nominas,
    diasTramo: tramo.dias360,
  });
  const prima = primaSemestre({
    anio: e.anio,
    semestre: e.semestre,
    ingreso: e.ingreso,
    base: base.base,
    corte,
    novedades,
    anticipado: e.anticipado,
  });
  return { prima, base };
}

/** Prima con una base digitada a mano (modo manual de la pantalla): mismos días, otra base. */
export function primaConBase(c: CalculoPrima, base: Decimal, e: EntradaPrima): Prima {
  return primaSemestre({
    anio: e.anio,
    semestre: e.semestre,
    ingreso: e.ingreso,
    base,
    corte: c.prima.corte,
    novedades: noComputablesPrima(e.inasistencias, e.licencias),
    anticipado: e.anticipado,
  });
}

/** "Enero - Junio 2026" / "Julio - Diciembre 2026". */
export const periodoPrima = (anio: number, semestre: number): string =>
  `${semestre === 1 ? 'Enero - Junio' : 'Julio - Diciembre'} ${anio}`;

/** Referencias legibles: PRI-00012 (prima) y APR-00003 (anticipo). */
export const refPrima = (id: number): string => `PRI-${String(id).padStart(5, '0')}`;
export const refAnticipo = (id: number): string => `APR-${String(id).padStart(5, '0')}`;

/** Pesos con puntos de miles: 1.234.567 (number_format($v, 0, ',', '.')). */
export function miles(v: Decimal): string {
  const s = aPesos(v).toString();
  const neg = s.startsWith('-');
  const d = neg ? s.slice(1) : s;
  return (neg ? '-' : '') + d.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Fecha con la que se guarda la prima (llx_prima.fecha): el año y el semestre de la prima se leen
 * de esta fecha en todas partes (YEAR(fecha), semestre).
 *
 * Corrige Dolibarr: se guardaba la fecha de hoy, así que la prima de julio-diciembre registrada en
 * enero quedaba con el año siguiente: la grilla del semestre no la veía pagada (se podía volver a
 * crear) y la nómina la buscaba en el año que no era. Ahora la fecha de hoy si cae en el semestre,
 * si no su fin (o su inicio).
 */
export function fechaRegistroPrima(anio: number, semestre: Semestre, hoy: string): string {
  const r = rangoSemestre(anio, semestre);
  return fechaMenor(fechaMayor(hoy, r.desde), r.hasta);
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

/** Días de un rango que caen en [desde, hasta] (calendario, ambos incluidos). */
const diasEn = (r: RangoPrima, desde: string, hasta: string): number =>
  diasCalendario(fechaMayor(r.desde, desde), fechaMenor(r.hasta, hasta));

/**
 * Notas de la grilla de primas (u_novedades), como el PHP:
 * 1. Variaciones de salario en el semestre ("Salario de $X desde AAAA-MM-DD (N días). ").
 * 2. Inasistencias / suspensiones y licencias no remuneradas con sus fechas.
 * 3. Quincenas sin liquidar y quincenas con menos días de los esperados, explicadas con
 *    vacaciones, inasistencias y licencias.
 * Las quincenas son 1-15 y 16-30 (16-28/29 en febrero), como el PHP (supone nómina quincenal).
 */
export function notasPrima(e: {
  anio: number;
  semestre: Semestre;
  /** El mayor entre el ingreso y el inicio del semestre. */
  inicio: string;
  nominas: readonly FilaNominaPrima[];
  inasistencias: readonly InasistenciaPrima[];
  licencias: readonly RangoPrima[];
  vacaciones: readonly RangoPrima[];
}): { notas: string; variacion: boolean } {
  const { desde, hasta } = rangoSemestre(e.anio, e.semestre);
  let notas = '';

  // 1. Variación salarial: un grupo por básico, en orden de su primera nómina
  const porBasico = new Map<string, { basico: Decimal; dias: number; desde: string }>();
  for (const f of e.nominas) {
    const k = f.basico.toString();
    const g = porBasico.get(k);
    if (!g) porBasico.set(k, { basico: f.basico, dias: f.dias, desde: f.inicio });
    else {
      g.dias += f.dias;
      g.desde = fechaMenor(g.desde, f.inicio);
    }
  }
  const variacion = porBasico.size > 1;
  if (variacion) {
    for (const g of [...porBasico.values()].sort((a, b) => (a.desde < b.desde ? -1 : 1))) {
      notas += `Salario de $${miles(g.basico)} desde ${g.desde} (${g.dias} días). `;
    }
  }

  // 2. Descuentos con sus fechas (recortadas al semestre)
  const tramo = (r: RangoPrima) => {
    const i = fechaMayor(r.desde, desde);
    const f = fechaMenor(r.hasta, hasta);
    return `${Math.max(0, diasCalendario(i, f))} día(s) (${ddmm(i)}–${ddmm(f)})`;
  };
  const ordenar = <T extends RangoPrima>(l: readonly T[]) =>
    [...l]
      .filter((r) => r.desde <= hasta && r.hasta >= desde)
      .sort((a, b) => (a.desde < b.desde ? -1 : 1));
  const inas = ordenar(e.inasistencias).map(
    (i) => `${i.suspension ? 'Suspensión' : 'Inasistencia'}: ${tramo(i)}`,
  );
  if (inas.length) notas += `${inas.join('. ')}. `;
  const lics = ordenar(e.licencias).map((l) => `Licencia no remunerada: ${tramo(l)}`);
  if (lics.length) notas += `${lics.join('. ')}. `;

  // 3. Quincenas del semestre
  const porInicio = new Map(e.nominas.map((f) => [f.inicio, f]));
  const sinRegistro: string[] = [];
  const detalle: string[] = [];
  const mesIni = e.semestre === 1 ? 1 : 7;
  const finFeb = esBisiesto(e.anio) ? 29 : 28;
  for (let m = mesIni; m < mesIni + 6; m++) {
    for (const q of [
      { ini: 1, fin: 15 },
      { ini: 16, fin: m === 2 ? finFeb : 30 },
    ]) {
      const qIni = `${e.anio}-${String(m).padStart(2, '0')}-${String(q.ini).padStart(2, '0')}`;
      const qFin = `${e.anio}-${String(m).padStart(2, '0')}-${String(q.fin).padStart(2, '0')}`;
      const etiqueta = `${MESES[m - 1]} ${q.ini}-${q.fin}`;
      if (qFin < e.inicio) continue;
      const fila = porInicio.get(qIni);
      if (!fila) {
        sinRegistro.push(etiqueta);
        continue;
      }
      let esperados = 15;
      if (e.inicio > qIni && e.inicio <= qFin) {
        esperados = Math.max(0, q.fin - Number(e.inicio.slice(8, 10)) + 1);
      }
      if (fila.dias >= esperados) continue;
      const faltan = esperados - fila.dias;
      const suma = (l: readonly RangoPrima[]) => l.reduce((s, r) => s + diasEn(r, qIni, qFin), 0);
      const dVac = suma(e.vacaciones);
      const dInas = suma(e.inasistencias);
      const dLic = suma(e.licencias);
      const razones: string[] = [];
      if (dVac > 0) razones.push(`${dVac}d vacaciones`);
      if (dInas > 0) razones.push(`${dInas}d inasistencias`);
      if (dLic > 0) razones.push(`${dLic}d licencia`);
      const sinJust = Math.max(0, faltan - Math.min(faltan, dVac + dInas + dLic));
      const cab = `${etiqueta}: ${fila.dias}/${esperados} días (faltan ${faltan}`;
      if (sinJust > 0 && razones.length === 0) detalle.push(`${cab}, sin justificación)`);
      else if (sinJust > 0)
        detalle.push(`${cab} — ${razones.join(', ')}; ${sinJust}d sin justificación)`);
      else detalle.push(`${cab} — ${razones.join(', ')})`);
    }
  }
  if (sinRegistro.length) notas += `Quincenas sin liquidar: ${sinRegistro.join(', ')}. `;
  if (detalle.length) notas += `${detalle.join('. ')}. `;
  return { notas, variacion };
}

/** Detalle de días descontados para el tooltip de la grilla ([{dias, tipo}]). */
export function detalleDescuentos(p: Prima): Array<{ dias: number; tipo: string }> {
  const t = p.noComputables.porTipo;
  const d: Array<{ dias: number; tipo: string }> = [];
  if (t.inasistencia_no_remunerada > 0)
    d.push({ dias: t.inasistencia_no_remunerada, tipo: 'Inasistencias no remuneradas' });
  if (t.suspension > 0) d.push({ dias: t.suspension, tipo: 'Suspensiones' });
  if (t.licencia_no_remunerada > 0)
    d.push({ dias: t.licencia_no_remunerada, tipo: 'Licencias no remuneradas' });
  return d;
}

/**
 * Hasta qué fecha se calcula un anticipo (PrimasApi::corteAnticipo): la fecha del pago, o el
 * cierre del semestre elegido si ya terminó (prima que no se pagó en nómina y se paga con
 * egreso). Error si la fecha del pago es anterior al semestre.
 */
export function corteAnticipo(
  fecha: string,
  semestreElegido: { anio: number; semestre: Semestre } | null,
): { corte: string } | { error: string } {
  if (!semestreElegido) return { corte: fecha };
  const r = rangoSemestre(semestreElegido.anio, semestreElegido.semestre);
  if (fecha < r.desde) return { error: 'La fecha del pago es anterior al semestre.' };
  return { corte: fechaMenor(fecha, r.hasta) };
}

/** Resultado de liquidar un anticipo (sin las cuentas). */
export interface LiquidacionAnticipo {
  valor: Decimal;
  retencion: Decimal;
  neto: Decimal;
  disponible: Decimal;
  provisionUsada: Decimal;
  gasto: Decimal;
}

/**
 * Valores de un anticipo de prima (NominaPrimaAnticipos::liquidar): solo se anticipa lo causado
 * menos lo ya anticipado (art. 149 CST: nunca hay que descontarle al empleado si se retira); la
 * prima no es salario (art. 307): sin aportes, solo la retención digitada. Sale de la provisión
 * hasta su saldo y lo que falte va al gasto.
 */
export function liquidarAnticipo(e: {
  causado: Decimal;
  anticipado: Decimal;
  /** Valor pedido; null = todo lo disponible. */
  valor: Decimal | null;
  retencion: Decimal;
  saldoProvision: Decimal;
}): LiquidacionAnticipo | { error: string; disponible: Decimal } {
  const disponible = noNegativo(e.causado.restar(e.anticipado));
  const valor = aPesos(e.valor ?? disponible);
  const retencion = noNegativo(aPesos(e.retencion));
  if (!disponible.mayorQue(CERO)) {
    return { error: 'No hay prima causada pendiente por anticipar en este semestre.', disponible };
  }
  if (!valor.mayorQue(CERO))
    return { error: 'El valor a anticipar debe ser mayor que cero.', disponible };
  if (valor.mayorQue(disponible)) {
    return {
      error: `Solo se puede anticipar lo ya causado: máximo $${miles(disponible)}.`,
      disponible,
    };
  }
  if (!valor.mayorQue(retencion)) {
    return { error: 'La retención en la fuente debe ser menor que el valor a pagar.', disponible };
  }
  const saldo = noNegativo(e.saldoProvision);
  const provisionUsada = valor.mayorQue(saldo) ? saldo : valor;
  return {
    valor,
    retencion,
    neto: valor.restar(retencion),
    disponible,
    provisionUsada,
    gasto: valor.restar(provisionUsada),
  };
}

/** Decimal de un valor del pedido (número o texto); null si no es un número. */
export function decimalDe(v: unknown): Decimal | null {
  if (typeof v === 'number') return Number.isFinite(v) ? dec(v) : null;
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Decimal.desdeTexto(v.trim());
  return null;
}

/** Datos de la prima creada que se puede pagar con egreso (fila de anticipos, `prima_creada`). */
export interface PrimaCreadaPagable {
  id: number;
  ref: string;
  valor: string;
  dias: number;
  /** Prima menos lo anticipado en el semestre (al peso, nunca negativo). */
  saldo: string;
  /** Sin egreso validado, sin nómina que la incluya y con saldo. */
  pagable: boolean;
}

/** `prima_creada` de anticiposPrima (31d7b63). */
export function primaCreada(
  p: { id: number; valor: Decimal; dias: number; pagada: boolean; enNomina: number },
  anticipado: Decimal,
): PrimaCreadaPagable {
  const resto = aPesos(p.valor).restar(anticipado);
  const saldo = resto.mayorQue(CERO) ? resto : CERO;
  return {
    id: p.id,
    ref: refPrima(p.id),
    valor: p.valor.toString(),
    dias: p.dias,
    saldo: saldo.toString(),
    pagable: !p.pagada && p.enNomina === 0 && saldo.mayorQue(CERO),
  };
}

/** Nota de la fila de anticipos cuando la prima del semestre ya está creada (31d7b63). */
export function notaPrimaCreada(
  p: { pagada: boolean; enNomina: number; refEgreso: string | null },
  saldo: Decimal,
): string {
  if (p.pagada) return `Prima del semestre pagada con el egreso ${p.refEgreso ?? ''}.`;
  if (p.enNomina > 0) return 'Prima del semestre incluida en la nómina.';
  if (saldo.mayorQue(CERO)) {
    return 'Prima creada en "Crear Primas" sin pagar: págala aquí con egreso o en la nómina.';
  }
  return 'Prima del semestre ya liquidada: se paga en la nómina.';
}
