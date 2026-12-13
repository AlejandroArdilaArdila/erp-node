import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE, pagina, type PaginaNomina } from '../comun/api-comun';

// ---- Vacaciones (T6a) ----

export interface EmpleadoVacaciones {
  u_rowid: number;
  fullname: string;
  ue_cedula: string | null;
  u_salary: string | null;
  sinceDate: string;
  semana_habil: number;
  dia_descanso: number | null;
  es_rotativo: boolean;
  dias_trabajados: number;
  diasCausados: number;
  diasCausadosExactos: string;
  diasTomados: string;
  diasDisponibles: number;
  /** Solicitud aprobada en el Libro de vacaciones sin registrar (precarga Programar). */
  solicitud?: SolicitudAprobadaLibro | null;
}

export interface SolicitudAprobadaLibro {
  id: number;
  inicio: string;
  dias: number;
  fin: string;
  regreso: string | null;
}

export interface RegistroVacaciones {
  rowid: number;
  fk_user: number;
  fullname: string;
  cedula: string | null;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  dias_anteriores: number;
  valor_vacaciones: string;
  fk_egreso: number;
  ref_egreso: string | null;
  estado_pago: string;
  trabajadas: string;
}

export interface VacacionPendientePago {
  vac_rowid: number;
  vac_ref: string;
  fk_user: number;
  fullname: string;
  inicia_vacaciones: string | null;
  vuelve_vacaciones: string | null;
  dias_vacaciones: number;
  valor_vacaciones: string;
  nomina_borrador: string;
}

export interface AnticipoVacacionesWeb {
  valor: string;
  dias_descanso: number;
  valor_descanso: string;
  total: string;
  salud: string;
  pension: string;
  fondo_solidaridad: string;
  retencion: string;
  neto: string;
  aporte_pension_empresa: string;
  aporte_caja: string;
  provision_usada: string;
  gasto: string;
  saldo_provision: string;
}

export interface EstadisticasVacaciones {
  empleados: number;
  total_registros: number;
  pendientes_pago: number;
  /** Ya formateado como el PHP ("$1.234.567"). */
  valor_pendiente: string;
}

export const ORDENABLES_EMPLEADOS_VACACIONES = [
  'fullname',
  'u_rowid',
  'ue_cedula',
  'u_salary',
  'sinceDate',
];

export const ORDENABLES_REGISTROS_VACACIONES = [
  'fullname',
  'cedula',
  'vac_ref',
  'inicia_vacaciones',
  'vuelve_vacaciones',
  'dias_vacaciones',
  'dias_anteriores',
  'valor_vacaciones',
  'ref_egreso',
  'estado_pago',
];

/** Llamadas a la API de nómina: vacaciones (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaVacacionesApi {
  private readonly http = inject(HttpClient);


  // Vacaciones
  async empleadosVacaciones(
    q: ConsultaServidor,
  ): Promise<{ filas: EmpleadoVacaciones[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<EmpleadoVacaciones>>(`${BASE}/vacaciones/empleados`, q),
      ),
    );
  }
  async historialVacaciones(
    q: ConsultaServidor,
  ): Promise<{ filas: RegistroVacaciones[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<RegistroVacaciones>>(`${BASE}/vacaciones/historial`, q),
      ),
    );
  }
  async pendientesPagoVacaciones(
    q: ConsultaServidor,
  ): Promise<{ filas: VacacionPendientePago[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<VacacionPendientePago>>(
          `${BASE}/vacaciones/pendientes-pago`,
          q,
        ),
      ),
    );
  }
  async vacacionesEmpleado(idUsuario: number): Promise<RegistroVacaciones[]> {
    return (
      await firstValueFrom(
        this.http.get<PaginaNomina<RegistroVacaciones>>(`${BASE}/vacaciones/empleado/${idUsuario}`),
      )
    ).rowData;
  }
  registrarVacaciones(
    rows: Array<{
      fk_user: number;
      inicioVacaciones: string;
      dias: number;
      diasAnteriores: number;
      vacations_worked: boolean;
      /** Solicitud aprobada del Libro de vacaciones que queda liquidada con este registro. */
      fk_solicitud?: number | null;
    }>,
  ): Promise<{ status: number; message: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string }>(`${BASE}/vacaciones`, { rows }),
    );
  }
  eliminarVacacion(id: number): Promise<{ status: number; message: string }> {
    return firstValueFrom(
      this.http.delete<{ status: number; message: string }>(`${BASE}/vacaciones/${id}`),
    );
  }
  anticipoVacaciones(id: number, retencion: number): Promise<AnticipoVacacionesWeb> {
    return firstValueFrom(
      this.http.post<AnticipoVacacionesWeb>(`${BASE}/vacaciones/${id}/anticipo/liquidacion`, {
        retencion,
      }),
    );
  }
  estadisticasVacaciones(): Promise<EstadisticasVacaciones> {
    return firstValueFrom(this.http.get<EstadisticasVacaciones>(`${BASE}/vacaciones/estadisticas`));
  }
}
