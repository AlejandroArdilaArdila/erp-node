import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { NOMINAS } from '../comun/api-comun';

/** Llamadas a la API de nómina: egresos de nómina (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaEgresosApi {
  private readonly http = inject(HttpClient);

  bancosEgreso(): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(`${NOMINAS}/egresos/bancos`),
    );
  }
  pagarEmpleado(cuerpo: {
    idFila: number;
    fecha: string;
    metodosPago: Array<{ idCuenta: number; valor: string }>;
  }): Promise<{ status: number; msg: string; idEgreso?: number; ref?: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string; idEgreso?: number; ref?: string }>(
        `${NOMINAS}/egresos`,
        cuerpo,
      ),
    );
  }
  anularEgresosNomina(id: number): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(`${NOMINAS}/${id}/egresos/anular`, {}),
    );
  }
}
