import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Fila de llx_integrospos_cajas (columnas de la pantalla). */
export interface FilaCaja {
  rowid: number;
  code: string;
  name: string;
  activo: number;
  fk_warehouse_sucursal: number | null;
  datafono_codigo_terminal: string | null;
  datafono_codigo_comercio: string | null;
  datafono_id_cajero: string | null;
  datafono_numero_caja: string | null;
  fk_resolucion_factura: number | null;
  fk_resolucion_pos: number | null;
  fk_resolucion_borrador: number | null;
  /** Almacenes habilitados, en el orden en que se guardaron (rowid). */
  almacenes: number[];
}

export interface DatosCaja {
  name: string;
  activo: boolean;
  fkSucursal: number | null;
  datafonoCodigoTerminal: string;
  datafonoCodigoComercio: string;
  datafonoIdCajero: string;
  datafonoNumeroCaja: string;
  resolucionFactura: number | null;
  resolucionPos: number | null;
  resolucionBorrador: number | null;
}

/** Tablas de las resoluciones que puede tener una caja (columna → tabla). */
export const RESOLUCIONES_CAJA = {
  fk_resolucion_factura: 'facturacione_config_invoice',
  fk_resolucion_pos: 'facturacione_config_invoice_pos',
  fk_resolucion_borrador: 'facturacione_config_invoice_borrador',
} as const;
export type ColumnaResolucionCaja = keyof typeof RESOLUCIONES_CAJA;

const COLUMNAS = sql.raw(
  `c.rowid, c.code, c.name, c.activo, c.fk_warehouse_sucursal, c.datafono_codigo_terminal,
   c.datafono_codigo_comercio, c.datafono_id_cajero, c.datafono_numero_caja,
   c.fk_resolucion_factura, c.fk_resolucion_pos, c.fk_resolucion_borrador`,
);
const opcional = (v: string) => (v === '' ? null : v);

/**
 * Cajas del POS (integrospos/class/caja.class.php y api_cajas.class.php): catálogo de registradoras
 * con sus almacenes (llx_integrospos_cajas_almacen), datáfono y resoluciones.
 */
@Injectable()
export class CajasWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private aCaja(o: Fila, almacenes: number[]): FilaCaja {
    const id = (v: unknown) => (n(v) > 0 ? n(v) : null);
    return {
      rowid: n(o.rowid),
      code: s(o.code) ?? '',
      name: s(o.name) ?? '',
      activo: n(o.activo),
      fk_warehouse_sucursal: id(o.fk_warehouse_sucursal),
      datafono_codigo_terminal: s(o.datafono_codigo_terminal),
      datafono_codigo_comercio: s(o.datafono_codigo_comercio),
      datafono_id_cajero: s(o.datafono_id_cajero),
      datafono_numero_caja: s(o.datafono_numero_caja),
      fk_resolucion_factura: id(o.fk_resolucion_factura),
      fk_resolucion_pos: id(o.fk_resolucion_pos),
      fk_resolucion_borrador: id(o.fk_resolucion_borrador),
      almacenes,
    };
  }

  /** Caja::fetchAll: por nombre; los almacenes de cada una por rowid. */
  async listar(entidad: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<FilaCaja[]> {
    const cajas = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS} FROM ${t('integrospos_cajas')} c WHERE c.entity = ${entidad} ORDER BY c.name ASC`,
    );
    if (cajas.length === 0) return [];
    const ids = cajas.map((c) => n(c.rowid));
    const alm = await this.filas(
      ej,
      sql`SELECT fk_caja, fk_warehouse FROM ${t('integrospos_cajas_almacen')}
           WHERE fk_caja IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )}) ORDER BY rowid`,
    );
    return cajas.map((c) =>
      this.aCaja(
        c,
        alm.filter((a) => n(a.fk_caja) === n(c.rowid)).map((a) => n(a.fk_warehouse)),
      ),
    );
  }

  /** Una caja de la entidad; con `bloquear`, la fila queda bloqueada hasta el commit. */
  async una(
    ej: LegacyEjecutor | LegacyDb,
    entidad: number,
    id: number,
    bloquear = false,
  ): Promise<FilaCaja | null> {
    const [o] = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS} FROM ${t('integrospos_cajas')} c
           WHERE c.rowid = ${id} AND c.entity = ${entidad} ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!o) return null;
    const alm = await this.filas(
      ej,
      sql`SELECT fk_warehouse FROM ${t('integrospos_cajas_almacen')} WHERE fk_caja = ${id} ORDER BY rowid`,
    );
    return this.aCaja(
      o,
      alm.map((a) => n(a.fk_warehouse)),
    );
  }

  /** Una caja fuera de una transacción (para responder y avisar después del commit). */
  leer(entidad: number, id: number): Promise<FilaCaja | null> {
    return this.una(this.db, entidad, id);
  }

  /** mayorContador fuera de una transacción (código sugerido en la pantalla). */
  mayorContadorLectura(entidad: number, like: string, inicio: number, largo: number) {
    return this.mayorContador(this.db, entidad, like, inicio, largo);
  }

  async nombreExiste(
    tx: LegacyEjecutor,
    entidad: number,
    nombre: string,
    excepto: number,
  ): Promise<boolean> {
    const f = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('integrospos_cajas')}
           WHERE entity = ${entidad} AND name = ${nombre} AND rowid <> ${excepto}`,
    );
    return f.length > 0;
  }

  /**
   * Mayor contador de los códigos que siguen la máscara (get_next_value de Dolibarr):
   * MAX(SUBSTRING(code, inicio, largo)) de los que cumplen el LIKE.
   */
  async mayorContador(
    tx: LegacyEjecutor | LegacyDb,
    entidad: number,
    like: string,
    inicio: number,
    largo: number,
  ): Promise<string | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT MAX(SUBSTRING(code, ${inicio}, ${largo})) AS val FROM ${t('integrospos_cajas')}
           WHERE code LIKE ${like} AND code NOT LIKE '(PROV%)' AND entity IN (${entidad})`,
    );
    return s(f?.val);
  }

  async crear(
    tx: LegacyEjecutor,
    a: { entidad: number; codigo: string; datos: DatosCaja; idUsuario: number; ahora: string },
  ): Promise<number> {
    const d = a.datos;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integrospos_cajas')} (code, entity, name, activo, fk_warehouse_sucursal,
        datafono_codigo_terminal, datafono_codigo_comercio, datafono_id_cajero, datafono_numero_caja,
        fk_resolucion_factura, fk_resolucion_pos, fk_resolucion_borrador, fk_user_c, date_creation)
      VALUES (${a.codigo}, ${a.entidad}, ${d.name}, ${d.activo ? 1 : 0}, ${d.fkSucursal},
        ${opcional(d.datafonoCodigoTerminal)}, ${opcional(d.datafonoCodigoComercio)},
        ${opcional(d.datafonoIdCajero)}, ${opcional(d.datafonoNumeroCaja)},
        ${d.resolucionFactura}, ${d.resolucionPos}, ${d.resolucionBorrador}, ${a.idUsuario}, ${a.ahora})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    a: { id: number; datos: DatosCaja; idUsuario: number; ahora: string },
  ): Promise<void> {
    const d = a.datos;
    await tx.execute(sql`
      UPDATE ${t('integrospos_cajas')}
         SET name = ${d.name}, activo = ${d.activo ? 1 : 0}, fk_warehouse_sucursal = ${d.fkSucursal},
             datafono_codigo_terminal = ${opcional(d.datafonoCodigoTerminal)},
             datafono_codigo_comercio = ${opcional(d.datafonoCodigoComercio)},
             datafono_id_cajero = ${opcional(d.datafonoIdCajero)},
             datafono_numero_caja = ${opcional(d.datafonoNumeroCaja)},
             fk_resolucion_factura = ${d.resolucionFactura}, fk_resolucion_pos = ${d.resolucionPos},
             fk_resolucion_borrador = ${d.resolucionBorrador}, fk_user_m = ${a.idUsuario},
             date_modification = ${a.ahora}
       WHERE rowid = ${a.id}`);
  }

  /** Caja::saveAlmacenes: reemplaza los almacenes habilitados. */
  async guardarAlmacenes(tx: LegacyEjecutor, id: number, almacenes: number[]): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('integrospos_cajas_almacen')} WHERE fk_caja = ${id}`);
    for (const a of almacenes) {
      await tx.execute(
        sql`INSERT INTO ${t('integrospos_cajas_almacen')} (fk_caja, fk_warehouse) VALUES (${id}, ${a})`,
      );
    }
  }

  async ponerActivo(
    tx: LegacyEjecutor,
    a: { id: number; activo: boolean; ahora: string },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integrospos_cajas')} SET activo = ${a.activo ? 1 : 0}, date_modification = ${a.ahora}
       WHERE rowid = ${a.id}`);
  }

  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('integrospos_cajas_almacen')} WHERE fk_caja = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('integrospos_cajas')} WHERE rowid = ${id}`);
  }

  // ── Catálogo del formulario (getFormCatalogo) ──

  /** Almacenes activos de la entidad: rowid, ref y su sucursal (fk_parent). */
  async almacenes(
    entidad: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Array<{ id: number; ref: string; padre: number | null }>> {
    const f = await this.filas(
      ej,
      sql`SELECT rowid, ref, fk_parent FROM ${t('entrepot')}
           WHERE entity = ${entidad} AND statut = 1 ORDER BY ref ASC`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      ref: s(o.ref) ?? '',
      padre: o.fk_parent === null || o.fk_parent === undefined ? null : n(o.fk_parent),
    }));
  }

  /** Resoluciones activas de uso POS (tipo_factura = 2) de una tabla. */
  async resolucionesPos(
    columna: ColumnaResolucionCaja,
  ): Promise<Array<{ id: number; texto: string }>> {
    const f = await this.filas(
      this.db,
      sql`SELECT rowid, prefijo, resolucion, de, a FROM ${t(RESOLUCIONES_CAJA[columna])}
           WHERE estado = 1 AND tipo_factura = 2 ORDER BY rowid ASC`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      texto: `${s(o.prefijo) ?? ''} - ${s(o.resolucion) ?? ''} (${s(o.de) ?? ''} a ${s(o.a) ?? ''})`,
    }));
  }

  /** ensureAlmacenHijo: almacén "<sucursal> - Almacén Principal" para una sucursal sin hijos. */
  async crearAlmacenHijo(
    tx: LegacyEjecutor,
    a: { entidad: number; sucursal: number; ref: string; idUsuario: number; ahora: string },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('entrepot')} (ref, entity, fk_parent, statut, warehouse_usage, datec, fk_user_author)
      VALUES (${a.ref}, ${a.entidad}, ${a.sucursal}, 1, 1, ${a.ahora}, ${a.idUsuario})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  // ── Auditoría (integrosConfigPosTabsFoto, sección Cajas) ──

  async refsAlmacenes(tx: LegacyEjecutor, ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const f = await this.filas(
      tx,
      sql`SELECT rowid, ref FROM ${t('entrepot')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    return new Map(f.map((o) => [n(o.rowid), s(o.ref) ?? '']));
  }

  /** "prefijo · resolución" de una resolución (null si no existe). */
  async textoResolucion(
    tx: LegacyEjecutor,
    columna: ColumnaResolucionCaja,
    id: number,
  ): Promise<string | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT CONCAT(prefijo, ' · ', resolucion) AS n FROM ${t(RESOLUCIONES_CAJA[columna])} WHERE rowid = ${id}`,
    );
    return f ? (s(f.n) ?? '') : null;
  }
}
