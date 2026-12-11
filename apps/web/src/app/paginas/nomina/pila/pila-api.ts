import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { descargarArchivo } from '../../../nucleo/descargar-archivo';
import { BASE } from '../comun/api-comun';

/** Entidad de seguridad social del mes con su código PILA (pila/revisar). */
export interface EntidadPila {
  rowid: number;
  tipo: 'AFP' | 'EPS' | 'CAJA' | 'ARL' | string;
  nombre: string;
  codigo_pila: string;
  sugerido: string;
  empleados: number;
}

/** Datos de la empresa para la planilla (constantes NOMINA_PILA_*). */
export interface ConfigPila {
  actividad_arl: string;
  horas_dia: number;
  tipo_aportante: string;
  centro_trabajo: number;
}

/** Revisión de la planilla PILA del mes. */
export interface RevisionPila {
  status: number;
  avisos: string[];
  faltan_codigos: number[];
  resumen: {
    cotizantes: number;
    lineas: number;
    total_ibc: number;
    periodo_pension: string;
    periodo_salud: string;
  } | null;
  borrador: boolean;
  archivo: string;
  aportes_empleador: { pension: number; caja: number; arl: number } | null;
  entidades: EntidadPila[];
  config: ConfigPila;
  puede_configurar: boolean;
}

/** Llamadas a la API de nómina: planilla PILA (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaPilaApi {
  private readonly http = inject(HttpClient);

  revisarPila(anio: number, mes: number): Promise<RevisionPila> {
    return firstValueFrom(
      this.http.post<RevisionPila>(`${BASE}/provisiones/pila/revisar`, { year: anio, month: mes }),
    );
  }
  guardarConfigPila(cambios: {
    codigos: Record<number, string>;
    config: Partial<Record<keyof ConfigPila, string>>;
  }): Promise<{ status: number; msg: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; msg: string }>(`${BASE}/provisiones/pila/config`, cambios),
    );
  }
  descargarPila(anio: number, mes: number): Promise<void> {
    return descargarArchivo(
      this.http,
      `${BASE}/provisiones/pila/archivo?year=${anio}&month=${mes}`,
    );
  }
}
