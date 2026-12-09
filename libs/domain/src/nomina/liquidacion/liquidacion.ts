import { BadRequestException } from '@nestjs/common';
import { Decimal, phpEsNumerico, phpString } from '@erp/shared';
import {
  fechaIso as fechaIsoComun,
  fechaPeriodo as fechaPeriodoComun,
  ultimoDiaMes,
} from '../comun/fechas.js';
import { type Categoria, DEFINICIONES } from '../recargos/tipos.js';

/**
 * Reglas puras del guardado y la administración de las liquidaciones de nómina
 * (custom/nomina/class/api_nomina.class.php: setNewPayroll, totalPayroll y sus ayudantes).
 * El cálculo de cada empleado lo hace la pantalla (js/nomina2.js); el servidor guarda lo que
 * llega, calcula la ARL y lleva el historial de cambios.
 */

type Obj = Record<string, unknown>;

/** `(string)` de PHP para un valor del cuerpo: los arreglos y objetos no traen texto. */
export const str = phpString;

/** is_numeric de PHP 8 (acepta espacios alrededor y exponente). */
export const esNumericoPhp = (v: unknown): boolean => typeof v === 'bigint' || phpEsNumerico(v);

/** `$v ?: 0` de PHP para un valor que va tal cual al SQL: vacío/0/false/null valen 0. */
function vacioPhp(v: unknown): boolean {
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

// ─── Detalles del empleado ──────────────────────────────────────────────────

/** Listas "idConcepto-valor" de retenciones (renta de trabajo, no constitutivos, exentas). */
export function filasRetencionLista(lista: unknown): Array<{ idConcepto: string; valor: string }> {
  const out: Array<{ idConcepto: string; valor: string }> = [];
  const items = Array.isArray(lista)
    ? lista
    : lista && typeof lista === 'object'
      ? Object.values(lista)
      : [];
  for (const item of items) {
    const [id = '', valor = ''] = str(item).split('-');
    if (id === '' || id === '0') continue;
    if (!esNumericoPhp(id) || !esNumericoPhp(valor))
      throw new BadRequestException({ error: `Retención inválida: "${str(item)}".` });
    out.push({
      idConcepto: String(enteroPhp(id)),
      valor: Decimal.desdeTexto(valor.trim()).toString(),
    });
  }
  return out;
}

/** Pagos de libranza del período: [{rowid, valor}] (addLibranzaPay). Solo si la suma es > 0. */
export function pagosLibranza(lib: unknown): Array<{ idLibranza: number; valor: string }> {
  if (!lib || typeof lib !== 'object' || Array.isArray(lib)) return [];
  const o = lib as Obj;
  if (!(o.suma !== undefined && flotante(o.suma).mayorQue(Decimal.CERO))) return [];
  return Object.values(o)
    .filter((x): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x))
    .map((x) => ({ idLibranza: enteroPhp(x.rowid), valor: flotante(x.valor).toString() }));
}

/** Devengos del empleado (addAccruals): siempre una fila. */
export function devengos(v: Obj, quien: string): Record<string, string> {
  const n = (c: string) => numero(v[c], c, quien).toString();
  return {
    anticipos: n('anticipos'),
    auxilios_s: n('helpPay'),
    auxilios_ns: n('helpPayNs'),
    dotacion: n('dotacion'),
    apoyo_sostenimiento: n('apoyo_sostenimiento'),
    teletrabajo: n('teletrabajo'),
    bonificacion: n('bonificacion'),
    indemnizacion: n('indemnizacion'),
    reintegro: n('reintegro'),
    viaticos_ns: n('viaticosNs'),
    viaticos: n('viaticos'),
    vacaciones_pagadas: n('pay_vacation'),
    intereses_cesantias: aPesos(flotante(v.interesesCesantias)).toString(),
  };
}

/** Sanciones y anticipos a descontar (addDeductions): solo si vino alguno de los tres. */
export function deduccionesNomina(v: Obj, quien: string): Record<string, string> | null {
  const esta = (c: string) => v[c] !== undefined && v[c] !== null;
  if (!esta('sancionPublica') && !esta('sancionPrivada') && !esta('anticiposNegativos'))
    return null;
  const n = (c: string) => numero(v[c], c, quien).toString();
  return {
    sancion_publica: n('sancionPublica'),
    sancion_privada: n('sancionPrivada'),
    anticipos: n('anticiposNegativos'),
    descuento_vacaciones: aPesos(flotante(v.descuentoVacaciones)).toString(),
  };
}

/** Deducciones recurrentes del período {idConcepto: {valueSet}} (saveDeductions, en pesos enteros). */
export function deduccionesRecurrentes(v: unknown): Array<{ idConcepto: number; valor: number }> {
  let datos = v;
  if (typeof datos === 'string') {
    try {
      datos = JSON.parse(datos);
    } catch {
      return [];
    }
  }
  if (!datos || typeof datos !== 'object') return [];
  return Object.entries(datos as Obj)
    .filter(([k]) => /^\d+$/.test(k))
    .map(([k, x]) => ({
      idConcepto: Number(k),
      valor: enteroPhp(x && typeof x === 'object' ? (x as Obj).valueSet : undefined),
    }));
}

export interface ConceptoLiquidacion {
  tipo: 'deduccion' | 'bono' | 'ajuste_dia';
  idConcepto: number | null;
  concepto: string;
  valor: string;
  cuenta: string | null;
}

const lista = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [];

function decodificarUri(t: string): string {
  try {
    return decodeURIComponent(t);
  } catch {
    return t;
  }
}

/**
 * Detalle de conceptos (saveConceptosLiquidacion): deducciones y bonos ocasionales, bonos
 * recurrentes agrupados por concepto (el nombre del catálogo) y los días quitados a mano.
 */
export function conceptosLiquidacion(
  v: Obj,
  nombresBonos: Map<number, string>,
): ConceptoLiquidacion[] {
  const out: ConceptoLiquidacion[] = [];
  const ocasionales = [
    ['deduccion', 'deduccionesOcasionalesJson', 'Deducción ocasional'],
    ['bono', 'bonosOcasionalesJson', 'Bono ocasional'],
  ] as const;
  for (const [tipo, campo, defecto] of ocasionales) {
    for (const item of lista(v[campo])) {
      const o = (item ?? {}) as Obj;
      const valor = flotante(o.valor);
      if (!valor.mayorQue(Decimal.CERO)) continue;
      const concepto = decodificarUri(str(o.concepto)).trim();
      const cuenta = str(o.cuenta).trim();
      out.push({
        tipo,
        idConcepto: null,
        concepto: [...(concepto || defecto)].slice(0, 255).join(''),
        valor: valor.toString(),
        cuenta: cuenta === '' ? null : cuenta,
      });
    }
  }
  for (const [id, valor] of bonosRecurrentes(v)) {
    out.push({
      tipo: 'bono',
      idConcepto: id,
      concepto: [...(nombresBonos.get(id) ?? 'Bono recurrente')].slice(0, 255).join(''),
      valor: valor.toString(),
      cuenta: null,
    });
  }
  const aj = (v.ajusteDias ?? {}) as Obj;
  const dias = flotante(aj.dias);
  if (dias.mayorQue(Decimal.CERO)) {
    const motivo = str(aj.motivo).trim() || 'Ajuste manual de días';
    out.push({
      tipo: 'ajuste_dia',
      idConcepto: null,
      concepto: [...motivo].slice(0, 255).join(''),
      valor: dias.toString(),
      cuenta: null,
    });
  }
  return out;
}

/** Bonos recurrentes del período sumados por concepto (bonosRecurrentesDetalle). */
export function bonosRecurrentes(v: Obj): Map<number, Decimal> {
  const m = new Map<number, Decimal>();
  for (const item of lista(v.bonosRecurrentesDetalle)) {
    const o = (item ?? {}) as Obj;
    const id = enteroPhp(o.id);
    const valor = flotante(o.valor);
    if (id > 0 && valor.mayorQue(Decimal.CERO)) m.set(id, (m.get(id) ?? Decimal.CERO).sumar(valor));
  }
  return m;
}

export const TIPOS_HORA = [
  'diurna',
  'nocturna',
  'extraNocturna',
  'dominical',
  'dominicalNocturna',
  'dominicalExtra',
  'dominicalExtraNocturna',
] as const;

/** Detalle por día de las horas extra (saveHorasDiaLiquidacion): heDetalle válido, 2 decimales. */
export function horasPorDia(v: Obj): Array<{ fecha: string; horas: string; tipo: string }> {
  const out: Array<{ fecha: string; horas: string; tipo: string }> = [];
  for (const item of lista(v.heDetalle)) {
    const o = (item ?? {}) as Obj;
    const fecha = str(o.fecha);
    const horas = flotante(o.horas);
    const tipo = str(o.tipo);
    if (!horas.mayorQue(Decimal.CERO) || !(TIPOS_HORA as readonly string[]).includes(tipo))
      continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    out.push({ fecha, horas: horas.redondear(2).toString(), tipo });
  }
  return out;
}

const TIPO_HORA_EXTRA: Record<string, [number, string]> = {
  diurna: [1, '18:00:00'],
  nocturna: [2, '21:00:00'],
  dominical: [3, '18:00:00'],
  dominicalNocturna: [4, '21:00:00'],
  extraNocturna: [5, '21:00:00'],
  dominicalExtra: [6, '18:00:00'],
  dominicalExtraNocturna: [7, '21:00:00'],
};

export interface HoraExtraDia {
  tipo: number;
  inicio: string;
  fin: string;
  horas: number;
  porcentaje: number;
  valor: string;
}

const dosDigitos = (n: number) => String(n).padStart(2, '0');
const fechaHora = (d: Date) =>
  `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())} ${dosDigitos(d.getHours())}:${dosDigitos(d.getMinutes())}:${dosDigitos(d.getSeconds())}`;

/**
 * Horas extra por día de la pantalla vieja (addExtrasPorDia): {tipo: [{dia, horas, percent,
 * valor}]}. El día es la posición dentro del período; se descartan las que terminan después del
 * fin del período. El valor va en pesos enteros.
 */
export function horasExtrasPorDia(v: unknown, inicio: string, fin: string): HoraExtraDia[] {
  const out: HoraExtraDia[] = [];
  if (!v || typeof v !== 'object') return out;
  for (const [clave, items] of Object.entries(v as Obj)) {
    if (!items) continue;
    for (const item of lista(items)) {
      const o = (item ?? {}) as Obj;
      if (o.valor === undefined || o.valor === null) continue;
      const [tipo, hora] = TIPO_HORA_EXTRA[clave] ?? [0, '00:00:00'];
      const dia = enteroPhp(o.dia);
      const horas = enteroPhp(o.horas);
      const [a, m, d] = inicio.split('-').map(Number) as [number, number, number];
      const [h, mi] = hora.split(':').map(Number) as [number, number];
      const desde = new Date(a, m - 1, d + dia - 1, h, mi, 0);
      const hasta = new Date(desde.getTime());
      hasta.setHours(hasta.getHours() + horas);
      if (fechaHora(hasta).slice(0, 10) > fin) continue;
      out.push({
        tipo,
        inicio: fechaHora(desde),
        fin: fechaHora(hasta),
        horas,
        porcentaje: enteroPhp(o.percent),
        valor: aPesos(flotante(o.valor)).toString(),
      });
    }
  }
  return out;
}

export interface PagoVacacion {
  idVacacion: number;
  desde: string | null;
  hasta: string | null;
  dias: string;
  valor: string;
}

/**
 * Vacaciones que paga esta nómina (NominaVacacionesPagos::registrarPagosNomina): las anticipadas
 * no (ya las pagó el egreso). Trabajadas: sus días y valor; disfrutadas: días hábiles del período
 * × salario/30, en pesos.
 */
export function pagosVacaciones(detalle: unknown, salario: Decimal): PagoVacacion[] {
  const out: PagoVacacion[] = [];
  const treinta = Decimal.desdeTexto('30');
  for (const item of lista(detalle)) {
    const o = (item ?? {}) as Obj;
    const id = enteroPhp(o.fk_vacacion);
    if (id <= 0 || (o.anticipada !== undefined && !vacioPhp(o.anticipada))) continue;
    let dias: Decimal;
    let valor: Decimal;
    if (o.trabajadas !== undefined && !vacioPhp(o.trabajadas)) {
      dias = flotante(o.dias_vacacion);
      valor = flotante(o.valor_trabajadas);
    } else {
      dias = flotante(o.dias_habiles_periodo);
      valor = aPesos(salario.dividir(treinta).multiplicar(dias));
    }
    if (!dias.mayorQue(Decimal.CERO) && !valor.mayorQue(Decimal.CERO)) continue;
    const f = (x: unknown) => (vacioPhp(x) ? null : String(x).slice(0, 10));
    out.push({
      idVacacion: id,
      desde: f(o.desde),
      hasta: f(o.hasta),
      dias: dias.toString(),
      valor: valor.toString(),
    });
  }
  return out;
}

/** Retención en la fuente del empleado (retencionJson), o null si no se aplicó. */
export function retencion(v: Obj, quien: string): Record<string, string> | null {
  const r = v.retencionJson;
  if (!r || typeof r !== 'object' || (r as Obj).salaryOnWithHoldingApplied === undefined)
    return null;
  const o = r as Obj;
  const n = (c: string) => numero(o[c], `retencionJson.${c}`, quien, true).toString();
  return {
    salario_renta_trabajo: n('salaryOnWithHoldingApplied'),
    salario_no_constitutivos: n('salaryNonConstitutiveIncomeApplied'),
    salario_rentas_exentas: n('salaryExemptIncome'),
    renta_trabajo_exenta_25: n('baseexemptIncomeat25'),
    deducciones_40: n('exemptIncomingAt40'),
    valor_minimo_deduccion: n('deductionsExemptIncomingPlus25'),
    base_retencion: n('withholdingbase'),
    uvt_base_retencion: n('uvtwithholdingbase'),
    base_retencion_valor: n('withholdingbasepractice'),
    deduccion_interes_casa: String(enteroPhp(v.housingInterest)),
    deduccion_prepagada: String(enteroPhp(v.prepaidHealth)),
    deduccion_dependientes: String(enteroPhp(v.dependents)),
  };
}

/**
 * Retención semestral (procedimiento 2). Corrige Dolibarr: preguntaba por "retfntsconfiguration"
 * pero leía "retfntconfiguration" (todo quedaba en 0); aquí se lee la que venga.
 */
export function retencionSemestral(v: Obj): Record<string, number> | null {
  const r = v.retfntsconfiguration ?? v.retfntconfiguration;
  if (v.retfntsconfiguration === undefined || v.retfntsconfiguration === null) return null;
  const o = (r && typeof r === 'object' ? r : {}) as Obj;
  const i = (c: string) => enteroPhp(o[c]);
  return {
    salario_renta_trabajo: i('totalOnWithHoldingApplied'),
    salario_no_constitutivos: i('salaryNonConstitutiveIncomeApplied'),
    salario_rentas_exentas: i('salaryExemptIncome'),
    renta_trabajo_exenta_25: i('baseexemptIncomeat25'),
    deducciones_40: i('exemptIncomingAt40'),
    total_deducciones_rentas: i('deductionsExemptIncoming'),
    valor_maximo_retencion: i('maxAllow'),
    sub_base_retencion: i('Subwithholdingbase'),
    base_retencion: i('withholdingbaseDivided'),
    uvt_base_retencion: i('uvtwithholdingbase'),
    base_retencion_porcentaje: i('withholdingPercentage'),
  };
}

// ─── Historial ───────────────────────────────────────────────────────────────

/** Etiquetas legibles de las columnas de llx_nomina_liquidador (_etiquetasColumnasLiquidador). */
export const ETIQUETAS_COLUMNAS: Record<string, string> = {
  basico: 'Salario básico',
  total_devengado: 'Total devengado',
  salud: 'Salud',
  arl: 'ARL',
  bono: 'Bonificación recurrente',
  bono_ocasional: 'Bonificación ocasional',
  pension: 'Pensión',
  fondo_solidaridad: 'Fondo de solidaridad',
  otras_deducciones: 'Deducciones recurrentes',
  total_deducido: 'Total deducido',
  total_neto: 'Total neto',
  dias_trabajados: 'Días trabajados',
  auxilio_transporte: 'Auxilio de transporte',
  retencion: 'Retención en la fuente',
  salario_devengado: 'Salario devengado',
  comision: 'Comisión',
  retencion_ica: 'Retención ICA',
  no_horas_extras_diurnas: 'N° horas extras diurnas',
  horas_extras_diurnas: 'Horas extras diurnas (valor)',
  no_horas_extras_nocturnas: 'N° horas extras nocturnas',
  horas_extras_nocturnas: 'Horas extras nocturnas (valor)',
  no_horas_extras_festivas: 'N° horas extras festivas',
  horas_extras_festivas: 'Horas extras festivas (valor)',
  no_horas_extras_festivas_nocturnas: 'N° horas extras festivas nocturnas',
  horas_extras_festivas_nocturnas: 'Horas extras festivas nocturnas (valor)',
  no_horas_nocturnas: 'N° horas nocturnas',
  horas_nocturnas: 'Horas nocturnas (valor)',
  no_horas_festivas: 'N° horas festivas',
  horas_festivas: 'Horas festivas (valor)',
  no_horas_festivas_nocturnas: 'N° horas festivas nocturnas',
  horas_festivas_nocturnas: 'Horas festivas nocturnas (valor)',
  sueldo_incapacidad_empresa: 'Sueldo incapacidad (empresa)',
  sueldo_incapacidad_eps: 'Sueldo incapacidad (EPS)',
  sueldo_incapacidad_arl: 'Sueldo incapacidad (ARL)',
  sueldo_incapacidad_100: 'Sueldo incapacidad (empresa al 100 %)',
  origen_incapacidad: 'Origen incapacidad',
  incapacidad_cobrada: 'Incapacidad cobrada',
  intereses_cesantias: 'Intereses de cesantías',
  valor_vacaciones_periodo: 'Valor vacaciones del período',
  valor_licencia_periodo: 'Valor licencia del período',
  valor_prima_periodo: 'Valor prima del período',
  deduccion_ocasional: 'Deducción ocasional',
  dias_descanso_vacaciones: 'Domingos/festivos en vacaciones',
  dias_vacaciones: 'Días hábiles de vacaciones',
  dias_vacaciones_cal: 'Días calendario de vacaciones',
};

const EXCLUIDAS_SNAPSHOT = new Set([
  'rowid',
  'tms',
  'fk_user_creat',
  'fk_user_modif',
  'fk_liquidaciones_totales',
  'fk_user',
  'model_pdf',
  'status',
  'fecha',
  'periodo_inicio',
  'periodo_fin',
  'fecha_liquidacion',
  'ref',
  'fk_egreso',
  'fk_recibo_caja',
]);

const DEVENGOS_SNAPSHOT: Array<[string, string]> = [
  ['anticipos', 'Anticipo'],
  ['auxilios_s', 'Auxilio salarial'],
  ['auxilios_ns', 'Auxilio no salarial'],
  ['dotacion', 'Dotación'],
  ['apoyo_sostenimiento', 'Apoyo de sostenimiento'],
  ['teletrabajo', 'Teletrabajo'],
  ['bonificacion', 'Bonificación'],
  ['indemnizacion', 'Indemnización'],
  ['reintegro', 'Reintegro'],
  ['viaticos', 'Viáticos salariales'],
  ['viaticos_ns', 'Viáticos no salariales'],
];
const DEDUCCIONES_SNAPSHOT: Array<[string, string]> = [
  ['sancion_publica', 'Sanción pública'],
  ['sancion_privada', 'Sanción privada'],
  ['anticipos', 'Descontar anticipo'],
];

/** Lo que el repositorio lee de una fila de empleado para la foto del historial. */
export interface DatosSnapshot {
  fila: Record<string, string | null> | null;
  deducciones: Array<{ label: string; valor: string | null }>;
  conceptos: Array<{
    tipo: string;
    idConcepto: number | null;
    concepto: string;
    valor: string | null;
    cuenta: string | null;
  }>;
  devengos: Record<string, string | null> | null;
  deduccionesNomina: Record<string, string | null> | null;
  horasDia: Array<{ fecha: string; tipo: string; horas: string | null }>;
}

export type Snapshot = Map<string, string | null>;

/** _snapshotLiquidacionEmpleado: [etiqueta → valor] de la fila y sus detalles. */
export function armarSnapshot(d: DatosSnapshot): Snapshot {
  const snap: Snapshot = new Map();
  const sumar = (clave: string, valor: string | null) =>
    snap.set(
      clave,
      flotante(snap.get(clave) ?? 0)
        .sumar(flotante(valor))
        .toString(),
    );
  for (const [col, val] of Object.entries(d.fila ?? {})) {
    if (EXCLUIDAS_SNAPSHOT.has(col)) continue;
    snap.set(
      ETIQUETAS_COLUMNAS[col] ?? col.charAt(0).toUpperCase() + col.slice(1).replace(/_/g, ' '),
      val,
    );
  }
  for (const o of d.deducciones) sumar(`Deducción recurrente «${o.label}»`, o.valor);
  for (const o of d.conceptos) {
    const tipo =
      o.tipo === 'ajuste_dia'
        ? 'Días quitados'
        : o.tipo === 'deduccion'
          ? 'Deducción ocasional'
          : o.idConcepto
            ? 'Bono recurrente'
            : 'Bono ocasional';
    sumar(`${tipo} «${o.concepto}»`, o.valor);
    if (o.cuenta) snap.set(`${tipo} «${o.concepto}» (cuenta)`, o.cuenta);
  }
  for (const [grupo, cols] of [
    [d.devengos, DEVENGOS_SNAPSHOT],
    [d.deduccionesNomina, DEDUCCIONES_SNAPSHOT],
  ] as const) {
    if (!grupo) continue;
    for (const [col, label] of cols) if (col in grupo) snap.set(label, grupo[col] ?? null);
  }
  for (const o of d.horasDia) {
    const [a, m, dia] = o.fecha.slice(0, 10).split('-');
    sumar(`Horas del ${dia}/${m}/${a} (${o.tipo})`, o.horas);
  }
  return snap;
}

/** Texto de un valor del historial: vacío, número con hasta 2 decimales, o el texto. */
export function textoHistorial(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(vacío)';
  if (esNumericoPhp(v)) return flotante(v).redondear(2).toString();
  return str(v);
}

/** _diffSnapshots: "Etiqueta: antes → después" de lo que cambió (lo que falta cuenta como vacío). */
export function diferencias(
  antes: Snapshot,
  despues: Snapshot,
): { detalle: string[]; etiquetas: string[] } {
  const detalle: string[] = [];
  const etiquetas: string[] = [];
  const claves = [...new Set([...antes.keys(), ...despues.keys()])];
  const umbral = Decimal.desdeTexto('0.001');
  for (const clave of claves) {
    const a = antes.get(clave) ?? null;
    const d = despues.get(clave) ?? null;
    const numA = a === null || a === '' || esNumericoPhp(a);
    const numD = d === null || d === '' || esNumericoPhp(d);
    const cambio =
      numA && numD
        ? flotante(a).restar(flotante(d)).absoluto().mayorQue(umbral)
        : (a ?? '') !== (d ?? '');
    if (!cambio) continue;
    detalle.push(`${clave}: ${textoHistorial(a)} → ${textoHistorial(d)}`);
    etiquetas.push(clave);
  }
  return { detalle, etiquetas };
}

/** number_format($n, 0, ',', '.'): pesos con puntos de miles. */
export function miles(d: Decimal): string {
  const t = aPesos(d).toString();
  const neg = t.startsWith('-');
  const abs = neg ? t.slice(1) : t;
  return `${neg ? '-' : ''}${abs.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** "N empleado(s), neto $X" (_resumenEmpleadosNeto). */
export const resumenEmpleadosNeto = (n: number, neto: Decimal) =>
  `${n} empleado(s), neto $${miles(neto)}`;

/** La descripción del historial es varchar(255): se corta en 254 + '…'. */
export function descripcionHistorial(t: string | null): string | null {
  if (!t) return null;
  const c = [...t];
  return c.length > 255 ? `${c.slice(0, 254).join('')}…` : t;
}

/** Texto que el historial espeja en llx_user_historial (varchar 195). */
export const ETIQUETAS_ACCION: Record<string, string> = {
  crear: 'Creó',
  editar: 'Editó',
  eliminar: 'Eliminó',
  validar: 'Validó',
  pago: 'Registró pago de',
  pantalla: 'Cambió sin guardar',
  recargar: 'Recargó empleado en',
  excluir: 'Quitó empleado de',
  incluir: 'Agregó empleado a',
  plantilla_bajar: 'Descargó plantilla de',
  plantilla_subir: 'Subió plantilla a',
  separar: 'Separó por centro de costo',
  correo: 'Envió por correo el desprendible de',
  revertir: 'Revirtió la contabilización de',
};

export const corto = (t: string, n: number) => [...t].slice(0, n).join('');

export function textoLogAccion(
  accion: string,
  ref: string | null,
  idLiquidacion: number | null,
  descripcion: string | null,
): string {
  const etiqueta = ETIQUETAS_ACCION[accion] ?? accion.charAt(0).toUpperCase() + accion.slice(1);
  return corto(
    `${etiqueta} la liquidación de nómina ${ref || `#${idLiquidacion ?? ''}`}${descripcion ? ` - ${descripcion}` : ''}`.trim(),
    195,
  );
}

/** Acciones de pantalla que se pueden auditar sin guardar (registrarAuditoriaLiquidador). */
export const ACCIONES_AUDITORIA = [
  'pantalla',
  'recargar',
  'excluir',
  'incluir',
  'plantilla_subir',
] as const;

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
