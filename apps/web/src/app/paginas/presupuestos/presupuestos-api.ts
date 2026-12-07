import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

const BASE = '/api/web/presupuestos';

export type EstadoPresupuesto = 'borrador' | 'validado' | 'firmado' | 'no_firmado' | 'facturado';

export const ESTADOS_PRESUPUESTO: Record<EstadoPresupuesto, string> = {
  borrador: 'Borrador',
  validado: 'Validado (abierto)',
  firmado: 'Firmado',
  no_firmado: 'No firmado',
  facturado: 'Facturado',
};

/** Valor de la columna estado en el servidor (fk_statut de Dolibarr). */
export const CODIGO_ESTADO: Record<EstadoPresupuesto, string> = {
  borrador: '0',
  validado: '1',
  firmado: '2',
  no_firmado: '3',
  facturado: '4',
};

/** Fila de `POST /api/web/presupuestos/consulta`. Montos: texto decimal. */
export interface PresupuestoFila {
  id: number;
  ref: string;
  refCliente: string | null;
  idTercero: number;
  tercero: string | null;
  nit: string | null;
  fecha: string | null;
  finValidez: string | null;
  entrega: string | null;
  totalSinIva: string;
  iva: string;
  total: string;
  estado: EstadoPresupuesto;
  vencido: boolean;
  autor: string | null;
  fechaCreacion: string | null;
  fechaValidacion: string | null;
  fechaCierre: string | null;
}

export interface LineaPresupuesto {
  id: number;
  idProducto: number | null;
  ref: string | null;
  producto: string | null;
  descripcion: string | null;
  servicio: boolean;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

export interface PresupuestoFicha extends PresupuestoFila {
  condicionPago: string | null;
  modoPago: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  validador: string | null;
  cerrador: string | null;
  lineas: LineaPresupuesto[];
  facturas: Array<{ id: number; ref: string; estado: number; total: string }>;
}

/** Columnas por las que el servidor ordena (CAMPOS_PRESUPUESTO). */
export const ORDENABLES_PRESUPUESTO = [
  'id',
  'ref',
  'refCliente',
  'tercero',
  'nit',
  'fecha',
  'finValidez',
  'entrega',
  'totalSinIva',
  'iva',
  'total',
  'estado',
  'autor',
  'fechaCreacion',
  'fechaValidacion',
  'fechaCierre',
] as const;

@Injectable({ providedIn: 'root' })
export class PresupuestosApi {
  private readonly http = inject(HttpClient);

  consultar(
    c: ConsultaServidor,
  ): Promise<{ filas: PresupuestoFila[]; total: number; sinIva: string; conIva: string }> {
    return firstValueFrom(
      this.http.post<{ filas: PresupuestoFila[]; total: number; sinIva: string; conIva: string }>(
        `${BASE}/consulta`,
        c,
      ),
    );
  }

  ficha(id: number): Promise<PresupuestoFicha> {
    return firstValueFrom(this.http.get<PresupuestoFicha>(`${BASE}/${id}`));
  }
}
