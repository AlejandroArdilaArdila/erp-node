import { randomBytes } from 'node:crypto';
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
import {
  type AsientoPorCuenta,
  DOC_TYPE_NOTA,
  type LineaNota,
  separarCantidad,
} from './notas-contables.reglas.js';
import type { CuentasConciliables } from './notas-banco.reglas.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** DOUBLE de la base → texto decimal con 2 decimales (sin ruido de coma flotante). */
const monto = (v: unknown) => (Math.round(Number(v ?? 0) * 100) / 100).toFixed(2);
const nombreUsuario = (alias: string) =>
  `NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstname, ''), ' ', COALESCE(${alias}.lastname, ''))), '')`;
const fechaValida = (v: unknown): string | null => {
  const s = nulo(v);
  return s && !s.startsWith('0000') ? s : null;
};

/** Columnas del listado (como getListNotasContablesSF). */
export const CAMPOS_NOTA = {
  ref: { sql: 'nc.ref', tipo: 'texto' },
  estado: { sql: 'nc.estado', tipo: 'lista', valores: ['0', '10', '20'] },
  fecha: { sql: 'DATE(nc.fecha_recibido)', tipo: 'fecha' },
  origen: {
    sql: "COALESCE(nc.tipo_nota, '')",
    tipo: 'lista',
    valores: ['', 'cierre_fiscal', 'consolidacion_retenciones'],
  },
  observacion: { sql: 'nc.observacion', tipo: 'texto' },
  total: {
    sql: `(SELECT COALESCE(SUM(m.debito), 0) FROM ${P}integros_nota_contable_movimientos m WHERE m.fk_nota_contable = nc.rowid)`,
    tipo: 'numero',
  },
  creador: { sql: nombreUsuario('uc'), tipo: 'texto' },
  fechaCreacion: { sql: 'DATE(nc.date_creation)', tipo: 'fecha' },
  modificador: { sql: nombreUsuario('um'), tipo: 'texto' },
  fechaModificacion: { sql: 'DATE(nc.date_modif)', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoNota = keyof typeof CAMPOS_NOTA;

export interface NotaFila {
  id: number;
  ref: string;
  estado: number;
  fecha: string | null;
  origen: string | null;
  observacion: string;
  total: string;
  creador: string | null;
  fechaCreacion: string | null;
  modificador: string | null;
  fechaModificacion: string | null;
}

export interface CabeceraNota extends NotaFila {
  idTipoNota: number | null;
  tipoNotaEtiqueta: string | null;
  periodoInicio: string | null;
  periodoFin: string | null;
}

/** Lo que impide gestionar la nota desde aquí (lo hace integros). */
export interface VinculosNota {
  conciliacion: number;
  pagos: number;
  anticipos: number;
  cruces: number;
  banco: number;
}

const DESDE = sql.raw(`${P}integros_notas_contables nc
  LEFT JOIN ${P}user uc ON uc.rowid = nc.fk_user_creat
  LEFT JOIN ${P}user um ON um.rowid = nc.fk_user_modif`);

const COLUMNAS =
  sql.raw(`nc.rowid, nc.ref, nc.estado, DATE(nc.fecha_recibido) AS fecha, nc.tipo_nota,
  nc.observacion, ${CAMPOS_NOTA.total.sql} AS total, ${CAMPOS_NOTA.creador.sql} AS creador,
  nc.date_creation, ${CAMPOS_NOTA.modificador.sql} AS modificador, nc.date_modif`);

function aFila(f: Fila): NotaFila {
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    estado: n(f.estado),
    fecha: fechaValida(f.fecha),
    origen: nulo(f.tipo_nota),
    observacion: texto(f.observacion),
    total: monto(f.total),
    creador: nulo(f.creador),
    fechaCreacion: fechaValida(f.date_creation),
    modificador: nulo(f.modificador),
    fechaModificacion: fechaValida(f.date_modif),
  };
}

/** linea_uid de integros: 'l' + 16 hexadecimales. */
const nuevoUid = () => `l${randomBytes(8).toString('hex')}`;

/**
 * Notas contables (llx_integros_notas_contables y _movimientos) y su asiento en
 * llx_integros_accounting_bookkeeping (doc_type nota_contable, piece_num = id de la nota).
 */
@Injectable()
export class NotasContablesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(c: ConsultaGrilla<CampoNota>): Promise<{ filas: NotaFila[]; total: number }> {
    const where = condicionesGrilla(CAMPOS_NOTA, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_NOTA, c.orden, sql`nc.rowid DESC`, 'nc.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  /** Cabecera; con `bloquear`, FOR UPDATE (dentro de una transacción). */
  async cabecera(
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    bloquear = false,
  ): Promise<CabeceraNota | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, nc.fk_tipo_nota, tn.label AS tipo_label, nc.periodo_inicio,
                 nc.periodo_fin
          FROM ${DESDE} LEFT JOIN ${t('c_integros_tipos_nota_contable')} tn ON tn.rowid = nc.fk_tipo_nota
          WHERE nc.rowid = ${id} ${bloquear ? sql`FOR UPDATE OF nc` : sql``}`,
      ej,
    );
    if (!f) return null;
    return {
      ...aFila(f),
      idTipoNota: n(f.fk_tipo_nota) > 0 ? n(f.fk_tipo_nota) : null,
      tipoNotaEtiqueta: nulo(f.tipo_label),
      periodoInicio: fechaValida(f.periodo_inicio),
      periodoFin: fechaValida(f.periodo_fin),
    };
  }

  async lineas(id: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<LineaNota[]> {
    const f = await this.filas(
      sql`SELECT m.fk_cuenta_contable, cc.nombre AS cuenta_nombre, m.tipo_tercero, m.fk_soc,
                 CASE WHEN m.tipo_tercero = 3 THEN ${sql.raw(nombreUsuario('u'))} ELSE s.nom END AS tercero,
                 m.fk_centro_costos, ce.titulo AS centro, m.base, m.detalle, m.descripcion, m.debito,
                 m.credito, m.fk_bank_account, ba.label AS banco
          FROM ${t('integros_nota_contable_movimientos')} m
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = m.fk_bank_account
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = m.fk_cuenta_contable
          LEFT JOIN ${t('societe')} s ON m.tipo_tercero <> 3 AND s.rowid = m.fk_soc
          LEFT JOIN ${t('user')} u ON m.tipo_tercero = 3 AND u.rowid = m.fk_soc
          LEFT JOIN ${t('integros_centros_costos')} ce ON ce.rowid = m.fk_centro_costos
          WHERE m.fk_nota_contable = ${id} ORDER BY m.rowid`,
      ej,
    );
    return f.map((o) => {
      const tipo = n(o.tipo_tercero);
      return {
        cuenta: texto(o.fk_cuenta_contable),
        nombreCuenta: nulo(o.cuenta_nombre),
        tipoTercero: tipo === 3 ? 3 : tipo === 0 ? 0 : 2,
        idTercero: n(o.fk_soc),
        tercero: nulo(o.tercero),
        idCentroCostos: n(o.fk_centro_costos) > 0 ? n(o.fk_centro_costos) : null,
        centroCostos: nulo(o.centro),
        base: monto(o.base),
        detalle: texto(o.detalle),
        descripcion: texto(o.descripcion),
        debito: monto(o.debito),
        credito: monto(o.credito),
        idBanco: n(o.fk_bank_account) > 0 ? n(o.fk_bank_account) : null,
        banco: nulo(o.banco),
      };
    });
  }

  /** Cuentas del PUC por código: nombre, si está activa y si tiene subcuentas. */
  async cuentas(
    codigos: string[],
  ): Promise<Map<string, { nombre: string; activa: boolean; conHijas: boolean }>> {
    if (codigos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT cc.codigo, cc.nombre, cc.estado,
                 EXISTS(SELECT 1 FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = cc.codigo) AS hijas
          FROM ${t('cuentas_contables')} cc
          WHERE cc.codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})`,
    );
    return new Map(
      f.map((o) => [
        texto(o.codigo),
        { nombre: texto(o.nombre), activa: n(o.estado) === 1, conHijas: n(o.hijas) === 1 },
      ]),
    );
  }

  /**
   * Cuentas bancarias abiertas y conciliables por su cuenta contable
   * (integrosNotaBancoCuentasConciliables): las líneas en esas cuentas dejan movimiento de banco.
   */
  async cuentasConciliables(
    codigos: string[],
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<CuentasConciliables> {
    const mapa: CuentasConciliables = new Map();
    if (codigos.length === 0) return mapa;
    const f = await this.filas(
      sql`SELECT rowid, label, TRIM(account_number) AS cuenta FROM ${t('bank_account')}
          WHERE rappro = 1 AND clos = 0 AND TRIM(account_number) IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})
          ORDER BY label, rowid`,
      ej,
    );
    for (const o of f) {
      const c = texto(o.cuenta);
      mapa.set(c, [...(mapa.get(c) ?? []), { id: n(o.rowid), label: texto(o.label) }]);
    }
    return mapa;
  }

  /** Todas las cuentas bancarias conciliables y abiertas (para elegir el banco de una línea). */
  async bancosConciliables(): Promise<Array<{ id: number; label: string; cuenta: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label, TRIM(account_number) AS cuenta FROM ${t('bank_account')}
          WHERE rappro = 1 AND clos = 0 AND TRIM(COALESCE(account_number, '')) <> ''
          ORDER BY label, rowid`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.label), cuenta: texto(o.cuenta) }));
  }

  /** Movimientos de banco de la nota (enlace nota_contable), bloqueados para borrarlos. */
  async movimientosBanco(
    tx: LegacyEjecutor,
    idNota: number,
  ): Promise<
    Array<{
      id: number;
      conciliado: boolean;
      monto: string;
      banco: string;
      fecha: string | null;
      extracto: string | null;
      idBanco: number;
      etiqueta: string;
      tipo: string;
      numero: string;
    }>
  > {
    const f = await this.filas(
      sql`SELECT b.rowid, COALESCE(b.rappro, 0) AS rappro, CAST(b.amount AS DECIMAL(24,2)) AS amount,
                 DATE_FORMAT(b.dateo, '%Y-%m-%d') AS dateo, b.num_releve, ba.label, b.fk_account,
                 b.label AS etiqueta, b.fk_type, b.num_chq
          FROM ${t('bank')} b
          JOIN ${t('bank_account')} ba ON ba.rowid = b.fk_account
          WHERE b.rowid IN (SELECT bu.fk_bank FROM ${t('bank_url')} bu
                            WHERE bu.type = 'nota_contable' AND bu.url_id = ${idNota})
          ORDER BY b.rowid
          FOR UPDATE OF b`,
      tx,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      conciliado: n(o.rappro) === 1,
      monto: texto(o.amount),
      banco: texto(o.label),
      fecha: nulo(o.dateo),
      extracto: nulo(o.num_releve),
      idBanco: n(o.fk_account),
      etiqueta: texto(o.etiqueta),
      tipo: texto(o.fk_type),
      numero: texto(o.num_chq),
    }));
  }

  /**
   * _reversarLineaBanco de integros (anular con el asiento en un mes cerrado): movimiento contrario
   * con fecha de hoy enlazado a la nota como anulacion_nota; el original se conserva.
   */
  async reversarMovimientoBanco(
    tx: LegacyEjecutor,
    o: { idBanco: number; monto: string; etiqueta: string; tipo: string; numero: string },
    a: { idNota: number; ref: string; hoy: string; idUsuario: number; ahora: string },
  ): Promise<void> {
    const monto = o.monto.trim().startsWith('-') ? o.monto.trim().slice(1) : `-${o.monto.trim()}`;
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('bank')} (datec, tms, dateo, datev, amount, label, num_chq, fk_account,
            fk_user_author, fk_type, rappro)
          VALUES (${a.ahora}, ${a.ahora}, ${a.hoy}, ${a.hoy}, ${monto},
            ${`Anulación ${a.ref}: ${o.etiqueta}`.slice(0, 250)}, ${o.numero}, ${o.idBanco},
            ${a.idUsuario}, ${o.tipo || 'VIR'}, 0)`,
    );
    const id = n((r as unknown as { insertId: number }).insertId);
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${a.idNota}, '/custom/integros/src/contabilidad/notasContables_form.php?action=edit&id=',
                  ${a.ref}, 'anulacion_nota')`,
    );
  }

  /** integrosNotaBancoRevertir: borra los movimientos (sin conciliar) y sus enlaces. */
  async borrarMovimientosBanco(tx: LegacyEjecutor, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    const lista = sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    );
    await tx.execute(sql`DELETE FROM ${t('bank_url')} WHERE fk_bank IN (${lista})`);
    await tx.execute(
      sql`DELETE FROM ${t('bank')} WHERE rowid IN (${lista}) AND COALESCE(rappro, 0) = 0`,
    );
  }

  /**
   * integrosNotaBancoInsertar: un movimiento por línea (num_chq = ref, tipo EFE), enlazado a la nota
   * y, si la línea es de un tercero (societe), al tercero.
   */
  async insertarMovimientoBanco(
    tx: LegacyEjecutor,
    m: {
      idNota: number;
      ref: string;
      fecha: string;
      idBanco: number;
      monto: string;
      etiqueta: string;
      idUsuario: number;
      ahora: string;
      idTercero: number | null;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('bank')} (datec, tms, dateo, datev, amount, label, num_chq, fk_account,
            fk_user_author, fk_type, rappro, note)
          VALUES (${m.ahora}, ${m.ahora}, ${m.fecha}, ${m.fecha}, ${m.monto}, ${m.etiqueta}, ${m.ref},
            ${m.idBanco}, ${m.idUsuario}, 'EFE', 0, ${`Nota contable ${m.ref}`})`,
    );
    const id = n((r as unknown as { insertId: number }).insertId);
    await tx.execute(
      sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
          VALUES (${id}, ${m.idNota}, '/custom/integros/src/contabilidad/notasContables_form.php?action=edit&id=',
                  ${m.ref}, 'nota_contable')`,
    );
    if (m.idTercero) {
      await tx.execute(
        sql`INSERT INTO ${t('bank_url')} (fk_bank, url_id, url, label, type)
            SELECT ${id}, s.rowid, '/societe/card.php?socid=', s.nom, 'company'
            FROM ${t('societe')} s WHERE s.rowid = ${m.idTercero}`,
      );
    }
    return id;
  }

  /** Cuentas contables que son de una cuenta bancaria abierta (generan movimiento de banco). */
  async cuentasDeBancos(codigos: string[]): Promise<Map<string, string>> {
    if (codigos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT account_number, label FROM ${t('bank_account')}
          WHERE clos = 0 AND account_number IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})`,
    );
    return new Map(f.map((o) => [texto(o.account_number), texto(o.label)]));
  }

  async buscarCuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(
      sql`SELECT cc.codigo, cc.nombre FROM ${t('cuentas_contables')} cc
          WHERE cc.estado = 1 AND (cc.codigo LIKE ${`${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}
                                   OR cc.nombre LIKE ${like})
            AND NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = cc.codigo)
          ORDER BY cc.codigo LIMIT 30`,
    );
    return f.map((o) => ({ codigo: texto(o.codigo), nombre: texto(o.nombre) }));
  }

  /** Terceros (societe, tipo 2) y empleados (user, tipo 3) por nombre o documento. */
  async buscarTerceros(
    q: string,
  ): Promise<Array<{ tipo: 2 | 3; id: number; nombre: string; documento: string | null }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const [socs, users] = await Promise.all([
      this.filas(
        sql`SELECT rowid, nom, siren FROM ${t('societe')}
            WHERE status = 1 AND (nom LIKE ${like} OR siren LIKE ${like}) ORDER BY nom LIMIT 20`,
      ),
      this.filas(
        sql`SELECT u.rowid, ${sql.raw(nombreUsuario('u'))} AS nom, u.login FROM ${t('user')} u
            WHERE u.statut = 1 AND (CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, '')) LIKE ${like}
                                    OR u.login LIKE ${like})
            ORDER BY nom LIMIT 10`,
      ),
    ]);
    return [
      ...socs.map((o) => ({
        tipo: 2 as const,
        id: n(o.rowid),
        nombre: texto(o.nom),
        documento: nulo(o.siren),
      })),
      ...users.map((o) => ({
        tipo: 3 as const,
        id: n(o.rowid),
        nombre: texto(o.nom) || texto(o.login),
        documento: null,
      })),
    ];
  }

  async terceroExiste(tipo: 2 | 3, id: number): Promise<boolean> {
    const [f] = await this.filas(
      tipo === 3
        ? sql`SELECT 1 AS si FROM ${t('user')} WHERE rowid = ${id}`
        : sql`SELECT 1 AS si FROM ${t('societe')} WHERE rowid = ${id}`,
    );
    return !!f;
  }

  async centros(): Promise<Array<{ id: number; nombre: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, titulo FROM ${t('integros_centros_costos')} ORDER BY titulo`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.titulo) }));
  }

  async centroExiste(id: number): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS si FROM ${t('integros_centros_costos')} WHERE rowid = ${id}`,
    );
    return !!f;
  }

  /** code_client de los terceros (subledger_account del asiento). */
  async codigosCliente(ids: number[], ej: LegacyEjecutor): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT rowid, code_client FROM ${t('societe')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
      ej,
    );
    return new Map(f.map((o) => [n(o.rowid), texto(o.code_client)]));
  }

  async insertarNota(
    tx: LegacyEjecutor,
    a: { fecha: string; observacion: string; idUsuario: number; ahora: string; entidad: number },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integros_notas_contables')} (ref, entity, observacion, estado, fecha_recibido,
            fk_user_creat, date_creation, fk_user_modif, date_modif)
          VALUES ('(PROV)', ${a.entidad}, ${a.observacion}, 0, ${`${a.fecha} 00:00:00`}, ${a.idUsuario}, ${a.ahora},
                  ${a.idUsuario}, ${a.ahora})`,
    );
    const id = n((r as unknown as { insertId: number }).insertId);
    await tx.execute(
      sql`UPDATE ${t('integros_notas_contables')} SET ref = ${`(PROV${id})`} WHERE rowid = ${id}`,
    );
    return id;
  }

  async actualizarNota(
    tx: LegacyEjecutor,
    id: number,
    a: { fecha: string; observacion: string; idUsuario: number; ahora: string },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_notas_contables')}
          SET observacion = ${a.observacion}, fecha_recibido = ${`${a.fecha} 00:00:00`},
              fk_user_modif = ${a.idUsuario}, date_modif = ${a.ahora}
          WHERE rowid = ${id}`,
    );
  }

  /** Reemplaza las líneas (como integros: borra e inserta). */
  async reemplazarLineas(
    tx: LegacyEjecutor,
    id: number,
    lineas: LineaNota[],
    entidad: number,
  ): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_nota_contable_movimientos')} WHERE fk_nota_contable = ${id}`,
    );
    if (lineas.length === 0) return;
    await tx.execute(
      sql`INSERT INTO ${t('integros_nota_contable_movimientos')} (fk_soc, tipo_tercero, fk_nota_contable,
            linea_uid, entity, fk_cuenta_contable, detalle, fk_centro_costos, base, descripcion, debito, credito,
            fk_bank_account)
          VALUES ${sql.join(
            lineas.map(
              (l) =>
                sql`(${l.tipoTercero === 0 ? 0 : l.idTercero}, ${l.tipoTercero}, ${id}, ${nuevoUid()}, ${entidad},
                     ${l.cuenta}, ${l.detalle}, ${l.idCentroCostos}, ${l.base}, ${l.descripcion},
                     ${l.debito}, ${l.credito}, ${l.idBanco ?? null})`,
            ),
            sql`, `,
          )}`,
    );
  }

  async cambiarEstado(
    tx: LegacyEjecutor,
    id: number,
    a: { estado: 0 | 10 | 20; idUsuario: number; ahora: string; ref?: string },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_notas_contables')}
          SET ${a.ref === undefined ? sql`` : sql`ref = ${a.ref},`} estado = ${a.estado},
              fk_user_modif = ${a.idUsuario}, date_modif = ${a.ahora}
          WHERE rowid = ${id}`,
    );
  }

  /**
   * tipo_nota de una nota que genera otro proceso (consolidación, ajuste de retenciones…): marca
   * su origen. Va antes del asiento, para que nazca con el origen ya puesto.
   */
  async marcarTipoNota(tx: LegacyEjecutor, id: number, tipoNota: string): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_notas_contables')} SET tipo_nota = ${tipoNota} WHERE rowid = ${id}`,
    );
  }

  /** Refs que encajan con el patrón LIKE de la máscara (para el consecutivo). */
  async refsNota(tx: LegacyEjecutor, patronLike: string): Promise<string[]> {
    const f = await this.filas(
      sql`SELECT ref FROM ${t('integros_notas_contables')} WHERE ref LIKE ${patronLike}`,
      tx,
    );
    return f.map((o) => texto(o.ref));
  }

  /** Lo que la nota tiene enlazado y que esta aplicación aún no sabe revertir. */
  /**
   * Qué proceso de Nómina generó la nota (NominaEgresos::origenNota): la causación de un pago
   * anticipado de vacaciones o el cierre de diferencia con una entidad en Provisiones. '' si no es de
   * Nómina. Las columnas fk_nota solo existen con el módulo de nómina al día.
   */
  async origenNomina(tx: LegacyEjecutor, id: number): Promise<string> {
    const [c] = await this.filas(
      sql`SELECT
            SUM(table_name = ${`${P}nomina_vacaciones_pagos`}) AS vac,
            SUM(table_name = ${`${P}nomina_provisiones_pagos`}) AS ent
          FROM information_schema.columns
          WHERE table_schema = DATABASE() AND column_name = 'fk_nota'
            AND table_name IN (${`${P}nomina_vacaciones_pagos`}, ${`${P}nomina_provisiones_pagos`})`,
      tx,
    );
    if (Number(c?.vac ?? 0) > 0) {
      const [v] = await this.filas(
        sql`SELECT CONCAT('VAC-', LPAD(fk_vacacion, 5, '0')) AS ref FROM ${t('nomina_vacaciones_pagos')}
            WHERE fk_nota = ${id} LIMIT 1`,
        tx,
      );
      if (v) return `la causación del pago anticipado de vacaciones ${texto(v.ref)}`;
    }
    if (Number(c?.ent ?? 0) > 0) {
      const [e] = await this.filas(
        sql`SELECT anio, mes, tipo FROM ${t('nomina_provisiones_pagos')} WHERE fk_nota = ${id} LIMIT 1`,
        tx,
      );
      if (e) {
        const tipos: Record<string, string> = {
          EPS: 'Salud (EPS)',
          AFP: 'Pensión (AFP)',
          ARL: 'Riesgos laborales (ARL)',
          CAJA: 'Caja de compensación',
          LIBRANZA: 'Libranza',
          OTRO: 'Seguridad social',
        };
        const meses = [
          '',
          'enero',
          'febrero',
          'marzo',
          'abril',
          'mayo',
          'junio',
          'julio',
          'agosto',
          'septiembre',
          'octubre',
          'noviembre',
          'diciembre',
        ];
        const tipo = texto(e.tipo);
        const mes = Number(e.mes);
        return `el cierre de diferencia de ${tipos[tipo] ?? tipo} de ${meses[mes] ?? String(mes)} ${texto(e.anio)} (Provisiones)`;
      }
    }
    return '';
  }

  async vinculos(tx: LegacyEjecutor, id: number): Promise<VinculosNota> {
    const [f] = await this.filas(
      sql`SELECT
            (SELECT COUNT(*) FROM ${t('integros_conciliacion_nota')} WHERE fk_nota_contable = ${id}) AS conciliacion,
            (SELECT COUNT(*) FROM ${t('integros_paiement_rel')} WHERE tipo_documento = 2 AND fk_documento = ${id}) AS pagos,
            (SELECT COUNT(*) FROM ${t('integros_nota_contable_anticipos')} WHERE fk_nota_contable = ${id}) AS anticipos,
            (SELECT COUNT(*) FROM ${t('integros_nota_contable_cruces')} WHERE fk_nota_contable = ${id}) AS cruces,
            (SELECT COUNT(*) FROM ${t('bank_url')} WHERE type = 'nota_contable' AND url_id = ${id}) AS banco`,
      tx,
    );
    return {
      conciliacion: n(f?.conciliacion),
      pagos: n(f?.pagos),
      anticipos: n(f?.anticipos),
      cruces: n(f?.cruces),
      banco: n(f?.banco),
    };
  }

  /** setAsientosContables con doc_type nota_contable (diario y columnas como integros). */
  async asiento(
    tx: LegacyEjecutor,
    a: {
      idNota: number;
      entidad: number;
      ref: string;
      fecha: string;
      fechaDocumento: string;
      observacion: string;
      idUsuario: number;
      lineas: LineaNota[];
      codigosCliente: Map<number, string>;
    },
  ): Promise<void> {
    const filas = a.lineas.filter((l) => Number(l.debito) > 0 || Number(l.credito) > 0);
    if (filas.length === 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      VALUES ${sql.join(
        filas.map((l) => {
          const { detalle, cantidad } = separarCantidad(l.detalle);
          const credito = Number(l.credito) > 0;
          const subcuenta =
            l.tipoTercero === 2 ? a.codigosCliente.get(l.idTercero) || 'N/A' : 'N/A';
          const etiqueta = (l.descripcion.trim() || a.observacion).slice(0, 255);
          return sql`(${a.entidad}, ${a.idNota}, ${a.fecha}, ${DOC_TYPE_NOTA}, ${a.ref}, ${a.idNota}, NULL, NULL, 0,
            ${detalle}, ${cantidad}, ${l.tipoTercero}, ${l.tipoTercero === 0 ? 0 : l.idTercero}, '0',
            ${subcuenta}, NULL, ${l.cuenta}, ${l.nombreCuenta ?? 'SIN CUENTA'}, ${etiqueta},
            ${l.base}, ${credito ? 0 : l.debito}, ${credito ? l.credito : 0}, NULL, ${credito ? 'C' : 'D'},
            CURRENT_TIMESTAMP, ${a.idUsuario}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ${a.idUsuario}, 'AC',
            'Diario de compras - compras y devoluciones', ${l.idCentroCostos}, ${a.fechaDocumento})`;
        }),
        sql`, `,
      )}`);
  }

  async fechasAsiento(tx: LegacyEjecutor, id: number): Promise<string[]> {
    const f = await this.filas(
      sql`SELECT DISTINCT DATE_FORMAT(doc_date, '%Y-%m-%d') AS fecha
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE_NOTA} AND piece_num = ${id}`,
      tx,
    );
    return f.map((o) => texto(o.fecha));
  }

  async borrarAsiento(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE_NOTA} AND piece_num = ${id}`,
    );
  }

  /** registrarAsientoContrario: copia con débito y crédito cambiados y fecha de hoy. */
  async asientoContrario(
    tx: LegacyEjecutor,
    id: number,
    hoy: string,
    idUsuario: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_accounting_bookkeeping')} (entity, piece_num, doc_date, doc_type, doc_ref,
        fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
        thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte, label_operation,
        base, debit, credit, montant, sens, date_lim_reglement, fk_user_author, date_creation, tms, fk_user,
        code_journal, journal_label, fk_centro_costos, fecha_documento)
      SELECT entity, piece_num, ${hoy}, doc_type, doc_ref, fk_doc, doc_amarre_ref, doc_amarre_type, fk_docdet,
        detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, subledger_label,
        numero_compte, label_compte, LEFT(CONCAT('Anulación: ', COALESCE(label_operation, '')), 255), base,
        credit, debit, montant, CASE sens WHEN 'D' THEN 'C' WHEN 'C' THEN 'D' ELSE sens END,
        date_lim_reglement, ${idUsuario}, ${ahora}, ${ahora}, ${idUsuario}, code_journal, journal_label,
        fk_centro_costos, ${hoy}
      FROM ${t('integros_accounting_bookkeeping')}
      WHERE doc_type = ${DOC_TYPE_NOTA} AND piece_num = ${id} ORDER BY rowid`);
  }

  /** Movimientos de inventario contabilizados con la nota vuelven a quedar sin contabilizar. */
  async liberarInventario(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('stock_mouvement_extrafields')}
          SET contabilizado = 0, fk_nota_contable = NULL WHERE fk_nota_contable = ${id}`,
    );
  }

  async asientosPorCuenta(
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<AsientoPorCuenta[]> {
    const f = await this.filas(
      sql`SELECT numero_compte, label_compte, SUM(debit) AS d, SUM(credit) AS c, COUNT(*) AS lineas
          FROM ${t('integros_accounting_bookkeeping')}
          WHERE doc_type = ${DOC_TYPE_NOTA} AND piece_num = ${id}
          GROUP BY numero_compte, label_compte ORDER BY numero_compte`,
      ej,
    );
    return f.map((o) => ({
      cuenta: texto(o.numero_compte),
      nombre: texto(o.label_compte),
      debito: monto(o.d),
      credito: monto(o.c),
      lineas: n(o.lineas),
    }));
  }

  /** Auditoría global (integrosAuditoriaTabsIniciar('notas_contables', ...)). */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      id: number;
      idUsuario: number;
      ahora: string;
      pestana: 'ficha' | 'lista';
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    const card =
      a.pestana === 'ficha'
        ? '/custom/integros/src/contabilidad/notasContables_form.php'
        : '/custom/integros/src/contabilidad/contabilidad_list.php#notas';
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('notas_contables', ${card}, 'integros_nota_contable', ${a.id},
        NULL, ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }

  /**
   * Lo que lleva el PDF de la nota (Documentos::descargarDocumento tipo 3): la cabecera y su
   * asiento. Corrige integros: el asiento se busca por doc_type nota_contable y piece_num (integros
   * lo buscaba solo por doc_ref, y cualquier documento con la misma ref se colaba en la tabla).
   */
  async datosPdf(id: number): Promise<{
    ref: string;
    fecha: string;
    observacion: string | null;
    tipoNota: string | null;
    movimientos: Array<{
      cuenta: string;
      nombreCuenta: string | null;
      tercero: string;
      detalle: string;
      debito: number;
      credito: number;
    }>;
  } | null> {
    const [c] = await this.filas(
      sql`SELECT ref, DATE_FORMAT(fecha_recibido, '%Y-%m-%d') AS fecha, observacion, tipo_nota
          FROM ${t('integros_notas_contables')} WHERE rowid = ${id}`,
    );
    if (!c) return null;
    const f = await this.filas(
      sql`SELECT b.numero_compte, cc.nombre AS cuenta_nombre, b.tipo_tercero,
                 CONCAT(u.lastname, ' ', u.firstname) AS usuario, s.nom AS tercero,
                 CASE WHEN COALESCE(b.doc_amarre_ref, '') = '' THEN b.label_operation ELSE '' END AS detalle,
                 b.debit, b.credit
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('societe')} s ON s.rowid = b.fk_tercero
          LEFT JOIN ${t('user')} u ON u.rowid = b.fk_tercero
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo COLLATE utf8mb4_general_ci = b.numero_compte
          WHERE b.doc_type = ${DOC_TYPE_NOTA} AND b.piece_num = ${id}
          ORDER BY b.rowid`,
    );
    return {
      ref: texto(c.ref),
      fecha: texto(c.fecha),
      observacion: nulo(c.observacion),
      tipoNota: nulo(c.tipo_nota),
      movimientos: f.map((o) => ({
        cuenta: texto(o.numero_compte),
        nombreCuenta: nulo(o.cuenta_nombre),
        tercero: texto(n(o.tipo_tercero) === 3 ? o.usuario : o.tercero),
        detalle: texto(o.detalle),
        debito: Number(o.debit ?? 0),
        credito: Number(o.credit ?? 0),
      })),
    };
  }
}
