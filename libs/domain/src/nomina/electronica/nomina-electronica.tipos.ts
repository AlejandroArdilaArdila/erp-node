/**
 * Documento soporte de pago de nómina electrónica (NominaIndividual de la DIAN), sin firmar.
 * Reemplaza Liquidador::getPreXml de custom/nomina. La firma, la numeración definitiva y el
 * envío dependen de cómo transmita la empresa y no están aquí.
 *
 * Corrige Dolibarr:
 * - Arma cada concepto con lo que se pagó en las nóminas validadas (las columnas guardadas), para
 *   que la suma de los conceptos dé el total, como exige la DIAN. El PHP ponía en <Basico> el
 *   devengado total (con el auxilio, que volvía a salir en <Transporte>), recalculaba
 *   incapacidades y licencias con salario/30 y dejaba por fuera del total el bono ocasional y los
 *   intereses de cesantías que sí listaba.
 * - Las horas extras y recargos salen de los valores pagados de cada tipo; el PHP repetía cada
 *   fila de llx_horas_extras en los cuatro tipos (diurna, nocturna, festiva y festiva nocturna).
 * - El período va de la primera a la última nómina del mes y lleva todas las fechas de pago; el
 *   PHP agrupaba por empleado y tomaba las fechas de una sola quincena.
 * - Una nómina cuenta en el mes en que termina su período; el PHP la contaba también en el mes en
 *   que empezaba (una semanal del 28 al 3 salía en los dos meses).
 * - Deducciones: suma también la deducción ocasional, la retención de ICA, las sanciones y los
 *   anticipos descontados, que el PHP listaba sin sumarlos al total.
 * - Los contratos de prestación de servicios (106) y por honorarios (109) no llevan documento de
 *   nómina; el de aprendizaje (107) es el tipo 4 de la DIAN (el PHP lo enviaba como 5, prácticas)
 *   y el de tiempo parcial (110) quedaba sin tipo.
 * - El CUNE usa el PIN del software y el ambiente; el PHP los dejaba vacíos en la vista previa y
 *   ponía un SoftwareID fijo que no era el de la empresa.
 * - Escapa los textos del XML (una dirección con & o ' lo rompía).
 */
import { type Decimal } from '@erp/shared';

/** Tipos del documento de nómina electrónica (NominaIndividual) y de lo que se lee para armarlo. */

export type ClaveHora = 'HED' | 'HEN' | 'HRN' | 'HEDDF' | 'HRDDF' | 'HENDF' | 'HRNDF';

/** Una nómina validada del empleado en el mes, con sus columnas guardadas. */
export interface NominaNe {
  id: number;
  periodoInicio: string;
  periodoFin: string;
  fechaLiquidacion: string;
  diasTrabajados: number;
  diasDescansoVacaciones: number;
  /** Salario básico con el que se liquidó. */
  basico: Decimal;
  totalDevengado: Decimal;
  totalDeducido: Decimal;
  totalNeto: Decimal;
  /** Salario del período: incluye las incapacidades. */
  salarioDevengado: Decimal;
  auxilioTransporte: Decimal;
  bono: Decimal;
  bonoOcasional: Decimal;
  comision: Decimal;
  horas: Record<ClaveHora, { cantidad: Decimal; pago: Decimal }>;
  incapacidadComun: Decimal;
  incapacidadLaboral: Decimal;
  vacaciones: Decimal;
  /** Parte de las vacaciones que se compensó en dinero. */
  vacacionesCompensadas: Decimal;
  diasVacaciones: number;
  licencias: Decimal;
  prima: Decimal;
  diasPrima: number;
  interesesCesantias: Decimal;
  anticipos: Decimal;
  auxiliosS: Decimal;
  auxiliosNs: Decimal;
  dotacion: Decimal;
  apoyoSostenimiento: Decimal;
  teletrabajo: Decimal;
  bonifRetiro: Decimal;
  indemnizacion: Decimal;
  reintegro: Decimal;
  viaticos: Decimal;
  viaticosNs: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  retencionIca: Decimal;
  otrasDeducciones: Decimal;
  deduccionOcasional: Decimal;
  sancionPublica: Decimal;
  sancionPrivada: Decimal;
  anticiposDescontados: Decimal;
  libranzas: ReadonlyArray<{ descripcion: string; valor: Decimal }>;
}

export interface EmpleadoNe {
  id: number;
  nombres: string;
  apellidos: string;
  cedula: string;
  tipoDocumento: string;
  idContrato: number;
  fechaIngreso: string;
  fechaRetiro: string;
  departamento: string;
  ciudad: string;
  pais: string;
}

/** Incapacidad o licencia del empleado, con el último día incluido. */
export interface NovedadNe {
  idUsuario: number;
  clase: 'incapacidad' | 'licencia';
  desde: string;
  hasta: string;
  /** Incapacidad: 1 común, 2 profesional, 3 laboral. Licencia: id de c_licencias. */
  tipo: number;
}

export interface EmisorNe {
  razonSocial: string;
  nit: string;
  dv: string;
  departamento: string;
  municipio: string;
  direccion: string;
  softwareId: string;
  pin: string;
  ambiente: 1 | 2;
  /** 4 mensual, 5 quincenal, 1 semanal (tabla de la DIAN). */
  periodoNomina: string;
  metodoPago: string;
  tasaSalud: Decimal;
  tasaPension: Decimal;
  smmlv: Decimal | null;
}

export interface Concepto {
  grupo: 'devengado' | 'deduccion';
  /** Elemento del XML. */
  elemento: string;
  nombre: string;
  cantidad: string;
  valor: Decimal;
  atributos: ReadonlyArray<readonly [string, string]>;
  /** Grupo contenedor del XML (HEDs, Vacaciones, Libranzas...), si lo tiene. */
  contenedor?: string;
  /** Valor que va como texto del elemento (Dotacion, RetencionFuente...). */
  comoTexto?: boolean;
}

export interface DocumentoNe {
  idUsuario: number;
  nombre: string;
  cedula: string;
  consecutivo: number;
  periodoInicio: string;
  periodoFin: string;
  fechaIngreso: string;
  fechaRetiro: string;
  tiempoLaborado: number;
  fechasPago: string[];
  diasTrabajados: number;
  sueldo: Decimal;
  conceptos: Concepto[];
  devengados: Decimal;
  deducciones: Decimal;
  comprobante: Decimal;
  avisos: string[];
  /** Sin avisos que impidan enviarlo. */
  listo: boolean;
  empleado: EmpleadoNe;
}

/** Anticipo de vacaciones pagado con egreso en el mes (llx_nomina_vacaciones_pagos). */
export interface VacacionesEgresoNe {
  fecha: string;
  desde: string;
  hasta: string;
  dias: number;
  valor: Decimal;
  /** Vacaciones trabajadas (compensadas en dinero). */
  compensada: boolean;
  /** Domingos y festivos de la vacación pagados en el anticipo: son salario. */
  descanso: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  neto: Decimal;
}

/** Liquidación de contrato pagada en el mes, con los valores guardados al pagarla. */
export interface LiquidacionNe {
  id: number;
  fecha: string;
  fechaRetiro: string;
  diasSueldo: number;
  sueldo: Decimal;
  auxilio: Decimal;
  horasExtras: Decimal;
  incapacidades: Decimal;
  licencias: Decimal;
  prima: Decimal;
  diasPrima: number;
  cesantias: Decimal;
  intereses: Decimal;
  vacaciones: Decimal;
  diasVacaciones: number;
  indemnizacion: Decimal;
  bono: Decimal;
  salud: Decimal;
  pension: Decimal;
  prestamos: Decimal;
}

/** Lo pagado al empleado por egreso en el mes, fuera de la nómina. */
export interface PagosEgresoNe {
  vacaciones: readonly VacacionesEgresoNe[];
  primaAnticipos: ReadonlyArray<{
    fecha: string;
    dias: number;
    valor: Decimal;
    retencion: Decimal;
    neto: Decimal;
  }>;
  /** Prima del semestre pagada con egreso: lo que pagó (sin lo ya anticipado). */
  primas: ReadonlyArray<{ fecha: string; dias: number; valor: Decimal }>;
  cesantias: ReadonlyArray<{ fecha: string; valor: Decimal; intereses: Decimal }>;
  liquidacion: LiquidacionNe | null;
}

export interface EntradaDocumento {
  anio: number;
  mes: number;
  empleado: EmpleadoNe;
  /** Salario de la ficha: el sueldo de quien no tuvo nómina en el mes. */
  salario?: Decimal;
  nominas: readonly NominaNe[];
  pagos?: PagosEgresoNe;
  novedades: readonly NovedadNe[];
  emisor: EmisorNe;
}

export interface Generacion {
  /** AAAA-MM-DD */
  fecha: string;
  /** HH:MM:SS-05:00 */
  hora: string;
}
