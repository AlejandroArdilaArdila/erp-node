import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE, pagina, type PaginaNomina } from '../comun/api-comun';

// Provisiones del empleador (llx_provisiones_empleador, filas APR-AAAA-MM)
export interface ProvisionMes {
  lpe_rowid: number;
  lpe_ref: string | null;
  lpe_fecha: string | null;
  lpe_cesantias: string | null;
  lpe_interes_cesantias: string | null;
  lpe_prima_servicios: string | null;
  lpe_provision_vacaciones: string | null;
  lpe_pension: string | null;
  lpe_caja_compensacion: string | null;
  lpe_riesgos_laborales: string | null;
  lpe_salud: string | null;
  lpe_sena: string | null;
  lpe_icbf: string | null;
  lpe_total: string | null;
  lpe_total_neto: string | null;
  lpe_tms: string | null;
  /** Estado de las nóminas del mes: 2 todas validadas, 1 alguna sin validar. */
  nomina_estado: number;
  refs_borrador: string[];
  pago_entidades: { causado: string; pagado: string; pendiente: string; pendientes: number };
}

export const ORDENABLES_PROVISIONES = [
  'lpe_ref',
  'lpe_fecha',
  'lpe_cesantias',
  'lpe_interes_cesantias',
  'lpe_prima_servicios',
  'lpe_provision_vacaciones',
  'lpe_pension',
  'lpe_caja_compensacion',
  'lpe_riesgos_laborales',
  'lpe_salud',
  'lpe_sena',
  'lpe_icbf',
  'lpe_total',
  'lpe_total_neto',
  'lpe_tms',
];

export interface EstadisticasProvisiones {
  year: number;
  meses: number;
  prestaciones: string;
  aportes: string;
  devengado: string;
  ultimo: string;
}

/** Un valor con su explicación (fórmula con los números reales, nota y motivo). */
export interface ExplicacionProvision {
  valor: string | number;
  formula: string;
  nota?: string | null;
  motivo_codigo: string | null;
  motivo_texto: string | null;
}

export interface DetalleProvisionMes {
  year: number;
  month: number;
  liquidaciones: Array<{ id: number; ref: string; status: number }>;
  seleccion: number | null;
  conceptos: Record<string, ExplicacionProvision>;
  encabezados: Record<string, string>;
  difiere_guardado: boolean;
  empleados: Array<{
    fk_user: number;
    nombre: string;
    liquidacion: string;
    base_prestaciones: string | number;
    base_aportes: string | number;
    conceptos: Record<string, ExplicacionProvision>;
  }>;
  liquidaciones_contrato: Array<Record<string, unknown>>;
  avisos: string[];
}

export interface AuditoriaProvisionMes {
  year: number;
  month: number;
  ref: string;
  fk_provision: number | null;
  liquidaciones: Array<{ id: number; ref: string; status: number }>;
  conceptos: Array<{
    concepto: string;
    label: string;
    guardado: string | number;
    esperado: string | number;
    contabilizado: string | number;
    dif_guardado: string | number;
    dif_contable: string | number;
  }>;
  alerta_guardado: boolean;
  alerta_contable: boolean;
}

export interface EntidadPorPagar {
  fk_soc: number;
  nombre: string;
  nit: string | null;
  tipo: string;
  tipo_label: string;
  causado: string | number;
  pagado: string | number;
  pendiente: string | number;
  meses_pendientes?: number;
}

/** Margen del ajuste al peso y cuentas sugeridas de cada concepto de ajuste (configAjustes). */
export interface ConfigAjustesEntidades {
  margen: string;
  /** 1 si la tabla de pagos ya tiene las columnas de ajustes (concepto, nota). */
  ajustes: number;
  cuentas: Record<string, { label: string; cuenta: string; nombre: string | null; texto: string; ok: number }>;
}

export interface PagoEntidadesMes {
  mes: string;
  disponible: number;
  puede_pagar: number;
  bancos: Array<{ id: number; text: string }>;
  refs_borrador: string[];
  entidades: EntidadPorPagar[];
  config?: ConfigAjustesEntidades;
  pagos: Array<{
    doc?: 'egreso' | 'nota';
    fk_egreso: number;
    fk_nota?: number;
    fk_soc: number;
    ref: string | null;
    fecha: string;
    anulado: number;
    nombre: string | null;
    tipo_label: string | null;
    valor: string;
    banco: string | null;
    detalle?: string;
  }>;
}

/** Opción para el excedente de un pago mayor al margen de ajuste al peso. */
export interface OpcionExcedente {
  id: string;
  label: string;
  disponible: number;
  motivo: string;
  cuenta?: string;
  cuenta_texto?: string;
}

export interface MesCorreccion {
  anio: number;
  mes: number;
  clave: string;
  label: string;
  pendiente: string;
}

/** Respuesta de simular o pagar a una entidad: 1 bien, 2 falta el concepto del excedente, 0 error. */
export interface RespuestaPagoEntidad {
  status: number;
  msg: string;
  idEgreso?: number;
  idNota?: number;
  ref?: string;
  valor?: string;
  pendiente?: string;
  excedente?: string;
  margen?: string;
  queda_pendiente?: string;
  falta_cuenta?: string;
  opciones?: OpcionExcedente[];
  meses_correccion?: MesCorreccion[];
  desglose?: Array<{ concepto: string; concepto_label: string; cuenta: string; mes_label: string; valor: string }>;
}

/** Opciones del excedente al pagar o simular. */
export interface OpcionesPagoEntidad {
  concepto?: string;
  mesCorreccion?: string;
  cuentas?: Record<string, string>;
}

/** "Pagar según PILA": la planilla del mes frente a lo pendiente de cada entidad. */
export interface PropuestaPilaEntidades {
  status: number;
  msg?: string;
  mes?: string;
  margen?: string;
  total_pila?: string;
  avisos?: string[];
  entidades?: Array<{
    fk_soc: number;
    nombre: string;
    tipo_label: string;
    causado: string;
    pagado: string;
    pendiente: string;
    pila: string;
    a_pagar: string;
    diferencia: string;
    tratamiento: 'exacto' | 'ajuste' | 'concepto' | 'menor' | 'sin_pendiente' | 'sin_pila';
    bloqueo?: string;
  }>;
}

export interface ConsolidadoEntidades {
  anio: number;
  anios: number[];
  disponible: number;
  entidades: EntidadPorPagar[];
}

export interface RecalculoProvisiones {
  status: 0 | 1;
  msg: string;
  resultados: Array<{ ref: string; status: boolean; msg: string }>;
}

/** Llamadas a la API de nómina: provisiones y pago a entidades (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaProvisionesApi {
  private readonly http = inject(HttpClient);

  recalcularProvisiones(starttimepayroll: string): Promise<{ message: string; status: number }> {
    return firstValueFrom(
      this.http.post<{ message: string; status: number }>(
        `${BASE}/provisiones/recalcular-por-nomina`,
        { starttimepayroll, status: 1 },
      ),
    );
  }

  // Provisiones
  async provisiones(
    anio: number,
    mes: number,
    q: ConsultaServidor,
  ): Promise<{ filas: ProvisionMes[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<ProvisionMes>>(`${BASE}/provisiones/consulta`, {
          year: anio,
          month: mes,
          ...q,
        }),
      ),
    );
  }
  estadisticasProvisiones(anio: number): Promise<EstadisticasProvisiones> {
    return firstValueFrom(
      this.http.get<EstadisticasProvisiones>(`${BASE}/provisiones/estadisticas`, {
        params: { year: String(anio) },
      }),
    );
  }
  detalleProvision(anio: number, mes: number, liquidacion: number): Promise<DetalleProvisionMes> {
    return firstValueFrom(
      this.http.get<DetalleProvisionMes>(`${BASE}/provisiones/detalle`, {
        params: { year: String(anio), month: String(mes), liquidacion: String(liquidacion) },
      }),
    );
  }
  async auditoriaProvisiones(): Promise<AuditoriaProvisionMes[]> {
    return (
      await firstValueFrom(
        this.http.get<{ meses: AuditoriaProvisionMes[] }>(`${BASE}/provisiones/auditoria`),
      )
    ).meses;
  }
  recalcularProvisionesMes(
    cuerpo: { year: number; month: number } | { todos: 1 },
  ): Promise<RecalculoProvisiones> {
    return firstValueFrom(
      this.http.post<RecalculoProvisiones>(`${BASE}/provisiones/recalcular`, cuerpo),
    );
  }
  recalcularProvision(id: number): Promise<{ msg: string; status: number }> {
    return firstValueFrom(
      this.http.post<{ msg: string; status: number }>(`${BASE}/provisiones/${id}/recalcular`, {}),
    );
  }
  pagoEntidades(anio: number, mes: number): Promise<PagoEntidadesMes> {
    return firstValueFrom(
      this.http.get<PagoEntidadesMes>(`${BASE}/provisiones/pago-entidades`, {
        params: { year: String(anio), month: String(mes) },
      }),
    );
  }
  pagarEntidad(
    cuerpo: {
      anio: number;
      mes: number;
      idTercero: number;
      valor: string;
      fecha: string;
      metodosPago: Array<{ idCuenta: number; valor: string }>;
    } & OpcionesPagoEntidad,
  ): Promise<RespuestaPagoEntidad> {
    return firstValueFrom(
      this.http.post<RespuestaPagoEntidad>(`${BASE}/provisiones/pago-entidades/pagar`, cuerpo),
    );
  }
  simularPagoEntidad(
    cuerpo: { anio: number; mes: number; idTercero: number; valor: string } & OpcionesPagoEntidad,
  ): Promise<RespuestaPagoEntidad> {
    return firstValueFrom(
      this.http.post<RespuestaPagoEntidad>(`${BASE}/provisiones/pago-entidades/simular`, cuerpo),
    );
  }
  cerrarDiferenciaEntidad(cuerpo: {
    anio: number;
    mes: number;
    idTercero: number;
    fecha: string;
    observacion: string;
    cuenta: string;
  }): Promise<RespuestaPagoEntidad> {
    return firstValueFrom(
      this.http.post<RespuestaPagoEntidad>(`${BASE}/provisiones/pago-entidades/cerrar`, cuerpo),
    );
  }
  propuestaPilaEntidades(anio: number, mes: number): Promise<PropuestaPilaEntidades> {
    return firstValueFrom(
      this.http.post<PropuestaPilaEntidades>(`${BASE}/provisiones/pago-entidades/pila`, { anio, mes }),
    );
  }
  cuentasPagoEntidades(filtro: string): Promise<Array<{ codigo: string; nombre: string; texto: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string; texto: string }>>(
        `${BASE}/provisiones/pago-entidades/cuentas`,
        { params: { filtro } },
      ),
    );
  }
  anularPagoEntidad(idEgreso: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(
        `${BASE}/provisiones/pago-entidades/${idEgreso}/anular`,
        {},
      ),
    );
  }
  anularCierreEntidad(idNota: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(
        `${BASE}/provisiones/pago-entidades/cierre/${idNota}/anular`,
        {},
      ),
    );
  }
  consolidadoEntidades(anio: number): Promise<ConsolidadoEntidades> {
    return firstValueFrom(
      this.http.get<ConsolidadoEntidades>(`${BASE}/provisiones/pago-entidades/consolidado`, {
        params: { anio: String(anio) },
      }),
    );
  }
}
