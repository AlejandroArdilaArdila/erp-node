import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Movimiento del libro (`POST /api/web/contabilidad/registros/consulta`). Montos: texto decimal. */
export interface RegistroContable {
  id: number;
  cuenta: string;
  nombreCuenta: string;
  tipo: string;
  /** 0 empresa, 1 cliente, 2 proveedor, 3 empleado. */
  tipoTercero: number;
  idTercero: number | null;
  tercero: string | null;
  documento: string;
  idDocumento: number | null;
  tipoAmarre: string | null;
  documentoAmarre: string | null;
  idDocumentoAmarre: number | null;
  fecha: string;
  descripcion: string | null;
  centroCostos: string | null;
  debito: string;
  credito: string;
}

export interface CuentaLibro {
  cuenta: string;
  nombreCuenta: string;
  debito: string;
  credito: string;
  saldo: string;
}

export interface TotalesLibro {
  debito: string;
  credito: string;
}

export interface PaginaLibro<F> {
  filas: F[];
  total: number;
  totales: TotalesLibro;
}

/** doc_type del libro → nombre (como integros). */
export const TIPOS_DOCUMENTO_LIBRO: Record<string, string> = {
  nomina: 'Nómina',
  supplier_invoice: 'Factura proveedor',
  customer_invoice: 'Factura cliente',
  credit_note_customer: 'Nota crédito cliente',
  debit_note_customer: 'Nota débito cliente',
  credit_note_supplier: 'Nota crédito proveedor',
  debit_note_supplier: 'Nota débito proveedor',
  autoretencion: 'Autorretención',
  recibo_caja: 'Recibo de caja',
  certificado_egreso: 'Comprobante de egreso',
  nota_contable: 'Nota contable',
  activo_fijo: 'Activo fijo',
  base_imponible: 'Base imponible',
  toma_fisica: 'Toma física',
  movimiento_stock: 'Movimiento de stock',
};

export const ORDENABLES_REGISTRO = [
  'id',
  'cuenta',
  'nombreCuenta',
  'tipo',
  'tercero',
  'documento',
  'tipoAmarre',
  'documentoAmarre',
  'fecha',
  'descripcion',
  'centroCostos',
  'debito',
  'credito',
];
export const ORDENABLES_CUENTA_LIBRO = ['cuenta', 'nombreCuenta', 'debito', 'credito', 'saldo'];

/** Ficha de la aplicación (ventana sin menú) del documento de un movimiento, si ya está migrada. */
export function urlDocumentoLibro(tipo: string | null, id: number | null): string | null {
  if (!tipo || !id) return null;
  switch (tipo) {
    case 'customer_invoice':
    case 'credit_note_customer':
    case 'debit_note_customer':
      return `/v/facturas/${id}`;
    case 'supplier_invoice':
    case 'credit_note_supplier':
    case 'debit_note_supplier':
      return `/v/facturas-proveedor/${id}`;
    default:
      return null;
  }
}

/** Pesos con dos decimales (es-CO). */
export function pesosLibro(v: string | number): string {
  return Number(v).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const BASE = '/api/web/contabilidad';

@Injectable({ providedIn: 'root' })
export class ContabilidadApi {
  private readonly http = inject(HttpClient);

  aniosRegistros(): Promise<number[]> {
    return firstValueFrom(this.http.get<number[]>(`${BASE}/registros/anios`));
  }

  registros(
    anio: number,
    cuenta: string | null,
    c: ConsultaServidor,
  ): Promise<PaginaLibro<RegistroContable>> {
    const params: Record<string, string> = { anio: String(anio) };
    if (cuenta) params['cuenta'] = cuenta;
    return firstValueFrom(
      this.http.post<PaginaLibro<RegistroContable>>(`${BASE}/registros/consulta`, c, { params }),
    );
  }

  registrosPorCuenta(anio: number, c: ConsultaServidor): Promise<PaginaLibro<CuentaLibro>> {
    return firstValueFrom(
      this.http.post<PaginaLibro<CuentaLibro>>(`${BASE}/registros/por-cuenta`, c, {
        params: { anio: String(anio) },
      }),
    );
  }
}
