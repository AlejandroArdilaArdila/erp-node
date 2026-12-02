import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Columnas de llx_bank_account que se escriben (como Account::create / update de Dolibarr). */
export interface DatosCuenta {
  ref: string;
  label: string;
  courant: number;
  clos: number;
  rappro: number;
  url: string | null;
  account_number: string;
  fk_accountancy_journal: number | null;
  bank: string;
  code_banque: string;
  code_guichet: string;
  number: string;
  cle_rib: string;
  bic: string;
  iban_prefix: string;
  domiciliation: string;
  pti_in_ctti: number;
  proprio: string;
  owner_address: string;
  owner_zip: string;
  owner_town: string;
  owner_country_id: number | null;
  currency_code: string;
  min_allowed: number;
  min_desired: number;
  comment: string;
  state_id: number | null;
  fk_pays: number;
  ics: string;
  ics_transfer: string;
}

/** Campos adicionales de integros (llx_bank_account_extrafields). */
export interface ExtrasCuenta {
  tipo_cuenta: string;
  medio_pago_dian: string | null;
  tercero_banco: number | null;
}

/** Fila guardada (texto, como la lee PHP) con sus campos adicionales y categorías. */
export type CuentaGuardada = Record<string, string | null>;

/**
 * Tablas que guardan una cuenta bancaria: si alguna la usa, no se elimina. Corrige integros
 * (inDocuments solo miraba facturas, facturas de proveedor, recibos y egresos y no los movimientos).
 */
const USOS: Array<[string, string, string]> = [
  ['facture', 'fk_account', 'facturas de venta'],
  ['facture_fourn', 'fk_account', 'facturas de proveedor'],
  ['facture_rec', 'fk_account', 'facturas recurrentes'],
  ['facture_fourn_rec', 'fk_account', 'facturas recurrentes de proveedor'],
  ['commande', 'fk_account', 'pedidos'],
  ['commande_fournisseur', 'fk_account', 'pedidos a proveedor'],
  ['propal', 'fk_account', 'presupuestos'],
  ['supplier_proposal', 'fk_account', 'cotizaciones de proveedor'],
  ['societe', 'fk_account', 'terceros'],
  ['salary', 'fk_account', 'salarios'],
  ['chargesociales', 'fk_account', 'cargas sociales'],
  ['tva', 'fk_account', 'pagos de IVA'],
  ['expensereport', 'fk_bank_account', 'informes de gastos'],
  ['bordereau_cheque', 'fk_bank_account', 'remesas de cheques'],
  ['prelevement_bons', 'fk_bank_account', 'domiciliaciones'],
  ['integros_recibo_caja', 'fk_medio_pago', 'recibos de caja'],
  ['integros_recibo_caja_metodos_pago', 'fk_metodo_pago', 'recibos de caja'],
  ['integros_recibo_caja_movimientos', 'fk_bank_account', 'recibos de caja'],
  ['integros_comprobantes_egresos', 'fk_medio_pago', 'comprobantes de egreso'],
  ['integros_comprobantes_egresos_metodos_pago', 'fk_metodo_pago', 'comprobantes de egreso'],
  ['integros_comprobantes_egresos_movimientos', 'fk_bank_account', 'comprobantes de egreso'],
  ['integros_nota_contable_movimientos', 'fk_bank_account', 'notas contables'],
  ['integros_conciliacion', 'fk_account', 'conciliaciones'],
  ['integros_banco_config', 'fk_account', 'configuración de bancos'],
  ['integros_banco_conceptos', 'fk_account', 'conceptos bancarios'],
  ['integros_remision', 'fk_account', 'remisiones'],
  ['integros_remision_fourn', 'fk_account', 'remisiones de proveedor'],
  ['integros_precommande', 'fk_account', 'preórdenes'],
  ['pos_comision_metodo_pago', 'fk_account', 'comisiones de métodos de pago del POS'],
];

/** Cuentas bancarias y cajas: crear, editar, habilitar / deshabilitar y eliminar. */
@Injectable()
export class BancosEdicionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = (await ej.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  /** La cuenta (bloqueada si `bloquear`), con sus campos adicionales y categorías. */
  async cuenta(ej: LegacyEjecutor, id: number, entity: number, bloquear = false) {
    const [f] = await this.filas(
      ej,
      sql`SELECT a.*, ef.tipo_cuenta, ef.medio_pago_dian, ef.tercero_banco
          FROM ${t('bank_account')} a
          LEFT JOIN ${t('bank_account_extrafields')} ef ON ef.fk_object = a.rowid
          WHERE a.rowid = ${id} AND a.entity IN (0, ${entity}) ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    const cats = await this.filas(
      ej,
      sql`SELECT fk_categorie FROM ${t('categorie_account')} WHERE fk_account = ${id} ORDER BY fk_categorie`,
    );
    return {
      fila: Object.fromEntries<string | null>(Object.entries(f).map(([k, v]) => [k, texto(v)])),
      categorias: cats.map((c) => n(c.fk_categorie)),
    };
  }

  /** ¿Otra cuenta de la entidad ya tiene esa etiqueta? (índice único uk_bank_account_label). */
  async etiquetaUsada(ej: LegacyEjecutor, etiqueta: string, entity: number, salvo: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('bank_account')} WHERE label = ${etiqueta} AND entity = ${entity} AND rowid <> ${salvo} LIMIT 1`,
    );
    return Boolean(f);
  }

  async refUsada(ej: LegacyEjecutor, ref: string, entity: number, salvo: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('bank_account')} WHERE ref = ${ref} AND entity IN (0, ${entity}) AND rowid <> ${salvo} LIMIT 1`,
    );
    return Boolean(f);
  }

  async insertar(
    tx: LegacyEjecutor,
    d: DatosCuenta,
    entity: number,
    idUsuario: number,
    ahora: string,
  ): Promise<number> {
    const r = (await tx.execute(sql`
      INSERT INTO ${t('bank_account')} (datec, ref, label, entity, fk_user_author, courant, clos, rappro, url,
        account_number, fk_accountancy_journal, bank, code_banque, code_guichet, number, cle_rib, bic,
        iban_prefix, domiciliation, pti_in_ctti, proprio, owner_address, owner_zip, owner_town,
        owner_country_id, currency_code, min_allowed, min_desired, comment, state_id, fk_pays, ics,
        ics_transfer)
      VALUES (${ahora}, ${d.ref}, ${d.label}, ${entity}, ${idUsuario}, ${d.courant}, ${d.clos}, ${d.rappro},
        ${d.url}, ${d.account_number}, ${d.fk_accountancy_journal}, ${d.bank}, ${d.code_banque},
        ${d.code_guichet}, ${d.number}, ${d.cle_rib}, ${d.bic}, ${d.iban_prefix}, ${d.domiciliation},
        ${d.pti_in_ctti}, ${d.proprio}, ${d.owner_address}, ${d.owner_zip}, ${d.owner_town},
        ${d.owner_country_id}, ${d.currency_code}, ${d.min_allowed}, ${d.min_desired}, ${d.comment},
        ${d.state_id}, ${d.fk_pays}, ${d.ics}, ${d.ics_transfer})`)) as unknown as [
      { insertId: number },
    ];
    return r[0].insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosCuenta, idUsuario: number) {
    await tx.execute(sql`
      UPDATE ${t('bank_account')} SET ref = ${d.ref}, label = ${d.label}, courant = ${d.courant},
        clos = ${d.clos}, rappro = ${d.rappro}, url = ${d.url}, account_number = ${d.account_number},
        fk_accountancy_journal = ${d.fk_accountancy_journal}, bank = ${d.bank},
        code_banque = ${d.code_banque}, code_guichet = ${d.code_guichet}, number = ${d.number},
        cle_rib = ${d.cle_rib}, bic = ${d.bic}, iban_prefix = ${d.iban_prefix},
        domiciliation = ${d.domiciliation}, pti_in_ctti = ${d.pti_in_ctti}, proprio = ${d.proprio},
        owner_address = ${d.owner_address}, owner_zip = ${d.owner_zip}, owner_town = ${d.owner_town},
        owner_country_id = ${d.owner_country_id}, currency_code = ${d.currency_code},
        min_allowed = ${d.min_allowed}, min_desired = ${d.min_desired}, comment = ${d.comment},
        state_id = ${d.state_id}, fk_pays = ${d.fk_pays}, ics = ${d.ics}, ics_transfer = ${d.ics_transfer},
        fk_user_modif = ${idUsuario}
      WHERE rowid = ${id}`);
  }

  async estado(tx: LegacyEjecutor, id: number, clos: number, idUsuario: number) {
    await tx.execute(
      sql`UPDATE ${t('bank_account')} SET clos = ${clos}, fk_user_modif = ${idUsuario} WHERE rowid = ${id}`,
    );
  }

  /** Movimiento del saldo inicial (AccountLine de Account::create, tipo SOLD). */
  async saldoInicial(
    tx: LegacyEjecutor,
    a: {
      id: number;
      monto: string;
      fecha: string;
      etiqueta: string;
      idUsuario: number;
      ahora: string;
    },
  ) {
    await tx.execute(sql`
      INSERT INTO ${t('bank')} (datec, dateo, datev, label, amount, fk_user_author, fk_account, fk_type, rappro)
      VALUES (${a.ahora}, ${a.fecha}, ${a.fecha}, ${a.etiqueta}, ${a.monto}, ${a.idUsuario}, ${a.id}, 'SOLD', 0)`);
  }

  async guardarExtras(tx: LegacyEjecutor, id: number, e: ExtrasCuenta) {
    await tx.execute(sql`
      INSERT INTO ${t('bank_account_extrafields')} (fk_object, tipo_cuenta, medio_pago_dian, tercero_banco)
      VALUES (${id}, ${e.tipo_cuenta}, ${e.medio_pago_dian}, ${e.tercero_banco})
      ON DUPLICATE KEY UPDATE tipo_cuenta = VALUES(tipo_cuenta),
        medio_pago_dian = VALUES(medio_pago_dian), tercero_banco = VALUES(tercero_banco)`);
  }

  async ponerCategorias(tx: LegacyEjecutor, id: number, ids: number[]) {
    await tx.execute(sql`DELETE FROM ${t('categorie_account')} WHERE fk_account = ${id}`);
    for (const c of ids) {
      await tx.execute(
        sql`INSERT INTO ${t('categorie_account')} (fk_categorie, fk_account) VALUES (${c}, ${id})`,
      );
    }
  }

  /**
   * Regla de integros al cambiar el uso (bank/card.php): no pasa a "Ingreso" si ya tiene facturas de
   * proveedor o egresos, ni a "Egreso" si ya tiene facturas de venta o recibos de caja.
   */
  async usadaComo(tx: LegacyEjecutor, id: number, nuevoUso: number): Promise<boolean> {
    const consulta =
      nuevoUso === 1
        ? sql`SELECT 1 AS si FROM ${t('facture_fourn')} WHERE fk_account = ${id}
              UNION SELECT 1 FROM ${t('integros_comprobantes_egresos')} WHERE fk_medio_pago = ${id} LIMIT 1`
        : sql`SELECT 1 AS si FROM ${t('facture')} WHERE fk_account = ${id}
              UNION SELECT 1 FROM ${t('integros_recibo_caja')} WHERE fk_medio_pago = ${id} LIMIT 1`;
    return (await this.filas(tx, consulta)).length > 0;
  }

  /**
   * Dónde se usa la cuenta (para eliminarla): sus movimientos distintos del saldo inicial y cada
   * tabla de USOS que exista en esta base.
   */
  async usos(tx: LegacyEjecutor, id: number): Promise<string[]> {
    const existentes = new Set(
      (
        await this.filas(
          tx,
          sql`SELECT table_name AS t FROM information_schema.tables
              WHERE table_schema = DATABASE() AND table_name IN (${sql.join(
                USOS.map(([tabla]) => sql`${`${P}${tabla}`}`),
                sql`, `,
              )})`,
        )
      ).map((f) => texto(f.t ?? f.TABLE_NAME)),
    );
    const usos: string[] = [];
    const [m] = await this.filas(
      tx,
      sql`SELECT COUNT(*) AS n FROM ${t('bank')} WHERE fk_account = ${id} AND COALESCE(fk_type, '') <> 'SOLD'`,
    );
    const movs = n(m?.n);
    // El saldo inicial no cuenta (Account::can_be_deleted de Dolibarr: solo el saldo).
    if (movs > 0) usos.push(`${movs} movimiento(s) bancario(s)`);
    const vistos = new Set<string>();
    for (const [tabla, columna, nombre] of USOS) {
      if (!existentes.has(`${P}${tabla}`) || vistos.has(nombre)) continue;
      const [f] = await this.filas(
        tx,
        sql`SELECT 1 AS si FROM ${t(tabla)} WHERE ${sql.raw(columna)} = ${id} LIMIT 1`,
      );
      if (f) {
        usos.push(nombre);
        vistos.add(nombre);
      }
    }
    return usos;
  }

  /** Borra la cuenta, su saldo inicial, campos adicionales y categorías. */
  async eliminar(tx: LegacyEjecutor, id: number) {
    await tx.execute(sql`DELETE FROM ${t('categorie_account')} WHERE fk_account = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('bank')} WHERE fk_account = ${id} AND fk_type = 'SOLD'`);
    await tx.execute(sql`DELETE FROM ${t('bank_account_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('bank_account')} WHERE rowid = ${id}`);
  }

  // ── Catálogos y validaciones ─────────────────────────────────────────────────────────────

  async catalogos() {
    const [paises, monedas, diarios, categorias] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT rowid, code, label FROM ${t('c_country')} WHERE active = 1 ORDER BY label`,
      ),
      this.filas(
        this.db,
        sql`SELECT code_iso, label FROM ${t('c_currencies')} WHERE active = 1 ORDER BY code_iso`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid, code, label FROM ${t('accounting_journal')} WHERE active = 1 ORDER BY code`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid, label FROM ${t('categorie')} WHERE type = 5 ORDER BY label`,
      ),
    ]);
    return {
      paises: paises.map((f) => ({
        id: n(f.rowid),
        codigo: texto(f.code),
        nombre: texto(f.label) ?? '',
      })),
      monedas: monedas.map((f) => ({
        codigo: texto(f.code_iso) ?? '',
        nombre: texto(f.label) ?? '',
      })),
      diarios: diarios.map((f) => ({
        id: n(f.rowid),
        nombre: `${texto(f.code) ?? ''} - ${texto(f.label) ?? ''}`,
      })),
      categorias: categorias.map((f) => ({ id: n(f.rowid), nombre: texto(f.label) ?? '' })),
    };
  }

  async departamentos(idPais: number) {
    const filas = await this.filas(
      this.db,
      sql`SELECT d.rowid, d.nom FROM ${t('c_departements')} d
          JOIN ${t('c_regions')} r ON r.code_region = d.fk_region
          WHERE r.fk_pays = ${idPais} AND d.active = 1 ORDER BY d.nom`,
    );
    return filas.map((f) => ({ id: n(f.rowid), nombre: texto(f.nom) ?? '' }));
  }

  /** Cuentas del PUC activas (integros_select_cuenta), por código o nombre. */
  async cuentasContables(q: string, limite: number) {
    const c = `%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const e = `${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    const filas = await this.filas(
      this.db,
      sql`SELECT codigo, nombre FROM ${t('cuentas_contables')}
          WHERE estado = 1 AND (codigo LIKE ${e} OR nombre LIKE ${c})
          ORDER BY codigo LIMIT ${limite}`,
    );
    return filas.map((f) => ({ codigo: texto(f.codigo) ?? '', nombre: texto(f.nombre) ?? '' }));
  }

  async existe(
    ej: LegacyEjecutor,
    que: 'pais' | 'departamento' | 'moneda' | 'cuenta' | 'diario' | 'tercero',
    valor: string | number,
  ): Promise<boolean> {
    const consultas: Record<typeof que, SQL> = {
      pais: sql`SELECT 1 AS si FROM ${t('c_country')} WHERE rowid = ${valor}`,
      departamento: sql`SELECT 1 AS si FROM ${t('c_departements')} WHERE rowid = ${valor}`,
      moneda: sql`SELECT 1 AS si FROM ${t('c_currencies')} WHERE code_iso = ${valor}`,
      cuenta: sql`SELECT 1 AS si FROM ${t('cuentas_contables')} WHERE codigo = ${valor} AND estado = 1`,
      diario: sql`SELECT 1 AS si FROM ${t('accounting_journal')} WHERE rowid = ${valor}`,
      tercero: sql`SELECT 1 AS si FROM ${t('societe')} WHERE rowid = ${valor}`,
    };
    return (await this.filas(ej, consultas[que])).length > 0;
  }

  async categoriasValidas(ej: LegacyEjecutor, ids: number[]): Promise<number[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('categorie')} WHERE type = 5 AND rowid IN (${lista(ids)}) ORDER BY rowid`,
    );
    return filas.map((f) => n(f.rowid));
  }

  // ── Foto para la auditoría (integrosBancoTabsFoto) ────────────────────────────────────────

  async datosFoto(ej: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT a.*, pa.label AS pais, d.nom AS departamento, cc.nombre AS nombre_cuenta,
                 CONCAT(aj.code, ' - ', aj.label) AS diario, po.label AS pais_titular,
                 ef.tipo_cuenta, ef.medio_pago_dian, ef.tercero_banco, s.nom AS tercero_nombre,
                 (SELECT COUNT(*) FROM ${t('bank_account_extrafields')} x WHERE x.fk_object = a.rowid) AS con_extras
          FROM ${t('bank_account')} a
          LEFT JOIN ${t('c_country')} pa ON pa.rowid = a.fk_pays
          LEFT JOIN ${t('c_departements')} d ON d.rowid = a.state_id
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = a.account_number
          LEFT JOIN ${t('accounting_journal')} aj ON aj.rowid = a.fk_accountancy_journal
          LEFT JOIN ${t('c_country')} po ON po.rowid = a.owner_country_id
          LEFT JOIN ${t('bank_account_extrafields')} ef ON ef.fk_object = a.rowid
          LEFT JOIN ${t('societe')} s ON s.rowid = ef.tercero_banco
          WHERE a.rowid = ${id}`,
    );
    if (!f) return null;
    const cats = await this.filas(
      ej,
      sql`SELECT c.label FROM ${t('categorie_account')} ca JOIN ${t('categorie')} c ON c.rowid = ca.fk_categorie
          WHERE ca.fk_account = ${id}`,
    );
    return {
      fila: Object.fromEntries<string | null>(Object.entries(f).map(([k, v]) => [k, texto(v)])),
      categorias: cats.map((c) => texto(c.label) ?? ''),
    };
  }

  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: { id: number; idUsuario: number; ahora: string; cambios: unknown[] },
  ) {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('bancos', '/compta/bank/card.php', 'bank_account', ${a.id}, NULL, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
