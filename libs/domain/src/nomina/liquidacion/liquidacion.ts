import { BadRequestException } from '@nestjs/common';
import { Decimal, phpEsNumerico, phpString } from '@erp/shared';
import {
  fechaIso as fechaIsoComun,
  fechaPeriodo as fechaPeriodoComun,
  ultimoDiaMes,
} from '../comun/fechas.js';
import { type Categoria, DEFINICIONES } from '../recargos/tipos.js';
import { dosDigitos } from './liquidacion-detalle.reglas.js';

/**
 * Reglas puras del guardado y la administración de las liquidaciones de nómina
 * (custom/nomina/class/api_nomina.class.php: setNewPayroll, totalPayroll y sus ayudantes).
 * El cálculo de cada empleado lo hace la pantalla (js/nomina2.js); el servidor guarda lo que
 * llega, calcula la ARL y lleva el historial de cambios.
 */

export type Obj = Record<string, unknown>;

/** `(string)` de PHP para un valor del cuerpo: los arreglos y objetos no traen texto. */
export const str = phpString;

/** is_numeric de PHP 8 (acepta espacios alrededor y exponente). */
export const esNumericoPhp = (v: unknown): boolean => typeof v === 'bigint' || phpEsNumerico(v);

/** `$v ?: 0` de PHP para un valor que va tal cual al SQL: vacío/0/false/null valen 0. */
export function vacioPhp(v: unknown): boolean {
  return v === undefined || v === null || v === false || v === '' || v === '0' || v === 0;
}

/** Número de la fila (400 si no es un número: PHP armaba un SQL inválido). */
export function numero(v: unknown, campo: string, quien: string, requerido = false): Decimal {
  if (vacioPhp(v)) {
    if (requerido && (v === undefined || v === null || v === ''))
      throw new BadRequestException({ error: `Falta ${campo} de ${quien}.` });
    return Decimal.CERO;
  }
  if (v === true) return Decimal.desdeTexto('1');
  if (!esNumericoPhp(v))
    throw new BadRequestException({ error: `${campo} de ${quien} no es un número.` });
  return Decimal.desdeValorPhp(typeof v === 'string' ? v.trim() : v);
}

/** `(float)` de PHP. */
export const flotante = (v: unknown): Decimal => Decimal.desdeValorPhp(v);

/** `(int)` de PHP: la parte entera (trunca hacia cero). */
export function enteroPhp(v: unknown): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  const t = Decimal.desdeValorPhp(v).toString();
  const n = Number(t.split('.')[0]);
  return Object.is(n, -0) ? 0 : n;
}

/** `round()` de PHP a pesos: la mitad se aleja de cero. */
export const aPesos = (d: Decimal): Decimal => d.redondear(0);

const CIEN = Decimal.desdeTexto('100');
const max0 = (d: Decimal) => (Decimal.CERO.mayorQue(d) ? Decimal.CERO : d);

// ─── Fechas ──────────────────────────────────────────────────────────────────

/**
 * Fecha del liquidador dd/mm/aaaa a aaaa-mm-dd (comun/fechas): el 30 de febrero (mes comercial de
 * 30 días del cliente viejo) pasa al último día de febrero, como hacía totalPayroll. Años desde
 * 1900. null si no es una fecha.
 */
export function fechaPeriodo(v: unknown, corregirFebrero = true): string | null {
  const iso = fechaPeriodoComun(str(v), corregirFebrero);
  return iso && iso >= '1900' ? iso : null;
}

/** aaaa-mm-dd válida. */
export const fechaIso = (v: unknown): string | null => fechaIsoComun(str(v));

/** Empleados::fechaPeriodoIso: dd/mm/aaaa a ISO sin el ajuste de febrero; null si no sirve. */
export const fechaPeriodoIso = (v: unknown): string | null => fechaPeriodo(v, false);

/** _periodoVigenciaRequest: si falta una fecha se usa la otra. */
export function periodoVigencia(inicio: unknown, fin: unknown): [string | null, string | null] {
  const i = fechaPeriodoIso(inicio);
  const f = fechaPeriodoIso(fin);
  return [i ?? f, f ?? i];
}

/** TIPO_NOMINA: 1 semanal, 2 quincenal, 3 mensual. */
export type TipoNomina = number;

/** Referencia de la fila del empleado: LIQ{usuario}-{inicio}; en quincenal, aaaa-mm-I / -II. */
export function refEmpleado(idUsuario: number, inicio: string, tipoNomina: TipoNomina): string {
  let parte = inicio;
  if (tipoNomina === 2) {
    const dia = Number(inicio.slice(8, 10));
    if (dia === 1) parte = `${inicio.slice(0, 8)}I`;
    else if (dia === 16) parte = `${inicio.slice(0, 8)}II`;
  }
  return `LIQ${idUsuario}-${parte}`;
}

/**
 * Referencia de la liquidación (totalPayroll): NOM-aaaa-m-{día como vino | I | II}[-CC{n}]. El
 * mes va sin cero y el día tal como lo escribió la pantalla ("01").
 */
export function refLiquidacion(
  inicioTexto: string,
  tipoNomina: TipoNomina,
  centroCosto: number,
): string {
  const [d = '', m = '', a = ''] = inicioTexto.trim().split('/');
  let dia = d;
  if (tipoNomina === 2) {
    if (Number(d) === 1) dia = 'I';
    else if (Number(d) === 16) dia = 'II';
  }
  return `NOM-${a}-${Number(m)}-${dia}${centroCosto > 0 ? `-CC${centroCosto}` : ''}`;
}

/** Referencia del borrador (setDraftData): NOM-aaaa-mm-dd con el texto de la pantalla. */
export function refBorrador(inicioTexto: string): string {
  const [d = '', m = '', a = ''] = inicioTexto.trim().split('/');
  return `NOM-${a}-${m}-${d}`;
}

// ─── Lectura del cuerpo ──────────────────────────────────────────────────────

/**
 * aPayroll: arreglo de empleados. La pantalla vieja lo manda como base64 de un JSON (en UTF-8 o,
 * si cabía, en Latin-1 por btoa); la nueva, como arreglo.
 */
export function leerPayroll(v: unknown): Obj[] {
  let datos: unknown = v;
  if (typeof v === 'string') {
    const bytes = Buffer.from(v, 'base64');
    let texto = bytes.toString('utf8');
    if (texto.includes('�')) texto = bytes.toString('latin1');
    try {
      datos = JSON.parse(texto);
    } catch {
      throw new BadRequestException({ error: 'aPayroll no es un JSON válido.' });
    }
  }
  if (Array.isArray(datos)) {
    if (datos.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x)))
      return datos as Obj[];
  } else if (datos !== null && typeof datos === 'object') {
    const valores = Object.values(datos);
    if (valores.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x)))
      return valores as Obj[];
  }
  throw new BadRequestException({ error: 'aPayroll debe ser una lista de empleados.' });
}

/**
 * Columnas de horas: [campo de horas, columna cantidad, campo de valor, columna valor]. Salen del
 * vocabulario único de nomina/recargos (DEFINICIONES), en el orden de siempre del INSERT.
 */
const ORDEN_HORAS = [
  'diurna',
  'nocturna',
  'dominicalExtra',
  'dominicalExtraNocturna',
  'extraNocturna',
  'dominical',
  'dominicalNocturna',
] as const satisfies readonly Categoria[];

export const HORAS = ORDEN_HORAS.map(
  (c) => [c, DEFINICIONES[c].columnaHoras, `${c}Total`, DEFINICIONES[c].columnaValor] as const,
);

/** Fila de llx_nomina_liquidador de un empleado (todo como texto o entero, listo para el SQL). */
export interface FilaEmpleado {
  idUsuario: number;
  nombre: string;
  usuario: string;
  idContrato: number;
  columnas: Record<string, string | number>;
  /** Para el ARL y los totales de la liquidación. */
  arl: Decimal;
  totales: Record<string, Decimal>;
  salario: Decimal;
}

/** Totales de liquidaciones_totales que se acumulan por empleado. */
export const CAMPOS_TOTALES = [
  'auxTransporte',
  'salarioDevengado',
  'salud',
  'pension',
  'fondoSolidaridad',
  'retencion',
  'deduccionesRecurrentes',
  'pagoNeto',
  ...HORAS.flatMap(([h, , t]) => [h, t]),
] as const;

/**
 * Lee un empleado de aPayroll (setNewPayroll): valores por defecto, la ARL (IBC de los días
 * normales × porcentaje del riesgo) y los totales que suma la liquidación.
 */
export function leerEmpleado(v: Obj, porcentajeArl: Decimal): FilaEmpleado {
  const idUsuario = enteroPhp(v.rowid);
  const quien = str(v.nombre) || str(v.username) || `#${idUsuario}`;
  if (!(idUsuario > 0) || !esNumericoPhp(v.rowid))
    throw new BadRequestException({ error: `Empleado sin rowid válido (${quien}).` });
  const req = (c: string) => numero(v[c], c, quien, true);
  const opc = (c: string) => numero(v[c], c, quien);
  const totalDevengado = req('totalDevengado');
  const auxTransporte = req('auxTransporte');
  const incapacidades = [
    'sueldoIncapacidadEmpresa',
    'sueldoIncapacidadEPS',
    'sueldoIncapacidadARL',
    'sueldoIncapacidad100',
  ].reduce((s, c) => s.sumar(flotante(v[c])), Decimal.CERO);
  // Base ARL = devengado − auxilio − prima, vacaciones y licencia del período − incapacidades
  const baseArl = max0(
    totalDevengado
      .restar(auxTransporte)
      .restar(flotante(v.valorPrimaPeriodo))
      .restar(flotante(v.valorVacacionesPeriodo))
      .restar(flotante(v.valorLicenciaPeriodo))
      .restar(incapacidades),
  );
  const arl = aPesos(baseArl.multiplicar(porcentajeArl).dividir(CIEN));

  const columnas: Record<string, string | number> = {
    total_deducido: opc('totalDeductions').toString(),
    total_devengado: totalDevengado.toString(),
    salario_devengado: req('salarioDevengado').toString(),
    auxilio_transporte: auxTransporte.toString(),
    salud: req('salud').toString(),
    basico: opc('salary').toString(),
    pension: opc('pension').toString(),
    fondo_solidaridad: opc('fondoSolidaridad').toString(),
    total_neto: req('pagoNeto').toString(),
    dias_trabajados: req('diasTrabajados').toString(),
    otras_deducciones: req('deduccionesRecurrentes').toString(),
    deduccion_ocasional: opc('deduccionOcasional').toString(),
    arl: arl.toString(),
    bono: req('bonosRecurrentes').toString(),
    bono_ocasional: opc('bonoOcasional').toString(),
    retencion: opc('retencion').toString(),
    sueldo_incapacidad_empresa: flotante(v.sueldoIncapacidadEmpresa).toString(),
    sueldo_incapacidad_eps: flotante(v.sueldoIncapacidadEPS).toString(),
    sueldo_incapacidad_arl: flotante(v.sueldoIncapacidadARL).toString(),
    sueldo_incapacidad_100: flotante(v.sueldoIncapacidad100).toString(),
    origen_incapacidad: enteroPhp(v.origenIncapacidad),
    // Corrige Dolibarr: (int) truncaba los centavos; devengos_nomina sí lo redondeaba
    intereses_cesantias: aPesos(flotante(v.interesesCesantias)).toString(),
    valor_vacaciones_periodo: flotante(v.valorVacacionesPeriodo).toString(),
    valor_licencia_periodo: flotante(v.valorLicenciaPeriodo).toString(),
    valor_prima_periodo: flotante(v.valorPrimaPeriodo).toString(),
    dias_descanso_vacaciones: enteroPhp(v.diasDescansoVacaciones),
    dias_vacaciones: enteroPhp(v.diasVacaciones),
    dias_vacaciones_cal: enteroPhp(v.diasVacacionesCal),
  };
  const totales: Record<string, Decimal> = {
    auxTransporte,
    salarioDevengado: totalDevengado,
    salud: Decimal.desdeTexto(String(columnas.salud)),
    pension: opc('pension'),
    fondoSolidaridad: opc('fondoSolidaridad'),
    retencion: opc('retencion'),
    deduccionesRecurrentes: Decimal.desdeTexto(String(columnas.otras_deducciones)),
    pagoNeto: Decimal.desdeTexto(String(columnas.total_neto)),
  };
  for (const [horas, colHoras, valor, colValor] of HORAS) {
    const h = opc(horas);
    const t = opc(valor);
    columnas[colHoras] = h.toString();
    columnas[colValor] = t.toString();
    totales[horas] = h;
    totales[valor] = t;
  }
  return {
    idUsuario,
    nombre: str(v.nombre).trim(),
    usuario: str(v.username),
    idContrato: enteroPhp(v.id_contrato),
    columnas,
    arl,
    totales,
    salario: opc('salary'),
  };
}

/** Los contratos 106 y 109 (aprendices/practicantes) no suman al total de ARL de la nómina. */
export const sumaArl = (idContrato: number) => idContrato !== 106 && idContrato !== 109;

/** Primer y último día del mes de una fecha aaaa-mm-dd. */
export function mesDe(fecha: string): { desde: string; hasta: string; anio: number; mes: number } {
  const anio = Number(fecha.slice(0, 4));
  const mes = Number(fecha.slice(5, 7));
  const mm = dosDigitos(mes);
  return {
    desde: `${anio}-${mm}-01`,
    hasta: `${anio}-${mm}-${dosDigitos(ultimoDiaMes(anio, mes))}`,
    anio,
    mes,
  };
}

/** Meses (año, mes) de una liquidación: el de su inicio y el del fin si es otro. */
export function mesesLiquidacion(
  inicio: string | null,
  fin: string | null,
): Array<[number, number]> {
  const m = new Map<string, [number, number]>();
  for (const f of [inicio, fin]) {
    if (!f) continue;
    m.set(f.slice(0, 7), [Number(f.slice(0, 4)), Number(f.slice(5, 7))]);
  }
  return [...m.values()];
}

/** Porcentaje del riesgo ARL del empleado, o el mínimo configurado (RIESGO_ARL_MINIMO). */
export function porcentajeArl(
  valor: string | null | undefined,
  minimo: string | undefined,
): Decimal {
  // `$obj->valor ?: (float)RIESGO_ARL_MINIMO`: solo null, '' y '0' caen al mínimo
  return vacioPhp(valor) ? flotante(minimo ?? 0) : flotante(valor);
}
