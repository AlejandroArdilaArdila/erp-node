import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;
const marcas = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Tabla de resoluciones DIAN por tipo de documento (1 factura, 2 POS, 3 borrador). */
export const TABLA_RESOLUCION: Record<number, string> = {
  1: 'facturacione_config_invoice',
  2: 'facturacione_config_invoice_pos',
  3: 'facturacione_config_invoice_borrador',
};
const TABLA_NOTA_CREDITO: Record<number, string> = {
  1: 'facturacione_config_creditnote',
  2: 'facturacione_config_creditnote_pos',
  3: 'facturacione_config_creditnote_borrador',
};

/**
 * Lecturas de getUsersPos / getUsersOne (UsuariosService de apipos): usuarios
 * activos con su terminal (pos_cash), bloques de sucursal, permisos del módulo,
 * resoluciones DIAN asignadas y estado de caja. Modelo de lectura: toca tablas
 * del POS, de inventario (entrepot) y de facturación electrónica.
 */
@Injectable()
export class UsuariosPosRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  private en(sql: string, ids: unknown[], extra: unknown[] = []): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.consultas.filas(sql.replace('(:ids)', `(${marcas(ids.length)})`), [
      ...ids,
      ...extra,
    ]);
  }

  usuariosActivos(idUsuario: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT u.rowid, u.login, u.pass_crypted, u.api_key, u.admin, u.firstname, u.lastname,
              (SELECT e.pin_admin FROM ${P}user_extrafields e WHERE e.fk_object = u.rowid ORDER BY e.rowid LIMIT 1) AS pin_admin
         FROM ${P}user u WHERE u.statut = 1${idUsuario > 0 ? ' AND u.rowid = ?' : ''} ORDER BY u.rowid`,
      idUsuario > 0 ? [idUsuario] : [],
    );
  }

  terminales(idsUsuario: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, fk_soc, datafono_codigo_terminal, datafono_id_cajero, datafono_numero_caja, fk_warehouse,
              fk_resolucion_factura, fk_resolucion_pos, fk_resolucion_borrador
         FROM ${P}pos_cash WHERE fk_soc IN (:ids) ORDER BY rowid`,
      idsUsuario,
    );
  }

  sucursales(idsTerminal: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, fk_cash, fk_warehouse_sucursal, fk_resolucion_factura, fk_resolucion_pos, fk_resolucion_borrador,
              datafono_codigo_terminal, datafono_id_cajero, datafono_numero_caja
         FROM ${P}pos_cash_sucursal WHERE fk_cash IN (:ids) ORDER BY rowid`,
      idsTerminal,
    );
  }

  almacenesDeSucursales(idsSucursal: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, fk_cash_sucursal, fk_warehouse FROM ${P}pos_cash_sucursal_almacen
        WHERE fk_cash_sucursal IN (:ids) ORDER BY rowid`,
      idsSucursal,
    );
  }

  almacenes(): Promise<Fila[]> {
    return this.consultas.filas(`SELECT rowid, ref, fk_parent FROM ${P}entrepot ORDER BY rowid`);
  }

  /** Permisos del módulo de cada usuario, directos o por grupo (fk_user, perms, subperms). */
  permisos(idsUsuario: number[], modulo: string): Promise<Fila[]> {
    if (idsUsuario.length === 0) return Promise.resolve([]);
    const m = marcas(idsUsuario.length);
    return this.consultas.filas(
      `SELECT ur.fk_user, r.perms, r.subperms FROM ${P}user_rights ur
         INNER JOIN ${P}rights_def r ON r.id = ur.fk_id
        WHERE ur.fk_user IN (${m}) AND r.module = ?
       UNION ALL
       SELECT gu.fk_user, r.perms, r.subperms FROM ${P}usergroup_user gu
         INNER JOIN ${P}usergroup_rights gr ON gr.fk_usergroup = gu.fk_usergroup
         INNER JOIN ${P}rights_def r ON r.id = gr.fk_id
        WHERE gu.fk_user IN (${m}) AND r.module = ?`,
      [...idsUsuario, modulo, ...idsUsuario, modulo],
    );
  }

  catalogoPermisos(modulo: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT perms, subperms FROM ${P}rights_def WHERE module = ? ORDER BY id`,
      [modulo],
    );
  }

  resoluciones(tipo: number, ids: number[]): Promise<Fila[]> {
    const qr = tipo === 3 ? ', info_qr' : '';
    return this.en(
      `SELECT rowid, prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, estado${qr}
         FROM ${P}${TABLA_RESOLUCION[tipo]} WHERE rowid IN (:ids) ORDER BY rowid`,
      ids,
    );
  }

  notasCreditoActivas(tipo: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT resolucion, prefijo, de, tipo_factura FROM ${P}${TABLA_NOTA_CREDITO[tipo]} WHERE estado = 1 ORDER BY rowid`,
    );
  }

  /** ultimoConsecutivo de apipos (mismo criterio que sp_pos_numerar_factura). */
  async ultimoConsecutivo(prefijo: string): Promise<number> {
    const largo = Buffer.byteLength(prefijo) + 1;
    const [f] = await this.consultas.filas(
      `SELECT CAST(SUBSTRING(ref, ?) AS UNSIGNED) AS ultimo FROM ${P}facture
        WHERE ref COLLATE utf8mb4_unicode_ci LIKE CONCAT(?, '%')
          AND ref COLLATE utf8mb4_unicode_ci NOT LIKE '%PROV%'
          AND SUBSTRING(ref, ?, 1) REGEXP '^[0-9]$'
        ORDER BY CAST(SUBSTRING(ref, ?) AS UNSIGNED) DESC LIMIT 1`,
      [largo, prefijo, largo, largo],
    );
    return Number(f?.ultimo ?? 0);
  }

  /** Ref de la última nota crédito (type 2) con ese prefijo, o null. */
  async ultimaNotaCredito(prefijo: string): Promise<string | null> {
    const largo = Buffer.byteLength(prefijo) + 1;
    const [f] = await this.consultas.filas(
      `SELECT ref FROM ${P}facture
        WHERE type = 2 AND ref COLLATE utf8mb4_unicode_ci LIKE CONCAT(?, '%')
          AND ref COLLATE utf8mb4_unicode_ci NOT LIKE '%PROV%'
          AND SUBSTRING(ref, ?, 1) REGEXP '^[0-9]$'
        ORDER BY CAST(SUBSTRING(ref, ?) AS UNSIGNED) DESC LIMIT 1`,
      [prefijo, largo, largo],
    );
    return (f?.ref as string | undefined) ?? null;
  }

  /** Últimos 2 registros de pos_control_cash del usuario en la terminal. */
  controlCaja(idTerminal: number, idUsuario: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, date_c, type_control FROM ${P}pos_control_cash
        WHERE fk_user = ? AND fk_cash = ? ORDER BY rowid DESC LIMIT 2`,
      [idUsuario, idTerminal],
    );
  }

  async cliente(id: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, nom, siren FROM ${P}societe WHERE rowid = ? LIMIT 1`,
      [id],
    );
    return f ?? null;
  }

  cajasActivas(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, name, fk_warehouse_sucursal, datafono_codigo_terminal, datafono_codigo_comercio,
              datafono_id_cajero, datafono_numero_caja, fk_resolucion_factura, fk_resolucion_pos, fk_resolucion_borrador
         FROM ${P}integrospos_cajas WHERE activo = 1 ORDER BY name, rowid`,
    );
  }

  almacenesDeCajas(idsCaja: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, fk_caja, fk_warehouse FROM ${P}integrospos_cajas_almacen WHERE fk_caja IN (:ids) ORDER BY rowid`,
      idsCaja,
    );
  }
}
