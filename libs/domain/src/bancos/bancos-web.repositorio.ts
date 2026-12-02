import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Saldo de la cuenta: la suma de sus movimientos (incluido el saldo inicial), como Account::solde(). */
const SALDO = `(SELECT COALESCE(SUM(b.amount), 0) FROM ${P}bank b WHERE b.fk_account = a.rowid)`;

/** Columnas del listado (como compta/bank/list.php más los campos de integros). */
export const CAMPOS_BANCO = {
  id: { sql: 'a.rowid', tipo: 'numero' },
  ref: { sql: 'a.ref', tipo: 'texto' },
  etiqueta: { sql: 'a.label', tipo: 'texto' },
  // Account::TYPE_*: 0 ahorros, 1 corriente, 2 caja.
  tipo: { sql: 'a.courant', tipo: 'lista', valores: ['0', '1', '2'] },
  banco: { sql: 'a.bank', tipo: 'texto' },
  numero: { sql: 'a.number', tipo: 'texto' },
  moneda: { sql: 'a.currency_code', tipo: 'texto' },
  cuentaContable: { sql: 'a.account_number', tipo: 'texto' },
  // Campo de integros: 1 ingreso, 2 egreso, 3 ambos.
  uso: { sql: "COALESCE(ef.tipo_cuenta, '2')", tipo: 'lista', valores: ['1', '2', '3'] },
  saldo: { sql: SALDO, tipo: 'numero' },
  movimientos: {
    sql: `(SELECT COUNT(*) FROM ${P}bank b WHERE b.fk_account = a.rowid)`,
    tipo: 'numero',
  },
  conciliable: { sql: 'a.rappro', tipo: 'lista', valores: ['0', '1'] },
  estado: {
    // Dolibarr: 0 abierta, 1 cerrada; integros "Deshabilitar" deja -1.
    sql: "(CASE a.clos WHEN 1 THEN 'cerrada' WHEN -1 THEN 'deshabilitada' ELSE 'abierta' END)",
    tipo: 'lista',
    valores: ['abierta', 'cerrada', 'deshabilitada'],
  },
} satisfies Record<string, CampoGrilla>;
export type CampoBanco = keyof typeof CAMPOS_BANCO;

const DESDE = sql.raw(`${P}bank_account a
  LEFT JOIN ${P}bank_account_extrafields ef ON ef.fk_object = a.rowid`);

export interface CuentaFila {
  id: number;
  ref: string;
  etiqueta: string;
  tipo: number;
  banco: string | null;
  numero: string | null;
  moneda: string;
  cuentaContable: string | null;
  /** 1 ingreso, 2 egreso, 3 ambos. */
  uso: number;
  /** Texto decimal (2 decimales). */
  saldo: string;
  movimientos: number;
  conciliable: boolean;
  estado: 'abierta' | 'cerrada' | 'deshabilitada';
}

export interface FichaCuenta extends CuentaFila {
  nombreCuentaContable: string | null;
  diario: string | null;
  medioPagoDian: string | null;
  idTerceroBanco: number | null;
  terceroBanco: string | null;
  bic: string | null;
  iban: string | null;
  direccionBanco: string | null;
  titular: string | null;
  direccionTitular: string | null;
  pais: string | null;
  departamento: string | null;
  url: string | null;
  minimoPermitido: string | null;
  minimoDeseado: string | null;
  comentario: string | null;
  creada: string | null;
  autor: string | null;
}

export interface MovimientoCuenta {
  id: number;
  /** 'Y-m-d'. */
  fechaOperacion: string | null;
  fechaValor: string | null;
  /** Código del modo (LIQ, VIR, SOLD…) y su nombre. */
  tipo: string | null;
  nombreTipo: string | null;
  numero: string | null;
  /** Texto de Dolibarr; las claves "(CustomerInvoicePayment)" van traducidas en el servicio. */
  descripcion: string | null;
  /** Textos decimales: el monto (positivo entra, negativo sale) y el saldo después del movimiento. */
  monto: string;
  saldo: string;
  conciliado: boolean;
  extracto: string | null;
  idTercero: number | null;
  tercero: string | null;
  /** Pago de cliente o de proveedor que originó el movimiento. */
  pago: { tipo: 'cliente' | 'proveedor'; id: number; ref: string | null } | null;
  usuario: string | null;
}

const COLUMNAS =
  sql.raw(`a.rowid AS id, a.ref, a.label, a.courant, a.bank, a.number, a.currency_code,
  a.account_number, COALESCE(ef.tipo_cuenta, '2') AS uso,
  CAST(${SALDO} AS DECIMAL(24,2)) AS saldo,
  (SELECT COUNT(*) FROM ${P}bank b WHERE b.fk_account = a.rowid) AS movimientos,
  a.rappro, a.clos`);

function aFila(f: Fila): CuentaFila {
  return {
    id: n(f.id),
    ref: texto(f.ref) ?? '',
    etiqueta: texto(f.label) ?? '',
    tipo: n(f.courant),
    banco: texto(f.bank),
    numero: texto(f.number),
    moneda: texto(f.currency_code) ?? 'COP',
    cuentaContable: texto(f.account_number),
    uso: Number.parseInt(texto(f.uso) ?? '2', 10) || 2,
    saldo: texto(f.saldo) ?? '0.00',
    movimientos: n(f.movimientos),
    conciliable: n(f.rappro) === 1,
    estado: n(f.clos) === 1 ? 'cerrada' : n(f.clos) === -1 ? 'deshabilitada' : 'abierta',
  };
}

/**
 * Cuentas bancarias y cajas (llx_bank_account) y sus movimientos (llx_bank), en consulta. Lee
 * también nombres de terceros, usuarios, pagos y la cuenta contable para mostrarlos.
 */
@Injectable()
export class BancosWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoBanco>,
    entity: number,
  ): Promise<{ filas: CuentaFila[]; total: number }> {
    const where = sql`a.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_BANCO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_BANCO, c.orden, sql`a.clos, a.label, a.rowid`, 'a.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  async ficha(id: number, entity: number): Promise<FichaCuenta | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, cc.nombre AS nombre_cuenta, aj.code AS diario_codigo, aj.label AS diario,
                 ef.medio_pago_dian, ef.tercero_banco, s.nom AS tercero_banco_nombre,
                 a.bic, a.iban_prefix, a.domiciliation, a.proprio, a.owner_address, a.owner_zip, a.owner_town,
                 cp.label AS pais, d.nom AS departamento, a.url,
                 a.min_allowed, a.min_desired, a.comment,
                 DATE_FORMAT(a.datec, '%Y-%m-%d %H:%i:%s') AS creada, u.login AS autor
          FROM ${DESDE}
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = a.account_number
          LEFT JOIN ${t('accounting_journal')} aj ON aj.rowid = a.fk_accountancy_journal
          LEFT JOIN ${t('societe')} s ON s.rowid = ef.tercero_banco
          LEFT JOIN ${t('c_country')} cp ON cp.rowid = a.fk_pays
          LEFT JOIN ${t('c_departements')} d ON d.rowid = a.state_id
          LEFT JOIN ${t('user')} u ON u.rowid = a.fk_user_author
          WHERE a.rowid = ${id} AND a.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const unir = (...v: unknown[]) =>
      v
        .map((x) => texto(x))
        .filter((x): x is string => !!x)
        .join(', ') || null;
    const minimo = (v: unknown) => (n(v) === 0 ? null : texto(v));
    return {
      ...aFila(f),
      nombreCuentaContable: texto(f.nombre_cuenta),
      diario: f.diario_codigo ? `${texto(f.diario_codigo)} - ${texto(f.diario) ?? ''}` : null,
      medioPagoDian: texto(f.medio_pago_dian),
      idTerceroBanco: n(f.tercero_banco) || null,
      terceroBanco: texto(f.tercero_banco_nombre),
      bic: texto(f.bic),
      iban: texto(f.iban_prefix),
      direccionBanco: texto(f.domiciliation),
      titular: texto(f.proprio),
      direccionTitular: unir(f.owner_address, f.owner_zip, f.owner_town),
      pais: texto(f.pais),
      departamento: texto(f.departamento),
      url: texto(f.url),
      minimoPermitido: minimo(f.min_allowed),
      minimoDeseado: minimo(f.min_desired),
      comentario: texto(f.comment),
      creada: texto(f.creada),
      autor: texto(f.autor),
    };
  }

  /**
   * Movimientos de la cuenta, los más recientes primero, con el saldo después de cada uno (en orden
   * de fecha valor, fecha de operación e id, como la columna "Saldo" de Dolibarr).
   */
  async movimientos(
    id: number,
    desde: number,
    cantidad: number,
    rango: { desde: string | null; hasta: string | null },
  ): Promise<{ total: number; movimientos: MovimientoCuenta[] }> {
    const filtro = sql`${rango.desde ? sql`AND m.datev >= ${rango.desde}` : sql``}
      ${rango.hasta ? sql`AND m.datev <= ${rango.hasta}` : sql``}`;
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total FROM ${t('bank')} m WHERE m.fk_account = ${id} ${filtro}`,
      ),
      this.filas(
        sql`SELECT m.* FROM (
              SELECT b.rowid, DATE_FORMAT(b.dateo, '%Y-%m-%d') AS dateo, DATE_FORMAT(b.datev, '%Y-%m-%d') AS datev,
                     b.fk_type, b.num_chq, b.label, CAST(b.amount AS DECIMAL(24,2)) AS amount, b.rappro,
                     b.num_releve, b.fk_user_author,
                     CAST(SUM(b.amount) OVER (ORDER BY b.datev, b.dateo, b.rowid) AS DECIMAL(24,2)) AS saldo
              FROM ${t('bank')} b WHERE b.fk_account = ${id}
            ) m WHERE 1 = 1 ${filtro}
            ORDER BY m.datev DESC, m.dateo DESC, m.rowid DESC
            LIMIT ${cantidad} OFFSET ${desde}`,
      ),
    ]);
    const ids = filas.map((f) => n(f.rowid));
    const urls =
      ids.length === 0
        ? []
        : await this.filas(
            sql`SELECT u.fk_bank, u.type, u.url_id, s.nom, p.ref AS pago_cliente, pf.ref AS pago_proveedor
                FROM ${t('bank_url')} u
                LEFT JOIN ${t('societe')} s ON s.rowid = u.url_id AND u.type = 'company'
                LEFT JOIN ${t('paiement')} p ON p.rowid = u.url_id AND u.type = 'payment'
                LEFT JOIN ${t('paiementfourn')} pf ON pf.rowid = u.url_id AND u.type = 'payment_supplier'
                WHERE u.fk_bank IN (${sql.join(
                  ids.map((x) => sql`${x}`),
                  sql`, `,
                )})`,
          );
    const modos = await this.filas(sql`SELECT code, libelle FROM ${t('c_paiement')}`);
    const nombreModo = new Map(modos.map((m) => [texto(m.code), texto(m.libelle)]));
    const usuarios =
      filas.length === 0
        ? []
        : await this.filas(
            sql`SELECT rowid, login FROM ${t('user')} WHERE rowid IN (${sql.join(
              [...new Set(filas.map((f) => n(f.fk_user_author)))].map((x) => sql`${x}`),
              sql`, `,
            )})`,
          );
    const login = new Map(usuarios.map((u) => [n(u.rowid), texto(u.login)]));
    return {
      total: n(conteo[0]?.total),
      movimientos: filas.map((f) => {
        const propias = urls.filter((u) => n(u.fk_bank) === n(f.rowid));
        const empresa = propias.find((u) => u.type === 'company');
        const pago = propias.find((u) => u.type === 'payment' || u.type === 'payment_supplier');
        return {
          id: n(f.rowid),
          fechaOperacion: texto(f.dateo),
          fechaValor: texto(f.datev),
          tipo: texto(f.fk_type),
          nombreTipo: nombreModo.get(texto(f.fk_type)) ?? null,
          numero: texto(f.num_chq),
          descripcion: texto(f.label),
          monto: texto(f.amount) ?? '0.00',
          saldo: texto(f.saldo) ?? '0.00',
          conciliado: n(f.rappro) === 1,
          extracto: texto(f.num_releve),
          idTercero: empresa ? n(empresa.url_id) : null,
          tercero: empresa ? texto(empresa.nom) : null,
          pago: pago
            ? {
                tipo: pago.type === 'payment' ? 'cliente' : 'proveedor',
                id: n(pago.url_id),
                ref: texto(pago.type === 'payment' ? pago.pago_cliente : pago.pago_proveedor),
              }
            : null,
          usuario: login.get(n(f.fk_user_author)) ?? null,
        };
      }),
    };
  }
}
