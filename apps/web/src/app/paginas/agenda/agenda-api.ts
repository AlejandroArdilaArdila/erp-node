import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type EstadoEvento = 'no_aplica' | 'por_hacer' | 'en_curso' | 'hecho';

export interface EventoAgenda {
  id: number;
  ref: string | null;
  titulo: string;
  categoria: string;
  tipo: string;
  automatico: boolean;
  /** Quien consulta lo puede modificar (y arrastrar). */
  editable: boolean;
  inicio: string;
  fin: string;
  todoElDia: boolean;
  porcentaje: number;
  estado: EstadoEvento;
  vencido: boolean;
  lugar: string | null;
  prioridad: number;
  tercero: { id: number; nombre: string } | null;
  asignado: { id: number; nombre: string } | null;
  elemento: { nombre: string; ruta: string | null } | null;
}

export interface FichaEvento extends EventoAgenda {
  nota: string | null;
  contacto: { id: number; nombre: string } | null;
  asignados: Array<{ id: number; nombre: string }>;
  autor: string | null;
  creado: string | null;
  modifico: string | null;
  modificado: string | null;
  correo: { asunto: string | null; de: string | null; para: string | null } | null;
  codigoTipo: string | null;
  sinFin: boolean;
  idsAsignados: number[];
  puedeEliminar: boolean;
}

export interface OpcionesEvento {
  tipos: Array<{ codigo: string; nombre: string }>;
  usuarios: Array<{ id: number; nombre: string }>;
  puedeCrear: boolean;
}

export interface TerceroAgenda {
  id: number;
  nombre: string;
  documento: string | null;
}

/** Lo que se envía al crear o modificar un evento. */
export interface EntradaEvento {
  tipo: string;
  titulo: string;
  todoElDia: boolean;
  inicio: string;
  fin: string | null;
  porcentaje: number;
  prioridad: number;
  lugar: string;
  idTercero: number | null;
  idContacto: number | null;
  asignados: number[];
  nota: string;
}

export interface CategoriaAgenda {
  clave: string;
  nombre: string;
  automatica: boolean;
}

export interface AutomaticosDia {
  dia: string;
  categoria: string;
  nombre: string;
  cantidad: number;
}

export interface VistaAgenda {
  desde: string;
  hasta: string;
  eventos: EventoAgenda[];
  automaticos: AutomaticosDia[];
  pendientes: { vencidos: number; hoy: number; proximos: number };
  categorias: CategoriaAgenda[];
  usuarios: Array<{ id: number; nombre: string }>;
  filtroUsuario: string;
  puedeVerTodos: boolean;
  truncado: boolean;
}

@Injectable({ providedIn: 'root' })
export class AgendaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/agenda';

  vista(desde: string, hasta: string, usuario: string): Promise<VistaAgenda> {
    const q = new URLSearchParams({ desde, hasta, usuario });
    return firstValueFrom(this.http.get<VistaAgenda>(`${this.base}?${q.toString()}`));
  }

  automaticos(
    desde: string,
    hasta: string,
    usuario: string,
    categoria: string,
  ): Promise<{ eventos: EventoAgenda[]; truncado: boolean }> {
    const q = new URLSearchParams({ desde, hasta, usuario });
    if (categoria) q.set('categoria', categoria);
    return firstValueFrom(
      this.http.get<{ eventos: EventoAgenda[]; truncado: boolean }>(
        `${this.base}/automaticos?${q.toString()}`,
      ),
    );
  }

  ficha(id: number): Promise<FichaEvento> {
    return firstValueFrom(this.http.get<FichaEvento>(`${this.base}/${id}`));
  }

  opciones(): Promise<OpcionesEvento> {
    return firstValueFrom(this.http.get<OpcionesEvento>(`${this.base}/opciones`));
  }

  terceros(q: string): Promise<TerceroAgenda[]> {
    return firstValueFrom(
      this.http.get<TerceroAgenda[]>(`${this.base}/terceros`, { params: { q } }),
    );
  }

  contactos(idTercero: number): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(
        `${this.base}/terceros/${idTercero}/contactos`,
      ),
    );
  }

  crear(e: EntradaEvento): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(this.base, e));
  }

  editar(id: number, e: EntradaEvento): Promise<{ id: number }> {
    return firstValueFrom(this.http.put<{ id: number }>(`${this.base}/${id}`, e));
  }

  mover(id: number, inicio: string, fin: string | null): Promise<{ id: number }> {
    return firstValueFrom(
      this.http.patch<{ id: number }>(`${this.base}/${id}/fechas`, { inicio, fin }),
    );
  }

  hecho(id: number, hecho: boolean): Promise<{ id: number }> {
    return firstValueFrom(this.http.patch<{ id: number }>(`${this.base}/${id}/hecho`, { hecho }));
  }

  eliminar(id: number): Promise<{ id: number }> {
    return firstValueFrom(this.http.delete<{ id: number }>(`${this.base}/${id}`));
  }
}
