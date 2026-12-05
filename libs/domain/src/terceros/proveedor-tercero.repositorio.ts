import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nOnulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Lo que se edita en la pestaña Proveedor (llx_societe). */
export interface DatosProveedor {
  /** c_payment_term.rowid → cond_reglement_supplier. */
  idCondicionPago: number | null;
  /** c_paiement.id → mode_reglement_supplier. */
  idModoPago: number | null;
  /** bank_account.rowid → fk_account (la MISMA columna que la pestaña Cliente). */
  idCuentaBancaria: number | null;
  /** code_compta_fournisseur. */
  codigoContable: string | null;
  /** tva_intra (NIF intracomunitario / ID tributario extranjero). */
  idTributarioExterior: string | null;
}

export interface ProveedorDatos extends DatosProveedor {
  idTercero: number;
  nombre: string;
  proveedor: boolean;
  activo: boolean;
  codigoProveedor: string | null;
  /** remise_supplier (%), texto decimal. */
  descuentoRelativo: string;
}

export const ETIQUETAS_PROVEEDOR: Record<keyof DatosProveedor, string> = {
  idCondicionPago: 'Condiciones de pago (proveedor)',
  idModoPago: 'Forma de pago (proveedor)',
  idCuentaBancaria: 'Cuenta bancaria',
  codigoContable: 'Código contable proveedor',
  idTributarioExterior: 'ID tributario extranjero',
};

/** Datos comerciales del proveedor (pestaña Proveedor de la aplicación web). */
@Injectable()
export class ProveedorTerceroRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async datos(ej: LegacyEjecutor, id: number, entity: number): Promise<ProveedorDatos | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, nom, fournisseur, status, code_fournisseur, cond_reglement_supplier,
                 mode_reglement_supplier, fk_account, code_compta_fournisseur, tva_intra,
                 CAST(remise_supplier AS DECIMAL(7,2)) AS remise
          FROM ${t('societe')} WHERE rowid = ${id} AND entity IN (0, ${entity})`,
    );
    if (!f) return null;
    return {
      idTercero: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      proveedor: n(f.fournisseur) === 1,
      activo: n(f.status) === 1,
      codigoProveedor: texto(f.code_fournisseur),
      idCondicionPago: nOnulo(f.cond_reglement_supplier) || null,
      idModoPago: nOnulo(f.mode_reglement_supplier) || null,
      idCuentaBancaria: nOnulo(f.fk_account) || null,
      codigoContable: texto(f.code_compta_fournisseur),
      idTributarioExterior: texto(f.tva_intra),
      descuentoRelativo: texto(f.remise) ?? '0.00',
    };
  }

  /**
   * Solo estas columnas. Corrige Dolibarr: setPaymentTerms del proveedor sobrescribía
   * deposit_percent, que es el anticipo del CLIENTE; aquí no se toca.
   */
  async actualizar(tx: LegacyEjecutor, id: number, d: DatosProveedor, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('societe')} SET cond_reglement_supplier = ${d.idCondicionPago},
            mode_reglement_supplier = ${d.idModoPago}, fk_account = ${d.idCuentaBancaria ?? 0},
            code_compta_fournisseur = ${d.codigoContable}, tva_intra = ${d.idTributarioExterior},
            fk_user_modif = ${idAutor}
          WHERE rowid = ${id}`,
    );
  }

  /** Societe::set_remise_supplier: el porcentaje y su historial (llx_societe_remise_supplier). */
  async cambiarDescuento(
    tx: LegacyEjecutor,
    a: {
      id: number;
      porcentaje: string;
      nota: string;
      idAutor: number;
      ahora: string;
      entity: number;
    },
  ) {
    await tx.execute(
      sql`UPDATE ${t('societe')} SET remise_supplier = ${a.porcentaje}, fk_user_modif = ${a.idAutor}
          WHERE rowid = ${a.id}`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('societe_remise_supplier')} (entity, fk_soc, datec, fk_user_author,
            remise_supplier, note)
          VALUES (${a.entity}, ${a.id}, ${a.ahora}, ${a.idAutor}, ${a.porcentaje}, ${a.nota})`,
    );
  }

  async historialDescuento(id: number, entity: number) {
    const filas = await this.filas(
      this.db,
      sql`SELECT DATE_FORMAT(datec, '%Y-%m-%d %H:%i:%s') AS fecha,
                 CAST(remise_supplier AS DECIMAL(7,2)) AS porcentaje, note, fk_user_author
          FROM ${t('societe_remise_supplier')} WHERE fk_soc = ${id} AND entity IN (0, ${entity})
          ORDER BY datec DESC, rowid DESC LIMIT 50`,
    );
    return filas.map((f) => ({
      fecha: texto(f.fecha),
      porcentaje: texto(f.porcentaje) ?? '0.00',
      nota: texto(f.note),
      idAutor: nOnulo(f.fk_user_author),
    }));
  }
}
