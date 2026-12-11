import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE, pagina, type PaginaNomina } from '../comun/api-comun';

/** Fila de cesantías por registrar del año (listCesantiasUsuarios). Dinero como texto decimal. */
export interface CesantiaPorLiquidar {
  u_rowid: number;
  fullname: string;
  ue_fechaingreso: string;
  /** Fecha de corte AAAA-MM-DD. */
  actualYear: string;
  ncss_descripcion: string | null;
  base: string;
  diasTrabajados: number;
  totalCesantias: string;
  totalCesantiasInteres: string;
  fechaInicio: string;
  dias360: number;
  diasNoComputables: number;
  diasLiquidados: number;
  auxilio: string;
  origenBase: string;
  proyectado: boolean;
}

/** Cesantías registradas (Historial). */
export interface CesantiaRegistrada {
  ces_rowid: number;
  ces_ref: string;
  u_rowid: number;
  fullname: string;
  u_salary: string;
  ue_fechaingreso: string | null;
  c_fecha: string | null;
  ncss_descripcion: string | null;
  diasTrabajados: number;
  c_interes_cesantias: string;
  c_valor_cesantias: string;
  fk_egreso: number;
  egreso_estado: number | null;
  ref_egreso: string | null;
}

/** Cesantías registradas sin egreso validado. */
export interface CesantiaPendienteEgreso {
  ces_rowid: number;
  ces_ref: string;
  fk_user: number;
  fullname: string;
  fecha_corte: string | null;
  anio: number;
  dias_trabajados: number;
  base_cesantias: string;
  valor_cesantias: string;
  interes_cesantias: string;
  ncss_descripcion: string | null;
}

export const ORDENABLES_HISTORIAL_CESANTIAS = [
  'u_rowid',
  'fullname',
  'ue_fechaingreso',
  'c_fecha',
  'u_salary',
  'ncss_descripcion',
  'c_interes_cesantias',
  'c_valor_cesantias',
];

export const ORDENABLES_CESANTIAS_PENDIENTES = ['fullname', 'anio'];

/** Llamadas a la API de nómina: cesantías (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaCesantiasApi {
  private readonly http = inject(HttpClient);


  // Cesantías e intereses
  cesantiasPorLiquidar(year: number): Promise<{ rowData: CesantiaPorLiquidar[]; count: number }> {
    return firstValueFrom(
      this.http.post<{ rowData: CesantiaPorLiquidar[]; count: number }>(
        `${BASE}/cesantias/por-liquidar`,
        {
          year,
          desde: 0,
          cantidad: 500,
        },
      ),
    );
  }
  calcularCesantia(year: number, idUser: number, base: string): Promise<CesantiaPorLiquidar> {
    return firstValueFrom(
      this.http.post<CesantiaPorLiquidar>(`${BASE}/cesantias/calcular`, { year, idUser, base }),
    );
  }
  registrarCesantias(
    year: number,
    aData: Array<{ idUser: number; base?: string }>,
  ): Promise<{ status: number; message: string; rows: number; omitidos: number[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string; rows: number; omitidos: number[] }>(
        `${BASE}/cesantias`,
        { year, aData },
      ),
    );
  }
  async historialCesantias(
    year: number,
    q: ConsultaServidor,
  ): Promise<{ filas: CesantiaRegistrada[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<CesantiaRegistrada>>(`${BASE}/cesantias/historial`, {
          ...q,
          year,
        }),
      ),
    );
  }
  async cesantiasPendientesEgreso(
    q: ConsultaServidor,
  ): Promise<{ filas: CesantiaPendienteEgreso[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<CesantiaPendienteEgreso>>(
          `${BASE}/cesantias/pendientes-egreso`,
          q,
        ),
      ),
    );
  }
  eliminarCesantias(idUsuario: number, anio: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.delete<{ status: number; msg: string }>(`${BASE}/cesantias/${idUsuario}/${anio}`),
    );
  }
}
