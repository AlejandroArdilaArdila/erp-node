import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { EgresoAnulado } from '../compras/compras-api';

export type TipoTerceroEgreso = 'proveedor' | 'cliente' | 'empleado';

/** Fila de `GET /api/web/egresos`. */
export interface EgresoReciente {
  id: number;
  ref: string;
  fecha: string | null;
  tipo: 'pago' | 'anticipo' | 'libre';
  tipoTercero: TipoTerceroEgreso;
  tercero: string | null;
  valor: string;
  estado: 'borrador' | 'validado' | 'anulado';
  observacion: string | null;
  /** Saldo por aplicar (solo anticipos validados). */
  saldo: string | null;
}

export interface AnticipoNuevo {
  idProveedor: number;
  fecha: string;
  observacion: string;
  medios: Array<{ idCuenta: number; valor: string }>;
}

export interface OpcionesEgresoLibre {
  cuentas: Array<{
    id: number;
    nombre: string;
    cuentaContable: string | null;
    conCuentaContable: boolean;
  }>;
  /** Cuenta contable → cuentas bancarias conciliables que la usan. */
  bancosPorCuenta: Record<string, Array<{ id: number; nombre: string }>>;
  motivo: string | null;
  hoy: string;
}

export interface TerceroEgreso {
  id: number;
  nombre: string;
  codigo: string | null;
  documento: string | null;
}

export interface CuentaContable {
  codigo: string;
  nombre: string;
  grupo: number | null;
}

export interface FacturaParaCruzar {
  id: number;
  ref: string;
  refProveedor: string | null;
  pendiente: string;
}

export interface EgresoLibre {
  tipoTercero: TipoTerceroEgreso;
  idTercero: number;
  fecha: string;
  observacion: string;
  medios: Array<{ idCuenta: number; valor: string }>;
  lineas: Array<{
    cuenta: string;
    detalle: string;
    descripcion: string;
    debito?: string;
    credito?: string;
    base?: string;
    idCuentaBancaria?: number;
    idFactura?: number;
  }>;
}

export interface EgresoLibreRegistrado {
  idEgreso: number;
  ref: string;
  pagadas: number[];
}

const BASE = '/api/web/egresos';

@Injectable({ providedIn: 'root' })
export class EgresosApi {
  private readonly http = inject(HttpClient);

  recientes(q: string): Promise<EgresoReciente[]> {
    return firstValueFrom(this.http.get<EgresoReciente[]>(BASE, { params: { q } }));
  }

  opciones(): Promise<OpcionesEgresoLibre> {
    return firstValueFrom(this.http.get<OpcionesEgresoLibre>(`${BASE}/libre/opciones`));
  }

  terceros(tipo: TipoTerceroEgreso, q: string): Promise<TerceroEgreso[]> {
    return firstValueFrom(
      this.http.get<TerceroEgreso[]>(`${BASE}/terceros`, { params: { tipo, q } }),
    );
  }

  cuentas(q: string): Promise<CuentaContable[]> {
    return firstValueFrom(this.http.get<CuentaContable[]>(`${BASE}/cuentas`, { params: { q } }));
  }

  facturasPendientes(idProveedor: number): Promise<FacturaParaCruzar[]> {
    return firstValueFrom(
      this.http.get<FacturaParaCruzar[]>(`${BASE}/facturas-pendientes`, {
        params: { proveedor: idProveedor },
      }),
    );
  }

  registrar(e: EgresoLibre): Promise<EgresoLibreRegistrado> {
    return firstValueFrom(this.http.post<EgresoLibreRegistrado>(`${BASE}/libre`, e));
  }

  registrarAnticipo(a: AnticipoNuevo): Promise<EgresoLibreRegistrado> {
    return firstValueFrom(this.http.post<EgresoLibreRegistrado>(`${BASE}/anticipo`, a));
  }

  anular(id: number): Promise<EgresoAnulado> {
    return firstValueFrom(this.http.post<EgresoAnulado>(`${BASE}/${id}/anular`, {}));
  }
}
