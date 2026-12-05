import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { z } from 'zod';
import { ids, separarParametros } from './filtros-ventas.js';
import { type CategoriaInforme, esquemaTipoCliente } from './ventas-mensuales-cliente.filtros.js';
import {
  camposComparativo,
  type ComparativoVentasFila,
  ComparativoVentasRepositorio,
  type MetricaComparativo,
  type ModoComparativo,
  type TotalesComparativoVentas,
} from './comparativo-ventas.repositorio.js';

/** Parámetros del Comparativo de ventas año vs año. */
export const esquemaParametrosComparativo = z
  .object({
    /** Una fila por cliente o por producto. */
    modo: z.enum(['cliente', 'producto']).default('cliente'),
    /** Monto con IVA o cantidad. */
    metrica: z.enum(['monto', 'cantidad']).default('monto'),
    /** Años a comparar (por defecto el actual); la variación es la del mayor frente al siguiente. */
    anios: z.array(z.number().int().min(2000).max(2100)).max(10).default([]),
    /** Meses de cada año que se suman (por defecto el actual). */
    meses: z.array(z.number().int().min(1).max(12)).max(12).default([]),
    /** Categorías de CLIENTE (en los dos modos). */
    categorias: ids,
    tipoCliente: esquemaTipoCliente,
  })
  .strict();
export type ParametrosComparativo = z.infer<typeof esquemaParametrosComparativo>;

export interface ResultadoComparativoVentas {
  filas: ComparativoVentasFila[];
  total: number;
  totales: TotalesComparativoVentas;
  /** Lo que se consultó (columnas de la grilla): años de mayor a menor, meses de menor a mayor. */
  anios: number[];
  meses: number[];
  modo: ModoComparativo;
  metrica: MetricaComparativo;
}

/**
 * Informe "Comparativo de ventas año vs año" de la aplicación web (reemplaza
 * custom/informes/src/informes/comparativo_ventas_anual.php: la grilla y el selector de categorías
 * de cliente). Permiso: informes.informes.ver_informe_comparativoVentasYvY. La exportación a Excel
 * (anual y trimestral) sigue en Dolibarr.
 */
@Injectable()
export class ComparativoVentasService {
  constructor(private readonly repositorio: ComparativoVentasRepositorio) {}

  async consultar(entity: number, entrada: unknown): Promise<ResultadoComparativoVentas> {
    const { grilla, parametros } = separarParametros<ParametrosComparativo>(
      entrada,
      esquemaParametrosComparativo,
    );
    // Hora local (TZ del proceso), como los valores por defecto de la pantalla.
    const hoy = new Date();
    const anios = [
      ...new Set(parametros.anios.length ? parametros.anios : [hoy.getFullYear()]),
    ].sort((a, b) => b - a);
    const meses = [
      ...new Set(parametros.meses.length ? parametros.meses : [hoy.getMonth() + 1]),
    ].sort((a, b) => a - b);
    const consulta = validarConsulta(camposComparativo(anios, meses), grilla);
    const r = await this.repositorio.consultar(consulta, entity, {
      modo: parametros.modo,
      metrica: parametros.metrica,
      anios,
      meses,
      categorias: parametros.categorias,
      tipoCliente: parametros.tipoCliente,
    });
    return { ...r, anios, meses, modo: parametros.modo, metrica: parametros.metrica };
  }

  /** Categorías de cliente para el selector del encabezado. */
  categorias(entity: number): Promise<CategoriaInforme[]> {
    return this.repositorio.categoriasCliente(entity);
  }
}
