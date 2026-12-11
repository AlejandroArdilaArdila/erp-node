import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { validarConsulta } from '@erp/database';
import {
  CAMPOS_PROMOCION_TIENDA,
  type PromocionTiendaFila,
  PromocionesTiendaRepositorio,
  type ResumenPromocionesTienda,
} from './promociones-tienda.repositorio.js';

const IDS = z.object({ ids: z.array(z.number().int().positive()).min(1).max(50) });

/**
 * Promociones de la tienda en línea (reemplaza la consulta de custom/integrosecommerce/
 * promociones.php): cada promoción de integros, si se envía (solo descuento porcentual) y su estado
 * en la tienda. Las activas y las que cambian las envía la tarea de envío (salvo
 * INTEGROSECOMMERCE_PROMOCIONES_MANUAL); enviar ya o borrar de la tienda van por ColaTiendaService.
 */
@Injectable()
export class PromocionesTiendaService {
  constructor(private readonly repositorio: PromocionesTiendaRepositorio) {}

  consultar(entrada: unknown): Promise<{ filas: PromocionTiendaFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_PROMOCION_TIENDA, entrada));
  }

  /** Las promociones elegidas para enviar ya (máximo 50, existentes), ordenadas. */
  async paraEnviar(entrada: unknown): Promise<number[]> {
    const r = IDS.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: 'Seleccione entre 1 y 50 promociones.' });
    }
    const ids = [...new Set(r.data.ids)].sort((a, b) => a - b);
    if ((await this.repositorio.existentes(ids)) !== ids.length) {
      throw new NotFoundException({ error: 'Alguna de las promociones no existe.' });
    }
    return ids;
  }

  async resumen(): Promise<ResumenPromocionesTienda & { envioManual: boolean }> {
    const [r, envioManual] = await Promise.all([
      this.repositorio.resumen(),
      this.repositorio.envioManual(),
    ]);
    return { ...r, envioManual };
  }
}
