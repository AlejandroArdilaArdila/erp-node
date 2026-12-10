import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { CuentaClasica, CuentaRrhh } from './cuenta-pago-empleado.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/**
 * Cuenta de pago del empleado en SQL, para filtrar y ordenar grillas: los mismos pasos que
 * `resolverCuentaPago` (predeterminada de mayor id; si no, la única cuenta; si no, los campos viejos
 * de llx_user_extrafields con alias `ue`). `usuario` es la columna del id del usuario. Lo que se
 * muestra lo da siempre `CuentaPagoEmpleadoService` (este SQL solo filtra y ordena).
 */
export function unirCuentaPago(usuario: SQL): SQL {
  return sql`LEFT JOIN ${t('user_rib')} cp_r ON cp_r.rowid = COALESCE(
      (SELECT MAX(r1.rowid) FROM ${t('user_rib')} r1 WHERE r1.fk_user = ${usuario} AND r1.default_rib = 1),
      (SELECT MIN(r2.rowid) FROM ${t('user_rib')} r2 WHERE r2.fk_user = ${usuario} HAVING COUNT(*) = 1))
    LEFT JOIN ${t('user_rib_extrafields')} cp_x ON cp_x.rowid =
      (SELECT MAX(x1.rowid) FROM ${t('user_rib_extrafields')} x1 WHERE x1.fk_object = cp_r.rowid)
    LEFT JOIN ${t('c_bancos_ach')} cp_b ON cp_b.rowid = cp_x.fk_banco_pago`;
}

/** Columnas de `unirCuentaPago` (requieren el alias `ue` de llx_user_extrafields). */
export const COLUMNAS_CUENTA_PAGO = {
  banco: "COALESCE(NULLIF(TRIM(cp_b.nombre), ''), TRIM(cp_r.bank), '')",
  tipoCuenta:
    "CASE WHEN cp_r.rowid IS NULL THEN ue.account_type WHEN cp_x.tipo_cuenta = 'D' THEN 'Cuenta corriente' ELSE 'Cuenta de ahorro' END",
  numeroCuenta: 'CASE WHEN cp_r.rowid IS NULL THEN ue.account_number ELSE TRIM(cp_r.number) END',
} as const;

/**
 * Lecturas de la cuenta de pago del empleado (RRHH y Banco y los campos viejos) y la copia al ERP
 * clásico. La regla está en cuenta-pago-empleado.ts.
 */
@Injectable()
export class CuentaPagoEmpleadoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Cuentas de RRHH y Banco de los usuarios. */
  async cuentasRrhh(
    ej: LegacyEjecutor,
    ids: readonly number[],
  ): Promise<Map<number, CuentaRrhh[]>> {
    const r = new Map<number, CuentaRrhh[]>();
    if (ids.length === 0) return r;
    const filas = await this.filas(
      ej,
      sql`SELECT ur.fk_user, ur.rowid, ur.bank, ur.number, ur.default_rib,
                 uref.fk_banco_pago, bach.nombre AS nombre_ach,
                 COALESCE(NULLIF(bach.codigo, ''), uref.codigo_banco_pago) AS codigo_banco,
                 uref.tipo_cuenta
            FROM ${t('user_rib')} ur
            -- fk_object no es único en la tabla: una fila por cuenta (la última).
            LEFT JOIN ${t('user_rib_extrafields')} uref ON uref.rowid =
              (SELECT MAX(x1.rowid) FROM ${t('user_rib_extrafields')} x1 WHERE x1.fk_object = ur.rowid)
            LEFT JOIN ${t('c_bancos_ach')} bach ON bach.rowid = uref.fk_banco_pago
           WHERE ur.fk_user IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})
           ORDER BY ur.fk_user, ur.rowid`,
    );
    for (const o of filas) {
      const id = entero(o.fk_user);
      const lista = r.get(id) ?? [];
      const idAch = enteroONulo(o.fk_banco_pago);
      lista.push({
        id: entero(o.rowid),
        banco: texto(o.bank),
        numero: texto(o.number),
        predeterminada: entero(o.default_rib) !== 0,
        idBancoAch: idAch && idAch > 0 ? idAch : null,
        nombreBancoAch: texto(o.nombre_ach),
        codigoBanco: texto(o.codigo_banco),
        tipoCuenta: texto(o.tipo_cuenta),
      });
      r.set(id, lista);
    }
    return r;
  }

  /** Campos viejos (llx_user_extrafields.account_number / account_type) de los usuarios. */
  async cuentasClasicas(
    ej: LegacyEjecutor,
    ids: readonly number[],
  ): Promise<Map<number, CuentaClasica>> {
    const r = new Map<number, CuentaClasica>();
    if (ids.length === 0) return r;
    const filas = await this.filas(
      ej,
      sql`SELECT fk_object, account_number, account_type FROM ${t('user_extrafields')}
           WHERE fk_object IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})`,
    );
    for (const o of filas) {
      r.set(entero(o.fk_object), {
        numero: texto(o.account_number),
        tipo: texto(o.account_type),
      });
    }
    return r;
  }

  /**
   * Copia número y tipo a llx_user_extrafields (crea la fila si el usuario no la tiene). Solo para
   * que el ERP clásico vea la misma cuenta; se quita cuando se apague (docs/pendientes-equipo.md).
   */
  async copiarAlClasico(tx: LegacyEjecutor, idUsuario: number, c: CuentaClasica): Promise<void> {
    const [existe] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user_extrafields')} WHERE fk_object = ${idUsuario} FOR UPDATE`,
    );
    if (existe) {
      await tx.execute(
        sql`UPDATE ${t('user_extrafields')} SET account_number = ${c.numero}, account_type = ${c.tipo}
             WHERE fk_object = ${idUsuario}`,
      );
    } else {
      await tx.execute(
        sql`INSERT INTO ${t('user_extrafields')} (fk_object, account_number, account_type)
            VALUES (${idUsuario}, ${c.numero}, ${c.tipo})`,
      );
    }
  }
}
