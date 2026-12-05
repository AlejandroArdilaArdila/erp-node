import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nOnulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Lo que se edita en la pestaña Cliente (llx_societe). */
export interface DatosCliente {
  /** c_payment_term.rowid → cond_reglement. */
  idCondicionPago: number | null;
  /** c_paiement.id → mode_reglement. */
  idModoPago: number | null;
  /** bank_account.rowid → fk_account. */
  idCuentaBancaria: number | null;
  /** code_compta (texto libre: mod_codecompta_panicum). */
  codigoContable: string | null;
  /** outstanding_limit: texto decimal o null (sin límite). */
  limiteCredito: string | null;
  /** c_prospectlevel.code (solo clientes potenciales). */
  nivelProspecto: string | null;
  /** c_stcomm.id (solo clientes potenciales). */
  estadoProspeccion: number;
}

export interface ClienteDatos extends DatosCliente {
  idTercero: number;
  nombre: string;
  /** 0..3 (llx_societe.client). */
  cliente: number;
  activo: boolean;
  codigoCliente: string | null;
  /** remise_client (%), texto decimal. */
  descuentoRelativo: string;
}

export const ETIQUETAS_CLIENTE: Record<keyof DatosCliente, string> = {
  idCondicionPago: 'Condiciones de pago',
  idModoPago: 'Forma de pago',
  idCuentaBancaria: 'Cuenta bancaria',
  codigoContable: 'Código contable cliente',
  limiteCredito: 'Límite de crédito',
  nivelProspecto: 'Nivel de cliente potencial',
  estadoProspeccion: 'Estado de prospección',
};

/** Cambio del descuento relativo (llx_societe_remise). */
export interface CambioDescuento {
  fecha: string | null;
  porcentaje: string;
  nota: string | null;
  idAutor: number | null;
}

/** Datos comerciales del cliente (pestaña Cliente de la aplicación web). */
@Injectable()
export class ClienteTerceroRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async datos(ej: LegacyEjecutor, id: number, entity: number): Promise<ClienteDatos | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, nom, client, status, code_client, cond_reglement, mode_reglement,
                 fk_account, code_compta, CAST(outstanding_limit AS DECIMAL(24,2)) AS limite,
                 fk_prospectlevel, fk_stcomm, CAST(remise_client AS DECIMAL(7,2)) AS remise
          FROM ${t('societe')} WHERE rowid = ${id} AND entity IN (0, ${entity})`,
    );
    if (!f) return null;
    return {
      idTercero: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      cliente: n(f.client),
      activo: n(f.status) === 1,
      codigoCliente: texto(f.code_client),
      idCondicionPago: nOnulo(f.cond_reglement) || null,
      idModoPago: nOnulo(f.mode_reglement) || null,
      idCuentaBancaria: nOnulo(f.fk_account) || null,
      codigoContable: texto(f.code_compta),
      limiteCredito: texto(f.limite),
      nivelProspecto: texto(f.fk_prospectlevel),
      estadoProspeccion: n(f.fk_stcomm),
      descuentoRelativo: texto(f.remise) ?? '0.00',
    };
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosCliente, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('societe')} SET cond_reglement = ${d.idCondicionPago},
            mode_reglement = ${d.idModoPago}, fk_account = ${d.idCuentaBancaria ?? 0},
            code_compta = ${d.codigoContable}, outstanding_limit = ${d.limiteCredito},
            fk_prospectlevel = ${d.nivelProspecto}, fk_stcomm = ${d.estadoProspeccion},
            fk_user_modif = ${idAutor}
          WHERE rowid = ${id}`,
    );
  }

  /** Societe::set_remise_client: el porcentaje y su historial. */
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
      sql`UPDATE ${t('societe')} SET remise_client = ${a.porcentaje}, fk_user_modif = ${a.idAutor}
          WHERE rowid = ${a.id}`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('societe_remise')} (entity, fk_soc, datec, fk_user_author, remise_client, note)
          VALUES (${a.entity}, ${a.id}, ${a.ahora}, ${a.idAutor}, ${a.porcentaje}, ${a.nota})`,
    );
  }

  async historialDescuento(id: number, entity: number): Promise<CambioDescuento[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT DATE_FORMAT(datec, '%Y-%m-%d %H:%i:%s') AS fecha,
                 CAST(remise_client AS DECIMAL(7,2)) AS porcentaje, note, fk_user_author
          FROM ${t('societe_remise')} WHERE fk_soc = ${id} AND entity IN (0, ${entity})
          ORDER BY datec DESC, rowid DESC LIMIT 50`,
    );
    return filas.map((f) => ({
      fecha: texto(f.fecha),
      porcentaje: texto(f.porcentaje) ?? '0.00',
      nota: texto(f.note),
      idAutor: nOnulo(f.fk_user_author),
    }));
  }

  async catalogos() {
    const [condiciones, modos, cuentas, niveles, estados] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT rowid AS id, code, libelle FROM ${t('c_payment_term')}
            WHERE active = 1 ORDER BY sortorder, rowid`,
      ),
      this.filas(
        this.db,
        sql`SELECT id, code, libelle FROM ${t('c_paiement')}
            WHERE active = 1 AND type IN (0, 2) ORDER BY position, id`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, ref, label FROM ${t('bank_account')} WHERE clos = 0 ORDER BY label`,
      ),
      this.filas(
        this.db,
        sql`SELECT code, label FROM ${t('c_prospectlevel')} WHERE active = 1 ORDER BY sortorder`,
      ),
      this.filas(
        this.db,
        sql`SELECT id, code, libelle FROM ${t('c_stcomm')} WHERE active = 1 ORDER BY id`,
      ),
    ]);
    return {
      condicionesPago: condiciones.map((f) => ({
        id: n(f.id),
        codigo: String(f.code),
        texto: texto(f.libelle) ?? '',
      })),
      modosPago: modos.map((f) => ({
        id: n(f.id),
        codigo: String(f.code),
        texto: texto(f.libelle) ?? '',
      })),
      cuentasBancarias: cuentas.map((f) => ({
        id: n(f.id),
        texto: `${texto(f.label) ?? ''} (${texto(f.ref) ?? ''})`,
      })),
      nivelesProspecto: niveles.map((f) => ({
        codigo: String(f.code),
        texto: texto(f.label) ?? '',
      })),
      estadosProspeccion: estados.map((f) => ({
        id: n(f.id),
        codigo: String(f.code),
        texto: texto(f.libelle) ?? '',
      })),
    };
  }
}
