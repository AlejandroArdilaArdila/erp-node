import { type Decimal } from '@erp/shared';
import type {
  AportesLiquidacionContrato,
  ConceptoProvisionMes,
  ProvisionFila,
} from '../prestaciones/provisiones.js';

/** Tipos compartidos de provisiones y pago a entidades. */

/** Fila de llx_nomina_liquidador del mes con lo que necesita el cálculo y la explicación. */
export interface FilaNominaMes {
  /** rowid de llx_nomina_liquidador. */
  idFila?: number;
  idUsuario: number;
  nombre: string;
  idLiquidacion: number;
  totalDevengado: Decimal;
  auxilioTransporte: Decimal;
  primaPagada: Decimal;
  /** La prima del semestre ya se pagó con egreso hasta el fin de esta nómina (`primaPagadaConEgreso`). */
  primaPagadaConEgreso?: boolean;
  vacacionesPagadas: Decimal;
  /** Vacaciones compensadas en dinero incluidas en `vacacionesPagadas` (vacacionesCompensadasFila). */
  vacacionesCompensadas: Decimal;
  /** intereses_cesantias tal como está en la fila. */
  interesesPagados: Decimal;
  incapacidades: Decimal;
  arl: Decimal;
  pensionado: boolean;
  salarioMensual: Decimal;
  /** Aportes a cargo del empleado (solo se muestran). */
  saludEmpleado: Decimal;
  pensionEmpleado: Decimal;
  fondoSolidaridad: Decimal;
  /** Clase de riesgo ARL y su tarifa en porcentaje (0.522 = 0,522 %). */
  riesgoDescripcion: string | null;
  riesgoValor: Decimal;
}

/** Liquidación (llx_liquidaciones_totales) del mes. */
export interface LiquidacionMes {
  id: number;
  ref: string;
  status: number;
}

/** Liquidación de contrato pagada en el mes (llx_nomina_liquidacion_contrato). */
export interface LiquidacionContratoFila extends AportesLiquidacionContrato {
  idUsuario: number;
  nombre: string;
  fechaRetiro: string;
  idNotaContable: number | null;
  /** caja guardada al pagar la nota. */
  cajaNota: Decimal;
  pagado: Record<'prima' | 'cesantias' | 'intereses' | 'vacaciones', Decimal>;
  provisionado: Record<'prima' | 'cesantias' | 'intereses' | 'vacaciones', Decimal>;
}

/** Explicación de un valor (concepto → {valor, base, base_label, tasa, formula, motivo…}). */
export interface Explicacion {
  valor: Decimal;
  base: Decimal | null;
  base_label: string | null;
  tasa: Decimal | null;
  formula: string;
  motivo_codigo: string | null;
  motivo_texto: string | null;
  clase?: string;
  sin_exoneracion?: Decimal;
}

/** Empleado de lo esperado: valores por concepto y la explicación opcional. */
export interface EmpleadoEsperado {
  fk_user: number;
  nombre: string;
  fk_liquidacion: number;
  liquidacion: string;
  base_prestaciones: Decimal;
  base_aportes: Decimal;
  valores: Record<ConceptoProvisionMes, Decimal>;
  provision: ProvisionFila;
  explicacion?: Record<string, Explicacion>;
}

export type Totales = Record<ConceptoProvisionMes, Decimal>;

/** Resultado de lo esperado en el mes (calcularEsperado). */
export interface EsperadoMes {
  /** Suma sin redondear (para comparar y mostrar). */
  totales: Totales;
  /** Lo que se guarda en la fila APR: `provisionMes` (al peso). */
  guardar: Totales;
  porLiquidacion: Map<number, Totales>;
  empleados: EmpleadoEsperado[];
  liquidaciones: LiquidacionMes[];
  liquidacionesContrato: LiquidacionContratoFila[];
  aportesLiquidaciones: {
    pension: Decimal;
    caja_compensacion: Decimal;
    riesgos_laborales: Decimal;
  };
  avisos: string[];
}

/** Resultado del recálculo de un mes (recalcularMes). */
export interface ResultadoRecalculo {
  status: boolean;
  msg: string;
  antes?: Record<string, string | null> | null;
  despues?: Record<string, number> | null;
}

/** Respuesta de pagar, cerrar y anular: status 1 = bien, 2 = falta el concepto, 0 = error (como el PHP). */
export interface ResultadoPagoEntidad {
  status: 0 | 1 | 2;
  msg: string;
  idEgreso?: number;
  idNota?: number;
  ref?: string;
  valor?: string;
  [extra: string]: unknown;
}

export type MesPendiente = {
  anio: number;
  mes: number;
  clave: string;
  label: string;
  pendiente: string;
};
