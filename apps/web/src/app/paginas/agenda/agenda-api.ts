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
}
