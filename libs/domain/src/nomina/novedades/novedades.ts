import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { diasEntre, fechaMayor, fechaMenor, masDias } from '../comun/fechas.js';
import { diasHabiles } from '../comun/jornada-laboral.js';
import type { ColumnaNovedad } from '../turnos/turnos.repositorio.js';

/**
 * Reglas de las novedades de nómina (incapacidades, licencias e inasistencias), sin base de datos:
 * fechas de regreso, días que caen en un período de nómina y el ajuste que hacen sobre las
 * liquidaciones en borrador. Reemplaza los cálculos de custom/nomina/class/api_inasistencias.class.php
 * y de empleados.class.php (getAbsensesbetweenDates, getLicenses).
 *
 * Todas las fechas son textos AAAA-MM-DD; los días se cuentan en UTC para no depender del huso.
 */

/** Tipo de novedad tal como lo manda la pantalla (el PHP usa "incapacitar" para incapacidad). */
export type TipoNovedad = 'incapacitar' | 'licencia' | 'inasistencia';
export const TIPOS_NOVEDAD: readonly TipoNovedad[] = ['incapacitar', 'licencia', 'inasistencia'];

/** Tabla y columnas de cada tipo (el _getConfigTipoNovedad del PHP). */
export const CONFIG_NOVEDAD: Record<
  TipoNovedad,
  {
    tabla: 'incapacidades' | 'licencias' | 'inasistencias';
    inicio: string;
    fin: string;
    dias: string;
    soporte: string;
    columnaTurno: ColumnaNovedad;
    codigoTurno: string;
    nombre: string;
    /** Carpeta donde los borrados viejos (license-delete, absense-delete) buscaban los soportes. */
    carpetaVieja: string;
  }
> = {
  incapacitar: {
    tabla: 'incapacidades',
    inicio: 'fechaInicio',
    fin: 'fechaFin',
    dias: 'dias',
    soporte: 'soporte',
    columnaTurno: 'fk_incapacidad',
    codigoTurno: 'I',
    nombre: 'Incapacidad',
    carpetaVieja: 'inability',
  },
  licencia: {
    tabla: 'licencias',
    inicio: 'fecha_ida',
    fin: 'fecha_vuelta',
    dias: 'dias_tomados',
    soporte: 'soporte',
    columnaTurno: 'fk_licencia',
    codigoTurno: 'L',
    nombre: 'Licencia',
    carpetaVieja: 'licence',
  },
  inasistencia: {
    tabla: 'inasistencias',
    inicio: 'fecha_inicio',
    fin: 'fecha_fin',
    dias: 'dias',
    soporte: 'soportes',
    columnaTurno: 'fk_inasistencia',
    codigoTurno: 'X',
    nombre: 'Inasistencia',
    carpetaVieja: 'absense',
  },
};

/** Tipo de licencia "no remunerada" (rowid de llx_c_licencias que usa el liquidador). */
export const LICENCIA_NO_REMUNERADA = 100;

/** Siguiente día laborable después de una fecha (getNextBusinessDay, tope de 400 días). */
export function siguienteLaborable(f: string, esLaborable: (f: string) => boolean): string {
  let d = f;
  let tope = 0;
  do {
    d = masDias(d, 1);
  } while (!esLaborable(d) && ++tope < 400);
  return d;
}

/**
 * Fecha de regreso de una novedad de `dias` días (calculateReturnDate): con `excluir` se cuentan
 * solo los días laborables del empleado, si no, días calendario; el regreso es el siguiente día
 * laborable después del último día de ausencia.
 */
export function fechaRegreso(
  inicio: string,
  dias: number,
  excluir: boolean,
  esLaborable: (f: string) => boolean,
): string {
  if (dias <= 0) return inicio;
  let ultimo = inicio;
  if (excluir) {
    let contados = 0;
    let tope = 0;
    while (contados < dias && tope++ < 2000) {
      if (esLaborable(ultimo)) contados++;
      if (contados < dias) ultimo = masDias(ultimo, 1);
    }
  } else {
    ultimo = masDias(inicio, dias - 1);
  }
  return siguienteLaborable(ultimo, esLaborable);
}

/** round() de PHP para un cociente de enteros positivos a/b (la mitad hacia arriba). */
const redondearCociente = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

/** Período de una liquidación de nómina. */
export interface Periodo {
  inicio: string;
  fin: string;
}

/**
 * Días de la novedad que descuenta una liquidación de nómina (la parte de cálculo de
 * _ajustarNominaPorNovedad). `regreso` es el día de regreso (no cuenta).
 *  - licencia: días hábiles (por defecto) del cruce, sin pasar de los días registrados;
 *  - inasistencia: igual si es remunerada, si no días calendario del cruce;
 *  - incapacidad: los días registrados en proporción a los días calendario del cruce.
 */
export function diasNovedadEnPeriodo(
  tipo: TipoNovedad,
  periodo: Periodo,
  inicio: string,
  regreso: string,
  dias: number,
  remunerada: boolean,
  festivos: Festivos,
): number {
  const ultimo = masDias(regreso, -1);
  if (tipo === 'incapacitar') {
    const desde = fechaMayor(inicio, periodo.inicio);
    const hasta = fechaMenor(ultimo, periodo.fin);
    if (desde > hasta) return 0;
    const total = diasEntre(inicio, ultimo) + 1;
    const cruce = diasEntre(desde, hasta) + 1;
    return redondearCociente(dias * cruce, total);
  }
  if (ultimo < inicio) return 0;
  const desde = fechaMayor(inicio, periodo.inicio);
  const hasta = fechaMenor(ultimo, periodo.fin);
  if (desde > hasta) return 0;
  const excluir = tipo === 'licencia' || remunerada;
  if (excluir) return Math.min(dias, diasHabiles(desde, hasta, festivos));
  return diasEntre(desde, hasta) + 1;
}

/** Liquidación en borrador que toca la novedad. */
export interface LiquidacionAjustable {
  id: number;
  periodo: Periodo;
  diasTrabajados: number;
  /** DECIMAL como texto. */
  auxilioTransporte: string;
  basico: string;
}

export interface AjusteLiquidacion {
  id: number;
  diasTrabajados: number;
  /** null: el auxilio no cambia (salario de más de 2 SMMLV). */
  auxilioTransporte: string | null;
}

/**
 * Descuenta (signo −1) o devuelve (+1) los días y el auxilio de transporte proporcional que la
 * novedad quita a cada liquidación (_ajustarNominaPorNovedad). El auxilio solo se toca si el
 * básico es de hasta 2 SMMLV, y nunca queda negativo.
 */
export function ajustesLiquidaciones(
  liquidaciones: LiquidacionAjustable[],
  novedad: {
    tipo: TipoNovedad;
    inicio: string;
    regreso: string;
    dias: number;
    remunerada: boolean;
  },
  signo: 1 | -1,
  valores: { smmlv: string; auxilioTransporte: string },
  festivos: Festivos,
): AjusteLiquidacion[] {
  const tope = Decimal.desdeTexto(valores.smmlv).multiplicar(Decimal.desdeTexto('2'));
  const auxBase = Decimal.desdeTexto(valores.auxilioTransporte);
  const salida: AjusteLiquidacion[] = [];
  for (const l of liquidaciones) {
    const dias = diasNovedadEnPeriodo(
      novedad.tipo,
      l.periodo,
      novedad.inicio,
      novedad.regreso,
      novedad.dias,
      novedad.remunerada,
      festivos,
    );
    if (dias <= 0) continue;
    let auxilio: string | null = null;
    if (!Decimal.desdeTexto(l.basico).mayorQue(tope)) {
      const cambio = auxBase
        .multiplicar(Decimal.desdeTexto(String(signo * dias)))
        .dividir(Decimal.desdeTexto('30'));
      const nuevo = Decimal.desdeTexto(l.auxilioTransporte).sumar(cambio);
      auxilio = (nuevo.mayorQue(Decimal.CERO) ? nuevo : Decimal.CERO).redondear(2).toString();
    }
    salida.push({
      id: l.id,
      diasTrabajados: l.diasTrabajados + signo * dias,
      auxilioTransporte: auxilio,
    });
  }
  return salida;
}

/** true si [inicio, fin] toca alguno de los períodos (solo la parte de fecha). */
export function seSolapa(periodos: Periodo[], inicio: string, fin: string): boolean {
  const i = inicio.slice(0, 10);
  const f = fin.slice(0, 10);
  return periodos.some((p) => p.inicio.slice(0, 10) <= f && p.fin.slice(0, 10) >= i);
}

/** Vacaciones (no trabajadas) del empleado; `fin` es el último día de disfrute. */
export interface VacacionRango {
  id: number;
  inicio: string;
  fin: string;
}

/**
 * Una licencia dentro de unas vacaciones las suspende: los días laborables de vacaciones que cubre
 * se corren al final (_correrVacacionesPorLicencia). Devuelve la nueva fecha de fin y cuántos días
 * se corrieron, o null si la licencia no cubre días laborables de esas vacaciones.
 */
export function correrVacaciones(
  vacacion: VacacionRango,
  licInicio: string,
  licRegreso: string,
  esLaborable: (f: string) => boolean,
): { fin: string; dias: number } | null {
  const licFin = masDias(licRegreso, -1);
  const hasta = fechaMenor(vacacion.fin, licFin);
  let k = 0;
  for (let d = fechaMayor(vacacion.inicio, licInicio); d <= hasta; d = masDias(d, 1)) {
    if (esLaborable(d)) k++;
  }
  if (k === 0) return null;
  let fin = fechaMayor(vacacion.fin, licFin);
  for (let c = 0, tope = 0; c < k && tope++ < 2000;) {
    fin = masDias(fin, 1);
    if (esLaborable(fin)) c++;
  }
  return { fin, dias: k };
}

/** 'VAC-00012' */
export const refVacacion = (id: number) => `VAC-${String(id).padStart(5, '0')}`;

/** DD/MM/AAAA */
export const fechaCorta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;

// ── Días de novedad en un período de nómina (lo que lee el liquidador) ───────────────────────────

export interface InasistenciaPeriodo {
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  remunerada: boolean;
  suspendida: boolean;
}

export interface IncapacidadPeriodo {
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  origen: number;
  pagoCompleto: boolean;
}

/** Días de ausencia de un empleado en el período (getAbsensesbetweenDates); días como texto. */
export interface AusenciasEmpleado {
  dias: string;
  diasInasistencia: string;
  diasIncapacidad: string;
  diasInasistenciaRem: string;
  diasIncapacidad100?: string;
  /** Días 1-2 de la incapacidad común a cargo de la empresa en este período (prórrogas: 0). */
  diasIncapacidadEmpresa?: string;
  origenIncapacidad?: number;
  user: number;
}

/**
 * Inasistencias e incapacidades que caen en el período, por empleado (getAbsensesbetweenDates):
 *  - inasistencia remunerada: todos sus días si cae completa en el período, si no los hábiles del
 *    cruce (sin pasar de los registrados) → diasInasistenciaRem;
 *  - inasistencia no remunerada: días calendario del cruce → dias y diasInasistencia;
 *  - incapacidad: los días registrados en proporción al cruce, con 2 decimales → dias y
 *    diasIncapacidad; si es común, diasIncapacidadEmpresa = los días 1-2 solo cuando la incapacidad
 *    EMPIEZA en el período (una prórroga que viene del anterior es toda de la EPS), y
 *    diasIncapacidad100 = el resto si la empresa la paga al 100 %.
 */
export function ausenciasEnPeriodo(
  periodo: Periodo,
  inasistencias: InasistenciaPeriodo[],
  incapacidades: IncapacidadPeriodo[],
  festivos: Festivos,
): Record<number, AusenciasEmpleado> {
  const acc = new Map<
    number,
    {
      dias: Decimal;
      ina: Decimal;
      inc: Decimal;
      rem: Decimal;
      inc100: Decimal | null;
      incEmpresa: Decimal | null;
      origen: number | null;
    }
  >();
  const de = (id: number, conIncapacidad: { origen: number } | null) => {
    let a = acc.get(id);
    if (!a) {
      a = {
        dias: Decimal.CERO,
        ina: Decimal.CERO,
        inc: Decimal.CERO,
        rem: Decimal.CERO,
        inc100: conIncapacidad ? Decimal.CERO : null,
        incEmpresa: null,
        origen: conIncapacidad ? conIncapacidad.origen : null,
      };
      acc.set(id, a);
    }
    return a;
  };
  const n = (x: number) => Decimal.desdeTexto(String(x));

  for (const i of inasistencias) {
    const a = de(i.idUsuario, null);
    const ultimo = masDias(i.regreso, -1);
    const desde = fechaMayor(i.inicio, periodo.inicio);
    const hasta = fechaMenor(ultimo, periodo.fin);
    if (desde > hasta) continue;
    if (i.remunerada) {
      const completa = i.inicio >= periodo.inicio && ultimo <= periodo.fin;
      const dias = completa ? i.dias : Math.min(i.dias, diasHabiles(desde, hasta, festivos));
      a.rem = a.rem.sumar(n(dias));
    } else {
      const dias = n(diasEntre(desde, hasta) + 1);
      a.dias = a.dias.sumar(dias);
      a.ina = a.ina.sumar(dias);
    }
  }

  for (const i of incapacidades) {
    const a = de(i.idUsuario, { origen: i.origen });
    const ultimo = masDias(i.regreso, -1);
    const desde = fechaMayor(i.inicio, periodo.inicio);
    const hasta = fechaMenor(ultimo, periodo.fin);
    if (desde > hasta) continue;
    const completo = Math.max(Math.abs(diasEntre(i.inicio, ultimo)) + 1, 1);
    const cruce = diasEntre(desde, hasta) + 1;
    const dias = n(cruce).multiplicar(n(i.dias)).dividir(n(completo)).redondear(2);
    a.dias = a.dias.sumar(dias);
    a.inc = a.inc.sumar(dias);
    a.origen = i.origen;
    // Días 1-2 de la empresa solo en el período donde EMPIEZA la incapacidad común.
    const dosDias = Decimal.desdeTexto('2');
    const empresa =
      i.origen === 1 && i.inicio >= periodo.inicio
        ? dias.mayorQue(dosDias)
          ? dosDias
          : dias
        : Decimal.CERO;
    a.incEmpresa = (a.incEmpresa ?? Decimal.CERO).sumar(empresa);
    if (i.origen === 1 && i.pagoCompleto) {
      const resto = dias.restar(empresa);
      a.inc100 = (a.inc100 ?? Decimal.CERO).sumar(
        resto.mayorQue(Decimal.CERO) ? resto : Decimal.CERO,
      );
    }
  }

  const salida: Record<number, AusenciasEmpleado> = {};
  for (const [id, a] of acc) {
    salida[id] = {
      dias: a.dias.toString(),
      diasInasistencia: a.ina.toString(),
      diasIncapacidad: a.inc.toString(),
      diasInasistenciaRem: a.rem.toString(),
      ...(a.inc100 !== null ? { diasIncapacidad100: a.inc100.toString() } : {}),
      ...(a.incEmpresa !== null ? { diasIncapacidadEmpresa: a.incEmpresa.toString() } : {}),
      ...(a.origen !== null ? { origenIncapacidad: a.origen } : {}),
      user: id,
    };
  }
  return salida;
}

export interface LicenciaPeriodo {
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  tipo: number;
}

/** Licencias de un empleado en el período (getLicenses). */
export interface LicenciasEmpleado {
  dias: number;
  dias_remunerados: number;
  user: number;
  /** Tipo de la primera licencia del período. */
  tipo: number;
  detalles: Array<{ dias: number; tipo: number; fecha_inicio: string; fecha_fin: string }>;
  /** Fechas de la última licencia (la estructura que lee liquidador.class.php). */
  fechas: { fecha_inicio: string; fecha_fin: string; tipo: number };
}

/**
 * Días de licencia en el período (getLicenses): todos los registrados si la licencia cae completa
 * en el período, si no los días calendario del cruce sin pasar de los registrados. Las que no son
 * la no remunerada (tipo 100) suman además a dias_remunerados.
 */
export function licenciasEnPeriodo(
  periodo: Periodo,
  licencias: LicenciaPeriodo[],
): Record<number, LicenciasEmpleado> {
  const salida: Record<number, LicenciasEmpleado> = {};
  for (const l of licencias) {
    const ultimo = masDias(l.regreso, -1);
    const desde = fechaMayor(l.inicio, periodo.inicio);
    const hasta = fechaMenor(ultimo, periodo.fin);
    if (desde > hasta) continue;
    const completa = l.inicio >= periodo.inicio && ultimo <= periodo.fin;
    const dias = completa ? l.dias : Math.min(l.dias, diasEntre(desde, hasta) + 1);
    const e = (salida[l.idUsuario] ??= {
      dias: 0,
      dias_remunerados: 0,
      user: l.idUsuario,
      tipo: l.tipo,
      detalles: [],
      fechas: { fecha_inicio: '', fecha_fin: '', tipo: l.tipo },
    });
    e.dias += dias;
    if (l.tipo !== LICENCIA_NO_REMUNERADA) e.dias_remunerados += dias;
    const fechas = { fecha_inicio: `${desde} 00:00:00`, fecha_fin: `${hasta} 00:00:00` };
    e.detalles.push({ dias, tipo: l.tipo, ...fechas });
    e.fechas = { ...fechas, tipo: l.tipo };
  }
  return salida;
}
