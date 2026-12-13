import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila del listado (`POST /api/web/recibos/consulta`). */
/** Indicadores (KPI) del listado (`POST …/consulta/resumen`). Montos: texto decimal. */
export interface ResumenRecibos {
  recibos: number;
  anulados: number;
  validados: number;
  recaudado: string;
  abonos: number;
  montoAbonos: string;
  anticipos: number;
  montoAnticipos: string;
  borradores: number;
  montoBorradores: string;
}

export interface ReciboFila {
  id: number;
  ref: string;
  tercero: string | null;
  tipoTercero: 'tercero' | 'empleado';
  idTercero: number;
  tipo: 'abono' | 'anticipo' | 'libre';
  valor: string;
  idPago: number;
  medioPago: string | null;
  estado: 'borrador' | 'validado' | 'anulado';
  fecha: string | null;
  observacion: string | null;
  creador: string | null;
  fechaCreacion: string | null;
  modificador: string | null;
  fechaModificacion: string | null;
}

/** Recibo que abona una factura (`GET /api/web/recibos/de-factura/:id`). */
export interface ReciboDeFactura extends ReciboFila {
  /** Lo que el recibo aplicó a esa factura. */
  aplicado: string;
}

/** Ficha (`GET /api/web/recibos/:id`). */
export interface ReciboFicha extends ReciboFila {
  medios: Array<{ banco: string; valor: string }>;
  facturas: Array<{ id: number; ref: string; refCliente: string | null; valor: string }>;
  otrosConceptos: Array<{ concepto: string; valor: string }>;
  lineas: Array<{
    cuenta: string;
    nombreCuenta: string | null;
    tercero: string | null;
    detalle: string | null;
    descripcion: string | null;
    debito: string;
    credito: string;
  }>;
  asiento: Array<{
    cuenta: string;
    nombre: string;
    tercero: string | null;
    detalle: string | null;
    debito: string;
    credito: string;
    fecha: string | null;
  }>;
}

export interface ClienteRecibo {
  id: number;
  nombre: string;
  documento: string | null;
}

export const ORDENABLES_RECIBO = [
  'id',
  'ref',
  'tercero',
  'tipo',
  'valor',
  'medioPago',
  'estado',
  'fecha',
  'observacion',
  'creador',
  'fechaCreacion',
  'modificador',
  'fechaModificacion',
];

const BASE = '/api/web/recibos';

@Injectable({ providedIn: 'root' })
export class RecibosApi {
  private readonly http = inject(HttpClient);

  resumen(c: ConsultaServidor): Promise<ResumenRecibos> {
    return firstValueFrom(this.http.post<ResumenRecibos>(`${BASE}/consulta/resumen`, c));
  }

  consultar(
    c: ConsultaServidor,
  ): Promise<{ filas: ReciboFila[]; total: number; valorTotal: string }> {
    return firstValueFrom(
      this.http.post<{ filas: ReciboFila[]; total: number; valorTotal: string }>(
        `${BASE}/consulta`,
        c,
      ),
    );
  }

  deFactura(idFactura: number): Promise<ReciboDeFactura[]> {
    return firstValueFrom(this.http.get<ReciboDeFactura[]>(`${BASE}/de-factura/${idFactura}`));
  }

  ficha(id: number): Promise<ReciboFicha> {
    return firstValueFrom(this.http.get<ReciboFicha>(`${BASE}/${id}`));
  }

  clientes(q: string): Promise<ClienteRecibo[]> {
    return firstValueFrom(this.http.get<ClienteRecibo[]>(`${BASE}/clientes`, { params: { q } }));
  }

  anular(id: number): Promise<{ id: number; ref: string; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; ref: string; mensaje: string }>(`${BASE}/${id}/anular`, {}),
    );
  }
}
