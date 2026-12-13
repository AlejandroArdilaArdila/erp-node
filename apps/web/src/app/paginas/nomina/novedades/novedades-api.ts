import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../../nucleo/grilla/consulta-servidor';
import { BASE, pagina, type PaginaNomina } from '../comun/api-comun';

// ---- Novedades: incapacidades, licencias e inasistencias (T7a) ----

/** Tipo de la ruta: incapacitar, licencia o inasistencia. */
export type TipoNovedad = 'incapacitar' | 'licencia' | 'inasistencia';

export interface NovedadListado {
  tipo_id: number;
  tipo_novedad: 'Incapacidad' | 'Licencia' | 'Inasistencia';
  rowid: number;
  fk_user: number;
  nombre: string | null;
  cedula: string | null;
  fecha_inicio: string | null;
  /** Día de regreso (el primer día que vuelve a trabajar). */
  fecha_fin: string | null;
  dias: number;
  detalle_tipo: string;
  remunerado_texto: string;
  suspendido_texto: string;
  soportes: Array<{ name: string; url: string }>;
}

export const ORDENABLES_NOVEDADES = [
  'tipo_novedad',
  'nombre',
  'cedula',
  'fecha_inicio',
  'fecha_fin',
  'dias',
  'detalle_tipo',
  'remunerado_texto',
  'suspendido_texto',
];

export interface EmpleadoNovedad {
  rowid: number;
  fullname: string;
  statut: number;
  cedula: string | null;
}

export interface TipoLicencia {
  rowid: number;
  label: string;
  code: number | string;
}

/** Lo que tiene guardado una novedad (para editarla). */
export interface NovedadGuardada {
  tipo: TipoNovedad;
  id: number;
  idUsuario: number;
  inicio: string;
  regreso: string;
  dias: number;
  origen: number;
  pagoCompleto: boolean;
  tipoLicencia: number;
  concepto: string;
  remunerada: boolean;
  suspendida: boolean;
}

export interface FormularioNovedad {
  tipo: TipoNovedad;
  usuario_id: number;
  fecha_inicio: string;
  cantidad_dias: number;
  fecha_regreso?: string;
  origen_id?: number;
  pago_completo?: number;
  tipo_licencia_id?: number;
  concepto?: string;
  es_remunerado?: number;
  es_suspendido?: number;
}

export interface ResultadoNovedad {
  status: number;
  message: string;
  id?: number;
}

/** Llamadas a la API de nómina: novedades (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaNovedadesApi {
  private readonly http = inject(HttpClient);


  // Novedades
  async novedades(q: ConsultaServidor): Promise<{ filas: NovedadListado[]; total: number }> {
    return pagina(
      await firstValueFrom(
        this.http.post<PaginaNomina<NovedadListado>>(`${BASE}/novedades/listado`, q),
      ),
    );
  }
  async buscarEmpleadosNovedad(texto: string): Promise<EmpleadoNovedad[]> {
    const r = await firstValueFrom(
      this.http.post<PaginaNomina<EmpleadoNovedad>>(`${BASE}/novedades/usuarios`, {
        desde: 0,
        cantidad: 20,
        orden: { campo: 'fullname', descendente: false },
        filtros: [
          { campo: 'fullname', operador: 'contiene', valores: [texto] },
          { campo: 'statut', operador: 'igual', valores: [1] },
        ],
      }),
    );
    return r.rowData;
  }
  async tiposLicencia(idUsuario: number): Promise<TipoLicencia[]> {
    const r = await firstValueFrom(
      this.http.get<{ licencias: TipoLicencia[] }>(
        `${BASE}/novedades/empleado/${idUsuario}/licencias`,
      ),
    );
    return r.licencias;
  }
  /** Lo guardado de una novedad, de las listas del empleado. */
  async novedad(tipo: TipoNovedad, id: number, idUsuario: number): Promise<NovedadGuardada | null> {
    const dia = (v: unknown) => String(v ?? '').slice(0, 10);
    const base = {
      tipo,
      id,
      idUsuario,
      origen: 1,
      pagoCompleto: false,
      tipoLicencia: 0,
      concepto: '',
      remunerada: false,
      suspendida: false,
    };
    const ruta = `${BASE}/novedades/empleado/${idUsuario}`;
    if (tipo === 'incapacitar') {
      const r = await firstValueFrom(
        this.http.get<{ incapacidades: Array<Record<string, unknown>> }>(`${ruta}/incapacidades`),
      );
      const f = r.incapacidades.find((x) => Number(x['rowid']) === id);
      return f
        ? {
            ...base,
            inicio: dia(f['fechaInicio']),
            regreso: dia(f['fechaFin']),
            dias: Number(f['dias']),
            origen: Number(f['origen']) || 1,
            pagoCompleto: Number(f['pago_completo']) === 1,
          }
        : null;
    }
    if (tipo === 'licencia') {
      const r = await firstValueFrom(
        this.http.get<{ existencias: Array<Record<string, unknown>> }>(`${ruta}/licencias`),
      );
      const f = r.existencias.find((x) => Number(x['rowid']) === id);
      return f
        ? {
            ...base,
            inicio: dia(f['fecha_ida']),
            regreso: dia(f['fecha_vuelta']),
            dias: Number(f['dias_tomados']),
            tipoLicencia: Number(f['fk_object']),
          }
        : null;
    }
    const r = await firstValueFrom(
      this.http.get<{ existencias: Array<Record<string, unknown>> }>(`${ruta}/inasistencias`),
    );
    const f = r.existencias.find((x) => Number(x['rowid']) === id);
    return f
      ? {
          ...base,
          inicio: dia(f['fecha_inicio']),
          regreso: dia(f['fecha_fin']),
          dias: Number(f['dias']),
          concepto: String(f['concepto'] ?? ''),
          remunerada: Number(f['remunerado']) === 1,
          suspendida: Number(f['suspendido']) === 1,
        }
      : null;
  }
  async fechaRegresoNovedad(
    idUsuario: number,
    inicio: string,
    dias: number,
    excluir: boolean,
  ): Promise<string> {
    const r = await firstValueFrom(
      this.http.get<{ fecha_regreso: string }>(`${BASE}/novedades/fecha-regreso`, {
        params: { usuario_id: idUsuario, fecha_inicio: inicio, dias, excluir: excluir ? 1 : 0 },
      }),
    );
    return r.fecha_regreso;
  }
  guardarNovedad(f: FormularioNovedad): Promise<ResultadoNovedad> {
    return firstValueFrom(this.http.post<ResultadoNovedad>(`${BASE}/novedades`, f));
  }
  actualizarNovedad(
    tipo: TipoNovedad,
    id: number,
    f: FormularioNovedad,
  ): Promise<ResultadoNovedad> {
    return firstValueFrom(this.http.put<ResultadoNovedad>(`${BASE}/novedades/${tipo}/${id}`, f));
  }
  eliminarNovedad(tipo: TipoNovedad, id: number): Promise<ResultadoNovedad> {
    return firstValueFrom(this.http.delete<ResultadoNovedad>(`${BASE}/novedades/${tipo}/${id}`));
  }
}
