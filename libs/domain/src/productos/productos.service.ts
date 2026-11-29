import { Injectable } from '@nestjs/common';
import { ProductosRepositorio } from './productos.repositorio.js';

interface ServicioLegado {
  rowid: number;
  ref: string;
  label: string;
}

/** Respuesta de POST entradasalidas/serviciosCorresponsal (contrato apipos). */
export interface ServiciosCorresponsalLegado {
  status: 0;
  consignacion: ServicioLegado[];
  retiro: ServicioLegado[];
  /** Marcados como consignación y retiro a la vez: el POS no sabe cuál usar. */
  mal_configurado: ServicioLegado[];
}

/** Datos de productos para otros dominios, que no consultan llx_product directamente. */
@Injectable()
export class ProductosService {
  constructor(private readonly productos: ProductosRepositorio) {}

  /**
   * `label` de cada producto pedido. Los que no existen no aparecen en el mapa.
   * Los ids repetidos se consultan una sola vez.
   */
  async etiquetasPorIds(ids: number[]): Promise<Map<number, string>> {
    const filas = await this.productos.etiquetasPorIds([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.etiqueta]));
  }

  /**
   * Réplica de EntradasalidasService::serviciosCorresponsal (apipos): servicios
   * de corresponsal bancario agrupados por tipo.
   */
  async serviciosCorresponsal(): Promise<ServiciosCorresponsalLegado> {
    const respuesta: ServiciosCorresponsalLegado = {
      status: 0,
      consignacion: [],
      retiro: [],
      mal_configurado: [],
    };
    for (const s of await this.productos.serviciosCorresponsal()) {
      const item = { rowid: s.id, ref: s.ref, label: s.etiqueta };
      // !empty(): 0 y NULL son falsos.
      const esConsignacion = !!s.consignacion;
      const esRetiro = !!s.retiro;
      if (esConsignacion && esRetiro) respuesta.mal_configurado.push(item);
      else if (esConsignacion) respuesta.consignacion.push(item);
      else if (esRetiro) respuesta.retiro.push(item);
    }
    return respuesta;
  }
}
