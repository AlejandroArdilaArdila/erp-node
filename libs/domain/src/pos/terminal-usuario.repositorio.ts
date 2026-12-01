import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const idONull = (v: unknown) => (v === null || v === undefined || n(v) <= 0 ? null : n(v));

/** Terminal del POS de un usuario (llx_pos_cash con fk_soc = id del usuario, como integrospos). */
export interface TerminalUsuario {
  id: number;
  codigo: string;
  nombre: string;
  idBodega: number | null;
  datafonoCodigoTerminal: string | null;
  datafonoIdCajero: string | null;
  datafonoNumeroCaja: string | null;
  idResolucionFactura: number | null;
  idResolucionPos: number | null;
  idResolucionBorrador: number | null;
  /** Marcada "en uso" (bloqueada): no se edita ni se elimina hasta liberarla. */
  enUso: boolean;
  cerrada: boolean;
  creada: string | null;
  modificada: string | null;
}

/** Lo que se edita desde la ficha (el resto conserva los valores de integrospos). */
export interface DatosTerminal {
  nombre: string;
  idBodega: number | null;
  datafonoCodigoTerminal: string | null;
  datafonoIdCajero: string | null;
  datafonoNumeroCaja: string | null;
  idResolucionFactura: number | null;
  idResolucionPos: number | null;
  idResolucionBorrador: number | null;
}

export interface OpcionCatalogo {
  id: number;
  texto: string;
}

/** Objeto de la terminal que reciben los POS en TerminalCambiada (searchTerminal de integrospos). */
export interface TerminalParaPos {
  rowid: number;
  code: string;
  name: string;
  tactil: number;
  barcode: number;
  fk_soc: number;
  is_used: number;
  is_closed: number;
  fk_warehouse: number;
  datafono_codigo_terminal: string;
  datafono_id_cajero: string;
  datafono_numero_caja: string;
}

/**
 * Valores fijos de una terminal nueva: los que manda el formulario de integrospos
 * (createTerminal.html.twig) en campos ocultos: cuenta 1 y forma de pago 23 para efectivo, banco y
 * banco extra; táctil y lector de código de barras en 0.
 */
const CUENTA_DEFECTO = 1;
const FORMA_PAGO_DEFECTO = 23;

/** Tablas hijas que impiden eliminar la terminal (Cash::delete de integrospos). */
const TABLAS_HIJAS = ['pos_ticket', 'pos_facture', 'pos_control_cash', 'pos_moviments'];

@Injectable()
export class TerminalUsuarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async deUsuario(
    ej: LegacyEjecutor,
    idUsuario: number,
    entity: number,
  ): Promise<TerminalUsuario | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, code, name, fk_warehouse, datafono_codigo_terminal, datafono_id_cajero,
                 datafono_numero_caja, fk_resolucion_factura, fk_resolucion_pos, fk_resolucion_borrador,
                 is_used, is_closed, DATE_FORMAT(datec, '%Y-%m-%d %H:%i:%s') AS datec,
                 DATE_FORMAT(datea, '%Y-%m-%d %H:%i:%s') AS datea
          FROM ${t('pos_cash')} WHERE fk_soc = ${idUsuario} AND entity = ${entity}
          ORDER BY rowid LIMIT 1`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      codigo: texto(f.code) ?? '',
      nombre: texto(f.name) ?? '',
      idBodega: idONull(f.fk_warehouse),
      datafonoCodigoTerminal: texto(f.datafono_codigo_terminal),
      datafonoIdCajero: texto(f.datafono_id_cajero),
      datafonoNumeroCaja: texto(f.datafono_numero_caja),
      idResolucionFactura: idONull(f.fk_resolucion_factura),
      idResolucionPos: idONull(f.fk_resolucion_pos),
      idResolucionBorrador: idONull(f.fk_resolucion_borrador),
      enUso: n(f.is_used) === 1,
      cerrada: n(f.is_closed) === 1,
      creada: texto(f.datec),
      modificada: texto(f.datea),
    };
  }

  /** Bloquea la fila hasta el fin de la transacción. */
  async bloquearFila(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('pos_cash')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async bodegas(entity: number): Promise<OpcionCatalogo[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT rowid, ref FROM ${t('entrepot')} WHERE entity = ${entity} AND statut = 1 ORDER BY ref`,
    );
    return filas.map((f) => ({ id: n(f.rowid), texto: texto(f.ref) ?? '' }));
  }

  /** Resoluciones activas de un tipo (getResolucionesActivas de integrospos). */
  async resoluciones(
    tabla: 'invoice' | 'invoice_pos' | 'invoice_borrador',
  ): Promise<OpcionCatalogo[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT rowid, prefijo, resolucion, de, a FROM ${t(`facturacione_config_${tabla}`)}
          WHERE estado = 1 AND tipo_factura = 2 ORDER BY rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      texto: `${texto(f.prefijo) ?? ''} - ${texto(f.resolucion) ?? ''} (${texto(f.de) ?? ''} a ${texto(f.a) ?? ''})`,
    }));
  }

  /** Siguiente código (terminal_siguiente_codigo de integrospos): T01 → T02, conserva prefijo y dígitos. */
  async siguienteCodigo(ej: LegacyEjecutor, entity: number): Promise<string> {
    const filas = await this.filas(
      ej,
      sql`SELECT code FROM ${t('pos_cash')} WHERE entity = ${entity}`,
    );
    return siguienteCodigo(filas.map((f) => texto(f.code) ?? ''));
  }

  async codigoEnUso(ej: LegacyEjecutor, codigo: string): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS c FROM ${t('pos_cash')} WHERE code = ${codigo}`,
    );
    return n(f?.c) > 0;
  }

  async idOcupado(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS c FROM ${t('pos_cash')} WHERE rowid = ${id}`,
    );
    return n(f?.c) > 0;
  }

  /**
   * Como Cash::create desde la ficha del usuario: rowid y fk_soc = id del usuario (así lo hace
   * integrospos), cuentas y formas de pago por defecto, fechas de creación y modificación.
   */
  async crear(
    ej: LegacyEjecutor,
    a: {
      idUsuario: number;
      codigo: string;
      datos: DatosTerminal;
      entity: number;
      idAutor: number;
      ahora: string;
    },
  ): Promise<void> {
    const d = a.datos;
    await ej.execute(sql`
      INSERT INTO ${t('pos_cash')} (rowid, code, entity, name, tactil, barcode, fk_paycash, fk_modepaycash,
        fk_paybank, fk_modepaybank, fk_paybank_extra, fk_modepaybank_extra, fk_warehouse, fk_soc,
        fk_user_c, datec, datea, datafono_codigo_terminal, datafono_id_cajero, datafono_numero_caja,
        fk_resolucion_factura, fk_resolucion_pos, fk_resolucion_borrador)
      VALUES (${a.idUsuario}, ${a.codigo}, ${a.entity}, ${d.nombre}, 0, 0, ${CUENTA_DEFECTO},
        ${FORMA_PAGO_DEFECTO}, ${CUENTA_DEFECTO}, ${FORMA_PAGO_DEFECTO}, ${CUENTA_DEFECTO},
        ${FORMA_PAGO_DEFECTO}, ${d.idBodega}, ${a.idUsuario}, ${a.idAutor}, ${a.ahora}, ${a.ahora},
        ${d.datafonoCodigoTerminal}, ${d.datafonoIdCajero}, ${d.datafonoNumeroCaja},
        ${d.idResolucionFactura}, ${d.idResolucionPos}, ${d.idResolucionBorrador})`);
  }

  /** Solo los campos de la ficha; cuentas, formas de pago y dispositivo quedan como estaban. */
  async actualizar(
    ej: LegacyEjecutor,
    id: number,
    d: DatosTerminal,
    idAutor: number,
    ahora: string,
  ) {
    await ej.execute(sql`
      UPDATE ${t('pos_cash')} SET datea = ${ahora}, name = ${d.nombre}, fk_warehouse = ${d.idBodega},
        datafono_codigo_terminal = ${d.datafonoCodigoTerminal}, datafono_id_cajero = ${d.datafonoIdCajero},
        datafono_numero_caja = ${d.datafonoNumeroCaja}, fk_resolucion_factura = ${d.idResolucionFactura},
        fk_resolucion_pos = ${d.idResolucionPos}, fk_resolucion_borrador = ${d.idResolucionBorrador},
        fk_user_m = ${idAutor}
      WHERE rowid = ${id}`);
  }

  /** Cash::set_used / set_free. */
  async cambiarUso(ej: LegacyEjecutor, id: number, enUso: boolean, idAutor: number) {
    await ej.execute(
      enUso
        ? sql`UPDATE ${t('pos_cash')} SET is_used = 1, is_closed = 0, fk_user_u = ${idAutor} WHERE rowid = ${id}`
        : sql`UPDATE ${t('pos_cash')} SET is_used = 0, fk_user_u = 0 WHERE rowid = ${id}`,
    );
  }

  /** Registros que impiden eliminar (tickets, facturas, cierres y movimientos de la terminal). */
  async registrosHijos(ej: LegacyEjecutor, id: number): Promise<number> {
    let total = 0;
    for (const tabla of TABLAS_HIJAS) {
      const [f] = await this.filas(
        ej,
        sql`SELECT COUNT(*) AS c FROM ${t(tabla)} WHERE fk_cash = ${id}`,
      );
      total += n(f?.c);
    }
    return total;
  }

  /** Cash::delete: sucursales y sus almacenes, usuarios asignados y la terminal. */
  async eliminar(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`
      DELETE a FROM ${t('pos_cash_sucursal_almacen')} a
      JOIN ${t('pos_cash_sucursal')} s ON s.rowid = a.fk_cash_sucursal
      WHERE s.fk_cash = ${id}`);
    await ej.execute(sql`DELETE FROM ${t('pos_cash_sucursal')} WHERE fk_cash = ${id}`);
    await ej.execute(sql`DELETE FROM ${t('pos_users')} WHERE fk_terminal = ${id}`);
    await ej.execute(sql`DELETE FROM ${t('pos_cash')} WHERE rowid = ${id}`);
  }

  /** La terminal como la entrega searchTerminal (para el evento a los POS). */
  async paraPos(id: number): Promise<TerminalParaPos | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT rowid, code, name, tactil, barcode, fk_soc, is_used, is_closed, fk_warehouse,
                 datafono_codigo_terminal, datafono_id_cajero, datafono_numero_caja
          FROM ${t('pos_cash')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      rowid: n(f.rowid),
      code: texto(f.code) ?? '',
      name: texto(f.name) ?? '',
      tactil: n(f.tactil),
      barcode: n(f.barcode),
      fk_soc: n(f.fk_soc),
      is_used: n(f.is_used),
      is_closed: n(f.is_closed),
      fk_warehouse: n(f.fk_warehouse),
      datafono_codigo_terminal: texto(f.datafono_codigo_terminal) ?? '',
      datafono_id_cajero: texto(f.datafono_id_cajero) ?? '',
      datafono_numero_caja: texto(f.datafono_numero_caja) ?? '',
    };
  }

  /** Evento pendiente para un POS que no estaba conectado (encolarEvento.php de integrospos, 48 h). */
  async encolarEvento(e: {
    evento: string;
    tipo: string;
    payload: string;
    idUsuario: number;
    vence: string;
  }) {
    await this.db.execute(sql`
      INSERT INTO ${t('integrospos_wss_events')} (evento, type, entity, payload, idusuario, expires_at)
      VALUES (${e.evento}, ${e.tipo}, 'terminal', ${e.payload}, ${e.idUsuario}, ${e.vence})`);
  }
}

/** Siguiente código a partir de los existentes (T09 → T10; sin códigos: T01). */
export function siguienteCodigo(codigos: string[]): string {
  let prefijo = 'T';
  let digitos = 2;
  let max = 0;
  for (const c of codigos) {
    const m = /^(\D*)(\d+)$/.exec(c.trim());
    if (m && Number(m[2]) >= max) {
      max = Number(m[2]);
      prefijo = m[1] ?? '';
      digitos = m[2].length;
    }
  }
  return `${prefijo}${String(max + 1).padStart(digitos, '0')}`;
}
