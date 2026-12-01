import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

export const PREFIJO_TRASLADO = 'TRAS-';

/** Historial de traslados (reemplaza trasladoInternoHistorial de integros). */
export const CAMPOS_TRASLADO = {
  id: { sql: 'tr.rowid', tipo: 'numero' },
  ref: { sql: 'tr.ref', tipo: 'texto' },
  fecha: { sql: 'tr.fecha', tipo: 'fecha' },
  origen: { sql: 'eo.ref', tipo: 'texto' },
  destino: { sql: 'ed.ref', tipo: 'texto' },
  productos: { sql: 'tr.total_productos', tipo: 'numero' },
  unidades: { sql: 'tr.total_unidades', tipo: 'numero' },
  nota: { sql: 'tr.nota', tipo: 'texto' },
  usuario: { sql: 'u.login', tipo: 'texto' },
  estado: { sql: 'tr.estado', tipo: 'lista', valores: ['realizado', 'anulado'] },
} satisfies Record<string, CampoGrilla>;
export type CampoTraslado = keyof typeof CAMPOS_TRASLADO;

const DESDE_TRASLADO = sql.raw(`${P}integros_traslado tr
  LEFT JOIN ${P}entrepot eo ON eo.rowid = tr.fk_almacen_origen
  LEFT JOIN ${P}entrepot ed ON ed.rowid = tr.fk_almacen_destino
  LEFT JOIN ${P}user u ON u.rowid = tr.fk_user`);

export interface TrasladoFila {
  id: number;
  ref: string;
  /** 'Y-m-d H:i:s', hora local. */
  fecha: string | null;
  idOrigen: number;
  origen: string | null;
  idDestino: number;
  destino: string | null;
  productos: number;
  /** Texto decimal. */
  unidades: string;
  nota: string | null;
  usuario: string | null;
  estado: string;
}

export interface LineaTraslado {
  idProducto: number;
  ref: string | null;
  producto: string | null;
  /** Textos decimales. */
  cantidad: string;
  stockOrigen: string;
  stockDestino: string;
  pmp: string;
}

/** Acceso a llx_integros_traslado y su detalle (traslados internos entre bodegas). */
@Injectable()
export class TrasladosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private traslado(f: Fila): TrasladoFila {
    return {
      id: n(f.id),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      idOrigen: n(f.idOrigen),
      origen: texto(f.origen),
      idDestino: n(f.idDestino),
      destino: texto(f.destino),
      productos: n(f.productos),
      unidades: texto(f.unidades) ?? '0',
      nota: texto(f.nota),
      usuario: texto(f.usuario),
      estado: texto(f.estado) ?? 'realizado',
    };
  }

  private readonly columnas = sql.raw(`tr.rowid AS id, tr.ref,
    DATE_FORMAT(tr.fecha, '%Y-%m-%d %H:%i:%s') AS fecha,
    tr.fk_almacen_origen AS idOrigen, eo.ref AS origen,
    tr.fk_almacen_destino AS idDestino, ed.ref AS destino,
    tr.total_productos AS productos, CAST(tr.total_unidades AS DECIMAL(24,4)) AS unidades,
    tr.nota, u.login AS usuario, tr.estado`);

  async historial(
    c: ConsultaGrilla<CampoTraslado>,
    entity: number,
  ): Promise<{ filas: TrasladoFila[]; total: number }> {
    const where = sql`(eo.entity IS NULL OR eo.entity IN (0, ${entity}))
      AND ${condicionesGrilla(CAMPOS_TRASLADO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${DESDE_TRASLADO} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT ${this.columnas} FROM ${DESDE_TRASLADO} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_TRASLADO, c.orden, sql`tr.rowid DESC`, 'tr.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map((f) => this.traslado(f)) };
  }

  async encabezado(ej: LegacyEjecutor, id: number): Promise<TrasladoFila | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${this.columnas} FROM ${DESDE_TRASLADO} WHERE tr.rowid = ${id}`,
    );
    return f ? this.traslado(f) : null;
  }

  async lineas(ej: LegacyEjecutor, id: number): Promise<LineaTraslado[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT d.fk_product, p.ref, p.label, CAST(d.cantidad AS DECIMAL(24,4)) AS cantidad,
                 CAST(d.stock_origen AS DECIMAL(24,4)) AS so, CAST(d.stock_destino AS DECIMAL(24,4)) AS sd,
                 CAST(d.pmp AS DECIMAL(24,8)) AS pmp
          FROM ${t('integros_traslado_det')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_traslado = ${id} ORDER BY d.rowid`,
    );
    return filas.map((f) => ({
      idProducto: n(f.fk_product),
      ref: texto(f.ref),
      producto: texto(f.label),
      cantidad: texto(f.cantidad) ?? '0',
      stockOrigen: texto(f.so) ?? '0',
      stockDestino: texto(f.sd) ?? '0',
      pmp: texto(f.pmp) ?? '0.00',
    }));
  }

  /** Productos de la bodega de origen (con existencias) que coinciden por ref, nombre o código. */
  async productosDeBodega(
    idBodega: number,
    buscar: string,
    entity: number,
  ): Promise<Array<{ id: number; ref: string; nombre: string | null; existencia: string }>> {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filas = await this.filas(
      this.db,
      sql`SELECT p.rowid, p.ref, p.label, CAST(ps.reel AS DECIMAL(24,4)) AS reel
          FROM ${t('product_stock')} ps JOIN ${t('product')} p ON p.rowid = ps.fk_product
          WHERE ps.fk_entrepot = ${idBodega} AND ps.reel > 0 AND p.entity IN (0, ${entity})
            AND COALESCE(p.tobatch, 0) = 0
            AND (p.ref LIKE ${patron} OR p.label LIKE ${patron} OR p.ref = ${buscar}
                 OR EXISTS (SELECT 1 FROM ${t('product_barcode')} b
                            WHERE b.fk_product = p.rowid AND b.barcode = ${buscar}))
          ORDER BY (p.ref = ${buscar}) DESC, p.label LIMIT 30`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label),
      existencia: texto(f.reel) ?? '0',
    }));
  }

  /** Productos del traslado: ref, nombre y si va por lotes (no se trasladan desde aquí). */
  async productos(ej: LegacyEjecutor, ids: number[], entity: number) {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT rowid, ref, label, tobatch FROM ${t('product')}
          WHERE rowid IN (${lista(ids)}) AND entity IN (0, ${entity})`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label),
      porLotes: n(f.tobatch) > 0,
    }));
  }

  /** Siguiente consecutivo del prefijo (se llama dentro del candado de traslados). */
  async siguienteRef(tx: LegacyEjecutor, prefijo: string): Promise<string> {
    const desde = prefijo.length + 1;
    const [f] = await this.filas(
      tx,
      sql`SELECT COALESCE(MAX(CAST(SUBSTRING(ref, ${desde}) AS UNSIGNED)), 0) + 1 AS n
          FROM ${t('integros_traslado')}
          WHERE ref LIKE ${`${prefijo}%`} AND SUBSTRING(ref, ${desde}) REGEXP '^[0-9]+$'`,
    );
    return `${prefijo}${String(n(f?.n) || 1).padStart(7, '0')}`;
  }

  async crearEncabezado(
    tx: LegacyEjecutor,
    a: {
      ref: string;
      origen: number;
      destino: number;
      nota: string | null;
      productos: number;
      unidades: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_traslado')} (ref, fk_almacen_origen, fk_almacen_destino, nota,
            total_productos, total_unidades, fk_user, fecha)
          VALUES (${a.ref}, ${a.origen}, ${a.destino}, ${a.nota}, ${a.productos}, ${a.unidades},
            ${a.idUsuario}, ${a.ahora})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async crearLinea(
    tx: LegacyEjecutor,
    a: {
      idTraslado: number;
      idProducto: number;
      cantidad: string;
      stockOrigen: string;
      stockDestino: string;
      pmp: string;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_traslado_det')} (fk_traslado, fk_product, cantidad,
            stock_origen, stock_destino, pmp, fecha_registro, fk_user_registro)
          VALUES (${a.idTraslado}, ${a.idProducto}, ${a.cantidad}, ${a.stockOrigen},
            ${a.stockDestino}, ${a.pmp}, ${a.ahora}, ${a.idUsuario})`,
    );
  }

  /** Auditoría de integros (módulo traslados, elementtype integros_traslado; sin evento). */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      idTraslado: number;
      idAutor: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
      /** Pantalla de integros a la que corresponde (historial: anular). */
      card?: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('traslados', ${a.card ?? '/custom/integros/src/almacenes/trasladoInterno.php'},
        'integros_traslado', ${a.idTraslado}, NULL, ${a.idAutor}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }

  /** Estado del traslado, con su fila bloqueada (dos anulaciones a la vez no devuelven dos veces). */
  async bloquearEncabezado(tx: LegacyEjecutor, id: number): Promise<string | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT estado FROM ${t('integros_traslado')} WHERE rowid = ${id} FOR UPDATE`,
    );
    return f ? (texto(f.estado) ?? 'realizado') : null;
  }

  /** Correcciones (TRASC-) vigentes de un traslado: su nota empieza por "Corrección de <ref>". */
  async correccionesVigentes(tx: LegacyEjecutor, id: number, ref: string): Promise<string[]> {
    const prefijo = `Corrección de ${ref}`;
    const filas = await this.filas(
      tx,
      sql`SELECT ref FROM ${t('integros_traslado')}
          WHERE rowid > ${id} AND COALESCE(estado, 'realizado') <> 'anulado'
            AND (nota = ${prefijo} OR nota LIKE ${`${prefijo} - %`})
          ORDER BY rowid`,
    );
    return filas.map((f) => texto(f.ref) ?? '');
  }

  async marcarAnulado(tx: LegacyEjecutor, id: number, idUsuario: number, ahora: string) {
    await tx.execute(
      sql`UPDATE ${t('integros_traslado')} SET estado = 'anulado', fk_user_anula = ${idUsuario},
            date_anula = ${ahora}
          WHERE rowid = ${id} AND estado <> 'anulado'`,
    );
  }
}
