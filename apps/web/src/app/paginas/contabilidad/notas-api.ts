import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila del listado (`POST /api/web/contabilidad/notas/consulta`). */
export interface NotaFila {
  id: number;
  ref: string;
  estado: number;
  fecha: string | null;
  origen: string | null;
  observacion: string;
  total: string;
  creador: string | null;
  fechaCreacion: string | null;
  modificador: string | null;
  fechaModificacion: string | null;
}

export interface LineaNota {
  cuenta: string;
  nombreCuenta: string | null;
  /** 0 la empresa, 2 tercero, 3 empleado. */
  tipoTercero: 0 | 2 | 3;
  idTercero: number;
  tercero: string | null;
  idCentroCostos: number | null;
  centroCostos: string | null;
  base: string;
  detalle: string;
  descripcion: string;
  debito: string;
  credito: string;
  /** Cuenta bancaria del movimiento (cuenta contable de un banco conciliable). */
  idBanco?: number | null;
  banco?: string | null;
}

export interface Nota extends NotaFila {
  idTipoNota: number | null;
  tipoNotaEtiqueta: string | null;
  periodoInicio: string | null;
  periodoFin: string | null;
  lineas: LineaNota[];
  totales: { debito: string; credito: string; diferencia: string };
}

export interface CatalogosNota {
  centros: Array<{ id: number; nombre: string }>;
  centrosActivos: boolean;
  empresa: string;
  /** Cuentas bancarias conciliables: una línea en su cuenta contable deja movimiento de banco. */
  bancos: Array<{ id: number; label: string; cuenta: string }>;
}

export interface TerceroNota {
  tipo: 2 | 3;
  id: number;
  nombre: string;
  documento: string | null;
}

/** Lo que se envía al guardar un borrador. */
export interface EntradaNota {
  fecha: string;
  observacion: string;
  lineas: Array<{
    cuenta: string;
    tipoTercero: 0 | 2 | 3;
    idTercero: number;
    idCentroCostos: number | null;
    base: string;
    detalle: string;
    descripcion: string;
    debito: string;
    credito: string;
    idBanco: number | null;
  }>;
}

export const ESTADOS_NOTA: Record<number, string> = {
  0: 'Borrador',
  10: 'Validada',
  20: 'Anulada',
};

export const ORIGENES_NOTA: Record<string, string> = {
  '': 'Manual',
  cierre_fiscal: 'Cierre fiscal',
  consolidacion_retenciones: 'Consolidación de retenciones',
};

export const ORDENABLES_NOTA = [
  'ref',
  'estado',
  'fecha',
  'origen',
  'observacion',
  'total',
  'creador',
  'fechaCreacion',
  'modificador',
  'fechaModificacion',
];

const BASE = '/api/web/contabilidad/notas';

@Injectable({ providedIn: 'root' })
export class NotasApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: NotaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: NotaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  catalogos(): Promise<CatalogosNota> {
    return firstValueFrom(this.http.get<CatalogosNota>(`${BASE}/catalogos`));
  }

  cuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ codigo: string; nombre: string }>>(`${BASE}/cuentas`, {
        params: { q },
      }),
    );
  }

  terceros(q: string): Promise<TerceroNota[]> {
    return firstValueFrom(this.http.get<TerceroNota[]>(`${BASE}/terceros`, { params: { q } }));
  }

  ficha(id: number): Promise<Nota> {
    return firstValueFrom(this.http.get<Nota>(`${BASE}/${id}`));
  }

  crear(datos: EntradaNota): Promise<Nota> {
    return firstValueFrom(this.http.post<Nota>(BASE, datos));
  }

  guardar(id: number, datos: EntradaNota): Promise<Nota> {
    return firstValueFrom(this.http.put<Nota>(`${BASE}/${id}`, datos));
  }

  accion(id: number, accion: 'validar' | 'modificar' | 'anular' | 'clonar'): Promise<Nota> {
    return firstValueFrom(this.http.post<Nota>(`${BASE}/${id}/${accion}`, {}));
  }
}
