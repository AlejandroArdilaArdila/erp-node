import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import {
  CAMPOS_RESUMEN_VENTAS,
  ResumenVentasRepositorio,
  type ResumenVentasFila,
} from './resumen-ventas.repositorio.js';

/**
 * Informe "Resumen de ventas" de la aplicación web (reemplaza
 * custom/informes/src/informes/resumen_ventas.php y su API listResumenVentas): facturación por año
 * y mes con cantidad de facturas, total y promedio. Permiso:
 * informes.informes.ver_informe_resumen_ventas (el controlador). La exportación a Excel sigue en
 * Dolibarr por ahora.
 */
@Injectable()
export class ResumenVentasService {
  constructor(private readonly repositorio: ResumenVentasRepositorio) {}

  consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ResumenVentasFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_RESUMEN_VENTAS, entrada), entity);
  }
}
