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
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Tipos de documento del libro (doc_type) con su nombre, como obtenerLabelTipoDocumentos. */
export const TIPOS_DOCUMENTO_LIBRO = {
  nomina: 'Nómina',
  supplier_invoice: 'Factura proveedor',
  customer_invoice: 'Factura cliente',
  credit_note_customer: 'Nota crédito cliente',
  debit_note_customer: 'Nota débito cliente',
  credit_note_supplier: 'Nota crédito proveedor',
  debit_note_supplier: 'Nota débito proveedor',
  autoretencion: 'Autorretención',
  recibo_caja: 'Recibo de caja',
  certificado_egreso: 'Comprobante de egreso',
  nota_contable: 'Nota contable',
  activo_fijo: 'Activo fijo',
  base_imponible: 'Base imponible',
  toma_fisica: 'Toma física',
  movimiento_stock: 'Movimiento de stock',
} as const;
const TIPOS = Object.keys(TIPOS_DOCUMENTO_LIBRO);

/**
 * Nombre del tercero: el de la empresa si el movimiento no tiene (tipo 0, lo pone el servicio), el
 * del tercero (tipos 1 y 2) o el del empleado (tipo 3) con su tercero relacionado si lo tiene.
 */
const TERCERO = `COALESCE(s.nom, NULLIF(srel.nom, ''), NULLIF(TRIM(CONCAT_WS(' ', u.firstname, u.lastname)), ''))`;

/** Columnas del listado por movimiento. */
export const CAMPOS_REGISTRO = {
  id: { sql: 'iab.rowid', tipo: 'numero' },
  cuenta: { sql: 'iab.numero_compte', tipo: 'texto' },
  nombreCuenta: { sql: 'iab.label_compte', tipo: 'texto' },
  tipo: { sql: 'iab.doc_type', tipo: 'lista', valores: TIPOS },
  tercero: { sql: TERCERO, tipo: 'texto' },
  documento: { sql: 'iab.doc_ref', tipo: 'texto' },
  tipoAmarre: { sql: 'iab.doc_amarre_type', tipo: 'lista', valores: TIPOS },
  documentoAmarre: { sql: 'iab.doc_amarre_ref', tipo: 'texto' },
  fecha: { sql: 'iab.doc_date', tipo: 'fecha' },
  descripcion: { sql: 'iab.label_operation', tipo: 'texto' },
  centroCostos: { sql: 'icc.titulo', tipo: 'texto' },
  debito: { sql: 'iab.debit', tipo: 'numero' },
  credito: { sql: 'iab.credit', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoRegistro = keyof typeof CAMPOS_REGISTRO;

/** Columnas del listado agrupado por cuenta (se filtran con HAVING). */
export const CAMPOS_CUENTA_LIBRO = {
  cuenta: { sql: 'cuenta', tipo: 'texto' },
  nombreCuenta: { sql: 'nombreCuenta', tipo: 'texto' },
  debito: { sql: 'debito', tipo: 'numero' },
  credito: { sql: 'credito', tipo: 'numero' },
  saldo: { sql: 'saldo', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoCuentaLibro = keyof typeof CAMPOS_CUENTA_LIBRO;

const DESDE = sql.raw(`${P}integros_accounting_bookkeeping iab
  LEFT JOIN ${P}societe s ON iab.tipo_tercero IN (1, 2) AND s.rowid = iab.fk_tercero
  LEFT JOIN ${P}user u ON iab.tipo_tercero = 3 AND u.rowid = iab.fk_tercero
  LEFT JOIN ${P}user_extrafields srel_ue ON srel_ue.fk_object = u.rowid
  LEFT JOIN ${P}societe srel ON srel.rowid = srel_ue.fk_societe AND srel_ue.fk_societe > 0
  LEFT JOIN ${P}integros_centros_costos icc ON icc.rowid = iab.fk_centro_costos`);

export interface RegistroContable {
  id: number;
  cuenta: string;
  nombreCuenta: string;
  /** doc_type crudo (nomina, customer_invoice…). */
  tipo: string;
  /** 0 empresa, 1 cliente, 2 proveedor, 3 empleado. */
  tipoTercero: number;
  idTercero: number | null;
  tercero: string | null;
  documento: string;
  /** Id del documento que originó el asiento (piece_num; en nómina, fk_doc). */
  idDocumento: number | null;
  tipoAmarre: string | null;
  documentoAmarre: string | null;
  idDocumentoAmarre: number | null;
  /** 'Y-m-d'. */
  fecha: string;
  descripcion: string | null;
  centroCostos: string | null;
  /** Textos decimales (2 decimales). */
  debito: string;
  credito: string;
}

export interface CuentaLibro {
  cuenta: string;
  nombreCuenta: string;
  debito: string;
  credito: string;
  /** Débito − crédito. */
  saldo: string;
}

export interface TotalesLibro {
  debito: string;
  credito: string;
}

/**
 * Libro de registros contables (llx_integros_accounting_bookkeeping), en consulta: por movimiento
 * y agrupado por cuenta, de un año fiscal.
 */
@Injectable()
export class RegistrosContablesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private rangoAnio(anio: number): SQL {
    return sql`iab.doc_date >= ${`${anio}-01-01`} AND iab.doc_date < ${`${anio + 1}-01-01`}`;
  }

  async anios(): Promise<number[]> {
    const f = await this.filas(
      sql`SELECT DISTINCT YEAR(doc_date) AS a FROM ${sql.raw(`${P}integros_accounting_bookkeeping`)}
          ORDER BY a DESC`,
    );
    return f.map((x) => n(x.a)).filter((a) => a > 0);
  }

  async movimientos(
    c: ConsultaGrilla<CampoRegistro>,
    anio: number,
    cuenta: string | null,
  ): Promise<{ filas: RegistroContable[]; total: number; totales: TotalesLibro }> {
    const where = sql`${this.rangoAnio(anio)}
      ${cuenta === null ? sql`` : sql`AND iab.numero_compte = ${cuenta}`}
      AND ${condicionesGrilla(CAMPOS_REGISTRO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      // Corrige integros: los totales son de todo lo filtrado, no de la página.
      this.filas(
        sql`SELECT COUNT(*) AS total, CAST(COALESCE(SUM(iab.debit), 0) AS DECIMAL(24,2)) AS debito,
                   CAST(COALESCE(SUM(iab.credit), 0) AS DECIMAL(24,2)) AS credito
            FROM ${DESDE} WHERE ${where}`,
      ),
      this.filas(
        sql`SELECT iab.rowid, iab.numero_compte, iab.label_compte, iab.doc_type, iab.tipo_tercero,
                   iab.fk_tercero, ${sql.raw(TERCERO)} AS tercero, iab.doc_ref, iab.piece_num,
                   iab.fk_doc, iab.doc_amarre_type, iab.doc_amarre_ref,
                   DATE_FORMAT(iab.doc_date, '%Y-%m-%d') AS fecha, iab.label_operation,
                   icc.titulo AS centro, CAST(iab.debit AS DECIMAL(24,2)) AS debito,
                   CAST(iab.credit AS DECIMAL(24,2)) AS credito
            FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_REGISTRO, c.orden, sql`iab.rowid DESC`, 'iab.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    const t = conteo[0] ?? {};
    return {
      total: n(t.total),
      totales: { debito: texto(t.debito) ?? '0.00', credito: texto(t.credito) ?? '0.00' },
      filas: filas.map((f) => {
        const tipo = texto(f.doc_type) ?? '';
        const idDoc = tipo === 'nomina' ? n(f.fk_doc) : n(f.piece_num);
        return {
          id: n(f.rowid),
          cuenta: texto(f.numero_compte) ?? '',
          nombreCuenta: texto(f.label_compte) ?? '',
          tipo,
          tipoTercero: n(f.tipo_tercero),
          idTercero: n(f.fk_tercero) || null,
          tercero: texto(f.tercero),
          documento: texto(f.doc_ref) ?? '',
          idDocumento: idDoc || null,
          tipoAmarre: texto(f.doc_amarre_type),
          documentoAmarre: texto(f.doc_amarre_ref),
          idDocumentoAmarre: texto(f.doc_amarre_type) ? n(f.fk_doc) || null : null,
          fecha: texto(f.fecha) ?? '',
          descripcion: texto(f.label_operation),
          centroCostos: texto(f.centro),
          debito: texto(f.debito) ?? '0.00',
          credito: texto(f.credito) ?? '0.00',
        };
      }),
    };
  }

  async porCuenta(
    c: ConsultaGrilla<CampoCuentaLibro>,
    anio: number,
  ): Promise<{ filas: CuentaLibro[]; total: number; totales: TotalesLibro }> {
    // Corrige integros: el saldo es débito − crédito (integros sumaba los dos).
    const agrupado = sql`SELECT iab.numero_compte AS cuenta, MAX(iab.label_compte) AS nombreCuenta,
        CAST(SUM(iab.debit) AS DECIMAL(24,2)) AS debito, CAST(SUM(iab.credit) AS DECIMAL(24,2)) AS credito,
        CAST(SUM(iab.debit) - SUM(iab.credit) AS DECIMAL(24,2)) AS saldo
      FROM ${sql.raw(`${P}integros_accounting_bookkeeping`)} iab WHERE ${this.rangoAnio(anio)}
      GROUP BY iab.numero_compte`;
    const filtro = condicionesGrilla(CAMPOS_CUENTA_LIBRO, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total, COALESCE(SUM(g.debito), 0) AS debito,
                   COALESCE(SUM(g.credito), 0) AS credito
            FROM (${agrupado}) g WHERE ${filtro}`,
      ),
      this.filas(
        sql`SELECT * FROM (${agrupado}) g WHERE ${filtro}
            ORDER BY ${ordenGrilla(CAMPOS_CUENTA_LIBRO, c.orden, sql`cuenta`, 'cuenta')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    const t = conteo[0] ?? {};
    return {
      total: n(t.total),
      totales: { debito: texto(t.debito) ?? '0.00', credito: texto(t.credito) ?? '0.00' },
      filas: filas.map((f) => ({
        cuenta: texto(f.cuenta) ?? '',
        nombreCuenta: texto(f.nombreCuenta) ?? '',
        debito: texto(f.debito) ?? '0.00',
        credito: texto(f.credito) ?? '0.00',
        saldo: texto(f.saldo) ?? '0.00',
      })),
    };
  }
}
