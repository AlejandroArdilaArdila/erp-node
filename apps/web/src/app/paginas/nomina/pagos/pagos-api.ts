import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE } from '../comun/api-comun';

// ---- Pagos de nómina (orquestador, web/nomina/pagos) ----

export type OrigenPagoNomina = 'anticipo-vacaciones' | 'cesantias-fondo' | 'prima';

export interface PagoNominaRegistrado {
  idEgreso: number;
  refEgreso: string;
  idNota: number | null;
  refNota: string | null;
  neto: string;
  mensaje: string;
}

/** Llamadas a la API de nómina: pagos de nómina (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaPagosApi {
  private readonly http = inject(HttpClient);


  // Egreso de nómina
  /** Orquestador de pagos de Yeison (web/nomina/pagos): el neto lo recalcula el servidor. */
  pagarNomina(
    origen: OrigenPagoNomina,
    id: number,
    cuerpo: {
      fecha: string;
      medios: Array<{ idCuenta: number; valor: string }>;
      retencion?: string;
    },
  ): Promise<PagoNominaRegistrado> {
    return firstValueFrom(
      this.http.post<PagoNominaRegistrado>(`${BASE}/pagos/${origen}/${id}`, cuerpo),
    );
  }
  anularPagoNomina(
    origen: OrigenPagoNomina,
    id: number,
  ): Promise<{ refEgreso: string; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ refEgreso: string; mensaje: string }>(
        `${BASE}/pagos/${origen}/${id}/anular`,
        {},
      ),
    );
  }
}
