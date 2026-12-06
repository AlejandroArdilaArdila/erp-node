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
