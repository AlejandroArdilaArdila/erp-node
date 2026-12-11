import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
  sqlCodigosBarras,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { DefinicionExtrafield } from '@erp/domain/facturacion';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const FECHA_HORA = (e: string) => `DATE_FORMAT(${e}, '%Y-%m-%d %H:%i:%s')`;
const MONTO = (e: string) => `CAST(${e} AS DECIMAL(24,2))`;

/**
 * Lo pagado de la factura: comprobantes de egreso de integros VALIDADOS (estado 10) que la
 * cancelan, más las notas crédito y anticipos aplicados como descuento y las líneas contables de
 * egresos validados amarradas a la factura en su cuenta por pagar (el ajuste del descuento por
 * pronto pago, etapa 4c). No se usan los pagos de Dolibarr (llx_paiementfourn): el egreso es el
 * documento de pago del ERP.
 */
export const PAGADO_FACTURA_PROVEEDOR = `(COALESCE((SELECT SUM(ced.amount) FROM ${P}integros_comprobantes_egresos_detail ced
    JOIN ${P}integros_comprobantes_egresos ce ON ce.rowid = ced.fk_egreso
    WHERE ced.fk_facture = f.rowid AND ce.estado = 10), 0)
  + COALESCE((SELECT SUM(re.amount_ttc) FROM ${P}societe_remise_except re WHERE re.fk_invoice_supplier = f.rowid), 0)
  + COALESCE((SELECT SUM(COALESCE(m.debito, 0) - COALESCE(m.credito, 0))
      FROM ${P}integros_comprobantes_egresos_movimientos m
      JOIN ${P}integros_comprobantes_egresos ce ON ce.rowid = m.fk_egreso
      WHERE m.fk_doc = f.rowid AND m.tipo_detalle = 'supplier_invoice' AND ce.estado = 10
        AND EXISTS (SELECT 1 FROM ${P}cuentas_contables cc
                     WHERE CONVERT(cc.codigo USING utf8mb4) COLLATE utf8mb4_general_ci
                         = CONVERT(CAST(m.fk_cuenta_contable AS CHAR) USING utf8mb4) COLLATE utf8mb4_general_ci
                       AND cc.fk_tipo_cuenta IN (13, 14))), 0))`;

/**
 * Estado (FactureFournisseur::getLibStatut): borrador, pendiente, pagada parcialmente, pagada,
 * abandonada. Corrige integros: su listado no mostraba el pago parcial.
 */
const ESTADO = `(CASE
  WHEN f.fk_statut = 0 THEN 'borrador'
  WHEN f.fk_statut = 3 THEN 'abandonada'
  WHEN f.fk_statut = 2 OR f.paye = 1 THEN 'pagada'
  WHEN ${PAGADO_FACTURA_PROVEEDOR} <> 0 THEN 'parcial'
  ELSE 'pendiente' END)`;

/**
 * Tipo como lo muestra integros: el documento soporte (cuenta de cobro) aparte de la factura, y su
 * nota de ajuste aparte de la nota crédito (integros las mostraba a las dos como "Cuenta cobro").
 */
const TIPO = `(CASE
  WHEN ef.cuenta_cobro = 1 AND f.type = 2 THEN 'nota_ajuste'
  WHEN ef.cuenta_cobro = 1 THEN 'soporte'
  WHEN f.type = 1 THEN 'reemplazo'
  WHEN f.type = 2 THEN 'nota_credito'
  WHEN f.type = 3 THEN 'anticipo'
  ELSE 'factura' END)`;

const PENDIENTE = `(CASE WHEN f.fk_statut = 1 AND f.paye = 0 THEN f.total_ttc - ${PAGADO_FACTURA_PROVEEDOR} ELSE 0 END)`;

/** Columnas del listado (expresiones fijas: el usuario elige campo, operador y valores). */
export const CAMPOS_FACTURA_PROVEEDOR = {
  id: { sql: 'f.rowid', tipo: 'numero' },
  ref: { sql: 'f.ref', tipo: 'texto' },
  refProveedor: { sql: 'f.ref_supplier', tipo: 'texto' },
  tipo: {
    sql: TIPO,
    tipo: 'lista',
    valores: ['factura', 'soporte', 'reemplazo', 'nota_credito', 'nota_ajuste', 'anticipo'],
  },
  etiqueta: { sql: 'f.libelle', tipo: 'texto' },
  fecha: { sql: 'f.datef', tipo: 'fecha' },
  vencimiento: { sql: 'f.date_lim_reglement', tipo: 'fecha' },
  tercero: { sql: 's.nom', tipo: 'texto' },
  documento: { sql: 's.siren', tipo: 'texto' },
  subtotal: { sql: 'f.total_ht', tipo: 'numero' },
  iva: { sql: 'f.total_tva', tipo: 'numero' },
  inc: { sql: 'f.localtax1', tipo: 'numero' },
  total: { sql: 'f.total_ttc', tipo: 'numero' },
  pagado: { sql: PAGADO_FACTURA_PROVEEDOR, tipo: 'numero' },
  pendiente: { sql: PENDIENTE, tipo: 'numero' },
  estado: {
    sql: ESTADO,
    tipo: 'lista',
    valores: ['borrador', 'pendiente', 'parcial', 'pagada', 'abandonada'],
  },
  modoPago: { sql: 'cp.libelle', tipo: 'texto' },
  usuario: { sql: 'u.login', tipo: 'texto' },
  creada: { sql: 'f.datec', tipo: 'fecha' },
  // Las demás (fourn/facture/list.php y el listado de integros).
  validada: { sql: 'f.date_valid', tipo: 'fecha' },
  modificada: { sql: 'f.tms', tipo: 'fecha' },
  cierre: { sql: 'f.date_closing', tipo: 'fecha' },
  condicionPago: { sql: 'cpt.libelle_facture', tipo: 'texto' },
  cuentaBancaria: { sql: 'ba.label', tipo: 'texto' },
  almacen: { sql: 'al.ref', tipo: 'texto' },
  centroCostos: { sql: 'cc.titulo', tipo: 'texto' },
  proyectoRef: { sql: 'pj.ref', tipo: 'texto' },
  proyecto: { sql: 'pj.title', tipo: 'texto' },
  alias: { sql: 's.name_alias', tipo: 'texto' },
  codigoProveedor: { sql: 's.code_fournisseur', tipo: 'texto' },
  ciudad: { sql: 's.town', tipo: 'texto' },
  moneda: { sql: 'f.multicurrency_code', tipo: 'texto' },
  tasaMoneda: { sql: 'f.multicurrency_tx', tipo: 'numero' },
  totalMoneda: { sql: 'f.multicurrency_total_ttc', tipo: 'numero' },
  notaPublica: { sql: 'f.note_public', tipo: 'texto', ordenable: false },
  notaPrivada: { sql: 'f.note_private', tipo: 'texto', ordenable: false },
} satisfies Record<string, CampoGrilla>;
export type CampoFacturaProveedor = keyof typeof CAMPOS_FACTURA_PROVEEDOR;

/** Expresión del SELECT de las columnas que no están en la fila de siempre. */
export const SELECCION_ADICIONAL_PROVEEDOR: Record<string, string> = {
  validada: FECHA_HORA('f.date_valid'),
  modificada: FECHA_HORA('f.tms'),
  cierre: FECHA_HORA('f.date_closing'),
  condicionPago: 'cpt.libelle_facture',
  cuentaBancaria: 'ba.label',
  almacen: 'al.ref',
  centroCostos: 'cc.titulo',
  proyectoRef: 'pj.ref',
  proyecto: 'pj.title',
  alias: 's.name_alias',
  codigoProveedor: 's.code_fournisseur',
  ciudad: 's.town',
  moneda: 'f.multicurrency_code',
  tasaMoneda: 'f.multicurrency_tx',
  totalMoneda: MONTO('f.multicurrency_total_ttc'),
  notaPublica: 'f.note_public',
  notaPrivada: 'f.note_private',
};

const DESDE = sql.raw(`${P}facture_fourn f
  LEFT JOIN ${P}facture_fourn_extrafields ef ON ef.fk_object = f.rowid
  LEFT JOIN ${P}societe s ON s.rowid = f.fk_soc
  LEFT JOIN ${P}c_paiement cp ON cp.id = f.fk_mode_reglement
  LEFT JOIN ${P}c_payment_term cpt ON cpt.rowid = f.fk_cond_reglement
  LEFT JOIN ${P}bank_account ba ON ba.rowid = f.fk_account
  LEFT JOIN ${P}user u ON u.rowid = f.fk_user_author
  LEFT JOIN ${P}entrepot al ON al.rowid = ef.fk_almacen_compra
  LEFT JOIN ${P}integros_centros_costos cc ON cc.rowid = ef.fk_centro_costos
  LEFT JOIN ${P}projet pj ON pj.rowid = f.fk_projet`);

const COLUMNAS = `f.rowid AS id, f.ref, f.ref_supplier, ${TIPO} AS tipo, f.type, f.libelle,
  DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha, DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vencimiento,
  f.fk_soc, s.nom AS tercero, s.siren AS documento,
  ${MONTO('f.total_ht')} AS subtotal, ${MONTO('f.total_tva')} AS iva, ${MONTO('f.localtax1')} AS inc,
  ${MONTO('f.total_ttc')} AS total, ${MONTO(PAGADO_FACTURA_PROVEEDOR)} AS pagado, ${MONTO(PENDIENTE)} AS pendiente,
  ${ESTADO} AS estado, cp.libelle AS modo_pago, u.login AS usuario, ${FECHA_HORA('f.datec')} AS creada`;

/**
 * Qué facturas puede ver quien consulta. Corrige integros: su listado no filtraba por empresa
 * (entity), ni por los terceros del comercial, ni por el almacén asignado (solo la raíz).
 */
export interface AlcanceFacturasProveedor {
  entidad: number;
  /** Sin `societe.client.voir`: solo terceros de los que el usuario es comercial. */
  comercial: number | null;
  /**
   * Compras por almacén (PRECIOS_COMPRA_POR_ALMACEN) sin `integros.almacenes.cualquiera`: las del
   * almacén asignado y sus hijos (vacío si no tiene) y las que no tienen almacén (históricas).
   */
  almacenes: readonly number[] | null;
}

/**
 * Condición del alcance (empresa, comercial, almacén) sobre el documento (`doc`) y sus campos
 * extra (`extra`, con fk_almacen_compra): la usan las facturas y las órdenes de compra.
 */
export function condicionAlcance(a: AlcanceFacturasProveedor, doc = 'f', extra = 'ef'): SQL {
  const d = sql.raw(doc);
  const almacen = sql.raw(`${extra}.fk_almacen_compra`);
  const partes: SQL[] = [sql`${d}.entity IN (0, ${a.entidad})`];
  if (a.comercial !== null) {
    partes.push(
      sql`EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc WHERE sc.fk_soc = ${d}.fk_soc AND sc.fk_user = ${a.comercial})`,
    );
  }
  if (a.almacenes !== null) {
    const ids = a.almacenes.filter((x) => Number.isInteger(x) && x > 0);
    partes.push(
      ids.length
        ? sql`(COALESCE(${almacen}, 0) = 0 OR ${almacen} IN (${sql.join(
            ids.map((x) => sql`${x}`),
            sql`, `,
          )}))`
        : sql`COALESCE(${almacen}, 0) = 0`,
    );
  }
  return sql.join(partes, sql` AND `);
}

export type EstadoFacturaProveedor = 'borrador' | 'pendiente' | 'parcial' | 'pagada' | 'abandonada';
export type TipoFacturaProveedor =
  'factura' | 'soporte' | 'reemplazo' | 'nota_credito' | 'nota_ajuste' | 'anticipo';

export interface FacturaProveedorFila {
  id: number;
  ref: string;
  refProveedor: string | null;
  tipo: TipoFacturaProveedor;
  etiqueta: string | null;
  /** 'Y-m-d'. */
  fecha: string | null;
  vencimiento: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  /** Textos decimales (2 decimales). */
  subtotal: string;
  iva: string;
  inc: string;
  total: string;
  pagado: string;
  pendiente: string;
  estado: EstadoFacturaProveedor;
  modoPago: string | null;
  usuario: string | null;
  creada: string | null;
}

export type FilaListadoFacturaProveedor = FacturaProveedorFila & Record<string, unknown>;

export interface ColumnasListadoFacturaProveedor {
  campos: Record<string, CampoGrilla>;
  seleccion: Record<string, string>;
}

export interface FichaFacturaProveedor extends FacturaProveedorFila {
  /** Tipo de Dolibarr (0 estándar, 1 reemplazo, 2 nota crédito, 3 anticipo). */
  tipoDolibarr: number;
  condicionPago: string | null;
  cuentaBancaria: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idFacturaOrigen: number | null;
  facturaOrigen: string | null;
  validada: string | null;
  validadaPor: string | null;
  modificada: string | null;
  cierre: string | null;
  proyectoRef: string | null;
  proyecto: string | null;
  moneda: string | null;
  tasaMoneda: string | null;
  almacen: string | null;
  idAlmacen: number | null;
  centroCostos: string | null;
  cufe: string | null;
  flete: string | null;
  ciiu: string | null;
  /** Retenciones e impuestos de integros distintos de cero (textos decimales). */
  retenciones: { retefuente: string | null; reteiva: string | null; reteica: string | null };
  impuestos: {
    ibua: string | null;
    icui: string | null;
    icl: string | null;
    adv: string | null;
    impuestoConsumo: string | null;
    incBolsas: string | null;
    otros: string | null;
  };
}

function aFila(f: Fila): FacturaProveedorFila {
  return {
    id: n(f.id),
    ref: texto(f.ref) ?? '',
    refProveedor: texto(f.ref_supplier),
    tipo: (texto(f.tipo) ?? 'factura') as TipoFacturaProveedor,
    etiqueta: texto(f.libelle),
    fecha: texto(f.fecha),
    vencimiento: texto(f.vencimiento),
    idTercero: n(f.fk_soc),
    tercero: texto(f.tercero),
    documento: texto(f.documento),
    subtotal: texto(f.subtotal) ?? '0.00',
    iva: texto(f.iva) ?? '0.00',
    inc: texto(f.inc) ?? '0.00',
    total: texto(f.total) ?? '0.00',
    pagado: texto(f.pagado) ?? '0.00',
    pendiente: texto(f.pendiente) ?? '0.00',
    estado: (texto(f.estado) ?? 'pendiente') as EstadoFacturaProveedor,
    modoPago: texto(f.modo_pago),
    usuario: texto(f.usuario),
    creada: texto(f.creada),
  };
}

/** Monto distinto de cero o null. */
const noCero = (v: unknown) => {
  const x = texto(v);
  return x === null || Number(x) === 0 ? null : x;
};

/** Indicadores (KPI) del listado de facturas de proveedor con los filtros de la grilla. */
export interface ResumenFacturasProveedor {
  documentos: number;
  borradores: number;
  /** Total de las validadas (con las notas crédito restando), texto decimal. */
  total: string;
  /** Saldo de las facturas validadas sin pagar (sin las notas crédito, que van aparte) y cuántas son. */
  pendiente: string;
  porPagar: number;
  /** Parte del saldo con vencimiento anterior a hoy. */
  vencido: string;
  /** Total de las notas crédito validadas (negativo) y cuántas son. */
  notasCredito: string;
  cantidadNotas: number;
}

/**
 * Facturas de proveedor de la aplicación web (consulta): listado, ficha y lo que la rodea
 * (líneas, egresos que la pagan, descuentos, documentos relacionados, asiento y eventos). Lee
 * también el nombre del tercero, del usuario y de la cuenta solo para mostrarlos.
 */
@Injectable()
export class FacturasProveedorRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Ref, ref del proveedor y nombre del proveedor de las facturas pedidas de la entidad. */
  async refsPorIds(ids: readonly number[], entity: number) {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT f.rowid, f.ref, f.ref_supplier, s.nom
          FROM ${t('facture_fourn')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          WHERE f.entity = ${entity} AND f.rowid IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_supplier) ?? '',
      proveedor: texto(f.nom) ?? '',
    }));
  }

  /** Definición de los campos extra de un objeto (llx_extrafields), por posición. */
  async extrafields(elemento: string, entity: number): Promise<DefinicionExtrafield[]> {
    const f = await this.filas(
      sql`SELECT name, label, type, param, list, enabled, perms, pos FROM ${t('extrafields')}
           WHERE elementtype = ${elemento} AND entity IN (0, ${entity}) ORDER BY pos, rowid`,
    );
    return f.map((o) => ({
      name: texto(o.name) ?? '',
      label: texto(o.label) ?? '',
      type: texto(o.type) ?? '',
      param: texto(o.param),
      list: texto(o.list),
      enabled: texto(o.enabled),
      perms: texto(o.perms),
      pos: n(o.pos),
    }));
  }

  async consultar(
    c: ConsultaGrilla,
    alcance: AlcanceFacturasProveedor,
    adicionales: ColumnasListadoFacturaProveedor,
  ): Promise<{ filas: FilaListadoFacturaProveedor[]; total: number }> {
    const campos = { ...CAMPOS_FACTURA_PROVEEDOR, ...adicionales.campos };
    const where = sql`${condicionAlcance(alcance)} AND ${condicionesGrilla(campos, c.filtros)}`;
    // Los alias son nombres de campo validados (letras, números y _), nunca texto del usuario.
    const extra = Object.entries(adicionales.seleccion)
      .filter(([campo]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(campo))
      .map(([campo, expresion]) => `, ${expresion} AS \`${campo}\``)
      .join('');
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${sql.raw(COLUMNAS + extra)} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql`f.datef DESC, f.rowid DESC`, 'f.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    const claves = Object.keys(adicionales.seleccion);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((f) => {
        const fila: FilaListadoFacturaProveedor = { ...aFila(f) };
        for (const k of claves) fila[k] = texto(f[k]);
        return fila;
      }),
    };
  }

  /**
   * Indicadores del listado con los mismos filtros (todas las filas, no solo la página): cuántos
   * documentos y borradores; total validado (las notas crédito restan: su total es negativo); lo
   * pendiente de pago y cuánto de eso está vencido a `hoy`; y las notas crédito validadas. El saldo
   * solo se calcula en las validadas sin pagar (el CASE no evalúa las subconsultas en las demás).
   */
  async resumen(
    c: ConsultaGrilla,
    alcance: AlcanceFacturasProveedor,
    adicionales: ColumnasListadoFacturaProveedor,
    hoy: string,
  ): Promise<ResumenFacturasProveedor> {
    const campos = { ...CAMPOS_FACTURA_PROVEEDOR, ...adicionales.campos };
    const where = sql`${condicionAlcance(alcance)} AND ${condicionesGrilla(campos, c.filtros)}`;
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS documentos,
                 COALESCE(SUM(f.fk_statut = 0), 0) AS borradores,
                 CAST(COALESCE(SUM(CASE WHEN f.fk_statut IN (1, 2) THEN f.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS total,
                 CAST(COALESCE(SUM(CASE WHEN f.type <> 2 THEN ${sql.raw(PENDIENTE)} ELSE 0 END), 0) AS DECIMAL(24,2)) AS pendiente,
                 COALESCE(SUM(f.type <> 2 AND f.fk_statut = 1 AND f.paye = 0), 0) AS por_pagar,
                 CAST(COALESCE(SUM(CASE WHEN f.type <> 2 AND f.fk_statut = 1 AND f.paye = 0 AND f.date_lim_reglement < ${hoy}
                   THEN f.total_ttc - ${sql.raw(PAGADO_FACTURA_PROVEEDOR)} ELSE 0 END), 0) AS DECIMAL(24,2)) AS vencido,
                 CAST(COALESCE(SUM(CASE WHEN f.type = 2 AND f.fk_statut IN (1, 2) THEN f.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS notas_credito,
                 COALESCE(SUM(f.type = 2 AND f.fk_statut IN (1, 2)), 0) AS cantidad_notas
          FROM ${DESDE} WHERE ${where}`,
    );
    return {
      documentos: n(r?.documentos),
      borradores: n(r?.borradores),
      total: texto(r?.total) ?? '0.00',
      pendiente: texto(r?.pendiente) ?? '0.00',
      porPagar: n(r?.por_pagar),
      vencido: texto(r?.vencido) ?? '0.00',
      notasCredito: texto(r?.notas_credito) ?? '0.00',
      cantidadNotas: n(r?.cantidad_notas),
    };
  }

  /**
   * Facturas del proveedor que admiten nota crédito (de compra o documento soporte, validadas o
   * pagadas; no las anuladas), las más recientes primero: para elegir el origen al crear la nota.
   */
  async origenesNota(
    idProveedor: number,
    alcance: AlcanceFacturasProveedor,
  ): Promise<
    Array<{
      id: number;
      ref: string;
      refProveedor: string | null;
      fecha: string | null;
      total: string;
      soporte: boolean;
    }>
  > {
    const r = await this.filas(
      sql`SELECT f.rowid, f.ref, f.ref_supplier, DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
                 CAST(f.total_ttc AS DECIMAL(24,2)) AS total, ef.cuenta_cobro
          FROM ${DESDE}
          WHERE f.fk_soc = ${idProveedor} AND f.type = 0 AND f.fk_statut IN (1, 2)
            AND ${condicionAlcance(alcance)}
          ORDER BY f.datef DESC, f.rowid DESC
          LIMIT 100`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      refProveedor: texto(f.ref_supplier),
      fecha: texto(f.fecha),
      total: texto(f.total) ?? '0',
      soporte: n(f.cuenta_cobro) === 1,
    }));
  }

  async ficha(
    id: number,
    alcance: AlcanceFacturasProveedor,
  ): Promise<FichaFacturaProveedor | null> {
    const [f] = await this.filas(
      sql`SELECT ${sql.raw(COLUMNAS)}, cpt.libelle_facture AS condicion, ba.label AS cuenta,
                 f.note_public, f.note_private, f.fk_facture_source, fo.ref AS origen,
                 ${sql.raw(FECHA_HORA('f.date_valid'))} AS validada, uv.login AS validada_por,
                 ${sql.raw(FECHA_HORA('f.tms'))} AS modificada, ${sql.raw(FECHA_HORA('f.date_closing'))} AS cierre,
                 pj.ref AS proyecto_ref, pj.title AS proyecto, f.multicurrency_code, f.multicurrency_tx,
                 al.ref AS almacen, ef.fk_almacen_compra, cc.titulo AS centro_costos, ef.cufe,
                 ${sql.raw(MONTO('ef.flete'))} AS flete, ef.ciiu_aplicado,
                 ${sql.raw(MONTO('ef.retefuente'))} AS retefuente, ${sql.raw(MONTO('ef.reteiva'))} AS reteiva,
                 ${sql.raw(MONTO('ef.reteica'))} AS reteica, ${sql.raw(MONTO('ef.ibua'))} AS ibua,
                 ${sql.raw(MONTO('ef.icui'))} AS icui, ${sql.raw(MONTO('ef.icl'))} AS icl,
                 ${sql.raw(MONTO('ef.adv'))} AS adv, ${sql.raw(MONTO('ef.impuesto_consumo'))} AS impuesto_consumo,
                 ${sql.raw(MONTO('ef.inc_bolsas'))} AS inc_bolsas, ${sql.raw(MONTO('ef.otros_impuestos'))} AS otros_impuestos
          FROM ${DESDE}
          LEFT JOIN ${t('facture_fourn')} fo ON fo.rowid = f.fk_facture_source
          LEFT JOIN ${t('user')} uv ON uv.rowid = f.fk_user_valid
          WHERE f.rowid = ${id} AND ${condicionAlcance(alcance)}`,
    );
    if (!f) return null;
    return {
      ...aFila(f),
      tipoDolibarr: n(f.type),
      condicionPago: texto(f.condicion),
      cuentaBancaria: texto(f.cuenta),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      idFacturaOrigen: n(f.fk_facture_source) || null,
      facturaOrigen: texto(f.origen),
      validada: texto(f.validada),
      validadaPor: texto(f.validada_por),
      modificada: texto(f.modificada),
      cierre: texto(f.cierre),
      proyectoRef: texto(f.proyecto_ref),
      proyecto: texto(f.proyecto),
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      almacen: texto(f.almacen),
      idAlmacen: n(f.fk_almacen_compra) || null,
      centroCostos: texto(f.centro_costos),
      cufe: texto(f.cufe)?.trim() || null,
      flete: noCero(f.flete),
      ciiu: texto(f.ciiu_aplicado),
      retenciones: {
        retefuente: noCero(f.retefuente),
        reteiva: noCero(f.reteiva),
        reteica: noCero(f.reteica),
      },
      impuestos: {
        ibua: noCero(f.ibua),
        icui: noCero(f.icui),
        icl: noCero(f.icl),
        adv: noCero(f.adv),
        impuestoConsumo: noCero(f.impuesto_consumo),
        incBolsas: noCero(f.inc_bolsas),
        otros: noCero(f.otros_impuestos),
      },
    };
  }

  async lineas(id: number) {
    const filas = await this.filas(
      sql`SELECT d.rowid, d.fk_product, COALESCE(NULLIF(d.ref, ''), p.ref) AS ref,
                 COALESCE(NULLIF(d.label, ''), p.label) AS nombre, d.description,
                 ${sql.raw(sqlCodigosBarras('p'))} AS codigos,
                 CAST(d.qty AS DECIMAL(24,4)) AS qty, CAST(d.pu_ht AS DECIMAL(24,4)) AS pu,
                 CAST(d.pu_ttc AS DECIMAL(24,4)) AS pu_ttc, CAST(d.remise_percent AS DECIMAL(7,2)) AS descuento,
                 CAST(d.tva_tx AS DECIMAL(7,3)) AS iva, CAST(d.localtax1_tx AS DECIMAL(7,3)) AS inc,
                 CAST(d.total_ht AS DECIMAL(24,2)) AS subtotal, CAST(d.tva AS DECIMAL(24,2)) AS total_iva,
                 CAST(d.total_localtax1 AS DECIMAL(24,2)) AS total_inc,
                 CAST(d.total_ttc AS DECIMAL(24,2)) AS total, d.product_type,
                 CAST(de.precio_unitario_anterior AS DECIMAL(24,4)) AS pua, de.tipo_descuento,
                 CAST(de.monto_descuento AS DECIMAL(24,2)) AS monto_descuento, de.es_regalo,
                 CAST(de.flete_linea AS DECIMAL(24,2)) AS flete, cc.titulo AS centro_costos,
                 CAST(de.impuesto_consumo AS DECIMAL(24,2)) AS impuesto_consumo,
                 CAST(de.icui AS DECIMAL(24,2)) AS icui, CAST(de.ibua AS DECIMAL(24,2)) AS ibua,
                 CAST(de.icl AS DECIMAL(24,2)) AS icl, CAST(de.adv AS DECIMAL(24,2)) AS adv,
                 CAST(de.otros_impuestos AS DECIMAL(24,2)) AS otros_impuestos
          FROM ${t('facture_fourn_det')} d
          LEFT JOIN ${t('facture_fourn_det_extrafields')} de ON de.fk_object = d.rowid
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = de.fk_centro_costos
          WHERE d.fk_facture_fourn = ${id} ORDER BY d.rang, d.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product) || null,
      ref: texto(f.ref),
      nombre: texto(f.nombre),
      codigoBarras: texto(f.codigos),
      descripcion: texto(f.description),
      cantidad: texto(f.qty) ?? '0',
      precio: texto(f.pu) ?? '0',
      precioConImpuestos: texto(f.pu_ttc) ?? '0',
      /** Precio unitario de la compra anterior del producto (integros). */
      precioAnterior: noCero(f.pua),
      descuento: texto(f.descuento) ?? '0.00',
      /** Descuento por monto (tipo_descuento 1) en lugar de porcentaje. */
      descuentoMonto: n(f.tipo_descuento) === 1 ? noCero(f.monto_descuento) : null,
      regalo: n(f.es_regalo) === 1,
      iva: texto(f.iva) ?? '0',
      inc: noCero(f.inc),
      subtotal: texto(f.subtotal) ?? '0.00',
      totalIva: texto(f.total_iva) ?? '0.00',
      totalInc: texto(f.total_inc) ?? '0.00',
      total: texto(f.total) ?? '0.00',
      flete: noCero(f.flete),
      centroCostos: texto(f.centro_costos),
      servicio: n(f.product_type) === 1,
      // Impuestos especiales de la línea (integros los guarda por línea en el extrafield)
      impuestoConsumo: noCero(f.impuesto_consumo),
      icui: noCero(f.icui),
      ibua: noCero(f.ibua),
      icl: noCero(f.icl),
      adv: noCero(f.adv),
      otrosImpuestos: noCero(f.otros_impuestos),
    }));
  }

  /**
   * Envíos del documento soporte a la DIAN (llx_facturacione_log_dian, tipo 6 con el id de
   * llx_facture_fourn; la tabla la comparte la venta con sus propios ids), del más reciente al más
   * antiguo, con la respuesta guardada (log_txt).
   */
  async enviosSoporte(id: number) {
    const filas = await this.filas(
      sql`SELECT rowid, ${sql.raw(FECHA_HORA('COALESCE(fecha_envio, tms)'))} AS fecha, estado, log_txt
          FROM ${t('facturacione_log_dian')}
          WHERE fk_facture = ${id} AND tipo_factura = 6
          ORDER BY rowid DESC LIMIT 200`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      fecha: texto(f.fecha),
      aprobado: n(f.estado) === 1,
      texto: texto(f.log_txt) ?? '',
    }));
  }

  /**
   * Comprobantes de egreso que la cancelan, en cualquier estado (solo los validados cuentan como
   * pagado), con el valor aplicado a esta factura y los medios de pago del egreso.
   */
  async egresos(id: number) {
    const filas = await this.filas(
      sql`SELECT ce.rowid, ce.ref, ${sql.raw(FECHA_HORA('ce.fecha_recibido'))} AS fecha, ce.estado,
                 CAST(SUM(ced.amount) AS DECIMAL(24,2)) AS valor, CAST(ce.amount AS DECIMAL(24,2)) AS total_egreso,
                 ce.observacion,
                 (SELECT GROUP_CONCAT(DISTINCT ba.label ORDER BY ba.label SEPARATOR ', ')
                    FROM ${t('integros_comprobantes_egresos_metodos_pago')} mp
                    LEFT JOIN ${t('bank_account')} ba ON ba.rowid = mp.fk_metodo_pago
                   WHERE mp.fk_egreso = ce.rowid) AS medios
          FROM ${t('integros_comprobantes_egresos_detail')} ced
          JOIN ${t('integros_comprobantes_egresos')} ce ON ce.rowid = ced.fk_egreso
          WHERE ced.fk_facture = ${id}
          GROUP BY ce.rowid, ce.ref, ce.fecha_recibido, ce.estado, ce.amount, ce.observacion
          ORDER BY ce.fecha_recibido, ce.rowid`,
    );
    return filas.map((f) => {
      const e = n(f.estado);
      return {
        id: n(f.rowid),
        ref: texto(f.ref) ?? '',
        fecha: texto(f.fecha),
        estado: e === 10 ? 'validado' : e === 20 ? 'anulado' : 'borrador',
        valor: texto(f.valor) ?? '0.00',
        totalEgreso: texto(f.total_egreso) ?? '0.00',
        observacion: texto(f.observacion),
        medios: texto(f.medios),
      } as const;
    });
  }

  /** Notas crédito y anticipos aplicados como descuento (llx_societe_remise_except). */
  async creditosAplicados(id: number) {
    const filas = await this.filas(
      sql`SELECT re.rowid, re.description, CAST(re.amount_ttc AS DECIMAL(24,2)) AS valor,
                 re.fk_invoice_supplier_source, fo.ref AS origen
          FROM ${t('societe_remise_except')} re
          LEFT JOIN ${t('facture_fourn')} fo ON fo.rowid = re.fk_invoice_supplier_source
          WHERE re.fk_invoice_supplier = ${id} ORDER BY re.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      descripcion: texto(f.description),
      valor: texto(f.valor) ?? '0.00',
      idOrigen: n(f.fk_invoice_supplier_source) || null,
      origen: texto(f.origen),
    }));
  }

  /** Notas crédito y facturas de reemplazo hechas sobre esta factura. */
  async relacionadas(id: number, entidad: number) {
    const filas = await this.filas(
      sql`SELECT r.rowid, r.ref, r.type, DATE_FORMAT(r.datef, '%Y-%m-%d') AS fecha,
                 CAST(r.total_ttc AS DECIMAL(24,2)) AS total, r.fk_statut
          FROM ${t('facture_fourn')} r
          WHERE r.fk_facture_source = ${id} AND r.entity IN (0, ${entidad}) ORDER BY r.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      tipo: n(f.type),
      fecha: texto(f.fecha),
      total: texto(f.total) ?? '0.00',
      estado: n(f.fk_statut),
    }));
  }

  /** Órdenes de compra de las que salió la factura (llx_element_element). */
  async ordenesOrigen(id: number) {
    const filas = await this.filas(
      sql`SELECT c.rowid, c.ref, DATE_FORMAT(c.date_commande, '%Y-%m-%d') AS fecha,
                 CAST(c.total_ttc AS DECIMAL(24,2)) AS total, c.fk_statut
          FROM ${t('element_element')} ee
          JOIN ${t('commande_fournisseur')} c ON c.rowid = ee.fk_source
          WHERE ee.sourcetype = 'order_supplier' AND ee.targettype = 'invoice_supplier'
            AND ee.fk_target = ${id}
          ORDER BY c.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      total: texto(f.total) ?? '0.00',
      estado: n(f.fk_statut),
    }));
  }

  /** Última transacción DIAN del documento soporte (cuenta de cobro). */
  async documentoSoporte(id: number) {
    const [f] = await this.filas(
      sql`SELECT estado, cufe, cude, estado_descripcion, estado_mensaje, file_name,
                 ${sql.raw(FECHA_HORA('date_creation'))} AS fecha
          FROM ${t('facturacione_config_cuenta_cobro_transaccion_dian')}
          WHERE fk_factura = ${id} ORDER BY rowid DESC LIMIT 1`,
    );
    if (!f) return null;
    const e = texto(f.estado);
    return {
      estado: e === '1' ? 'aceptado' : e === '0' ? 'rechazado' : 'pendiente',
      cufe: texto(f.cufe) ?? texto(f.cude),
      descripcion: texto(f.estado_descripcion),
      mensaje: texto(f.estado_mensaje),
      archivo: texto(f.file_name),
      fecha: texto(f.fecha),
    } as const;
  }

  /** Nombre de una clasificación tributaria (llx_c_clasificacion_tributaria). */
  async nombreClasificacion(codigo: number): Promise<string | null> {
    const [f] = await this.filas(
      sql`SELECT label FROM ${t('c_clasificacion_tributaria')} WHERE code = ${codigo} LIMIT 1`,
    );
    return f ? texto(f.label) : null;
  }

  /**
   * Lo que el PDF del documento soporte (o de su nota de ajuste) necesita además de la ficha: el
   * proveedor (dirección, contacto y clasificación tributaria), los códigos de pago, la última
   * transacción DIAN (CUDS, QR y fecha), la resolución con que se numeró y el CUDS del documento
   * soporte que corrige la nota.
   */
  async datosPdfSoporte(id: number) {
    const [f] = await this.filas(
      sql`SELECT s.nom, s.siren, s.address, s.zip, s.town, s.phone, s.email,
                 ct.label AS clasificacion, cp.code AS cond_code, cp.libelle AS cond_libelle,
                 cp.libelle_facture AS cond_documento, mp.code AS modo_code, mp.libelle AS modo_libelle,
                 f.fk_facture_source, f.multicurrency_code
          FROM ${t('facture_fourn')} f
          JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid
          LEFT JOIN ${t('c_clasificacion_tributaria')} ct ON ct.code = se.clasificacion_tributaria
          LEFT JOIN ${t('c_payment_term')} cp ON cp.rowid = f.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} mp ON mp.id = f.fk_mode_reglement
          WHERE f.rowid = ${id}`,
    );
    if (!f) return null;
    const transaccion = async (idFactura: number) => {
      const [x] = await this.filas(
        sql`SELECT COALESCE(NULLIF(cufe, ''), cude) AS cuds, qr,
                   ${sql.raw(FECHA_HORA('date_creation'))} AS fecha
            FROM ${t('facturacione_config_cuenta_cobro_transaccion_dian')}
            WHERE fk_factura = ${idFactura} ORDER BY rowid DESC LIMIT 1`,
      );
      return x ? { cuds: texto(x.cuds), qr: texto(x.qr), fecha: texto(x.fecha) } : null;
    };
    const origen = n(f.fk_facture_source) || null;
    const [propia, deOrigen, [r]] = await Promise.all([
      transaccion(id),
      origen === null ? Promise.resolve(null) : transaccion(origen),
      // La resolución del consecutivo (de documento soporte o de nota, según la transacción).
      this.filas(
        sql`SELECT COALESCE(rc.resolucion, rn.resolucion) AS resolucion,
                   COALESCE(rc.prefijo, rn.prefijo) AS prefijo,
                   COALESCE(rc.de, rn.de) AS de, COALESCE(rc.a, rn.a) AS a,
                   DATE_FORMAT(COALESCE(rc.fecha_desde, rn.fecha_desde), '%Y-%m-%d') AS desde,
                   DATE_FORMAT(COALESCE(rc.fecha_hasta, rn.fecha_hasta), '%Y-%m-%d') AS hasta
            FROM ${t('facturacione_resolucion_cuenta_cobro_dian')} v
            JOIN ${t('facture_fourn')} ff ON ff.rowid = v.fk_facture
            LEFT JOIN ${t('facturacione_config_cuenta_cobro')} rc
                   ON ff.type <> 2 AND rc.rowid = v.fk_config_resolution
            LEFT JOIN ${t('facturacione_config_creditnote_cuenta_cobro')} rn
                   ON ff.type = 2 AND rn.rowid = v.fk_config_resolution
            WHERE v.fk_facture = ${id} ORDER BY v.rowid DESC LIMIT 1`,
      ),
    ]);
    return {
      proveedor: {
        nombre: texto(f.nom) ?? '',
        nit: texto(f.siren),
        direccion: texto(f.address),
        codigoPostal: texto(f.zip),
        ciudad: texto(f.town),
        telefono: texto(f.phone),
        correo: texto(f.email),
        clasificacion: texto(f.clasificacion),
      },
      condicion: {
        codigo: texto(f.cond_code),
        nombre: texto(f.cond_libelle),
        documento: texto(f.cond_documento),
      },
      modo: { codigo: texto(f.modo_code), nombre: texto(f.modo_libelle) },
      moneda: texto(f.multicurrency_code),
      dian: propia,
      origen: deOrigen,
      resolucion:
        r && texto(r.resolucion) !== null
          ? {
              numero: texto(r.resolucion) ?? '',
              prefijo: texto(r.prefijo) ?? '',
              desde: texto(r.de) ?? '',
              hasta: texto(r.a) ?? '',
              fechaDesde: texto(r.desde) ?? '',
              fechaHasta: texto(r.hasta) ?? '',
            }
          : null,
    };
  }

  /**
   * Asiento registrado de la factura en el libro de integros (doc_type supplier_invoice). Integros
   * lo recalcula al vuelo con las plantillas; aquí se muestra lo que de verdad quedó en el libro.
   */
  async movimientos(id: number, entidad: number) {
    const filas = await this.filas(
      sql`SELECT b.rowid, b.piece_num, DATE_FORMAT(b.doc_date, '%Y-%m-%d') AS fecha, b.code_journal,
                 b.numero_compte, b.label_compte, b.label_operation, b.subledger_account, b.subledger_label,
                 CAST(b.debit AS DECIMAL(24,2)) AS debito, CAST(b.credit AS DECIMAL(24,2)) AS credito,
                 CAST(b.base AS DECIMAL(24,2)) AS base, cc.titulo AS centro_costos
          FROM ${t('integros_accounting_bookkeeping')} b
          LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = b.fk_centro_costos
          WHERE b.fk_doc = ${id} AND b.doc_type = 'supplier_invoice' AND b.entity = ${entidad}
          ORDER BY b.piece_num, b.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      comprobante: n(f.piece_num),
      fecha: texto(f.fecha),
      diario: texto(f.code_journal),
      cuenta: texto(f.numero_compte) ?? '',
      nombreCuenta: texto(f.label_compte),
      detalle: texto(f.label_operation),
      tercero: texto(f.subledger_label) ?? texto(f.subledger_account),
      debito: texto(f.debito) ?? '0.00',
      credito: texto(f.credito) ?? '0.00',
      base: noCero(f.base),
      centroCostos: texto(f.centro_costos),
    }));
  }

  /** Eventos de la agenda de la factura; `soloDe`: solo los del usuario (sin ver toda la agenda). */
  async eventos(id: number, soloDe: number | null, desde: number, cantidad: number) {
    const propio =
      soloDe === null
        ? sql``
        : sql`AND (a.fk_user_author = ${soloDe} OR a.fk_user_action = ${soloDe} OR EXISTS (
              SELECT 1 FROM ${t('actioncomm_resources')} r
              WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${soloDe}))`;
    const donde = sql`a.fk_element = ${id} AND a.elementtype = 'invoice_supplier' ${propio}`;
    const nombre = (alias: string) =>
      sql.raw(
        `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ${alias}.firstname, ${alias}.lastname)), ''), ${alias}.login)`,
      );
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${t('actioncomm')} a WHERE ${donde}`),
      this.filas(
        sql`SELECT a.id, DATE_FORMAT(a.datep, '%Y-%m-%d %H:%i:%s') AS fecha,
                   DATE_FORMAT(a.datep2, '%Y-%m-%d %H:%i:%s') AS fin, a.code AS codigo, c.libelle AS tipo,
                   a.label AS titulo, a.note AS nota, a.percent AS porcentaje,
                   ${nombre('ua')} AS autor, ${nombre('ub')} AS asignado, s.nom AS tercero
            FROM ${t('actioncomm')} a
            LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
            LEFT JOIN ${t('user')} ua ON ua.rowid = a.fk_user_author
            LEFT JOIN ${t('user')} ub ON ub.rowid = a.fk_user_action
            LEFT JOIN ${t('societe')} s ON s.rowid = a.fk_soc
            WHERE ${donde} ORDER BY a.datep DESC, a.id DESC LIMIT ${cantidad} OFFSET ${desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      eventos: filas.map((f) => ({
        id: n(f.id),
        fecha: texto(f.fecha) ?? '',
        fin: texto(f.fin),
        codigo: texto(f.codigo),
        tipo: texto(f.tipo),
        titulo: texto(f.titulo) ?? '',
        nota: texto(f.nota),
        porcentaje: n(f.porcentaje),
        autor: texto(f.autor),
        asignado: texto(f.asignado),
        tercero: texto(f.tercero),
      })),
    };
  }
}
