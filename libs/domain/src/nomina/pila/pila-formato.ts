import { Decimal } from '@erp/shared';
import { CERO, dec } from '../prestaciones/redondeo.js';

/**
 * Formato del archivo plano de la PILA, planilla tipo E (Resolución 2388 de 2016): registro 01 de
 * 359 posiciones (encabezado) y registro 02 de 693 posiciones por línea de cotizante. Funciones
 * puras de PilaArchivo (custom/nomina/services/PilaArchivo.service.php): txt, num, tarifa, dv,
 * partirNombre, sinTildes, registroDetalle y el encabezado.
 */

/** Ancho de cada campo del registro tipo 2 (98 campos, 693 posiciones). */
export const ANCHOS_DETALLE = [
  2, 5, 2, 16, 2, 2, 1, 1, 2, 3, 20, 30, 20, 30, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 6,
  6, 6, 6, 6, 2, 2, 2, 2, 9, 1, 9, 9, 9, 9, 7, 9, 9, 9, 9, 9, 9, 9, 7, 9, 9, 15, 9, 15, 9, 9, 9, 9,
  7, 9, 7, 9, 7, 9, 7, 9, 7, 9, 2, 16, 1, 6, 1, 1, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10,
  10, 10, 10, 9, 3, 10, 7,
] as const;

/** Largo del registro 01 (encabezado). */
export const LARGO_ENCABEZADO = 359;
/** Largo del registro 02 (cotizante). */
export const LARGO_DETALLE = 693;

/**
 * tipo_documento del empleado (códigos DIAN) → tipo de documento PILA.
 *
 * Corrige Dolibarr: el permiso por protección temporal (48, PPT) no estaba y salía como cédula
 * (CC); la PILA lo reporta como PT.
 */
export const TIPO_DOC: Readonly<Record<number, string>> = {
  13: 'CC',
  22: 'CE',
  12: 'TI',
  11: 'RC',
  41: 'PA',
  47: 'PE',
  48: 'PT',
  21: 'CE',
  42: 'PA',
  91: 'RC',
};

const TILDES: Readonly<Record<string, string>> = {
  á: 'a',
  é: 'e',
  í: 'i',
  ó: 'o',
  ú: 'u',
  ü: 'u',
  ñ: 'n',
  Á: 'A',
  É: 'E',
  Í: 'I',
  Ó: 'O',
  Ú: 'U',
  Ü: 'U',
  Ñ: 'N',
};

/** Quita tildes y eñes (sinTildes). */
export const sinTildes = (s: string): string => s.replace(/[áéíóúüñÁÉÍÓÚÜÑ]/g, (c) => TILDES[c]);

/** Mayúsculas solo en ASCII, como strtoupper de PHP 8 (toUpperCase cambiaría "ß" por "SS"). */
const mayusculasAscii = (s: string): string => s.replace(/[a-z]/g, (c) => c.toUpperCase());

/** Texto alineado a la izquierda, en mayúsculas sin tildes, cortado o rellenado con espacios. */
export function txt(s: string, ancho: number): string {
  const limpio = mayusculasAscii(sinTildes(s)).replace(/[^A-Z0-9 .-]/g, '');
  return limpio.slice(0, ancho).padEnd(ancho, ' ');
}

/** Entero al peso (la mitad se aleja de cero), sin bajar de 0. */
function enteroNoNegativo(n: Decimal | number): bigint {
  const d = n instanceof Decimal ? n : dec(n);
  const r = d.redondear(0);
  return r.mayorQue(CERO) ? BigInt(r.toString()) : 0n;
}

/** Número entero con ceros a la izquierda (se queda con los últimos `ancho` dígitos). */
export function num(n: Decimal | number, ancho: number): string {
  return String(enteroNoNegativo(n)).slice(-ancho).padStart(ancho, '0');
}

/**
 * Tarifa como la escriben los operadores: "0.16000" (7) o "0.0052200" (9). Si es cero: ARL, CCF,
 * SENA e ICBF van solo con ceros; pensión, salud, ESAP y MEN, "0.00000".
 */
export function tarifa(
  t: Decimal | number,
  ancho: number,
  decimales: number,
  ceroSinPunto = false,
): string {
  const d = t instanceof Decimal ? t : dec(t);
  if (!d.mayorQue(CERO) && ceroSinPunto) return '0'.repeat(ancho);
  const r = d.redondear(decimales).toString();
  const [ent, frac = ''] = r.split('.');
  const conDecimales = decimales > 0 ? `${ent}.${frac.padEnd(decimales, '0')}` : ent;
  return conDecimales.padStart(ancho, '0');
}

/** Dígito de verificación del NIT (algoritmo DIAN); espacio sin NIT. */
export function dv(nit: string): string {
  if (nit === '') return ' ';
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const rev = [...nit].reverse();
  let suma = 0;
  for (let i = 0; i < rev.length && i < 15; i++) suma += (Number(rev[i]) || 0) * pesos[i];
  const r = suma % 11;
  return String(r > 1 ? 11 - r : r);
}

/** "QUINTERO ARBELAEZ" → ["QUINTERO", "ARBELAEZ"] (lo que sobra va en el segundo). */
export function partirNombre(s: string): [string, string] {
  const t = s.trim();
  if (t === '') return ['', ''];
  const m = /^(\S+)\s+([\s\S]*)$/.exec(t);
  return m ? [m[1], m[2]] : [t, ''];
}

/** NIT de la empresa sin el dígito de verificación (MAIN_INFO_SIREN "830075637-4" → "830075637"). */
export function nitSinDv(siren: string): string {
  let nit = siren.replace(/\D/g, '');
  if (nit.length > 9 && siren.includes('-')) nit = nit.slice(0, -1);
  return nit;
}

/** Rango de fechas de una novedad, o null. */
export type RangoFechas = readonly [string, string] | null;

/** Valores de una línea de cotizante (registro tipo 2). */
export interface LineaPila {
  tipoDoc: string;
  numDoc: string;
  tipoCotizante: string;
  subtipo: string;
  pensionado: boolean;
  depto: string;
  mpio: string;
  apellido1: string;
  apellido2: string;
  nombre1: string;
  nombre2: string;
  ING: boolean;
  RET: boolean;
  VST: boolean;
  SLN: boolean;
  IGE: boolean;
  LMA: boolean;
  /** 'X' vacaciones, 'L' licencia remunerada, '' ninguna. */
  VAC: string;
  /** Días de incapacidad laboral (IRL). */
  IRL: number;
  afp: string;
  eps: string;
  ccf: string;
  dias: number;
  salario: Decimal;
  tipoSalario: string;
  ibcPension: Decimal;
  ibcSalud: Decimal;
  ibcArl: Decimal;
  ibcCcf: Decimal;
  tarifaPension: Decimal;
  cotizacionPension: Decimal;
  fspSolidaridad: Decimal;
  fspSubsistencia: Decimal;
  tarifaSalud: Decimal;
  cotizacionSalud: Decimal;
  tarifaArl: Decimal;
  centroTrabajo: number;
  cotizacionArl: Decimal;
  tarifaCcf: Decimal;
  valorCcf: Decimal;
  tarifaSena: Decimal;
  valorSena: Decimal;
  tarifaIcbf: Decimal;
  valorIcbf: Decimal;
  ibcOtros: Decimal;
  exonerado: boolean;
  codigoArl: string;
  claseRiesgo: number;
  fechaIngreso: string;
  fechaRetiro: string;
  fechasSln: RangoFechas;
  fechasIge: RangoFechas;
  fechasLma: RangoFechas;
  fechasVac: RangoFechas;
  fechasIrl: RangoFechas;
  horas: number;
  actividad: string;
}

/** Registro tipo 2 (693 posiciones). */
export function registroDetalle(v: LineaPila, secuencia: number): string {
  const x = (b: boolean) => (b ? 'X' : ' ');
  const fecha = (f: string) => txt(f, 10);
  const par = (r: RangoFechas) => (r ? [fecha(r[0]), fecha(r[1])] : [fecha(''), fecha('')]);
  const [slnI, slnF] = par(v.fechasSln);
  const [igeI, igeF] = par(v.fechasIge);
  const [lmaI, lmaF] = par(v.fechasLma);
  const [vacI, vacF] = par(v.fechasVac);
  const [irlI, irlF] = par(v.fechasIrl);
  const campos = [
    '02',
    num(secuencia, 5),
    txt(v.tipoDoc, 2),
    txt(v.numDoc, 16),
    txt(v.tipoCotizante, 2),
    txt(v.subtipo, 2),
    ' ',
    ' ',
    txt(v.depto, 2),
    txt(v.mpio, 3),
    txt(v.apellido1, 20),
    txt(v.apellido2, 30),
    txt(v.nombre1, 20),
    txt(v.nombre2, 30),
    x(v.ING),
    x(v.RET),
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    x(v.VST),
    x(v.SLN),
    x(v.IGE),
    x(v.LMA),
    txt(v.VAC, 1),
    ' ',
    ' ',
    num(v.IRL, 2),
    txt(v.afp, 6),
    txt('', 6),
    txt(v.eps, 6),
    txt('', 6),
    txt(v.ccf, 6),
    num(v.pensionado ? 0 : v.dias, 2),
    num(v.dias, 2),
    num(v.dias, 2),
    num(v.dias, 2),
    num(v.salario, 9),
    txt(v.tipoSalario, 1),
    num(v.ibcPension, 9),
    num(v.ibcSalud, 9),
    num(v.ibcArl, 9),
    num(v.ibcCcf, 9),
    tarifa(v.tarifaPension, 7, 5),
    num(v.cotizacionPension, 9),
    num(0, 9),
    num(0, 9),
    num(v.cotizacionPension, 9),
    num(v.fspSolidaridad, 9),
    num(v.fspSubsistencia, 9),
    num(0, 9),
    tarifa(v.tarifaSalud, 7, 5),
    num(v.cotizacionSalud, 9),
    num(0, 9),
    txt('', 15),
    num(0, 9),
    txt('', 15),
    num(0, 9),
    tarifa(v.tarifaArl, 9, 7, true),
    num(v.centroTrabajo, 9),
    num(v.cotizacionArl, 9),
    tarifa(v.tarifaCcf, 7, 5, true),
    num(v.valorCcf, 9),
    tarifa(v.tarifaSena, 7, 5, true),
    num(v.valorSena, 9),
    tarifa(v.tarifaIcbf, 7, 5, true),
    num(v.valorIcbf, 9),
    tarifa(0, 7, 5),
    num(0, 9),
    tarifa(0, 7, 5),
    num(0, 9),
    txt('', 2),
    txt('', 16),
    txt(v.exonerado ? 'S' : 'N', 1),
    txt(v.codigoArl, 6),
    String(v.claseRiesgo),
    ' ',
    fecha(v.fechaIngreso),
    fecha(v.fechaRetiro),
    fecha(''),
    slnI,
    slnF,
    igeI,
    igeF,
    lmaI,
    lmaF,
    vacI,
    vacF,
    fecha(''),
    fecha(''),
    irlI,
    irlF,
    num(v.ibcOtros, 9),
    num(v.horas, 3),
    fecha(''),
    txt(v.actividad, 7),
  ];
  return campos.join('');
}

/** Datos del encabezado (registro tipo 1). */
export interface EncabezadoPila {
  razonSocial: string;
  nit: string;
  codigoArl: string;
  anio: number;
  mes: number;
  periodoSalud: string;
  cotizantes: number;
  totalIbcCcf: Decimal;
  tipoAportante: string;
}

/** Registro tipo 1 (359 posiciones). */
export function registroEncabezado(e: EncabezadoPila): string {
  const periodo = `${String(e.anio).padStart(4, '0')}-${String(e.mes).padStart(2, '0')}`;
  return [
    '01',
    '1',
    '0001',
    txt(e.razonSocial, 200),
    'NI',
    txt(e.nit, 16),
    dv(e.nit),
    'E',
    ' '.repeat(10),
    ' '.repeat(10),
    'U',
    ' '.repeat(10),
    ' '.repeat(40),
    txt(e.codigoArl, 6),
    periodo,
    e.periodoSalud,
    ' '.repeat(10),
    ' '.repeat(10),
    num(e.cotizantes, 5),
    num(e.totalIbcCcf, 12),
    txt(e.tipoAportante, 2),
    '00',
  ].join('');
}

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

/** "Febrero_2026_JOSEMARIASAS_Pila.txt". */
export function nombreArchivo(anio: number, mes: number, razonSocial: string): string {
  const empresa = mayusculasAscii(sinTildes(razonSocial)).replace(/[^A-Z0-9]/g, '');
  return `${MESES[mes - 1]}_${anio}_${empresa || 'EMPRESA'}_Pila.txt`;
}
