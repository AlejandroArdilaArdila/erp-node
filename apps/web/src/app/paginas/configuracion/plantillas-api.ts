import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Fila del listado (`POST /api/web/contabilidad/plantillas/consulta`). */
export interface PlantillaFila {
  id: number;
  ref: string;
  fechaCreacion: string | null;
  creador: string | null;
  fechaModificacion: string | null;
  modificador: string | null;
  cuentas: number;
  productos: number;
}

export interface LineaPlantilla {
  id: number;
  idTipoDocumento: number;
  tipoDocumento: string | null;
  idTipoContribuyente: number;
  tipoContribuyente: string | null;
  cuenta: string;
  nombreCuenta: string | null;
  naturaleza: 'D' | 'C';
  idGrupoOverride: number | null;
  grupo: string | null;
  idFormaPago: number | null;
  formaPago: string | null;
}

export interface Plantilla extends PlantillaFila {
  lineas: LineaPlantilla[];
}

export interface CatalogosPlantilla {
  tiposDocumento: Array<{ id: number; nombre: string }>;
  tiposContribuyente: Array<{ id: number; nombre: string }>;
  grupos: Array<{ id: number; nombre: string }>;
}

export interface HistorialPlantilla {
  id: number;
  fecha: string;
  usuario: string | null;
  accion: string;
  idPlantilla: number | null;
  referencia: string | null;
  descripcion: string | null;
  detalle: string | null;
}

export const ORDENABLES_PLANTILLA = [
  'ref',
  'fechaCreacion',
  'creador',
  'fechaModificacion',
  'modificador',
  'cuentas',
  'productos',
];

export const ACCIONES_HISTORIAL: Record<string, string> = {
  crear: 'Creó',
  editar: 'Editó',
  eliminar: 'Eliminó',
  clonar: 'Clonó',
  importar: 'Importó',
  cuenta_agregar: 'Agregó cuenta',
  cuenta_editar: 'Editó cuenta',
  cuenta_eliminar: 'Quitó cuenta',
};

const BASE = '/api/web/contabilidad/plantillas';

@Injectable({ providedIn: 'root' })
export class PlantillasApi {
  private readonly http = inject(HttpClient);

  consultar(c: ConsultaServidor): Promise<{ filas: PlantillaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: PlantillaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  historial(
    c: ConsultaServidor,
    idPlantilla: number | null,
  ): Promise<{ filas: HistorialPlantilla[]; total: number }> {
    const params: Record<string, string> = {};
    if (idPlantilla !== null) params['plantilla'] = String(idPlantilla);
    return firstValueFrom(
      this.http.post<{ filas: HistorialPlantilla[]; total: number }>(`${BASE}/historial`, c, {
        params,
      }),
    );
  }

  catalogos(): Promise<CatalogosPlantilla> {
    return firstValueFrom(this.http.get<CatalogosPlantilla>(`${BASE}/catalogos`));
  }

  ficha(id: number): Promise<Plantilla> {
    return firstValueFrom(this.http.get<Plantilla>(`${BASE}/${id}`));
  }

  crear(ref: string): Promise<Plantilla> {
    return firstValueFrom(this.http.post<Plantilla>(BASE, { ref }));
  }

  renombrar(id: number, ref: string): Promise<Plantilla> {
    return firstValueFrom(this.http.put<Plantilla>(`${BASE}/${id}`, { ref }));
  }

  clonar(id: number, ref: string): Promise<Plantilla> {
    return firstValueFrom(this.http.post<Plantilla>(`${BASE}/${id}/clonar`, { ref }));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${BASE}/${id}`));
  }

  agregarLineas(id: number, datos: Record<string, unknown>): Promise<Plantilla> {
    return firstValueFrom(this.http.post<Plantilla>(`${BASE}/${id}/lineas`, datos));
  }

  editarLinea(id: number, linea: number, datos: Record<string, unknown>): Promise<Plantilla> {
    return firstValueFrom(this.http.put<Plantilla>(`${BASE}/${id}/lineas/${linea}`, datos));
  }

  quitarLinea(id: number, linea: number): Promise<Plantilla> {
    return firstValueFrom(this.http.delete<Plantilla>(`${BASE}/${id}/lineas/${linea}`));
  }
}
