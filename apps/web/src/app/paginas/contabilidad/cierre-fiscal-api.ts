import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface CuentaResultado {
  codigo: string;
  nombre: string | null;
}

export interface CierreFila {
  id: number;
  ref: string;
  desde: string | null;
  hasta: string | null;
  fecha: string | null;
  estado: number;
  observacion: string;
  usuario: string | null;
  filasAsiento: number;
}

export interface LineaCierre {
  cuenta: string;
  nombreCuenta: string;
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
  tercero: string;
  clase: 'Ingreso' | 'Gasto' | 'Costo';
  debito: string;
  credito: string;
}

export interface ResumenCierre {
  ingresos: string;
  gastos: string;
  costos: string;
  resultado: string;
  tipo: 'utilidad' | 'perdida' | 'cero';
}

export interface VistaPreviaCierre {
  lineas: LineaCierre[];
  resumen: ResumenCierre;
  resultado: LineaCierre | null;
  cuentaFaltante: boolean;
}

export interface InicioCierre {
  utilidad: CuentaResultado | null;
  perdida: CuentaResultado | null;
  sugerido: { desde: string; hasta: string };
  historial: CierreFila[];
}

const BASE = '/api/web/contabilidad/cierre-fiscal';

/** Cierre fiscal (`/api/web/contabilidad/cierre-fiscal`). */
@Injectable({ providedIn: 'root' })
export class CierreFiscalApi {
  private readonly http = inject(HttpClient);

  inicio(): Promise<InicioCierre> {
    return firstValueFrom(this.http.get<InicioCierre>(BASE));
  }

  historial(): Promise<CierreFila[]> {
    return firstValueFrom(this.http.get<CierreFila[]>(`${BASE}/historial`));
  }

  cuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string }>>(`${BASE}/cuentas`, {
        params: { q },
      }),
    );
  }

  vistaPrevia(desde: string, hasta: string): Promise<VistaPreviaCierre> {
    return firstValueFrom(
      this.http.post<VistaPreviaCierre>(`${BASE}/vista-previa`, { desde, hasta }),
    );
  }

  guardarCuentas(
    utilidad: string,
    perdida: string,
  ): Promise<{ utilidad: CuentaResultado | null; perdida: CuentaResultado | null }> {
    return firstValueFrom(
      this.http.put<{ utilidad: CuentaResultado | null; perdida: CuentaResultado | null }>(
        `${BASE}/cuentas`,
        { utilidad, perdida },
      ),
    );
  }

  generar(d: {
    desde: string;
    hasta: string;
    fecha: string;
    observacion: string;
  }): Promise<{ id: number; ref: string; lineas: number }> {
    return firstValueFrom(this.http.post<{ id: number; ref: string; lineas: number }>(BASE, d));
  }

  anular(id: number): Promise<CierreFila[]> {
    return firstValueFrom(this.http.post<CierreFila[]>(`${BASE}/${id}/anular`, {}));
  }
}

export type EstadoDepreciacion = 'completo' | 'pendiente' | 'parcial' | 'omitido';

export interface ActivoDepreciacion {
  id: number;
  ref: string;
  label: string;
  metodo: string;
  metodoTexto: string;
  unidadProduccion: string;
  periodos: number;
  pendientes: number;
  contabilizados: number;
  montoPendiente: string;
  montoContabilizado: string;
  estado: EstadoDepreciacion;
}

export interface ResumenDepreciacion {
  activos: number;
  total: string;
  contabilizado: string;
  pendiente: string;
}

export interface AnioDepreciacion {
  anio: number;
  activos: number;
  periodos: number;
  pendientes: number;
  contabilizados: number;
  montoPendiente: string;
  montoContabilizado: string;
  anioYaPaso: boolean;
  estado: EstadoDepreciacion;
}

export interface PeriodoDepreciacion {
  id: number;
  periodo: number;
  fechaInicio: string;
  fechaFin: string;
  valorLibrosInicio: string | null;
  depreciacionPeriodo: string | null;
  depreciacionAcumulada: string | null;
  valorLibrosFin: string | null;
  tasa: string | null;
  unidades: string | null;
  estado: number;
}

export type PeriodoCronograma = PeriodoDepreciacion & {
  puedeContabilizar: boolean;
  puedeRevertir: boolean;
  pideUnidades: boolean;
};

export interface CronogramaActivo {
  activo: {
    id: number;
    ref: string;
    label: string;
    metodo: string;
    metodoTexto: string;
    unidadProduccion: string;
    capacidad: string | null;
  };
  periodos: PeriodoCronograma[];
  siguiente: { id: number; periodo: number; fechaFin: string } | null;
  ultima: { id: number; periodo: number; fechaFin: string } | null;
  sinUnidades: { id: number; periodo: number; fechaFin: string } | null;
}

const DEP = `${BASE}/depreciaciones`;

/** Depreciaciones del cierre fiscal (`/api/web/contabilidad/cierre-fiscal/depreciaciones`). */
@Injectable({ providedIn: 'root' })
export class DepreciacionesApi {
  private readonly http = inject(HttpClient);

  vistaPrevia(
    anio: number,
  ): Promise<{ anio: number; activos: ActivoDepreciacion[]; resumen: ResumenDepreciacion }> {
    return firstValueFrom(
      this.http.get<{ anio: number; activos: ActivoDepreciacion[]; resumen: ResumenDepreciacion }>(
        DEP,
        { params: { anio } },
      ),
    );
  }

  historial(anio: number): Promise<{
    anio: number;
    anioYaPaso: boolean;
    activos: ActivoDepreciacion[];
    resumen: ResumenDepreciacion;
  }> {
    return firstValueFrom(
      this.http.get<{
        anio: number;
        anioYaPaso: boolean;
        activos: ActivoDepreciacion[];
        resumen: ResumenDepreciacion;
      }>(`${DEP}/historial`, { params: { anio } }),
    );
  }

  anios(): Promise<AnioDepreciacion[]> {
    return firstValueFrom(this.http.get<AnioDepreciacion[]>(`${DEP}/anios`));
  }

  cronograma(idActivo: number, anio: number): Promise<CronogramaActivo> {
    return firstValueFrom(
      this.http.get<CronogramaActivo>(`${DEP}/activos/${idActivo}`, { params: { anio } }),
    );
  }

  contabilizar(idPeriodo: number): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${DEP}/periodos/${idPeriodo}/contabilizar`, {}),
    );
  }

  revertir(idPeriodo: number): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${DEP}/periodos/${idPeriodo}/revertir`, {}),
    );
  }

  guardarUnidades(
    idPeriodo: number,
    unidades: string,
    descripcion: string,
  ): Promise<{ mensaje: string; periodo: PeriodoDepreciacion }> {
    return firstValueFrom(
      this.http.put<{ mensaje: string; periodo: PeriodoDepreciacion }>(
        `${DEP}/periodos/${idPeriodo}/unidades`,
        { unidades, descripcion },
      ),
    );
  }
}
