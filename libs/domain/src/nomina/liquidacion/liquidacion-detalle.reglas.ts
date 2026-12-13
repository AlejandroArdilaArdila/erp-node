import { Decimal } from '@erp/shared';
import { BadRequestException } from '@nestjs/common';
import {
  str,
  esNumericoPhp,
  enteroPhp,
  type Obj,
  flotante,
  numero,
  aPesos,
  vacioPhp,
} from './liquidacion.js';

/**
 * Reglas puras del detalle de cada empleado al guardar la nómina (setNewPayroll): retenciones,
 * libranzas, devengos, deducciones, conceptos, horas por día y extra, pagos de vacaciones.
 */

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

export const dosDigitos = (n: number) => String(n).padStart(2, '0');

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
