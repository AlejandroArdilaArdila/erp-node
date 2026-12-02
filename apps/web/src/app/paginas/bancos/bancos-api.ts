import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila de `POST /api/web/bancos/consulta`. Montos: texto decimal. */
export interface CuentaFila {
  id: number;
  ref: string;
  etiqueta: string;
  /** 0 ahorros, 1 corriente, 2 caja. */
  tipo: number;
  banco: string | null;
  numero: string | null;
  moneda: string;
  cuentaContable: string | null;
  /** 1 ingreso, 2 egreso, 3 ambos. */
  uso: number;
  saldo: string;
  movimientos: number;
  conciliable: boolean;
  estado: 'abierta' | 'cerrada';
}

export interface FichaCuenta extends CuentaFila {
  nombreCuentaContable: string | null;
  diario: string | null;
  medioPagoDian: string | null;
  idTerceroBanco: number | null;
  terceroBanco: string | null;
  bic: string | null;
  iban: string | null;
  direccionBanco: string | null;
  titular: string | null;
  direccionTitular: string | null;
  pais: string | null;
  departamento: string | null;
  url: string | null;
  minimoPermitido: string | null;
  minimoDeseado: string | null;
  comentario: string | null;
  creada: string | null;
  autor: string | null;
}

export interface MovimientoCuenta {
  id: number;
  fechaOperacion: string | null;
  fechaValor: string | null;
  tipo: string | null;
  nombreTipo: string | null;
  numero: string | null;
  descripcion: string | null;
  monto: string;
  saldo: string;
  conciliado: boolean;
  extracto: string | null;
  idTercero: number | null;
  tercero: string | null;
  pago: { tipo: 'cliente' | 'proveedor'; id: number; ref: string | null } | null;
  usuario: string | null;
}

export const TIPOS_CUENTA: Record<number, string> = { 0: 'Ahorros', 1: 'Corriente', 2: 'Caja' };
/** Campo "Tipo de cuenta" de integros. */
export const USOS_CUENTA: Record<number, string> = { 1: 'Ingreso', 2: 'Egreso', 3: 'Ambos' };
export const ESTADOS_CUENTA: Record<CuentaFila['estado'], string> = {
  abierta: 'Abierta',
  cerrada: 'Cerrada',
};
export const ORDENABLES_CUENTA = [
  'id',
  'ref',
  'etiqueta',
  'tipo',
  'banco',
  'numero',
  'moneda',
  'cuentaContable',
  'uso',
  'saldo',
  'movimientos',
  'conciliable',
  'estado',
];

const BASE = '/api/web/bancos';

@Injectable({ providedIn: 'root' })
export class BancosApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: CuentaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: CuentaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  ficha(id: number): Promise<FichaCuenta> {
    return firstValueFrom(this.http.get<FichaCuenta>(`${BASE}/${id}`));
  }

  movimientos(
    id: number,
    q: { desde: number; cantidad: number; fechaDesde?: string; fechaHasta?: string },
  ): Promise<{ total: number; movimientos: MovimientoCuenta[] }> {
    const params: Record<string, string> = { desde: String(q.desde), cantidad: String(q.cantidad) };
    if (q.fechaDesde) params['fechaDesde'] = q.fechaDesde;
    if (q.fechaHasta) params['fechaHasta'] = q.fechaHasta;
    return firstValueFrom(
      this.http.get<{ total: number; movimientos: MovimientoCuenta[] }>(
        `${BASE}/${id}/movimientos`,
        {
          params,
        },
      ),
    );
  }
}
