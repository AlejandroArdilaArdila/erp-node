import { Injectable } from '@nestjs/common';
import { type CiudadDian, DiccionariosRepositorio } from './diccionarios.repositorio.js';

export type { CiudadDian };

/** Grupos de retención excluidos para una clasificación tributaria. */
export interface ExclusionRetencion {
  ica: boolean;
  iva: boolean;
  fuente: boolean;
}

/** Grupos de cuenta de retención (integros_exclusiones_grupo_cuenta.fk_grupo_cuenta). */
const GRUPO = { ica: 9, iva: 10, fuente: 11 } as const;

const unicos = <T>(valores: T[]) => [...new Set(valores)];

/**
 * Diccionarios de Dolibarr para otros dominios. Las búsquedas por código
 * replican el `belongsTo` de Eloquent en apipos: si un código se repite en el
 * diccionario, gana la ÚLTIMA fila (por rowid).
 */
@Injectable()
export class DiccionariosService {
  constructor(private readonly diccionarios: DiccionariosRepositorio) {}

  /** Ciudad DIAN por código (llx_c_ciudades_fe.code). */
  async ciudadesPorCodigos(codigos: string[]): Promise<Map<string, CiudadDian>> {
    const filas = await this.diccionarios.ciudadesPorCodigos(unicos(codigos));
    return new Map(filas.map((c) => [c.code ?? '', c]));
  }

  /** Ciudad DIAN con ese código (la primera si se repite), o null. */
  ciudadPorCodigo(codigo: string): Promise<CiudadDian | null> {
    return this.diccionarios.ciudadPorCodigo(codigo);
  }

  /** rowid de llx_c_departamento por su código, o null. */
  departamentoPorCodigo(codigo: string): Promise<number | null> {
    return this.diccionarios.departamentoPorCodigo(codigo);
  }

  /** Agrupación CIIU por código (null si la fila no tiene agrupación). */
  async agrupacionesCiiu(codigos: string[]): Promise<Map<string, number | null>> {
    const filas = await this.diccionarios.ciiuPorCodigos(unicos(codigos));
    return new Map(filas.map((c) => [c.codigo, c.agrupacion]));
  }

  async mediosPago(ids: number[]): Promise<Map<number, string | null>> {
    const filas = await this.diccionarios.mediosPagoPorIds(unicos(ids));
    return new Map(filas.map((m) => [m.id, m.nombre]));
  }

  async terminosPago(ids: number[]): Promise<Map<number, string | null>> {
    const filas = await this.diccionarios.terminosPagoPorIds(unicos(ids));
    return new Map(filas.map((t) => [t.id, t.nombre]));
  }

  /** Días de plazo (nbjour) de cada condición de pago, por rowid. */
  async diasTerminosPago(): Promise<Map<number, number | null>> {
    const filas = await this.diccionarios.diasTerminosPago();
    return new Map(filas.map((t) => [t.id, t.dias]));
  }

  /** Nombre de cada clasificación tributaria por rowid. */
  async clasificacionesTributarias(): Promise<Map<number, string>> {
    const filas = await this.diccionarios.clasificacionesTributarias();
    return new Map(filas.map((c) => [c.id, c.nombre]));
  }

  /**
   * Retenciones que NO se aplican en ventas a cada clasificación tributaria de
   * tercero (getGruposCuentaExcluidos() de Integros, ámbito 'tercero').
   */
  async exclusionesRetencionVentaTercero(): Promise<Map<number, ExclusionRetencion>> {
    const resultado = new Map<number, ExclusionRetencion>();
    for (const { clasificacion, grupo } of await this.diccionarios.exclusionesVentaTercero()) {
      const actual = resultado.get(clasificacion) ?? { ica: false, iva: false, fuente: false };
      if (grupo === GRUPO.ica) actual.ica = true;
      if (grupo === GRUPO.iva) actual.iva = true;
      if (grupo === GRUPO.fuente) actual.fuente = true;
      resultado.set(clasificacion, actual);
    }
    return resultado;
  }
}
