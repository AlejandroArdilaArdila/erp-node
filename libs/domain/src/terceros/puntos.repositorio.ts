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
import { AppConfig } from '@erp/shared';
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
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly config: AppConfig,
  ) {}

  /**
   * sp_pos_actualizar_puntos_fidelizacion(cliente): vence sus lotes caducados y recalcula su
   * resumen. Con VENTA_POS_NATIVA, en TypeScript (`recalcular`), sin el procedimiento.
   */
  async actualizar(ej: LegacyEjecutor, idCliente: number): Promise<void> {
    if (!this.config.ventaPosNativa) {
      await ej.execute(sql`CALL sp_pos_actualizar_puntos_fidelizacion(${idCliente})`);
      return;
    }
    // p_socid <= 0 en el procedimiento es otra rama (lote): aquí solo se llama con un cliente.
    if (!(idCliente > 0)) return;
    await this.recalcular(ej, [idCliente], await this.hoy(ej));
  }

  /** Igual que `actualizar`, fuera de una transacción del llamador. */
  async actualizarFueraDeTransaccion(idCliente: number): Promise<void> {
    if (!this.config.ventaPosNativa) return this.actualizar(this.db, idCliente);
    // Las dos sentencias juntas (el procedimiento las corría en autocommit).
    await this.db.transaction((tx) => this.actualizar(tx, idCliente));
  }

  /** `CALL sp_pos_actualizar_puntos_fidelizacion(0)` (con VENTA_POS_NATIVA apagado). */
  async actualizarVencidosConProcedimiento(): Promise<void> {
    await this.db.execute(sql`CALL sp_pos_actualizar_puntos_fidelizacion(0)`);
  }

  /** `v_hoy DATE DEFAULT CURDATE()` del procedimiento (una sola fecha para todo el lote). */
  async hoy(ej: LegacyEjecutor = this.db): Promise<string> {
    const [filas] = await ej.execute(sql`SELECT CAST(CURDATE() AS CHAR) AS hoy`);
    return String((filas as unknown as Array<{ hoy: string }>)[0]?.hoy);
  }

  /**
   * Clientes que recalcula el procedimiento, ANTES de vencer (después la lista cambiaría):
   * con 0, los que tienen lotes por vencer o un resumen con fecha pasada; con un número negativo
   * o NULL, todos los que tienen resumen.
   */
  async clientesPorActualizar(idCliente: number | null, hoy: string): Promise<number[]> {
    const consulta =
      idCliente === 0
        ? sql`SELECT DISTINCT fk_client AS id FROM ${puntosFidelizacionDetalle}
               WHERE estado IN (1, 4) AND puntos_restante > 0 AND fecha_vencimiento < CAST(${hoy} AS DATE)
              UNION
              SELECT fk_client FROM ${puntosFidelizacion} WHERE fecha_vencimiento < CAST(${hoy} AS DATE)`
        : sql`SELECT DISTINCT fk_client AS id FROM ${puntosFidelizacion}`;
    const [filas] = await this.db.execute(consulta);
    return (filas as unknown as Array<{ id: number | string }>).map((f) => Number(f.id));
  }

  /**
   * Cuerpo de sp_pos_actualizar_puntos_fidelizacion para esos clientes: vence los lotes caducados
   * y recalcula el resumen con las mismas expresiones (todas las columnas son INT/DATETIME, así
   * que sus tablas temporales no cambian ningún valor).
   */
  async recalcular(ej: LegacyEjecutor, clientes: number[], hoy: string): Promise<void> {
    if (clientes.length === 0) return;
    const ids = sql.join(
      clientes.map((c) => sql`${c}`),
      sql`, `,
    );
    await ej.execute(sql`
      UPDATE ${puntosFidelizacionDetalle}
         SET puntos_vencido = puntos_vencido + puntos_restante, puntos_restante = 0, estado = 2
       WHERE estado IN (1, 4) AND puntos_restante > 0 AND fecha_vencimiento < CAST(${hoy} AS DATE)
         AND fk_client IN (${ids})`);
    await ej.execute(sql`
      UPDATE ${puntosFidelizacion} h
        LEFT JOIN (
          SELECT d.fk_client,
                 IFNULL(SUM(CASE WHEN d.estado IN (1, 4) THEN d.puntos_restante ELSE 0 END), 0) AS disponibles,
                 IFNULL(SUM(d.puntos_vencido), 0) AS vencidos,
                 MIN(CASE WHEN d.estado IN (1, 4) AND d.puntos_restante > 0 THEN d.fecha_vencimiento END) AS fecha_prox
            FROM ${puntosFidelizacionDetalle} d
           WHERE d.fk_client IN (${ids})
           GROUP BY d.fk_client
        ) a ON a.fk_client = h.fk_client
         SET h.puntos_acomulados = IFNULL(a.disponibles, 0),
             h.puntos_vencidos = IFNULL(a.vencidos, 0),
             h.proximos_vencer = IF(a.fecha_prox IS NULL, 0, IFNULL((
                 SELECT SUM(d2.puntos_restante) FROM ${puntosFidelizacionDetalle} d2
                  WHERE d2.fk_client = h.fk_client AND d2.estado IN (1, 4) AND d2.puntos_restante > 0
                    AND DATE(d2.fecha_vencimiento) = DATE(a.fecha_prox)), 0)),
             h.fecha_vencimiento = a.fecha_prox
       WHERE h.fk_client IN (${ids})`);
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
