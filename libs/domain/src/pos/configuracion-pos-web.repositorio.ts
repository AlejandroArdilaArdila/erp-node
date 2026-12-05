import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/** Un cambio de la auditoría global de integros ({campo, etiqueta, antes, despues}). */
export interface CambioConfiguracionPos {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Escrituras propias de Configuración del POS (las constantes las guarda ConstantesService). */
@Injectable()
export class ConfiguracionPosWebRepositorio {
  /**
   * Auditoría global de integros, módulo config_pos (integrosConfigPosTabsAuditoria('configuracion')):
   * el "documento" es la entidad y la página es la de Configuración POS; sin evento de agenda.
   */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      idUsuario: number;
      ahora: string;
      cambios: CambioConfiguracionPos[];
      card?: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('config_pos', ${a.card ?? '/custom/integrospos/admin/pos.php'}, 'config_pos', ${a.entidad}, NULL,
        ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
