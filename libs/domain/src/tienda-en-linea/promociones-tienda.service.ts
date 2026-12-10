import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import {
  CAMPOS_PROMOCION_TIENDA,
  type PromocionTiendaFila,
  PromocionesTiendaRepositorio,
  type ResumenPromocionesTienda,
} from './promociones-tienda.repositorio.js';

/**
 * Promociones de la tienda en línea (reemplaza la consulta de custom/integrosecommerce/
 * promociones.php): cada promoción de integros, si se envía (solo descuento porcentual) y su estado
 * en la tienda. Enviarlas o borrarlas de la tienda sigue en el ERP actual; las activas y las que
 * cambian las envía su tarea programada (salvo INTEGROSECOMMERCE_PROMOCIONES_MANUAL).
 */
@Injectable()
export class PromocionesTiendaService {
  constructor(private readonly repositorio: PromocionesTiendaRepositorio) {}

  consultar(entrada: unknown): Promise<{ filas: PromocionTiendaFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_PROMOCION_TIENDA, entrada));
  }

  async resumen(): Promise<ResumenPromocionesTienda & { envioManual: boolean }> {
    const [r, envioManual] = await Promise.all([
      this.repositorio.resumen(),
      this.repositorio.envioManual(),
    ]);
    return { ...r, envioManual };
  }
}
