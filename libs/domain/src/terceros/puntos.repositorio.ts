import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  puntosFidelizacion,
  puntosFidelizacionDetalle,
  puntosFidelizacionRedimidos,
} from '@erp/database';
import { and, asc, eq, gt, gte, inArray, sql } from 'drizzle-orm';

/** Lote de puntos que todavía se puede redimir. */
export interface LotePuntos {
  id: number;
  restante: number;
  redimidos: number;
}

/** Puntos de fidelización: lotes por factura, resumen por cliente y redenciones. */
@Injectable()
export class PuntosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** `CALL sp_pos_actualizar_puntos_fidelizacion(cliente)`: vence y recalcula su resumen. */
  async actualizar(ej: LegacyEjecutor, idCliente: number): Promise<void> {
    await ej.execute(sql`CALL sp_pos_actualizar_puntos_fidelizacion(${idCliente})`);
  }

  /** Igual que `actualizar`, con su propia conexión (el procedimiento confirma sus cambios). */
  async actualizarFueraDeTransaccion(idCliente: number): Promise<void> {
    await this.actualizar(this.db, idCliente);
  }

  /** Resumen de puntos del cliente (la primera fila), o null. */
  async resumen(idCliente: number) {
    const [fila] = await this.db
      .select({
        acumulados: puntosFidelizacion.puntosAcomulados,
        proximosVencer: puntosFidelizacion.proximosVencer,
        fechaVencimiento: puntosFidelizacion.fechaVencimiento,
      })
      .from(puntosFidelizacion)
      .where(eq(puntosFidelizacion.fkClient, idCliente))
      .orderBy(asc(puntosFidelizacion.id))
      .limit(1);
    return fila ?? null;
  }

  /** Lote de puntos que generó la factura (el primero), o null. */
  async loteDeFactura(idFactura: number) {
    const [fila] = await this.db
      .select({
        cantidad: puntosFidelizacionDetalle.cantidadPuntos,
        redimidos: puntosFidelizacionDetalle.puntosRedimidos,
      })
      .from(puntosFidelizacionDetalle)
      .where(eq(puntosFidelizacionDetalle.fkFacture, idFactura))
      .orderBy(asc(puntosFidelizacionDetalle.id))
      .limit(1);
    return fila ?? null;
  }

  /** puntos_acomulados del resumen del cliente (la primera fila), o 0. */
  async redimibles(ej: LegacyEjecutor, idCliente: number): Promise<number> {
    const [fila] = await ej
      .select({ puntos: puntosFidelizacion.puntosAcomulados })
      .from(puntosFidelizacion)
      .where(eq(puntosFidelizacion.fkClient, idCliente))
      .orderBy(asc(puntosFidelizacion.id))
      .limit(1);
    return fila?.puntos ?? 0;
  }

  /**
   * Lotes vigentes (estado 1 o 4) con puntos y que vencen desde `desde`, del
   * más próximo a vencer al más lejano, BLOQUEADOS (FOR UPDATE) hasta el commit.
   */
  async lotesParaRedimir(tx: LegacyTx, idCliente: number, desde: string): Promise<LotePuntos[]> {
    return tx
      .select({
        id: puntosFidelizacionDetalle.id,
        restante: puntosFidelizacionDetalle.puntosRestante,
        redimidos: puntosFidelizacionDetalle.puntosRedimidos,
      })
      .from(puntosFidelizacionDetalle)
      .where(
        and(
          inArray(puntosFidelizacionDetalle.estado, [1, 4]),
          eq(puntosFidelizacionDetalle.fkClient, idCliente),
          gt(puntosFidelizacionDetalle.puntosRestante, 0),
          gte(puntosFidelizacionDetalle.fechaVencimiento, desde),
        ),
      )
      .orderBy(asc(puntosFidelizacionDetalle.fechaVencimiento), asc(puntosFidelizacionDetalle.id))
      .for('update');
  }

  async actualizarLote(
    tx: LegacyTx,
    id: number,
    cambios: { restante: number; redimidos: number; estado: number },
  ): Promise<void> {
    await tx
      .update(puntosFidelizacionDetalle)
      .set({
        puntosRestante: cambios.restante,
        puntosRedimidos: cambios.redimidos,
        estado: cambios.estado,
      })
      .where(eq(puntosFidelizacionDetalle.id, id));
  }

  async registrarRedencion(
    tx: LegacyTx,
    r: { idUsuario: number; idCliente: number; idProducto: number; fecha: string; puntos: number },
  ): Promise<void> {
    await tx.insert(puntosFidelizacionRedimidos).values({
      fkUser: r.idUsuario,
      fkClient: r.idCliente,
      fkProduct: r.idProducto,
      fecha: r.fecha,
      puntos: r.puntos,
    });
  }
}
