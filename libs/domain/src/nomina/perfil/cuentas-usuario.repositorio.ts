import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

export interface CuentaUsuario {
  rowid: number;
  label: string | null;
  bank: string | null;
  number: string | null;
  iban: string | null;
  bic: string | null;
  default_rib: number;
  fk_banco_pago: number;
  tipo_cuenta: string;
}

export interface BancoAch {
  rowid: number;
  codigo: string;
  nombre: string;
}

export interface DatosCuenta {
  label: string;
  bank: string;
  number: string;
  iban: string;
  bic: string;
  idBancoPago: number | null;
  tipoCuenta: 'S' | 'D';
}

/**
 * Cuentas bancarias del usuario (llx_user_rib + llx_user_rib_extrafields), pestaña RRHH y Banco
 * (custom/nomina/admin/user_bank.php y los métodos *-banco-usuario de api_perfil.class.php).
 */
@Injectable()
export class CuentasUsuarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: ReturnType<typeof sql>): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Bancos ACH activos, por nombre. */
  async bancosAch(ej: LegacyEjecutor): Promise<BancoAch[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, codigo, nombre FROM ${t('c_bancos_ach')} WHERE activo = 1 ORDER BY nombre`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      codigo: texto(o.codigo) ?? '',
      nombre: texto(o.nombre) ?? '',
    }));
  }

  async existeBancoAch(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(ej, sql`SELECT rowid FROM ${t('c_bancos_ach')} WHERE rowid = ${id}`);
    return r.length > 0;
  }

  /** Cuentas del usuario (la predeterminada primero). */
  async cuentas(ej: LegacyEjecutor, idUsuario: number): Promise<CuentaUsuario[]> {
    const r = await this.filas(
      ej,
      sql`SELECT ur.rowid, ur.label, ur.bank, ur.number, ur.iban_prefix AS iban, ur.bic,
                 ur.default_rib, COALESCE(uref.fk_banco_pago, 0) AS fk_banco_pago,
                 COALESCE(uref.tipo_cuenta, 'S') AS tipo_cuenta
          FROM ${t('user_rib')} ur
          LEFT JOIN ${t('user_rib_extrafields')} uref ON uref.fk_object = ur.rowid
          WHERE ur.fk_user = ${idUsuario}
          ORDER BY ur.default_rib DESC, ur.rowid ASC`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      label: texto(o.label),
      bank: texto(o.bank),
      number: texto(o.number),
      iban: texto(o.iban),
      bic: texto(o.bic),
      default_rib: entero(o.default_rib),
      fk_banco_pago: entero(o.fk_banco_pago),
      tipo_cuenta: texto(o.tipo_cuenta) ?? 'S',
    }));
  }

  /** ¿La cuenta es del usuario? Bloquea su fila. */
  async bloquearCuenta(tx: LegacyEjecutor, idCuenta: number, idUsuario: number) {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user_rib')} WHERE rowid = ${idCuenta} AND fk_user = ${idUsuario}
          FOR UPDATE`,
    );
    return r.length > 0;
  }

  async crear(
    tx: LegacyEjecutor,
    idUsuario: number,
    entidad: number,
    d: DatosCuenta,
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('user_rib')} (fk_user, label, bank, number, iban_prefix, bic, default_rib,
        entity)
      VALUES (${idUsuario}, ${d.label}, ${d.bank}, ${d.number}, ${d.iban}, ${d.bic}, 1, ${entidad})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, idCuenta: number, idUsuario: number, d: DatosCuenta) {
    await tx.execute(sql`
      UPDATE ${t('user_rib')}
         SET label = ${d.label}, bank = ${d.bank}, number = ${d.number}, iban_prefix = ${d.iban},
             bic = ${d.bic}
       WHERE rowid = ${idCuenta} AND fk_user = ${idUsuario}`);
  }

  /** Banco ACH y tipo de cuenta (crea la fila de campos adicionales si no existe). */
  async guardarExtras(tx: LegacyEjecutor, idCuenta: number, d: DatosCuenta): Promise<void> {
    const [existe] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user_rib_extrafields')} WHERE fk_object = ${idCuenta}`,
    );
    if (existe) {
      await tx.execute(sql`
        UPDATE ${t('user_rib_extrafields')}
           SET fk_banco_pago = ${d.idBancoPago}, tipo_cuenta = ${d.tipoCuenta}
         WHERE fk_object = ${idCuenta}`);
    } else {
      await tx.execute(sql`
        INSERT INTO ${t('user_rib_extrafields')} (fk_object, fk_banco_pago, tipo_cuenta)
        VALUES (${idCuenta}, ${d.idBancoPago}, ${d.tipoCuenta})`);
    }
  }

  /** Deja solo esa cuenta como predeterminada del usuario (las demás, default_rib = 0). */
  async marcarPredeterminada(tx: LegacyEjecutor, idCuenta: number, idUsuario: number) {
    await tx.execute(
      sql`UPDATE ${t('user_rib')} SET default_rib = 0
          WHERE fk_user = ${idUsuario} AND rowid <> ${idCuenta} AND default_rib <> 0`,
    );
    await tx.execute(
      sql`UPDATE ${t('user_rib')} SET default_rib = 1
          WHERE rowid = ${idCuenta} AND fk_user = ${idUsuario}`,
    );
  }

  async eliminar(tx: LegacyEjecutor, idCuenta: number, idUsuario: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('user_rib_extrafields')} WHERE fk_object = ${idCuenta}`);
    await tx.execute(
      sql`DELETE FROM ${t('user_rib')} WHERE rowid = ${idCuenta} AND fk_user = ${idUsuario}`,
    );
  }
}
