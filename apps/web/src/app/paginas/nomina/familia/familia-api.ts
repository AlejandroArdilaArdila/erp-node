import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE } from '../comun/api-comun';

// ---- Familia del empleado (API de Yeison, web/nomina/familia) ----

export type TipoFamilia = 'EMERGENCIA' | 'CARGO' | 'REFERENCIA';

export interface PersonaFamilia {
  rowid: number;
  fk_user: number;
  tipo: TipoFamilia;
  tipo_label: string;
  nombre: string;
  parentesco: string;
  tipo_referencia: string;
  tipo_referencia_label: string;
  tipo_documento: string;
  documento: string;
  fecha_nacimiento: string;
  edad: number | null;
  telefono: string;
  telefono2: string;
  direccion: string;
  ocupacion: string;
  principal: number;
  dependiente: number;
  observaciones: string;
}

export interface OpcionFamilia {
  id: string;
  label: string;
}

export interface FamiliaEmpleado {
  familia: Record<TipoFamilia, PersonaFamilia[]>;
  tipos: OpcionFamilia[];
  tipos_referencia: OpcionFamilia[];
  tipos_documento: OpcionFamilia[];
  parentescos: Record<TipoFamilia, string[]>;
}

export type FiltroFamilia = TipoFamilia | 'TODOS' | 'SIN_EMERGENCIA';

export type FilaContacto = Record<string, string | number | null>;

/** Llamadas a la API de nómina: familia (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaFamiliaApi {
  private readonly http = inject(HttpClient);

  familiaEmpleado(idUsuario: number): Promise<FamiliaEmpleado> {
    return firstValueFrom(this.http.get<FamiliaEmpleado>(`${BASE}/familia/empleado/${idUsuario}`));
  }
  guardarFamilia(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; rowid: number; familia: FamiliaEmpleado['familia'] }> {
    return firstValueFrom(
      this.http.post<{ status: number; rowid: number; familia: FamiliaEmpleado['familia'] }>(
        `${BASE}/familia/guardar`,
        datos,
      ),
    );
  }
  eliminarFamilia(rowid: number): Promise<{ status: number; familia: FamiliaEmpleado['familia'] }> {
    return firstValueFrom(
      this.http.post<{ status: number; familia: FamiliaEmpleado['familia'] }>(
        `${BASE}/familia/eliminar`,
        { rowid },
      ),
    );
  }
  contactosFamilia(
    tipo: FiltroFamilia,
    retirados: boolean,
  ): Promise<{ filas: FilaContacto[]; sin_emergencia: number }> {
    return firstValueFrom(
      this.http.get<{ filas: FilaContacto[]; sin_emergencia: number }>(`${BASE}/familia/listado`, {
        params: { tipo, retirados: retirados ? '1' : '0' },
      }),
    );
  }
}
