import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const dec = (v: unknown): string => texto(v) ?? '0';

/** Un movimiento del asiento contable de la factura. */
export interface MovimientoContable {
  cuenta: string;
  nombreCuenta: string | null;
  idTercero: number | null;
  tercero: string | null;
  debito: string;
  credito: string;
}

/** Un costo vinculado a la factura (llx_integros_factura_costo). */
export interface CostoFactura {
  id: number;
  idTipo: number;
  idLinea: number | null;
  idEmpleado: number | null;
  idCentro: number | null;
  tipo: string;
  manoObra: boolean;
  fecha: string | null;
  descripcion: string | null;
  empleado: string | null;
  /** Código de integrosTiposHora (ORDINARIA, NOCTURNA…), MANUAL o null. */
  tipoHora: string | null;
  recargo: string | null;
  cantidad: string;
  valorUnitario: string;
  total: string;
  centroCostos: string | null;
  linea: string | null;
  creadoPor: string | null;
}

/**
 * Lecturas de las pestañas Movimientos contables (custom/integros/cuentasContables.php) y Costos y
 * utilidad (custom/integros/facture/costos.php) de la factura de venta.
 */
@Injectable()
export class FacturaContableWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: ReturnType<typeof sql>): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Asiento ya registrado del documento (llx_integros_accounting_bookkeeping), en su orden. */
  async asientoRegistrado(id: number, tipoDocumento: string): Promise<MovimientoContable[]> {
    const f = await this.filas(sql`
      SELECT b.numero_compte AS cuenta, b.label_compte AS nombreCuenta, b.fk_tercero AS idTercero,
             s.nom AS tercero, b.debit AS debito, b.credit AS credito
      FROM ${t('integros_accounting_bookkeeping')} b
      LEFT JOIN ${t('societe')} s ON s.rowid = b.fk_tercero
      WHERE b.doc_type = ${tipoDocumento} AND b.fk_doc = ${id}
      ORDER BY b.rowid`);
    return f.map((x) => ({
      cuenta: texto(x.cuenta) ?? '',
      nombreCuenta: texto(x.nombreCuenta),
      idTercero: x.idTercero ? Number(x.idTercero) : null,
      tercero: texto(x.tercero),
      debito: dec(x.debito),
      credito: dec(x.credito),
    }));
  }

  /** Motivo por el que la factura no se contabilizó (llx_facture_extrafields.error_contable). */
  async errorContable(id: number): Promise<string | null> {
    const [f] = await this.filas(
      sql`SELECT error_contable AS e FROM ${t('facture_extrafields')} WHERE fk_object = ${id}`,
    );
    return texto(f?.e);
  }

  /** Nombres de terceros (para la vista previa del asiento). */
  async nombresTerceros(ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const f = await this.filas(sql`
      SELECT rowid AS id, nom FROM ${t('societe')}
      WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`);
    return new Map(f.map((x) => [Number(x.id), texto(x.nom) ?? '']));
  }

  /**
   * integrosResumenUtilidadFactura (costos_factura.lib.php): venta = SUM(total_ht), costo de
   * productos = buy_price_ht × qty (negado en nota crédito) y costos vinculados.
   */
  async utilidad(
    id: number,
  ): Promise<{ venta: string; costoProductos: string; vinculados: string }> {
    const [a] = await this.filas(sql`
      SELECT COALESCE(SUM(fd.total_ht), 0) AS venta,
             COALESCE(SUM(IF(f.type = 2, fd.buy_price_ht * fd.qty * -1, fd.buy_price_ht * fd.qty)), 0)
               AS costo
      FROM ${t('facture')} f
      LEFT JOIN ${t('facturedet')} fd ON fd.fk_facture = f.rowid
      WHERE f.rowid = ${id}`);
    const [b] = await this.filas(sql`
      SELECT COALESCE(SUM(total), 0) AS total FROM ${t('integros_factura_costo')}
      WHERE fk_facture = ${id}`);
    return { venta: dec(a?.venta), costoProductos: dec(a?.costo), vinculados: dec(b?.total) };
  }

  /** Costos vinculados (la consulta de api_costosfactura /list), por fecha. */
  async costos(id: number): Promise<CostoFactura[]> {
    const f = await this.filas(sql`
      SELECT c.rowid AS id, c.fk_tipo_costo AS idTipo, c.fk_user_empleado AS idEmpleado,
             c.fk_centro_costos AS idCentro, t.label AS tipo, t.es_mano_obra AS manoObra, c.fecha, c.descripcion,
             TRIM(CONCAT(COALESCE(ue.firstname, ''), ' ', COALESCE(ue.lastname, ''))) AS empleado,
             c.tipo_hora AS tipoHora, c.porcentaje_recargo AS recargo, c.cantidad,
             c.valor_unitario AS valorUnitario, c.total, cc.titulo AS centroCostos,
             uc.login AS creadoPor, c.fk_facturedet AS idLinea,
             COALESCE(p.ref, '') AS lineaRef, COALESCE(p.label, fd.description, '') AS lineaNombre
      FROM ${t('integros_factura_costo')} c
      INNER JOIN ${t('integros_tipo_costo')} t ON t.rowid = c.fk_tipo_costo
      LEFT JOIN ${t('user')} ue ON ue.rowid = c.fk_user_empleado
      LEFT JOIN ${t('user')} uc ON uc.rowid = c.fk_user_creat
      LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = c.fk_centro_costos
      LEFT JOIN ${t('facturedet')} fd ON fd.rowid = c.fk_facturedet
      LEFT JOIN ${t('product')} p ON p.rowid = fd.fk_product
      WHERE c.fk_facture = ${id}
      ORDER BY c.fecha ASC, c.rowid ASC`);
    return f.map((x) => {
      const nombreLinea = (texto(x.lineaNombre) ?? '').replace(/<[^>]*>/g, '').slice(0, 60);
      return {
        id: Number(x.id),
        idTipo: Number(x.idTipo),
        idLinea: Number(x.idLinea) > 0 ? Number(x.idLinea) : null,
        idEmpleado: Number(x.idEmpleado) > 0 ? Number(x.idEmpleado) : null,
        idCentro: Number(x.idCentro) > 0 ? Number(x.idCentro) : null,
        tipo: texto(x.tipo) ?? '',
        manoObra: Number(x.manoObra) === 1,
        fecha: texto(x.fecha),
        descripcion: texto(x.descripcion),
        empleado: texto(x.empleado),
        tipoHora: texto(x.tipoHora) ?? (Number(x.manoObra) === 1 ? 'MANUAL' : null),
        recargo: texto(x.recargo),
        cantidad: dec(x.cantidad),
        valorUnitario: dec(x.valorUnitario),
        total: dec(x.total),
        centroCostos: texto(x.centroCostos),
        linea: x.idLinea ? `${texto(x.lineaRef) ?? ''} ${nombreLinea}`.trim() || null : null,
        creadoPor: texto(x.creadoPor),
      };
    });
  }
}
