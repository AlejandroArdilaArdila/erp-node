import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { z } from 'zod';
import { ConfigInformesService } from '../costos/config-informes.service.js';
import { FECHA, ids, separarParametros } from './filtros-ventas.js';
import { type CategoriaInforme, esquemaTipoCliente } from './ventas-mensuales-cliente.filtros.js';
import {
  CAMPOS_VENTAS_MENSUALES_CLIENTE,
  type ParametrosConsultaMensual,
  type TotalesVentasMensualesCliente,
  type VentaMensualClienteFila,
  VentasMensualesClienteRepositorio,
} from './ventas-mensuales-cliente.repositorio.js';

/**
 * Parámetros de Ventas mensuales por cliente: un año completo (`modo: 'anio'`, por defecto el
 * actual) o un rango de fechas (`modo: 'rango'`, ambas incluidas). Los meses de un rango que cruza
 * de año se suman en la misma columna (ene…dic), como en el original.
 */
export const esquemaParametrosVentasMensuales = z
  .object({
    modo: z.enum(['anio', 'rango']).default('anio'),
    anio: z.number().int().min(2000).max(2100).optional(),
    fechaDesde: z.string().regex(FECHA).optional(),
    fechaHasta: z.string().regex(FECHA).optional(),
    /** Categorías de PRODUCTO: solo las líneas de productos de esas categorías. */
    categorias: ids,
    tipoCliente: esquemaTipoCliente,
    /** Centros de costo (solo si MAIN_INFO_COSTCENTER está activo). */
    centrosCosto: ids,
  })
  .strict()
  .refine((p) => p.modo === 'anio' || (p.fechaDesde && p.fechaHasta), {
    message: 'el rango necesita fechaDesde y fechaHasta',
    path: ['fechaDesde'],
  })
  .refine((p) => p.modo === 'anio' || p.fechaDesde! <= p.fechaHasta!, {
    message: 'fechaDesde debe ser anterior o igual a fechaHasta',
    path: ['fechaDesde'],
  });
export type ParametrosVentasMensuales = z.infer<typeof esquemaParametrosVentasMensuales>;

/** Año actual en hora local (TZ del proceso). */
const anioActual = () => new Date().getFullYear();

/**
 * Informe "Ventas mensuales por cliente" de la aplicación web (reemplaza
 * custom/informes/src/informes/ventas_mensuales_cliente.php: la grilla y el selector de
 * categorías). Permiso: informes.informes.ver_informe_compras_cliente (el del menú en Dolibarr).
 * La exportación a Excel sigue en Dolibarr.
 */
@Injectable()
export class VentasMensualesClienteService {
  constructor(
    private readonly repositorio: VentasMensualesClienteRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  async consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: VentaMensualClienteFila[];
    total: number;
    totales: TotalesVentasMensualesCliente;
  }> {
    const { grilla, parametros } = separarParametros<ParametrosVentasMensuales>(
      entrada,
      esquemaParametrosVentasMensuales,
    );
    const consulta = validarConsulta(CAMPOS_VENTAS_MENSUALES_CLIENTE, grilla);
    const anio = parametros.anio ?? anioActual();
    const periodo: ParametrosConsultaMensual = {
      fechaDesde: parametros.modo === 'rango' ? parametros.fechaDesde! : `${anio}-01-01`,
      fechaHasta: parametros.modo === 'rango' ? parametros.fechaHasta! : `${anio}-12-31`,
      categorias: parametros.categorias,
      tipoCliente: parametros.tipoCliente,
      centrosCosto: parametros.centrosCosto,
    };
    const [centroCostoActivo, extras] = await Promise.all([
      this.config.centroCostoActivo(),
      this.config.columnas('facture_extrafields'),
    ]);
    return this.repositorio.consultar(consulta, entity, periodo, {
      centroCostoActivo,
      columnaAlmacenVenta: extras.has('fk_almacen_venta'),
    });
  }

  /** Categorías de producto para el selector del encabezado. */
  categorias(entity: number): Promise<CategoriaInforme[]> {
    return this.repositorio.categoriasProducto(entity);
  }
}
