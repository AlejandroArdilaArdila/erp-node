import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  respaldoEntradasSalidas,
  respaldoNotasCredito,
  respaldoPedidos,
} from '@erp/database';
import { sql } from 'drizzle-orm';

/** Fila que devuelve el CALL de un procedimiento (sus columnas tal cual). */
export type ResultadoProcedimiento = Record<string, unknown>;

/** Fila de llx_pos_backup_entradas_salidas. */
export interface RespaldoEntradaSalida {
  refLocal: string;
  monto: string | null;
  tipo: number | null;
  fkUsuario: number | null;
  fkClient: number | null;
  nombreCliente: string | number | null;
  descripcion: string | number | null;
  facturasAfectadasJson: string | null;
  fecha: string | null;
  idServicio: number | null;
  metodoPagoJson: string | null;
  datosServerJson: string | null;
  fechaRecibido: string;
}

/**
 * Documentos de caja que todavía crean los procedimientos almacenados de
 * Dolibarr (entradas/salidas y recibos de caja, con su contabilidad). Se
 * portan a TypeScript con el dominio contabilidad (fase 4); mientras tanto
 * erp-node los llama igual que apipos.
 */
@Injectable()
export class DocumentosCajaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * `CALL procedimiento(CAST(? AS JSON))` y la primera fila de su primer
   * resultado. `db` es la conexión que tiene el candado de numeración.
   */
  private async llamar(
    db: LegacyDb,
    procedimiento: 'sp_pos_entrada_salida_crear' | 'sp_pos_recibo_caja_crear',
    json: string,
  ): Promise<ResultadoProcedimiento> {
    const [resultados] = await db.execute(
      sql`CALL ${sql.raw(procedimiento)}(CAST(${json} AS JSON))`,
    );
    // mysql2 devuelve [filas del SELECT final, ResultSetHeader del CALL].
    const primero = (resultados as unknown as unknown[])[0];
    return (Array.isArray(primero) ? (primero[0] as ResultadoProcedimiento) : undefined) ?? {};
  }

  crearEntradaSalida(db: LegacyDb, json: string): Promise<ResultadoProcedimiento> {
    return this.llamar(db, 'sp_pos_entrada_salida_crear', json);
  }

  crearReciboCaja(db: LegacyDb, json: string): Promise<ResultadoProcedimiento> {
    return this.llamar(db, 'sp_pos_recibo_caja_crear', json);
  }

  /**
   * Recibo de caja ya creado con ese refLocal (B49), o null. Cada recibo (del procedimiento o del
   * port) crea su entrada de caja con el mismo refLocal y la descripción
   * `Recibo de caja: <ref>[ | Abono facturas: …]`: así se reconocen también los recibos viejos,
   * sin columna nueva. Solo cuenta si es del mismo tercero y está validado.
   */
  async reciboPorRefLocal(
    refLocal: string,
    idTercero: number,
  ): Promise<{
    idRecibo: number;
    ref: string;
    idEntradaCaja: number;
    refEntradaCaja: string;
  } | null> {
    const [filas] = await this.db.execute(sql`
      SELECT rc.rowid AS idRecibo, rc.ref AS ref, es.id AS idEntradaCaja, es.ref AS refEntradaCaja
        FROM llx_pos_entrada_salidas es
        JOIN llx_integros_recibo_caja rc
          ON rc.ref = SUBSTRING_INDEX(SUBSTRING(es.descripcion, 17), ' | ', 1) AND rc.entity = 1
       WHERE es.ref_local = ${refLocal} AND es.descripcion LIKE 'Recibo de caja: %'
         AND rc.fk_soc = ${idTercero} AND rc.estado = 10
       ORDER BY es.id LIMIT 1`);
    const f = (filas as unknown as Array<Record<string, unknown>>)[0];
    if (!f) return null;
    return {
      idRecibo: Number(f.idRecibo),
      ref: String(f.ref),
      idEntradaCaja: Number(f.idEntradaCaja),
      refEntradaCaja: String(f.refEntradaCaja),
    };
  }

  /** Inserta o actualiza el respaldo por ref_local (el POS reintenta en segundo plano). */
  async respaldarEntradaSalida(r: RespaldoEntradaSalida): Promise<void> {
    const { refLocal: _ref, ...cambios } = r;
    await this.db
      .insert(respaldoEntradasSalidas)
      .values({ ...r, nombreCliente: texto(r.nombreCliente), descripcion: texto(r.descripcion) })
      .onDuplicateKeyUpdate({
        set: {
          ...cambios,
          nombreCliente: texto(cambios.nombreCliente),
          descripcion: texto(cambios.descripcion),
        },
      });
  }

  /** Respaldo de un pedido (upsert por ref_local). */
  async respaldarPedido(r: typeof respaldoPedidos.$inferInsert): Promise<void> {
    const { refLocal: _ref, ...cambios } = r;
    await this.db.insert(respaldoPedidos).values(r).onDuplicateKeyUpdate({ set: cambios });
  }

  /** Respaldo de una nota crédito (upsert por ref_local). */
  async respaldarNotaCredito(r: typeof respaldoNotasCredito.$inferInsert): Promise<void> {
    const { refLocal: _ref, ...cambios } = r;
    await this.db.insert(respaldoNotasCredito).values(r).onDuplicateKeyUpdate({ set: cambios });
  }
}

/** Lo que PDO guarda de un escalar en una columna de texto. */
function texto(valor: string | number | null): string | null {
  return valor === null ? null : String(valor);
}
