import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type TipoParametroPos =
  | 'sino'
  | 'entero'
  | 'texto'
  | 'textoLargo'
  | 'clave'
  | 'opciones'
  | 'cliente'
  | 'condicionPago'
  | 'categoria'
  | 'tipoFactura'
  | 'nivelPrecio';

export interface ParametroPos {
  clave: string;
  tipo: TipoParametroPos;
  grupo: string;
  etiqueta: string;
  ayuda: string | null;
  /** '' = sin valor; la API key siempre llega vacía. */
  valor: string;
  opciones?: Array<{ valor: string; texto: string; constante?: string }>;
  conFidelizacion?: boolean;
}

export interface FormularioConfiguracionPos {
  grupos: string[];
  parametros: ParametroPos[];
  receptor: { configurada: boolean; login: string | null; nombre: string | null };
  cliente: { id: number; nombre: string } | null;
}

const BASE = '/api/web/configuracion-pos';

@Injectable({ providedIn: 'root' })
export class ConfiguracionPosApi {
  private readonly http = inject(HttpClient);

  formulario(): Promise<FormularioConfiguracionPos> {
    return firstValueFrom(this.http.get<FormularioConfiguracionPos>(BASE));
  }

  clientes(q: string): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<Array<{ id: number; nombre: string }>>(`${BASE}/clientes`, { params: { q } }),
    );
  }

  guardar(valores: Record<string, string>): Promise<{ cambios: number; avisos: string[] }> {
    return firstValueFrom(this.http.put<{ cambios: number; avisos: string[] }>(BASE, { valores }));
  }
}
