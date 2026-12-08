import { Injectable, Logger } from '@nestjs/common';
import { ProvisionesService } from '../provisiones/provisiones.service.js';

export interface ResultadoRecalculoProvision {
  status: boolean;
  msg: string;
}

const logger = new Logger('RecalculoProvisionNomina');

/**
 * Recálculo de la provisión del empleador de un mes (ProvisionesNomina::recalcularMes de
 * custom/nomina/services/ProvisionesNomina.service.php), que Dolibarr hace después de guardar o
 * eliminar una nómina. Se llama DESPUÉS del commit de la nómina: si el recálculo falla, la nómina
 * ya quedó guardada y se responde que no se recalculó (se puede recalcular desde Provisiones).
 */
@Injectable()
export class RecalculoProvisionNomina {
  /**
   * Recalcula la fila APR del mes. Es una propiedad (no un método con dependencias privadas) para
   * que el contrato con la nómina sea solo esta función.
   */
  readonly recalcularMes: (
    anio: number,
    mes: number,
    idUsuario: number,
    origen: string,
  ) => Promise<ResultadoRecalculoProvision>;

  constructor(provisiones: ProvisionesService) {
    this.recalcularMes = async (anio, mes, idUsuario, origen) => {
      try {
        const r = await provisiones.recalcularMes(anio, mes, idUsuario, origen);
        return { status: r.status, msg: r.msg };
      } catch (e) {
        const mm = String(mes).padStart(2, '0');
        logger.error(
          `Recalculando la provisión ${anio}-${mm} (${origen}): ${e instanceof Error ? e.message : String(e)}`,
        );
        return {
          status: false,
          msg: `No se pudo recalcular la provisión de ${anio}-${mm}: recalcúlela desde Provisiones.`,
        };
      }
    };
  }
}
