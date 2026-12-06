import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { SaldoResultado } from './cierre-fiscal.reglas.js';
import { sqlEsCierreAnual } from './revision-cierre.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);

export interface CierreFila {
  id: number;
  ref: string;
  desde: string | null;
  hasta: string | null;
  fecha: string | null;
  estado: number;
  observacion: string;
  usuario: string | null;
  filasAsiento: number;
}

/** Cabecera de una nota de cierre fiscal (bloqueada dentro de la transacción). */
export interface CierreCabecera {
  id: number;
  ref: string;
  estado: number;
  esCierre: boolean;
  hasta: string | null;
}

/**
 * Lecturas y escrituras del cierre fiscal (api_cierrefiscal de integros). La nota y su asiento se
 * escriben con NotasContablesRepositorio; aquí solo lo propio del cierre.
 */
@Injectable()
export class CierreFiscalRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  /**
   * Saldo débito − crédito de las clases 4 a 7 por cuenta y tercero en el rango, sin el asiento de
   * cierre anual. Corrige integros: filtra por entidad, agrupa también por tipo de tercero (los
   * empleados, tipo 3, salían con el nombre de la empresa del mismo id) y suma en DECIMAL.
   */
  async saldos(
    entidad: number,
    desde: string,
    hasta: string,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<SaldoResultado[]> {
    const f = await this.filas(
      sql`
      SELECT b.numero_compte AS cuenta, MAX(b.label_compte) AS nombre,
             CASE WHEN COALESCE(b.fk_tercero, 0) = 0 THEN 0 WHEN b.tipo_tercero = 3 THEN 3 ELSE 2 END AS tipo,
             COALESCE(b.fk_tercero, 0) AS id_tercero,
             CAST(ROUND(SUM(CAST(b.debit AS DECIMAL(24,8))) - SUM(CAST(b.credit AS DECIMAL(24,8))), 2) AS DECIMAL(24,2)) AS saldo
        FROM ${t('integros_accounting_bookkeeping')} b
       WHERE b.entity = ${entidad} AND b.doc_date BETWEEN ${desde} AND ${hasta}
         AND LEFT(b.numero_compte, 1) IN ('4', '5', '6', '7')
         AND NOT ${sqlEsCierreAnual('b')}
       GROUP BY b.numero_compte, tipo, id_tercero
      HAVING saldo <> 0
       ORDER BY b.numero_compte, tipo, id_tercero`,
      ej,
    );
    const socs = [...new Set(f.filter((o) => n(o.tipo) === 2).map((o) => n(o.id_tercero)))];
    const users = [...new Set(f.filter((o) => n(o.tipo) === 3).map((o) => n(o.id_tercero)))];
    const nombres = new Map<string, string>();
    if (socs.length > 0) {
      for (const o of await this.filas(
        sql`SELECT rowid, nom FROM ${t('societe')} WHERE rowid IN (${sql.join(
          socs.map((i) => sql`${i}`),
          sql`, `,
        )})`,
        ej,
      ))
        nombres.set(`2:${n(o.rowid)}`, texto(o.nom));
    }
    if (users.length > 0) {
      for (const o of await this.filas(
        sql`SELECT rowid, login, NULLIF(TRIM(CONCAT(COALESCE(firstname, ''), ' ', COALESCE(lastname, ''))), '') AS nom
              FROM ${t('user')} WHERE rowid IN (${sql.join(
                users.map((i) => sql`${i}`),
                sql`, `,
              )})`,
        ej,
      ))
        nombres.set(`3:${n(o.rowid)}`, texto(o.nom) || texto(o.login));
    }
    return f.map((o) => {
      const tipo = n(o.tipo) as 0 | 2 | 3;
      const id = n(o.id_tercero);
      return {
        cuenta: texto(o.cuenta),
        nombreCuenta: texto(o.nombre),
        tipoTercero: tipo,
        idTercero: id,
        tercero: tipo === 0 ? '' : (nombres.get(`${tipo}:${id}`) ?? `#${id}`),
        saldo: texto(o.saldo),
      };
    });
  }

  /**
   * Cierres en borrador o validados que se cruzan con el rango. Corrige integros: solo miraba los
   * validados, y un cierre devuelto a borrador permitía generar otro.
   */
  async cierresCruzados(
    tx: LegacyEjecutor,
    entidad: number,
    desde: string,
    hasta: string,
  ): Promise<Array<{ ref: string; estado: number }>> {
    const f = await this.filas(
      sql`SELECT ref, estado FROM ${t('integros_notas_contables')}
           WHERE entity = ${entidad} AND tipo_nota = 'cierre_fiscal' AND estado IN (0, 10)
             AND NOT (periodo_fin < ${desde} OR periodo_inicio > ${hasta})
           ORDER BY rowid`,
      tx,
    );
    return f.map((o) => ({ ref: texto(o.ref), estado: n(o.estado) }));
  }

  /** Activos con cuotas de depreciación sin contabilizar que terminan dentro del rango. */
  async depreciacionesPendientes(
    entidad: number,
    desde: string,
    hasta: string,
  ): Promise<Array<{ ref: string; nombre: string; cuotas: number }>> {
    const f = await this.filas(sql`
      SELECT a.ref, a.label, COUNT(*) AS cuotas
        FROM ${t('integros_depreciacion_cronograma')} c
        JOIN ${t('integros_activosfijos')} a ON a.rowid = c.fk_activo
       WHERE c.estado = 0 AND c.fecha_fin BETWEEN ${desde} AND ${hasta}
         AND c.depreciacion_periodo IS NOT NULL AND c.depreciacion_periodo > 0
         AND a.entity = ${entidad}
       GROUP BY c.fk_activo, a.ref, a.label
       ORDER BY a.ref`);
    return f.map((o) => ({ ref: texto(o.ref), nombre: texto(o.label), cuotas: n(o.cuotas) }));
  }

  /** Marca la nota como cierre fiscal del rango (antes del asiento: los triggers lo leen). */
  async marcarCierre(tx: LegacyEjecutor, id: number, desde: string, hasta: string): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_notas_contables')}
             SET tipo_nota = 'cierre_fiscal', periodo_inicio = ${desde}, periodo_fin = ${hasta}
           WHERE rowid = ${id}`,
    );
  }

  async cabecera(tx: LegacyEjecutor, id: number, entidad: number): Promise<CierreCabecera | null> {
    const [o] = await this.filas(
      sql`SELECT rowid, ref, estado, tipo_nota, periodo_fin FROM ${t('integros_notas_contables')}
           WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
      tx,
    );
    return o
      ? {
          id: n(o.rowid),
          ref: texto(o.ref),
          estado: n(o.estado),
          esCierre: texto(o.tipo_nota) === 'cierre_fiscal',
          hasta: nulo(o.periodo_fin)?.slice(0, 10) ?? null,
        }
      : null;
  }

  async ultimoFin(entidad: number): Promise<string | null> {
    const [o] = await this.filas(
      sql`SELECT MAX(periodo_fin) AS fin FROM ${t('integros_notas_contables')}
           WHERE entity = ${entidad} AND tipo_nota = 'cierre_fiscal' AND estado = 10`,
    );
    return nulo(o?.fin)?.slice(0, 10) ?? null;
  }

  async historial(entidad: number): Promise<CierreFila[]> {
    const f = await this.filas(sql`
      SELECT n.rowid, n.ref, n.periodo_inicio, n.periodo_fin, n.fecha_recibido, n.estado, n.observacion,
             NULLIF(TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))), '') AS usuario,
             (SELECT COUNT(*) FROM ${t('integros_accounting_bookkeeping')} b
               WHERE b.doc_type = 'nota_contable' AND b.piece_num = n.rowid) AS filas
        FROM ${t('integros_notas_contables')} n
        LEFT JOIN ${t('user')} u ON u.rowid = n.fk_user_creat
       WHERE n.entity = ${entidad} AND n.tipo_nota = 'cierre_fiscal'
       ORDER BY n.rowid DESC`);
    return f.map((o) => ({
      id: n(o.rowid),
      ref: texto(o.ref),
      desde: nulo(o.periodo_inicio)?.slice(0, 10) ?? null,
      hasta: nulo(o.periodo_fin)?.slice(0, 10) ?? null,
      fecha: nulo(o.fecha_recibido)?.slice(0, 10) ?? null,
      estado: n(o.estado),
      observacion: texto(o.observacion),
      usuario: nulo(o.usuario),
      filasAsiento: n(o.filas),
    }));
  }
}
