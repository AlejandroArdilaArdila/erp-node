import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type MetodoActivo = 'linea_recta' | 'suma_digitos' | 'saldo_decreciente' | 'por_produccion';

export const METODOS_ACTIVO: Array<{ valor: MetodoActivo; texto: string }> = [
  { valor: 'linea_recta', texto: 'Línea recta' },
  { valor: 'suma_digitos', texto: 'Suma de dígitos' },
  { valor: 'saldo_decreciente', texto: 'Saldo decreciente (doble)' },
  { valor: 'por_produccion', texto: 'Por producción' },
];

export interface ActivoFijoFila {
  id: number;
  ref: string;
  label: string;
  tipos: string;
  esVehiculo: boolean;
  esInmueble: boolean;
  aplicaPoliza: boolean;
  esMaquinaria: boolean;
  esComputo: boolean;
  metodo: MetodoActivo;
  metodoTexto: string;
  responsable: string;
  centroCosto: string;
  fechaIngreso: string | null;
  vidaUtil: number;
  valor: string;
  depreciacionContabilizada: string;
  valorLibros: string;
  periodos: number;
  contabilizados: number;
  creador: string;
  estado: number;
  estadoTexto: string;
}

export interface ActivoFijo {
  id: number;
  ref: string;
  label: string;
  descripcion: string;
  fechaIngreso: string | null;
  vidaUtil: number;
  valor: string;
  salvamento: string;
  idResponsable: number | null;
  idCentroCosto: number | null;
  cuentaActivo: string;
  cuentaDepAcumulada: string;
  cuentaGasto: string;
  esVehiculo: number;
  idVehiculo: number;
  esInmueble: number;
  idInmueble: number;
  aplicaPoliza: number;
  idPoliza: number;
  esMaquinaria: number;
  esComputo: number;
  metodo: MetodoActivo;
  capacidad: string | null;
  unidad: string | null;
  fechaInicioDeprec: string | null;
  estado: number;
}

export interface CuotaActivo {
  id: number;
  periodo: number;
  fechaInicio: string;
  fechaFin: string;
  valorLibrosInicio: string | null;
  depreciacionPeriodo: string | null;
  depreciacionAcumulada: string | null;
  valorLibrosFin: string | null;
  tasa: string | null;
  unidades: string | null;
  estado: number;
}

export interface FichaActivoFijo {
  activo: ActivoFijo;
  cronograma: CuotaActivo[];
  /** Por qué no se pueden cambiar los datos de la depreciación (o null). */
  bloqueo: string | null;
}

export interface Opcion {
  id: number;
  nombre: string;
}

export interface CatalogosActivoFijo {
  responsables: Opcion[];
  centrosCosto: Opcion[];
  centroCostoObligatorio: boolean;
  cuentas: Array<{ codigo: string; nombre: string }>;
  prefijosDepAcumulada: string[];
  prefijosGasto: string[];
  vehiculos: Opcion[];
  inmuebles: Opcion[];
  polizas: Opcion[];
  mascara: string;
}

/** Lo que se manda al guardar (montos como texto decimal). */
export interface EntradaActivoFijo {
  label: string;
  descripcion: string;
  fechaIngreso: string | null;
  vidaUtil: number;
  valor: string;
  salvamento: string;
  idResponsable: number | null;
  idCentroCosto: number | null;
  cuentaActivo: string;
  cuentaDepAcumulada: string;
  cuentaGasto: string;
  esVehiculo: boolean;
  idVehiculo: number | null;
  esInmueble: boolean;
  idInmueble: number | null;
  aplicaPoliza: boolean;
  idPoliza: number | null;
  esMaquinaria: boolean;
  esComputo: boolean;
  metodo: MetodoActivo;
  capacidad: string | null;
  unidad: string;
  fechaInicioDeprec: string | null;
  activo: boolean;
}

const BASE = '/api/web/contabilidad/activos-fijos';

@Injectable({ providedIn: 'root' })
export class ActivosFijosApi {
  private readonly http = inject(HttpClient);

  lista(): Promise<ActivoFijoFila[]> {
    return firstValueFrom(this.http.get<ActivoFijoFila[]>(BASE));
  }

  catalogos(): Promise<CatalogosActivoFijo> {
    return firstValueFrom(this.http.get<CatalogosActivoFijo>(`${BASE}/catalogos`));
  }

  ficha(id: number): Promise<FichaActivoFijo> {
    return firstValueFrom(this.http.get<FichaActivoFijo>(`${BASE}/${id}`));
  }

  crear(e: EntradaActivoFijo): Promise<FichaActivoFijo & { mensaje: string }> {
    return firstValueFrom(this.http.post<FichaActivoFijo & { mensaje: string }>(BASE, e));
  }

  actualizar(id: number, e: EntradaActivoFijo): Promise<FichaActivoFijo & { mensaje: string }> {
    return firstValueFrom(
      this.http.put<FichaActivoFijo & { mensaje: string }>(`${BASE}/${id}`, e),
    );
  }
}

/** Registros que se asocian a un activo fijo. */
export type TipoRegistro = 'inmuebles' | 'vehiculos' | 'polizas';

export interface RegistroActivo {
  id: number;
  tipo: TipoRegistro;
  ref: string;
  estado: number;
  descripcion: string | null;
  notaria: string | null;
  direccion: string | null;
  marca: string | null;
  modelo: number | null;
  cilindraje: string | null;
  color: string | null;
  numeroMatricula: string | null;
  fechaMatricula: string | null;
  fechaLicencia: string | null;
  aseguradora: string | null;
  montoAsegurado: string | null;
  fechaInicial: string | null;
  fechaFinal: string | null;
}

export interface RegistroActivoFila extends RegistroActivo {
  fechaCreacion: string | null;
  creador: string | null;
  modificador: string | null;
  activos: number;
  estadoTexto: string;
  vigencia: string;
}

export interface FichaRegistroActivo {
  registro: RegistroActivo;
  activos: Array<{ id: number; ref: string; label: string }>;
}

const RUTA_REGISTRO: Record<TipoRegistro, string> = {
  inmuebles: '/api/web/contabilidad/activos-inmuebles',
  vehiculos: '/api/web/contabilidad/activos-vehiculos',
  polizas: '/api/web/contabilidad/activos-polizas',
};

@Injectable({ providedIn: 'root' })
export class RegistrosActivosApi {
  private readonly http = inject(HttpClient);

  lista(tipo: TipoRegistro): Promise<RegistroActivoFila[]> {
    return firstValueFrom(this.http.get<RegistroActivoFila[]>(RUTA_REGISTRO[tipo]));
  }

  ficha(tipo: TipoRegistro, id: number): Promise<FichaRegistroActivo> {
    return firstValueFrom(this.http.get<FichaRegistroActivo>(`${RUTA_REGISTRO[tipo]}/${id}`));
  }

  guardar(
    tipo: TipoRegistro,
    id: number | null,
    cuerpo: Record<string, unknown>,
  ): Promise<FichaRegistroActivo & { mensaje: string }> {
    return firstValueFrom(
      id === null
        ? this.http.post<FichaRegistroActivo & { mensaje: string }>(RUTA_REGISTRO[tipo], cuerpo)
        : this.http.put<FichaRegistroActivo & { mensaje: string }>(
            `${RUTA_REGISTRO[tipo]}/${id}`,
            cuerpo,
          ),
    );
  }
}
