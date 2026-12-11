import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { NOMINAS, pagina, type PaginaNomina } from '../comun/api-comun';

// ---- Listado de nóminas e historial (N2) ----

/** 0 borrador, 1 activa (sin validar), 2 liquidada (validada). */
export type EstadoLiquidacion = 0 | 1 | 2;

export interface LiquidacionNomina {
  llt_rowid: number;
  llt_ref: string | null;
  llt_status: EstadoLiquidacion;
  llt_tms: string | null;
  llt_fechainicio: string | null;
  llt_fechafin: string | null;
  llt_fecha_pago: string | null;
  llt_salariosdevengados: string | null;
  llt_pagosnetos: string | null;
  llt_centro_costo: string;
  llt_egresados: number;
}

export const ORDENABLES_LIQUIDACIONES_NOMINA = [
  'llt_rowid',
  'llt_ref',
  'llt_status',
  'llt_fechainicio',
  'llt_fechafin',
  'llt_fecha_pago',
  'llt_tms',
  'llt_salariosdevengados',
  'llt_pagosnetos',
  'llt_centro_costo',
];

export interface EstadisticasNomina {
  total: number;
  borradores: number;
  activas: number;
  liquidadas: number;
  /** Ya formateado con miles. */
  neto_liquidado: string;
}

export interface EmpleadoLiquidacion {
  t_rowid: number;
  t_ref: string | null;
  fullname: string | null;
  ue_cedula: string | null;
  t_fk_user: number;
  t_fecha_liquidacion: string | null;
  t_total_devengado: string | null;
  t_dias_trabajados: string | null;
  t_dias_vacaciones: number;
  t_fondo_solidaridad: string | null;
  t_bono: string | null;
  totalExtras: string | null;
  t_salud: string | null;
  t_pension: string | null;
  t_retencion: string | null;
  t_total_deducido: string | null;
  t_total_neto: string | null;
  t_status: number;
}

export const ORDENABLES_DETALLE = [
  't_rowid',
  't_ref',
  'fullname',
  'ue_cedula',
  't_fecha_liquidacion',
  't_total_devengado',
  't_dias_trabajados',
  't_fondo_solidaridad',
  't_bono',
  't_salud',
  't_pension',
  't_total_neto',
];

export interface HistorialLiquidacion {
  rowid: number;
  tms: string | null;
  tipo_accion: string | null;
  fk_liquidacion: number | null;
  referencia: string | null;
  periodo_inicio: string | null;
  periodo_fin: string | null;
  descripcion: string | null;
  fullname: string;
}

export const ORDENABLES_HISTORIAL = ['fullname', 'tipo_accion', 'referencia', 'descripcion', 'tms'];

export interface CambiosHistorial {
  rowid: number;
  tms: string | null;
  referencia: string | null;
  cambios: string | null;
  fullname: string;
  empleado: string;
}

export const ORDENABLES_CAMBIOS = ['fullname', 'empleado', 'cambios', 'tms'];

export interface AccionUsuario {
  rowid: number;
  tms: string | null;
  descripcion: string | null;
  fullname: string;
  empleado: string;
}

export const ORDENABLES_LOG = ['fullname', 'empleado', 'descripcion', 'tms'];

/** Vista previa y resultado de separar una liquidación por centro de costo padre. */
export interface PlanSeparacionNomina {
  status: number;
  puede: boolean;
  errores?: string[];
  grupos?: Array<{ fk_cc: number; titulo: string; ref: string; empleados: number; neto: string }>;
  creadas?: Array<{ id: number; ref: string; titulo: string; empleados: number; neto: string }>;
  msg?: string;
}

/** Error de configuración contable de un empleado al validar (NominaContable::procesar). */
export interface ErrorAsientoNomina {
  id_empleado: number;
  empleado: string;
  tipo: string;
  entidad: string;
  detalle: string;
  solucion: string;
  tab_config?: number;
}

/** Respuesta de validar y contabilizar (o simularlo). */
export interface ResultadoValidarNomina {
  status: 0 | 1;
  msg: string;
  advertencias?: string[];
  errores?: ErrorAsientoNomina[];
  fechaContable?: string;
  simulado?: true;
  resumen?: { lineas: number; debito: string; credito: string };
}

/** Llamadas a la API de nómina: listado, historial y validación de liquidaciones (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaLiquidacionApi {
  private readonly http = inject(HttpClient);


  // Listado de nóminas e historial
  async liquidacionesNomina(
    anio: number,
    mes: number,
    q: ConsultaServidor,
  ): Promise<{ filas: LiquidacionNomina[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<LiquidacionNomina>>(`${NOMINAS}/consulta`, {
          year: anio,
          month: mes,
          ...q,
        }),
      ),
    );
  }
  estadisticas(anio: number): Promise<EstadisticasNomina> {
    return firstValueFrom(
      this.http.get<EstadisticasNomina>(`${NOMINAS}/estadisticas`, {
        params: { year: String(anio) },
      }),
    );
  }
  async totalLiquidacion(id: number): Promise<Record<string, string | null> | null> {
    return (
      await firstValueFrom(
        this.http.get<{ data: Record<string, string | null> | null }>(`${NOMINAS}/${id}`),
      )
    ).data;
  }
  async empleadosLiquidacion(
    id: number,
    q: ConsultaServidor,
    soloSinEgreso = false,
  ): Promise<{ filas: EmpleadoLiquidacion[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<EmpleadoLiquidacion>>(
          `${NOMINAS}/${id}/empleados/consulta`,
          soloSinEgreso ? { ...q, soloSinEgreso: true } : q,
        ),
      ),
    );
  }
  eliminarLiquidacion(id: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${NOMINAS}/${id}`));
  }
  eliminarFilaEmpleado(idFila: number): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${NOMINAS}/empleados/${idFila}`));
  }
  async historial(q: ConsultaServidor): Promise<{ filas: HistorialLiquidacion[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<HistorialLiquidacion>>(`${NOMINAS}/historial/consulta`, q),
      ),
    );
  }
  async cambiosHistorial(
    ids: { fk_liquidacion?: number; fk_historial?: number },
    q: ConsultaServidor,
  ): Promise<{ filas: CambiosHistorial[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<CambiosHistorial>>(`${NOMINAS}/historial/campos/consulta`, {
          ...ids,
          ...q,
        }),
      ),
    );
  }
  async acciones(q: ConsultaServidor): Promise<{ filas: AccionUsuario[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<AccionUsuario>>(`${NOMINAS}/log/consulta`, q),
      ),
    );
  }

  // Separar por centro de costo
  previaSeparacion(id: number): Promise<PlanSeparacionNomina> {
    return firstValueFrom(this.http.get<PlanSeparacionNomina>(`${NOMINAS}/${id}/separar-cc`));
  }
  separarPorCentroCosto(id: number): Promise<PlanSeparacionNomina> {
    return firstValueFrom(this.http.post<PlanSeparacionNomina>(`${NOMINAS}/${id}/separar-cc`, {}));
  }

  // Validar y contabilizar
  validarNomina(idNomina: number, simular: boolean): Promise<ResultadoValidarNomina> {
    return firstValueFrom(
      this.http.post<ResultadoValidarNomina>(`${NOMINAS}/${idNomina}/validar`, { simular }),
    );
  }
  revertirNomina(idNomina: number): Promise<{ status: 0 | 1; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: 0 | 1; msg: string }>(`${NOMINAS}/${idNomina}/revertir`, {}),
    );
  }
}
