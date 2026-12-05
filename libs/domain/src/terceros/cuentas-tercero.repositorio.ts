import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nOnulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Campos de una cuenta bancaria del tercero (llx_societe_rib type 'ban' + extrafields ACH). */
export interface DatosCuenta {
  etiqueta: string;
  /** Nombre del banco (texto libre, columna bank). */
  banco: string | null;
  /** Número de cuenta, sin espacios ni guiones. */
  numero: string;
  /** Titular (proprio). */
  titular: string | null;
  /** c_bancos_ach.rowid (extrafield fk_banco_pago): el código del banco en los lotes ACH. */
  idBancoAch: number | null;
  /** 'S' ahorros, 'D' corriente (extrafield tipo_cuenta). */
  tipoCuenta: 'S' | 'D';
  iban: string | null;
  bic: string | null;
}

export interface CuentaTercero extends DatosCuenta {
  id: number;
  principal: boolean;
  creada: string | null;
}

/** Cuentas bancarias de terceros (pestaña Métodos de pago). */
@Injectable()
export class CuentasTerceroRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Cuentas del tercero: la principal primero. */
  async deTercero(ej: LegacyEjecutor, idTercero: number, entity: number): Promise<CuentaTercero[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT r.rowid, r.label, r.bank, r.number, r.proprio, r.iban_prefix, r.bic, r.default_rib,
                 DATE_FORMAT(r.datec, '%Y-%m-%d %H:%i:%s') AS creada,
                 (SELECT e.fk_banco_pago FROM ${t('societe_rib_extrafields')} e
                    WHERE e.fk_object = r.rowid ORDER BY e.rowid DESC LIMIT 1) AS fk_banco_pago,
                 (SELECT e.tipo_cuenta FROM ${t('societe_rib_extrafields')} e
                    WHERE e.fk_object = r.rowid ORDER BY e.rowid DESC LIMIT 1) AS tipo_cuenta
          FROM ${t('societe_rib')} r
          WHERE r.fk_soc = ${idTercero} AND r.type = 'ban' AND r.entity IN (0, ${entity})
          ORDER BY r.default_rib DESC, r.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      etiqueta: texto(f.label) ?? '',
      banco: texto(f.bank),
      numero: texto(f.number) ?? '',
      titular: texto(f.proprio),
      idBancoAch: nOnulo(f.fk_banco_pago) || null,
      tipoCuenta: texto(f.tipo_cuenta) === 'D' ? 'D' : 'S',
      iban: texto(f.iban_prefix),
      bic: texto(f.bic),
      principal: n(f.default_rib) === 1,
      creada: texto(f.creada),
    }));
  }

  /** Bloquea la fila del tercero: serializa los cambios de cuentas (una sola principal). */
  async bloquearTercero(tx: LegacyEjecutor, idTercero: number): Promise<void> {
    await tx.execute(sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${idTercero} FOR UPDATE`);
  }

  async crear(
    tx: LegacyEjecutor,
    idTercero: number,
    d: DatosCuenta,
    principal: boolean,
    entity: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('societe_rib')} (entity, type, label, fk_soc, datec, bank, number, proprio,
            iban_prefix, bic, default_rib, status)
          VALUES (${entity}, 'ban', ${d.etiqueta}, ${idTercero}, ${ahora}, ${d.banco}, ${d.numero},
            ${d.titular}, ${d.iban}, ${d.bic}, ${principal ? 1 : 0}, 1)`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, idTercero: number, d: DatosCuenta) {
    await tx.execute(
      sql`UPDATE ${t('societe_rib')} SET label = ${d.etiqueta}, bank = ${d.banco},
            number = ${d.numero}, proprio = ${d.titular}, iban_prefix = ${d.iban}, bic = ${d.bic}
          WHERE rowid = ${id} AND fk_soc = ${idTercero} AND type = 'ban'`,
    );
  }

  /**
   * Extrafields ACH. La tabla no tiene índice único por cuenta: se actualiza la fila existente o se
   * inserta una (con el tercero bloqueado). codigo_banco_pago (columna vieja) se conserva.
   */
  async guardarExtras(tx: LegacyEjecutor, id: number, d: DatosCuenta): Promise<void> {
    const [r] = await tx.execute(
      sql`UPDATE ${t('societe_rib_extrafields')} SET fk_banco_pago = ${d.idBancoAch},
            tipo_cuenta = ${d.tipoCuenta}
          WHERE fk_object = ${id}`,
    );
    if ((r as unknown as { affectedRows: number }).affectedRows === 0) {
      await tx.execute(
        sql`INSERT INTO ${t('societe_rib_extrafields')} (fk_object, fk_banco_pago, tipo_cuenta)
            VALUES (${id}, ${d.idBancoAch}, ${d.tipoCuenta})`,
      );
    }
  }

  /** CompanyBankAccount::setAsDefault: esa cuenta principal y las demás del tercero no. */
  async marcarPrincipal(tx: LegacyEjecutor, id: number, idTercero: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('societe_rib')} SET default_rib = IF(rowid = ${id}, 1, 0)
          WHERE fk_soc = ${idTercero} AND type = 'ban'`,
    );
  }

  async eliminar(tx: LegacyEjecutor, id: number, idTercero: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('societe_rib_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(
      sql`DELETE FROM ${t('societe_rib')} WHERE rowid = ${id} AND fk_soc = ${idTercero} AND type = 'ban'`,
    );
  }

  /** Documentos que apuntan a la cuenta (facturas recurrentes, solicitudes de débito). */
  async usos(ej: LegacyEjecutor, id: number): Promise<number> {
    const [f] = await this.filas(
      ej,
      sql`SELECT (SELECT COUNT(*) FROM ${t('facture_rec')} WHERE fk_societe_rib = ${id})
               + (SELECT COUNT(*) FROM ${t('prelevement_demande')} WHERE fk_societe_rib = ${id}) AS n`,
    );
    return n(f?.n);
  }

  async bancosAch(): Promise<Array<{ id: number; codigo: string; texto: string }>> {
    const filas = await this.filas(
      this.db,
      sql`SELECT rowid, codigo, nombre FROM ${t('c_bancos_ach')} WHERE activo = 1 ORDER BY nombre`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      codigo: texto(f.codigo) ?? '',
      texto: texto(f.nombre) ?? '',
    }));
  }
}
