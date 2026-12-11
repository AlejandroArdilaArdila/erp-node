import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE, pagina, type PaginaNomina } from '../comun/api-comun';

/** Fila de "Primas por registrar" (listPrimasUsuarios). Dinero como texto decimal. */
export interface PrimaPorRegistrar {
  u_rowid: number;
  fullname: string;
  ue_cedula: string | null;
  ue_fechaingreso: string | null;
  /** Salario promedio del semestre (sin el auxilio, que va en auxilio_transporte). */
  u_salary: string;
  dias_trabajados: number;
  dias_calculo_base: number;
  dias_descuento: number;
  dias_descuento_detalle: Array<{ dias: number; tipo: string }>;
  dias_liquidados: number;
  auxilio_transporte: string;
  base_calculo: string;
  pagoPrima: string;
  anticipado: string;
  periodo: string;
  u_novedades: string;
  has_variation: boolean;
  num_nominas: number;
}

/** Prima registrada sin egreso validado (primasPendientesEgreso); valor_prima es el saldo. */
export interface PrimaPendienteEgreso {
  pri_rowid: number;
  pri_ref: string;
  fk_user: number;
  fullname: string;
  semestre: number;
  anio: number;
  periodo: string;
  dias_trabajados: number;
  base_prima: string;
  valor_prima: string;
  fk_egreso: number | null;
}

export interface PrimaRegistradaEmpleado {
  rowid: number;
  u_rowid: number;
  fullname: string;
  cedula: string | null;
  fechaingreso: string | null;
  dias_trabajados: number;
  base_prima: string;
  valor_prima: string;
  tms: string | null;
  fk_egreso: number | null;
  egreso_estado: number | null;
  ref_egreso: string | null;
}

/** Un semestre del historial de primas, con el detalle por empleado. */
export interface SemestrePrimas {
  ref: string;
  anio: number;
  semestre: number;
  periodo: string;
  valor_prima: string;
  total_empleados: number;
  usuarios: PrimaRegistradaEmpleado[];
}

/** Causado, anticipado y disponible por empleado (anticiposPrima). */
export interface AnticipoPrimaEmpleado {
  fk_user: number;
  fullname: string;
  cedula: string | null;
  dias: number;
  base: string;
  causado: string;
  anticipado: string;
  disponible: string;
  liquidada: boolean;
  nota: string;
  /** Prima creada en "Crear Primas": se paga con egreso si `pagable` (origen `prima`). */
  prima_creada: {
    id: number;
    ref: string;
    valor: string;
    dias: number;
    saldo: string;
    pagable: boolean;
  } | null;
  anticipos: Array<{
    id: number;
    ref: string;
    fecha: string;
    valor: string;
    neto: string;
    vigente: boolean;
  }>;
}

/** Liquidación previa de un anticipo de prima (status 0: no se puede, con el motivo en msg). */
export interface LiquidacionAnticipoPrima {
  status: 0 | 1;
  msg: string;
  dias?: number;
  base?: string;
  causado?: string;
  anticipado?: string;
  disponible?: string;
  valor?: string;
  retencion?: string;
  neto?: string;
  provision_usada?: string;
  gasto?: string;
  saldo_provision?: string;
  desde?: string;
  hasta?: string;
}

export interface EstadisticasPrimas {
  empleados: number;
  total_registros: number;
  pendientes_pago: number;
  /** Ya formateado como el PHP ("$1.234.567"). */
  valor_pendiente: string;
  semestre: number;
  year: number;
}

export const ORDENABLES_PRIMAS_PENDIENTES_EGRESO = [
  'fullname',
  'pri_rowid',
  'anio',
  'semestre',
  'valor_prima',
];

export const ORDENABLES_HISTORIAL_PRIMAS = ['ref', 'anio', 'semestre'];

export const ORDENABLES_ANTICIPOS_PRIMA = ['fullname', 'cedula'];

/** Llamadas a la API de nómina: primas (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaPrimasApi {
  private readonly http = inject(HttpClient);


  // Primas de servicios
  primasPorRegistrar(
    year: number,
    semestre: number,
  ): Promise<{ rowData: PrimaPorRegistrar[]; count: number }> {
    return firstValueFrom(
      this.http.post<{ rowData: PrimaPorRegistrar[]; count: number }>(
        `${BASE}/primas/pendientes/consulta`,
        {
          year,
          semestre,
          desde: 0,
          cantidad: 500,
        },
      ),
    );
  }
  registrarPrimas(
    year: number,
    semestre: number,
    aData: Array<{ idUser: number; base?: string; annotation: string }>,
  ): Promise<{ status: number; message: string; registradas: number }> {
    return firstValueFrom(
      this.http.post<{ status: number; message: string; registradas: number }>(`${BASE}/primas`, {
        year,
        semestre,
        aData,
      }),
    );
  }
  eliminarPrimasSemestre(year: number, semestre: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(`${BASE}/primas/eliminar`, {
        year,
        semester: semestre,
      }),
    );
  }
  async primasPendientesEgreso(
    q: ConsultaServidor,
  ): Promise<{ filas: PrimaPendienteEgreso[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<PrimaPendienteEgreso>>(
          `${BASE}/primas/pendientes-egreso/consulta`,
          q,
        ),
      ),
    );
  }
  async historialPrimas(q: ConsultaServidor): Promise<{ filas: SemestrePrimas[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<SemestrePrimas>>(`${BASE}/primas/historial/consulta`, q),
      ),
    );
  }
  async anticiposPrima(
    year: number,
    semestre: number,
    q: ConsultaServidor,
  ): Promise<{ filas: AnticipoPrimaEmpleado[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<AnticipoPrimaEmpleado>>(`${BASE}/primas/anticipos/consulta`, {
          ...q,
          year,
          semestre,
        }),
      ),
    );
  }
  liquidarAnticipoPrima(pedido: {
    fkUser: number;
    fecha: string;
    valor: string;
    retencion: string;
    anio: number;
    semestre: number;
  }): Promise<LiquidacionAnticipoPrima> {
    return firstValueFrom(
      this.http.post<LiquidacionAnticipoPrima>(`${BASE}/primas/anticipos/liquidacion`, pedido),
    );
  }
  estadisticasPrimas(year: number, semestre: number): Promise<EstadisticasPrimas> {
    return firstValueFrom(
      this.http.get<EstadisticasPrimas>(`${BASE}/primas/estadisticas`, {
        params: { year: String(year), semestre: String(semestre) },
      }),
    );
  }
}
