import { Inject, Injectable } from '@nestjs/common';
import { aperturasCaja, entradasSalidasPos, LEGACY_DB, type LegacyDb } from '@erp/database';
import { and, asc, between, eq, sql, type SQL } from 'drizzle-orm';

/** Entrada o salida de efectivo, con el ref_local de su apertura. */
export interface MovimientoCaja {
  id: number;
  ref: string | null;
  monto: number;
  tipo: number;
  fecha: string;
  descripcion: string;
  refLocal: string | null;
  idCliente: number | null;
  idProducto: number | null;
  /** Texto de la columna JSON, tal como lo recibe PDO. */
  metodosPago: string | null;
  refLocalApertura: string | null;
}

export interface FiltroMovimientos {
  idApertura?: number;
  idUsuario?: number;
  /** Solo movimientos de aperturas con estado 1 (abiertas). */
  soloAperturasAbiertas: boolean;
}

/** Acceso a llx_pos_entrada_salidas. Solo lectura por ahora. */
@Injectable()
export class MovimientosCajaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Movimientos filtrados, por fecha (y por id para que el orden de los empates
   * sea estable; apipos ordena solo por fecha).
   */
  async buscar(filtro: FiltroMovimientos): Promise<MovimientoCaja[]> {
    const condiciones: SQL[] = [];
    if (filtro.idApertura !== undefined) {
      condiciones.push(eq(entradasSalidasPos.fkApertura, filtro.idApertura));
    }
    if (filtro.idUsuario !== undefined) {
      condiciones.push(eq(entradasSalidasPos.fkUsuario, filtro.idUsuario));
    }
    if (filtro.soloAperturasAbiertas) {
      condiciones.push(eq(aperturasCaja.estado, 1));
    }
    return this.db
      .select({
        id: entradasSalidasPos.id,
        ref: entradasSalidasPos.ref,
        monto: entradasSalidasPos.monto,
        tipo: entradasSalidasPos.tipo,
        fecha: entradasSalidasPos.fecha,
        descripcion: entradasSalidasPos.descripcion,
        refLocal: entradasSalidasPos.refLocal,
        idCliente: entradasSalidasPos.fkClient,
        idProducto: entradasSalidasPos.fkProduct,
        metodosPago: sql<string | null>`cast(${entradasSalidasPos.metodosPago} as char)`,
        refLocalApertura: aperturasCaja.refLocal,
      })
      .from(entradasSalidasPos)
      .leftJoin(aperturasCaja, eq(aperturasCaja.rowid, entradasSalidasPos.fkApertura))
      .where(and(...condiciones))
      .orderBy(asc(entradasSalidasPos.fecha), asc(entradasSalidasPos.id));
  }

  /**
   * Suma de `monto` por tipo (1 entrada, 2 salida) de los movimientos del
   * usuario con `desde <= fecha <= hasta`. La suma llega como texto decimal.
   */
  async totalesPorTipo(
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<Array<{ tipo: number; total: string }>> {
    const filas = await this.db
      .select({
        tipo: entradasSalidasPos.tipo,
        total: sql<string | null>`sum(${entradasSalidasPos.monto})`,
      })
      .from(entradasSalidasPos)
      .where(
        and(
          eq(entradasSalidasPos.fkUsuario, idUsuario),
          between(entradasSalidasPos.fecha, desde, hasta),
        ),
      )
      .groupBy(entradasSalidasPos.tipo);
    return filas.map((f) => ({ tipo: f.tipo, total: f.total ?? '0' }));
  }
}
