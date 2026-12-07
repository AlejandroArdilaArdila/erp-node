import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { MONTOS_TARJETA, type MontosTarjeta } from './retenciones-tarjetas.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** DOUBLE → DECIMAL exacto en la consulta (sin ruido de coma flotante). */
const dec = (expr: SQL) => sql`CAST(ROUND(${expr}, 2) AS DECIMAL(24,2))`;
const lista = (v: ReadonlyArray<string | number>) =>
  sql.join(
    v.map((x) => sql`${x}`),
    sql`, `,
  );

export interface RedTarjetaFila {
  id: number;
  nombre: string;
  idTercero: number;
  tercero: string;
  nit: string;
  cuentaPuente: string;
  cuentaBanco: string;
  idBancoBanco: number | null;
  idBancoPuente: number | null;
  cuentaComision: string;
  cuentaIvaComision: string;
  cuentaRetefuente: string;
  cuentaReteiva: string;
  cuentaReteica: string;
  idCiudadIca: number | null;
  agrupar: 'mes' | 'dia';
  /** Mapeo guardado: campo → texto del encabezado. */
  mapeo: Record<string, string> | null;
  activo: boolean;
}

export interface DatosRed {
  nombre: string;
  idTercero: number;
  cuentaPuente: string;
  cuentaBanco: string;
  idBancoBanco: number;
  idBancoPuente: number | null;
  cuentaComision: string;
  cuentaIvaComision: string;
  cuentaRetefuente: string;
  cuentaReteiva: string;
  cuentaReteica: string;
  idCiudadIca: number | null;
  agrupar: 'mes' | 'dia';
  activo: boolean;
}

export interface CargueTarjeta extends MontosTarjeta {
  id: number;
  idRed: number;
  red: string;
  archivo: string | null;
  fechaDesde: string | null;
  fechaHasta: string | null;
  filas: number;
  estado: 'contabilizado' | 'pendiente' | 'anulado';
  nota: string | null;
  creado: string;
  usuario: string;
  notas: Array<{ id: number; ref: string }>;
}

export interface NuevoCargue {
  entidad: number;
  idRed: number;
  archivo: string | null;
  fechaDesde: string | null;
  fechaHasta: string | null;
  filas: number;
  montos: MontosTarjeta | null;
  idsNotas: number[];
  estado: 'contabilizado' | 'pendiente';
  nota: string | null;
  idUsuario: number;
  ahora: string;
}

function fechaTexto(v: unknown): string | null {
  if (v instanceof Date) {
    const d = (x: number) => String(x).padStart(2, '0');
    return `${v.getFullYear()}-${d(v.getMonth() + 1)}-${d(v.getDate())}`;
  }
  const s = nulo(v);
  return s ? s.slice(0, 10) : null;
}

function leerMapeo(v: unknown): Record<string, string> | null {
  const s = nulo(v);
  if (!s) return null;
  try {
    const o = JSON.parse(s) as unknown;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const r: Record<string, string> = {};
    for (const [k, x] of Object.entries(o as Record<string, unknown>)) {
      if (typeof x === 'string') r[k] = x;
    }
    return r;
  } catch {
    return null;
  }
}

function red(o: Fila): RedTarjetaFila {
  return {
    id: n(o.rowid),
    nombre: texto(o.nombre),
    idTercero: n(o.fk_soc),
    tercero: texto(o.tercero),
    nit: texto(o.nit),
    cuentaPuente: texto(o.cuenta_puente).trim(),
    cuentaBanco: texto(o.cuenta_banco).trim(),
    idBancoBanco: n(o.fk_bank_banco) || null,
    idBancoPuente: n(o.fk_bank_puente) || null,
    cuentaComision: texto(o.cuenta_comision).trim(),
    cuentaIvaComision: texto(o.cuenta_iva_comision).trim(),
    cuentaRetefuente: texto(o.cuenta_retefuente).trim(),
    cuentaReteiva: texto(o.cuenta_reteiva).trim(),
    cuentaReteica: texto(o.cuenta_reteica).trim(),
    idCiudadIca: n(o.fk_ciudad_ica) || null,
    agrupar: texto(o.agrupar) === 'dia' ? 'dia' : 'mes',
    mapeo: leerMapeo(o.mapeo),
    activo: n(o.activo) === 1,
  };
}

/**
 * Redes o bancos de tarjetas y cargues de sus liquidaciones (llx_integros_ret_tarjeta_red y
 * llx_integros_ret_tarjeta_cargue).
 */
@Injectable()
export class RetencionesTarjetasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  private readonly selectRed = sql`
    SELECT r.rowid, r.nombre, r.fk_soc, r.cuenta_puente, r.cuenta_banco, r.fk_bank_banco,
           r.fk_bank_puente, r.cuenta_comision, r.cuenta_iva_comision, r.cuenta_retefuente,
           r.cuenta_reteiva, r.cuenta_reteica, r.fk_ciudad_ica, r.agrupar, r.mapeo, r.activo,
           s.nom AS tercero, s.siren AS nit
      FROM ${t('integros_ret_tarjeta_red')} r
      LEFT JOIN ${t('societe')} s ON s.rowid = r.fk_soc`;

  /** Redes de la entidad: activas primero, por nombre. */
  async redes(entidad: number): Promise<RedTarjetaFila[]> {
    const f = await this.filas(
      sql`${this.selectRed} WHERE r.entity = ${entidad} ORDER BY r.activo DESC, r.nombre, r.rowid`,
    );
    return f.map(red);
  }

  async red(
    id: number,
    entidad: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    bloquear = false,
  ): Promise<RedTarjetaFila | null> {
    const [o] = await this.filas(
      sql`${this.selectRed} WHERE r.rowid = ${id} AND r.entity = ${entidad}${
        bloquear ? sql` FOR UPDATE OF r` : sql``
      }`,
      ej,
    );
    return o ? red(o) : null;
  }

  /** Saldo (débito − crédito) de cada cuenta en el libro de la entidad. */
  async saldos(entidad: number, cuentas: string[]): Promise<Map<string, string>> {
    const unicas = [...new Set(cuentas.filter((c) => c !== ''))];
    if (unicas.length === 0) return new Map();
    const f = await this.filas(sql`
      SELECT numero_compte,
             ${dec(sql`SUM(CAST(debit AS DECIMAL(24,8)) - CAST(credit AS DECIMAL(24,8)))`)} AS saldo
        FROM ${t('integros_accounting_bookkeeping')}
       WHERE entity = ${entidad} AND numero_compte IN (${lista(unicas)})
       GROUP BY numero_compte`);
    return new Map(f.map((o) => [texto(o.numero_compte), texto(o.saldo) || '0.00']));
  }

  /** Cuentas bancarias y cajas abiertas con cuenta contable (getBancos). */
  async bancos(): Promise<Array<{ id: number; label: string; cuenta: string }>> {
    const f = await this.filas(sql`
      SELECT rowid, label, TRIM(account_number) AS cuenta FROM ${t('bank_account')}
       WHERE clos = 0 AND TRIM(COALESCE(account_number, '')) <> ''
       ORDER BY label, rowid`);
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.label), cuenta: texto(o.cuenta) }));
  }

  /** Cuenta contable de una cuenta bancaria abierta ('' si no existe o está cerrada). */
  async cuentaDeBanco(id: number): Promise<string> {
    const [o] = await this.filas(sql`
      SELECT TRIM(account_number) AS cuenta FROM ${t('bank_account')}
       WHERE rowid = ${id} AND clos = 0`);
    return o ? texto(o.cuenta) : '';
  }

  async ciudadExiste(id: number): Promise<boolean> {
    const [o] = await this.filas(sql`SELECT 1 AS x FROM ${t('c_ciudades_fe')} WHERE rowid = ${id}`);
    return !!o;
  }

  async insertarRed(
    tx: LegacyEjecutor,
    d: DatosRed,
    entidad: number,
    idUsuario: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_ret_tarjeta_red')}
        (entity, nombre, fk_soc, cuenta_puente, cuenta_banco, fk_bank_banco, fk_bank_puente,
         cuenta_comision, cuenta_iva_comision, cuenta_retefuente, cuenta_reteiva, cuenta_reteica,
         fk_ciudad_ica, agrupar, activo, datec, fk_user)
      VALUES (${entidad}, ${d.nombre}, ${d.idTercero}, ${d.cuentaPuente}, ${d.cuentaBanco},
              ${d.idBancoBanco}, ${d.idBancoPuente}, ${d.cuentaComision || null},
              ${d.cuentaIvaComision || null}, ${d.cuentaRetefuente || null},
              ${d.cuentaReteiva || null}, ${d.cuentaReteica || null}, ${d.idCiudadIca},
              ${d.agrupar}, 1, ${ahora}, ${idUsuario})`);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async actualizarRed(tx: LegacyEjecutor, id: number, d: DatosRed): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_ret_tarjeta_red')}
         SET nombre = ${d.nombre}, fk_soc = ${d.idTercero}, cuenta_puente = ${d.cuentaPuente},
             cuenta_banco = ${d.cuentaBanco}, fk_bank_banco = ${d.idBancoBanco},
             fk_bank_puente = ${d.idBancoPuente}, cuenta_comision = ${d.cuentaComision || null},
             cuenta_iva_comision = ${d.cuentaIvaComision || null},
             cuenta_retefuente = ${d.cuentaRetefuente || null},
             cuenta_reteiva = ${d.cuentaReteiva || null},
             cuenta_reteica = ${d.cuentaReteica || null}, fk_ciudad_ica = ${d.idCiudadIca},
             agrupar = ${d.agrupar}, activo = ${d.activo ? 1 : 0}
       WHERE rowid = ${id}`);
  }

  async contarCargues(tx: LegacyEjecutor, idRed: number): Promise<number> {
    const [o] = await this.filas(
      sql`SELECT COUNT(*) AS c FROM ${t('integros_ret_tarjeta_cargue')} WHERE fk_red = ${idRed}`,
      tx,
    );
    return n(o?.c);
  }

  async desactivarRed(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_ret_tarjeta_red')} SET activo = 0 WHERE rowid = ${id}`,
    );
  }

  async eliminarRed(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('integros_ret_tarjeta_red')} WHERE rowid = ${id}`);
  }

  async guardarMapeo(tx: LegacyEjecutor, id: number, mapeo: Record<string, string>): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_ret_tarjeta_red')} SET mapeo = ${JSON.stringify(mapeo)}
       WHERE rowid = ${id}`);
  }

  /** Fecha de un cargue contabilizado de la red con las mismas fechas y bruto (±$1), o null. */
  async cargueRepetido(
    idRed: number,
    desde: string,
    hasta: string,
    bruto: string,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<string | null> {
    const [o] = await this.filas(
      sql`SELECT DATE_FORMAT(datec, '%Y-%m-%d') AS f FROM ${t('integros_ret_tarjeta_cargue')}
           WHERE fk_red = ${idRed} AND estado = 'contabilizado'
             AND fecha_desde = ${desde} AND fecha_hasta = ${hasta}
             AND ABS(CAST(bruto AS DECIMAL(24,8)) - ${bruto}) < 1
           ORDER BY rowid LIMIT 1`,
      ej,
    );
    return o ? texto(o.f) : null;
  }

  async insertarCargue(tx: LegacyEjecutor, c: NuevoCargue): Promise<number> {
    const m = c.montos;
    const v = (k: (typeof MONTOS_TARJETA)[number]) => (m ? m[k] : '0');
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_ret_tarjeta_cargue')}
        (entity, fk_red, archivo, fecha_desde, fecha_hasta, filas, bruto, comision, iva_comision,
         retefuente, reteiva, reteica, neto, notas, estado, nota, datec, fk_user)
      VALUES (${c.entidad}, ${c.idRed}, ${c.archivo}, ${c.fechaDesde}, ${c.fechaHasta}, ${c.filas},
              ${v('bruto')}, ${v('comision')}, ${v('iva_comision')}, ${v('retefuente')},
              ${v('reteiva')}, ${v('reteica')}, ${v('neto')},
              ${c.idsNotas.length > 0 ? c.idsNotas.join(',') : null}, ${c.estado}, ${c.nota},
              ${c.ahora}, ${c.idUsuario})`);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async ponerArchivo(id: number, archivo: string | null): Promise<void> {
    await this.db.execute(sql`
      UPDATE ${t('integros_ret_tarjeta_cargue')} SET archivo = ${archivo} WHERE rowid = ${id}`);
  }

  private readonly selectCargue = sql`
    SELECT c.rowid, c.fk_red, c.archivo, c.fecha_desde, c.fecha_hasta, c.filas,
           ${dec(sql`c.bruto`)} AS bruto, ${dec(sql`c.comision`)} AS comision,
           ${dec(sql`c.iva_comision`)} AS iva_comision, ${dec(sql`c.retefuente`)} AS retefuente,
           ${dec(sql`c.reteiva`)} AS reteiva, ${dec(sql`c.reteica`)} AS reteica,
           ${dec(sql`c.neto`)} AS neto, c.notas, c.estado, c.nota,
           DATE_FORMAT(c.datec, '%Y-%m-%d %H:%i') AS datec, r.nombre AS red,
           IFNULL(u.login, '') AS usuario
      FROM ${t('integros_ret_tarjeta_cargue')} c
      LEFT JOIN ${t('integros_ret_tarjeta_red')} r ON r.rowid = c.fk_red
      LEFT JOIN ${t('user')} u ON u.rowid = c.fk_user`;

  private async conRefs(f: Fila[]): Promise<CargueTarjeta[]> {
    const ids = (o: Fila) =>
      texto(o.notas)
        .split(',')
        .map((x) => Number.parseInt(x, 10))
        .filter((x) => x > 0);
    const todos = [...new Set(f.flatMap(ids))];
    const refs = new Map<number, string>();
    if (todos.length > 0) {
      const r = await this.filas(
        sql`SELECT rowid, ref FROM ${t('integros_notas_contables')} WHERE rowid IN (${lista(todos)})`,
      );
      for (const o of r) refs.set(n(o.rowid), texto(o.ref));
    }
    return f.map((o) => {
      const estado = texto(o.estado);
      return {
        id: n(o.rowid),
        idRed: n(o.fk_red),
        red: texto(o.red),
        archivo: nulo(o.archivo),
        fechaDesde: fechaTexto(o.fecha_desde),
        fechaHasta: fechaTexto(o.fecha_hasta),
        filas: n(o.filas),
        bruto: texto(o.bruto) || '0.00',
        comision: texto(o.comision) || '0.00',
        iva_comision: texto(o.iva_comision) || '0.00',
        retefuente: texto(o.retefuente) || '0.00',
        reteiva: texto(o.reteiva) || '0.00',
        reteica: texto(o.reteica) || '0.00',
        iva_ventas: '0.00',
        neto: texto(o.neto) || '0.00',
        estado: estado === 'pendiente' || estado === 'anulado' ? estado : 'contabilizado',
        nota: nulo(o.nota),
        creado: texto(o.datec),
        usuario: texto(o.usuario),
        notas: ids(o).map((id) => ({ id, ref: refs.get(id) ?? `#${id}` })),
      };
    });
  }

  /** Cargues del año (por la fecha de la liquidación o, en pendientes sin fechas, del cargue). */
  async cargues(entidad: number, anio: number): Promise<CargueTarjeta[]> {
    const desde = `${anio}-01-01`;
    const hasta = `${anio + 1}-01-01`;
    const f = await this.filas(sql`${this.selectCargue}
       WHERE c.entity = ${entidad}
         AND IFNULL(c.fecha_desde, c.datec) >= ${desde} AND IFNULL(c.fecha_desde, c.datec) < ${hasta}
       ORDER BY IFNULL(c.fecha_desde, DATE(c.datec)) DESC, c.rowid DESC`);
    return this.conRefs(f);
  }

  async cargue(
    id: number,
    entidad: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
    bloquear = false,
  ): Promise<CargueTarjeta | null> {
    const f = await this.filas(
      sql`${this.selectCargue} WHERE c.rowid = ${id} AND c.entity = ${entidad}${
        bloquear ? sql` FOR UPDATE OF c` : sql``
      }`,
      ej,
    );
    const [c] = await this.conRefs(f);
    return c ?? null;
  }

  async anularCargue(
    tx: LegacyEjecutor,
    id: number,
    idUsuario: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_ret_tarjeta_cargue')}
         SET estado = 'anulado', date_anulacion = ${ahora}, fk_user_anulacion = ${idUsuario}
       WHERE rowid = ${id}`);
  }
}
