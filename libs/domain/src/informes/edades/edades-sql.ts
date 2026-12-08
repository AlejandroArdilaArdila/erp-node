import { type CampoGrilla, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

/**
 * SQL de los informes de edades de cartera (custom/informes EdadestercerosApi). Las consultas son
 * las del original, con sus mismas reglas de saldo, pagos, notas crédito y rangos de mora. Corrige
 * Dolibarr:
 *  - total_ttc y amount son DOUBLE: el saldo (total − pagos), los umbrales (> 1) y las sumas se
 *    hacen en DECIMAL(24,8) exacto, nunca en coma flotante;
 *  - no filtraba por entidad: solo documentos de la entidad del usuario;
 *  - la fecha de corte iba pegada al SQL; aquí va como parámetro;
 *  - "hasta el corte" en columnas datetime era `<= 'corte 23:59:59'` (y "desde" de los 12 meses
 *    `p.datep > fecha`, que dejaba entrar el día anterior salvo la medianoche): aquí días completos
 *    (`< corte + 1 día`), igual que con las fechas de las facturas.
 */

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export type TipoEdades = 'clientes' | 'proveedores';

/** Fecha de corte del informe y entidad del usuario. */
export interface Corte {
  /** 'Y-m-d'. */
  corte: string;
  /** Corte en el pasado: la cartera se reconstruye a esa fecha (ver `condAbierto`). */
  historico: boolean;
  entity: number;
}

interface Tablas {
  fac: string;
  rel: string;
  pag: string;
  relPago: string;
  relFactura: string;
  tipoFactura: string;
  tipoNota: string;
  tipoCuenta: number;
}

const TABLAS: Record<TipoEdades, Tablas> = {
  clientes: {
    fac: 'facture',
    rel: 'paiement_facture',
    pag: 'paiement',
    relPago: 'fk_paiement',
    relFactura: 'fk_facture',
    tipoFactura: 'customer_invoice',
    tipoNota: 'credit_note_customer',
    tipoCuenta: 13,
  },
  proveedores: {
    fac: 'facture_fourn',
    rel: 'paiementfourn_facturefourn',
    pag: 'paiementfourn',
    relPago: 'fk_paiementfourn',
    relFactura: 'fk_facturefourn',
    tipoFactura: 'supplier_invoice',
    tipoNota: 'credit_note_supplier',
    tipoCuenta: 14,
  },
};

/** Literal SQL de una constante fija del código (nunca de la petición). */
const lit = (s: string) => sql.raw(`'${s}'`);

export const tablasEdades = (tipo: TipoEdades) => {
  const x = TABLAS[tipo];
  return { ...x, fac: t(x.fac), rel: t(x.rel), pag: t(x.pag) };
};

/** Fecha de corte (DATE). */
export const fc = (c: Corte): SQL => sql`CAST(${c.corte} AS DATE)`;
/** Primer instante después del día de corte (para columnas datetime: `col < finCorte`). */
export const finCorte = (c: Corte): SQL => sql`DATE_ADD(CAST(${c.corte} AS DATE), INTERVAL 1 DAY)`;
/** Primer día de la ventana de 12 meses anteriores al corte (excluye el día corte − 12 meses). */
export const inicio12m = (c: Corte): SQL =>
  sql`DATE_ADD(DATE_SUB(CAST(${c.corte} AS DATE), INTERVAL 12 MONTH), INTERVAL 1 DAY)`;

/** Valor de una columna DOUBLE de dinero como DECIMAL exacto. */
export const dec = (columna: string) => `CAST(${columna} AS DECIMAL(24,8))`;

/**
 * ¿El documento seguía abierto en la fecha de corte? Abierto hoy, o cerrado (pagado, clasificado
 * pagado o abandonado) después del corte (abiertaAlCorte).
 */
function abiertaAlCorte(a: string, c: Corte): SQL {
  const x = sql.raw(a);
  return sql`((${x}.fk_statut NOT IN (2, 3) AND ${x}.paye = 0)
    OR ${x}.date_closing IS NULL OR ${x}.date_closing >= ${finCorte(c)})`;
}

/**
 * Documento que puede estar en el informe (condAbierto): sin pagar hoy o, con corte en el pasado,
 * validado, con fecha hasta el corte y abierto al corte. De la entidad del usuario.
 */
export function condAbierto(a: string, c: Corte): SQL {
  const x = sql.raw(a);
  const base = c.historico
    ? sql`${x}.fk_statut <> 0 AND ${x}.datef <= ${fc(c)} AND ${abiertaAlCorte(a, c)}`
    : sql`${x}.paye = 0`;
  return sql`${x}.entity = ${c.entity} AND ${base}`;
}

/** Factura que cuenta como cartera (condicionFacturaVigente). */
function facturaVigente(a: string, c: Corte): SQL {
  const x = sql.raw(a);
  return c.historico
    ? sql`${x}.fk_statut <> 0 AND ${x}.datef <= ${fc(c)} AND ${abiertaAlCorte(a, c)}`
    : sql`${x}.fk_statut NOT IN (0, 3) AND ${x}.paye = 0`;
}

/** Nota crédito pendiente de aplicar, que no sea de una factura abandonada (condicionNotaVigente). */
function notaVigente(a: string, tipo: TipoEdades, c: Corte): SQL {
  const x = sql.raw(a);
  const base = sql`${x}.type = 2 AND NOT (${x}.type = 2 AND COALESCE(${x}.fk_facture_source, 0) IN
    (SELECT nc_ab.rowid FROM ${tablasEdades(tipo).fac} nc_ab WHERE nc_ab.fk_statut = 3))`;
  return c.historico
    ? sql`${base} AND ${x}.fk_statut <> 0 AND ${x}.datef <= ${fc(c)} AND ${abiertaAlCorte(a, c)}`
    : sql`${base} AND ${x}.paye = 0`;
}

/** Pagos acumulados por documento abierto (hasta el corte si es histórico), en DECIMAL. */
function subPagos(tipo: TipoEdades, c: Corte): SQL {
  const x = tablasEdades(tipo);
  const porFecha = c.historico
    ? sql`STRAIGHT_JOIN ${x.pag} p ON p.rowid = pf.${sql.raw(x.relPago)} WHERE p.datep < ${finCorte(c)}`
    : sql``;
  return sql`SELECT pf.${sql.raw(x.relFactura)} AS fk_fac, SUM(${sql.raw(dec('pf.amount'))}) AS total_abonos
    FROM (SELECT fp.rowid FROM ${x.fac} fp WHERE ${condAbierto('fp', c)}) ab
    STRAIGHT_JOIN ${x.rel} pf ON pf.${sql.raw(x.relFactura)} = ab.rowid
    ${porFecha}
    GROUP BY pf.${sql.raw(x.relFactura)}`;
}

/**
 * Asientos de cartera con el tipo normalizado: los saldos iniciales con documento cuentan como
 * factura (fromBookkeepingNormalizado). Solo los de documentos abiertos.
 */
function asientos(tipo: TipoEdades, c: Corte): SQL {
  const x = tablasEdades(tipo);
  return sql`(SELECT b.rowid, b.fk_doc, b.numero_compte, b.doc_ref,
      IF(b.doc_type = 'saldo_inicial', 1, 0) AS es_si,
      IF(b.doc_type = 'saldo_inicial', ${lit(x.tipoFactura)}, b.doc_type) AS doc_type
    FROM ${t('integros_accounting_bookkeeping')} b
    WHERE (b.doc_type IN (${lit(x.tipoFactura)}, ${lit(x.tipoNota)})
      OR (b.doc_type = 'saldo_inicial' AND b.fk_doc > 0))
      AND b.fk_doc IN (SELECT fo.rowid FROM ${x.fac} fo WHERE ${condAbierto('fo', c)})) bk`;
}

/** Documento a mostrar/filtrar: fa.ref en saldos iniciales, doc_ref en el resto. */
const DOC_REF = '(CASE WHEN bk.es_si = 1 THEN fa.ref ELSE bk.doc_ref END)';

/**
 * Columnas de la grilla por documento que se filtran sobre cada asiento, antes de agrupar (como el
 * WHERE del original). Las calculadas (saldo, mora, rangos, estado) se filtran después.
 */
export const camposInternos = (tipo: TipoEdades) =>
  ({
    tercero: { sql: 's.nom', tipo: 'texto' },
    identificacion: { sql: 's.siren', tipo: 'texto' },
    documento: { sql: DOC_REF, tipo: 'texto' },
    refProveedor: { sql: tipo === 'proveedores' ? 'fa.ref_supplier' : 'NULL', tipo: 'texto' },
    cuenta: { sql: 'bk.numero_compte', tipo: 'texto' },
    fechaVencimiento: {
      sql: `(CASE WHEN bk.doc_type = '${TABLAS[tipo].tipoFactura}' THEN fa.date_lim_reglement ELSE NULL END)`,
      tipo: 'fecha',
    },
    fecha: { sql: 'fa.datef', tipo: 'fecha' },
  }) satisfies Record<string, CampoGrilla>;
export type CampoInterno = keyof ReturnType<typeof camposInternos>;

export const ESTADOS_DOCUMENTO = [
  'Pendiente de pago',
  'Pago parcial',
  'Sin aplicar',
  'Aplicada parcialmente',
] as const;

/** Columnas de la grilla por documento: alias de la consulta de detalle `d`. */
export const CAMPOS_EDADES = {
  tercero: { sql: 'd.tercero', tipo: 'texto' },
  identificacion: { sql: 'd.identificacion', tipo: 'texto' },
  documento: { sql: 'd.documento', tipo: 'texto' },
  refProveedor: { sql: 'd.ref_proveedor', tipo: 'texto' },
  estado: { sql: 'd.estado', tipo: 'lista', valores: ESTADOS_DOCUMENTO },
  cuenta: { sql: 'd.cuenta', tipo: 'texto' },
  fecha: { sql: 'd.fecha', tipo: 'fecha' },
  fechaVencimiento: { sql: 'd.fecha_vencida', tipo: 'fecha' },
  diasMora: { sql: 'd.dias_mora', tipo: 'numero' },
  valor: { sql: 'd.valor', tipo: 'numero' },
  abono: { sql: 'd.abono_pago', tipo: 'numero' },
  valorVencido: { sql: 'd.valor_vencido', tipo: 'numero' },
  valor1a30: { sql: 'd.valor_1_30', tipo: 'numero' },
  valor31a60: { sql: 'd.valor_31_60', tipo: 'numero' },
  valor61a90: { sql: 'd.valor_61_90', tipo: 'numero' },
  valorMas90: { sql: 'd.valor_mas_90', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoEdades = keyof typeof CAMPOS_EDADES;

/**
 * Detalle de edades de clientes (buildSqlEdadesClientes): una fila por documento. `filtro` son
 * condiciones extra sobre cada asiento (`AND …`). ref_doc: fa.ref, para el orden por defecto.
 */
function detalleClientes(c: Corte, filtro: SQL): SQL {
  const x = tablasEdades('clientes');
  const F = lit('customer_invoice');
  const N = lit('credit_note_customer');
  const TOT = `MAX(${dec('fa.total_ttc')})`;
  const AB = 'IFNULL(MAX(pagos.total_abonos), 0)';
  const LIM = 'MAX(fa.date_lim_reglement)';
  const saldo = sql.raw(`(${TOT} - ${AB})`);
  const saldoNota = sql.raw(`(ABS(${TOT}) - ABS(${AB}))`);
  const r = sql.raw;
  const rango = (cond: SQL) =>
    sql`CASE WHEN bk.doc_type = ${F} AND DATEDIFF(${fc(c)}, ${r(LIM)}) ${cond} AND ${saldo} > 0
      THEN ${saldo} ELSE 0 END`;
  return sql`SELECT
      MAX(bk.rowid) AS rowid,
      MAX(bk.fk_doc) AS fk_doc,
      MAX(s.rowid) AS fk_soc,
      MAX(bk.numero_compte) AS cuenta,
      MAX(s.nom) AS tercero,
      MAX(s.siren) AS identificacion,
      MAX(${r(DOC_REF)}) AS documento,
      NULL AS ref_proveedor,
      MAX(fa.ref) AS ref_doc,
      DATE_FORMAT(MAX(fa.datef), '%Y-%m-%d') AS fecha,
      CASE WHEN bk.doc_type = ${F} THEN DATE_FORMAT(${r(LIM)}, '%Y-%m-%d') END AS fecha_vencida,
      CASE WHEN bk.doc_type = ${F} AND ${r(LIM)} < ${fc(c)} AND ${saldo} > 0
        THEN DATEDIFF(${fc(c)}, ${r(LIM)}) ELSE 0 END AS dias_mora,
      CASE
        WHEN bk.doc_type = ${F} AND ${saldo} > 1 THEN ${saldo}
        WHEN bk.doc_type = ${N} AND ${saldoNota} > 1 THEN -${saldoNota}
        ELSE 0
      END AS valor,
      CASE WHEN bk.doc_type IN (${F}, ${N}) THEN ${r(AB)} ELSE 0 END AS abono_pago,
      CASE
        WHEN bk.doc_type = ${N}
        THEN IF(ABS(${r(AB)}) > 0, 'Aplicada parcialmente', 'Sin aplicar')
        ELSE IF(${r(AB)} <> 0, 'Pago parcial', 'Pendiente de pago')
      END AS estado,
      CASE
        WHEN bk.doc_type = ${F} AND (${r(LIM)} < ${fc(c)} OR ${r(LIM)} IS NULL)
          AND (ABS(${r(TOT)}) - ${r(AB)}) > 0
        THEN ${saldo}
        WHEN bk.doc_type = ${N} AND ${saldoNota} > 0 THEN -${saldoNota}
        ELSE 0
      END AS valor_vencido,
      ${rango(sql`BETWEEN 1 AND 30`)} AS valor_1_30,
      ${rango(sql`BETWEEN 31 AND 60`)} AS valor_31_60,
      ${rango(sql`BETWEEN 61 AND 90`)} AS valor_61_90,
      ${rango(sql`> 90`)} AS valor_mas_90
    FROM ${asientos('clientes', c)}
    INNER JOIN ${t('cuentas_contables')} cc ON bk.numero_compte = cc.codigo AND cc.fk_tipo_cuenta = ${sql.raw(String(x.tipoCuenta))}
    INNER JOIN ${x.fac} fa ON fa.rowid = bk.fk_doc
    LEFT JOIN ${t('societe')} s ON s.rowid = fa.fk_soc
    LEFT JOIN (${subPagos('clientes', c)}) pagos ON pagos.fk_fac = bk.fk_doc
    WHERE fa.entity = ${c.entity}
      AND bk.doc_type IN (${F}, ${N})
      AND (
        (bk.doc_type = ${F} AND ${facturaVigente('fa', c)}
          AND (ABS(${r(dec('fa.total_ttc'))}) - IFNULL(pagos.total_abonos, 0)) > 1)
        OR (bk.doc_type = ${N} AND ${notaVigente('fa', 'clientes', c)}
          AND (ABS(${r(dec('fa.total_ttc'))}) - ABS(IFNULL(pagos.total_abonos, 0))) > 1)
      )
      ${filtro}
    GROUP BY bk.fk_doc, bk.doc_type`;
}

/** Detalle de edades de proveedores (buildSqlEdadesProveedores): una fila por documento. */
function detalleProveedores(c: Corte, filtro: SQL): SQL {
  const x = tablasEdades('proveedores');
  const F = lit('supplier_invoice');
  const N = lit('credit_note_supplier');
  const TOT = `MAX(${dec('fa.total_ttc')})`;
  const AB = 'IFNULL(MAX(pagos.total_abonos), 0)';
  const r = sql.raw;
  const rango = (cond: SQL) =>
    sql`CASE WHEN base.doc_type = ${F} AND base.dias_vencido ${cond} AND base.saldo > 0 THEN base.saldo ELSE 0 END`;
  return sql`SELECT base.rowid, base.fk_doc, base.fk_soc, base.cuenta, base.tercero, base.identificacion,
      base.documento, base.ref_proveedor, NULL AS ref_doc, base.fecha, base.fecha_vencida,
      CASE WHEN base.doc_type = ${F} AND base.date_lim_reglement < ${fc(c)} AND base.saldo > 0
        THEN DATEDIFF(${fc(c)}, base.date_lim_reglement) ELSE 0 END AS dias_mora,
      CASE
        WHEN base.doc_type = ${F} AND base.saldo > 1 THEN base.saldo
        WHEN base.doc_type = ${N} AND base.saldo_nota > 1 THEN -base.saldo_nota
        ELSE 0
      END AS valor,
      IFNULL(base.total_abonos, 0) AS abono_pago,
      (CASE
        WHEN base.doc_type = ${N}
        THEN IF(ABS(IFNULL(base.total_abonos, 0)) > 0, 'Aplicada parcialmente', 'Sin aplicar')
        ELSE IF(IFNULL(base.total_abonos, 0) <> 0, 'Pago parcial', 'Pendiente de pago')
      END) AS estado,
      CASE
        WHEN base.doc_type = ${F} AND base.date_lim_reglement < ${fc(c)} AND base.saldo > 0 THEN base.saldo
        WHEN base.doc_type = ${N} AND base.saldo_nota > 0 THEN -base.saldo_nota
        ELSE 0
      END AS valor_vencido,
      ${rango(sql`BETWEEN 1 AND 30`)} AS valor_1_30,
      ${rango(sql`BETWEEN 31 AND 60`)} AS valor_31_60,
      ${rango(sql`BETWEEN 61 AND 90`)} AS valor_61_90,
      ${rango(sql`> 90`)} AS valor_mas_90
    FROM (
      SELECT
        MAX(bk.rowid) AS rowid,
        MAX(bk.fk_doc) AS fk_doc,
        MAX(s.rowid) AS fk_soc,
        MAX(bk.numero_compte) AS cuenta,
        MAX(s.nom) AS tercero,
        MAX(s.siren) AS identificacion,
        bk.doc_type,
        CASE WHEN bk.doc_type = ${F} THEN MAX(${r(DOC_REF)})
          WHEN bk.doc_type = ${N} THEN MAX(fa.ref) END AS documento,
        MAX(fa.ref_supplier) AS ref_proveedor,
        DATE_FORMAT(MAX(fa.datef), '%Y-%m-%d') AS fecha,
        CASE WHEN bk.doc_type = ${F} THEN MAX(fa.date_lim_reglement) END AS date_lim_reglement,
        ${r(AB)} AS total_abonos,
        CASE WHEN bk.doc_type = ${F} THEN ${r(TOT)} - ${r(AB)} ELSE 0 END AS saldo,
        CASE WHEN bk.doc_type = ${N} THEN ABS(${r(TOT)}) - ABS(${r(AB)}) END AS saldo_nota,
        CASE WHEN bk.doc_type = ${F} THEN DATEDIFF(${fc(c)}, MAX(fa.date_lim_reglement)) END AS dias_vencido,
        CASE WHEN bk.doc_type = ${F} THEN DATE_FORMAT(MAX(fa.date_lim_reglement), '%Y-%m-%d') END AS fecha_vencida
      FROM ${asientos('proveedores', c)}
      INNER JOIN ${t('cuentas_contables')} cc ON bk.numero_compte = cc.codigo AND cc.fk_tipo_cuenta = ${sql.raw(String(x.tipoCuenta))}
      INNER JOIN ${x.fac} fa ON fa.rowid = bk.fk_doc
      LEFT JOIN ${t('societe')} s ON s.rowid = fa.fk_soc
      LEFT JOIN (${subPagos('proveedores', c)}) pagos ON pagos.fk_fac = bk.fk_doc
      WHERE fa.entity = ${c.entity}
        AND bk.doc_type IN (${F}, ${N})
        AND (
          (bk.doc_type = ${F} AND ${facturaVigente('fa', c)}
            AND (${r(dec('fa.total_ttc'))} - IFNULL(pagos.total_abonos, 0)) > 1)
          OR (bk.doc_type = ${N} AND ${notaVigente('fa', 'proveedores', c)}
            AND (ABS(${r(dec('fa.total_ttc'))}) - ABS(IFNULL(pagos.total_abonos, 0))) > 1)
        )
        ${filtro}
      GROUP BY bk.fk_doc, bk.doc_type
    ) base`;
}

/**
 * Consulta de detalle (una fila por documento) con las columnas rowid, fk_doc, fk_soc, cuenta,
 * tercero, identificacion, documento, ref_proveedor, ref_doc, fecha, fecha_vencida, dias_mora,
 * valor, abono_pago, estado, valor_vencido y los cuatro rangos. Montos en DECIMAL sin redondear.
 */
export const detalleEdades = (tipo: TipoEdades, c: Corte, filtro: SQL = sql``): SQL =>
  tipo === 'clientes' ? detalleClientes(c, filtro) : detalleProveedores(c, filtro);

// ── Por tercero ─────────────────────────────────────────────────────────────────────────────

/** Columnas de la grilla "Por tercero" (alias de `t`). */
export const CAMPOS_POR_TERCERO = {
  idTercero: { sql: 't.fk_soc', tipo: 'numero' },
  tercero: { sql: 't.tercero', tipo: 'texto' },
  identificacion: { sql: 't.identificacion', tipo: 'texto' },
  documentos: { sql: 't.documentos', tipo: 'numero' },
  saldo: { sql: 't.saldo', tipo: 'numero' },
  porVencer: { sql: 't.por_vencer', tipo: 'numero' },
  vencido: { sql: 't.vencido', tipo: 'numero' },
  notas: { sql: 't.notas', tipo: 'numero' },
  pctVencido: { sql: 't.pct_vencido', tipo: 'numero' },
  valor1a30: { sql: 't.valor_1_30', tipo: 'numero' },
  valor31a60: { sql: 't.valor_31_60', tipo: 'numero' },
  valor61a90: { sql: 't.valor_61_90', tipo: 'numero' },
  valorMas90: { sql: 't.valor_mas_90', tipo: 'numero' },
  mayorMora: { sql: 't.mayor_mora', tipo: 'numero' },
  proximoVencimiento: { sql: 't.proximo_vencimiento', tipo: 'fecha' },
  calificacion: { sql: 't.calificacion', tipo: 'lista', valores: ['A', 'B', 'C', 'D'] },
  facturado12m: { sql: 't.facturado_12m', tipo: 'numero' },
  pagado12m: { sql: 't.pagado_12m', tipo: 'numero' },
  plazoPromedio: { sql: 't.plazo_promedio', tipo: 'numero' },
  diasPago: { sql: 't.dias_pago', tipo: 'numero' },
  ultimaFactura: { sql: 't.ultima_factura', tipo: 'fecha' },
  ultimoPago: { sql: 't.ultimo_pago', tipo: 'fecha' },
  cupo: { sql: 't.cupo', tipo: 'numero' },
  pctCupo: { sql: 't.pct_cupo', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoPorTercero = keyof typeof CAMPOS_POR_TERCERO;

/** Columnas numéricas de "Por tercero" que se totalizan al pie (NUMERICOS_POR_TERCERO). */
export const TOTALES_POR_TERCERO = {
  saldo: 't.saldo',
  porVencer: 't.por_vencer',
  vencido: 't.vencido',
  notas: 't.notas',
  valor1a30: 't.valor_1_30',
  valor31a60: 't.valor_31_60',
  valor61a90: 't.valor_61_90',
  valorMas90: 't.valor_mas_90',
  facturado12m: 't.facturado_12m',
  pagado12m: 't.pagado_12m',
  documentos: 't.documentos',
} as const;

export interface OpcionesPorTercero {
  /** Solo los documentos de este tercero (ficha). */
  tercero?: number;
  /** Existe societe_extrafields.cupo_base (solo clientes). */
  conCupo: boolean;
}

/**
 * Una fila por tercero (sqlPorTercero; se usa como `FROM (…) t`): saldo, por vencer, vencido, rangos, notas sin aplicar y su
 * comportamiento en los 12 meses anteriores al corte (facturado, pagado, plazo y días reales de
 * pago, ponderados por valor y solo de facturas a crédito).
 */
export function porTerceroSql(tipo: TipoEdades, c: Corte, o: OpcionesPorTercero): SQL {
  // Porcentajes: × 100 ANTES de dividir. En DECIMAL, MySQL deja el cociente con solo 4 decimales
  // más que el dividendo (div_precision_increment): 0,42864987 quedaba 0,428650 → 42,87 %.
  const x = tablasEdades(tipo);
  const cli = tipo === 'clientes';
  const r = sql.raw;
  const credito = 'f.date_lim_reglement > f.datef';
  const total = dec('f.total_ttc');
  const monto = dec('pf.amount');
  const sumFac = cli ? `CASE WHEN ${credito} THEN ${total} ELSE 0 END` : total;
  const filtroPagos = cli ? sql`AND ${r(credito)}` : sql``;
  const socs =
    o.tercero !== undefined
      ? sql`${o.tercero}`
      : sql`SELECT fo.fk_soc FROM ${x.fac} fo WHERE ${condAbierto('fo', c)} AND fo.fk_soc IS NOT NULL`;
  const filtroDetalle = o.tercero !== undefined ? sql`AND fa.fk_soc = ${o.tercero}` : sql``;
  const conCupo = cli && o.conCupo;
  const cupo = dec('se.cupo_base');
  const selCupo = conCupo
    ? sql`NULLIF(${r(cupo)}, 0) AS cupo,
        ROUND((c.saldo - c.notas) * 100 / NULLIF(${r(cupo)}, 0), 2) AS pct_cupo`
    : sql`NULL AS cupo, NULL AS pct_cupo`;
  const joinCupo = conCupo
    ? sql`LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = c.fk_soc`
    : sql``;
  return sql`SELECT c.*,
      ROUND(c.saldo - c.notas - c.vencido, 2) AS por_vencer,
      ROUND(c.vencido * 100 / NULLIF(c.saldo - c.notas, 0), 2) AS pct_vencido,
      CASE WHEN c.mayor_mora <= 0 THEN 'A' WHEN c.mayor_mora <= 30 THEN 'B'
        WHEN c.mayor_mora <= 90 THEN 'C' ELSE 'D' END AS calificacion,
      i.facturado_12m, i.plazo_promedio, DATE_FORMAT(i.ultima_factura, '%Y-%m-%d') AS ultima_factura,
      pg.pagado_12m, pg.dias_pago, DATE_FORMAT(pg.ultimo_pago, '%Y-%m-%d') AS ultimo_pago,
      ${selCupo}
    FROM (
      SELECT d.fk_soc,
        MAX(d.tercero) AS tercero,
        MAX(d.identificacion) AS identificacion,
        COUNT(*) AS documentos,
        ROUND(SUM(d.valor), 2) AS saldo,
        ROUND(SUM(CASE WHEN d.valor < 0 THEN d.valor ELSE 0 END), 2) AS notas,
        ROUND(SUM(d.valor_1_30 + d.valor_31_60 + d.valor_61_90 + d.valor_mas_90), 2) AS vencido,
        ROUND(SUM(d.valor_1_30), 2) AS valor_1_30,
        ROUND(SUM(d.valor_31_60), 2) AS valor_31_60,
        ROUND(SUM(d.valor_61_90), 2) AS valor_61_90,
        ROUND(SUM(d.valor_mas_90), 2) AS valor_mas_90,
        MAX(d.dias_mora) AS mayor_mora,
        MIN(CASE WHEN d.valor > 0 AND d.fecha_vencida >= ${fc(c)} THEN d.fecha_vencida END) AS proximo_vencimiento
      FROM (${detalleEdades(tipo, c, filtroDetalle)}) d
      GROUP BY d.fk_soc
    ) c
    LEFT JOIN (
      SELECT f.fk_soc,
        ROUND(SUM(${r(sumFac)}), 2) AS facturado_12m,
        ROUND(AVG(CASE WHEN f.date_lim_reglement > f.datef THEN DATEDIFF(f.date_lim_reglement, f.datef) END)) AS plazo_promedio,
        MAX(f.datef) AS ultima_factura
      FROM ${x.fac} f
      WHERE f.entity = ${c.entity} AND f.fk_soc IN (${socs}) AND f.type <> 2 AND f.fk_statut IN (1, 2)
        AND f.datef > DATE_SUB(${fc(c)}, INTERVAL 12 MONTH) AND f.datef <= ${fc(c)}
      GROUP BY f.fk_soc
    ) i ON i.fk_soc = c.fk_soc
    LEFT JOIN (
      SELECT f.fk_soc,
        ROUND(SUM(${r(monto)}), 2) AS pagado_12m,
        ROUND(SUM(CASE WHEN ${r(credito)} THEN ${r(monto)} * GREATEST(DATEDIFF(p.datep, f.datef), 0) END)
          / NULLIF(SUM(CASE WHEN ${r(credito)} THEN ${r(monto)} END), 0)) AS dias_pago,
        MAX(p.datep) AS ultimo_pago
      FROM ${x.fac} f
      STRAIGHT_JOIN ${x.rel} pf ON pf.${r(x.relFactura)} = f.rowid
      STRAIGHT_JOIN ${x.pag} p ON p.rowid = pf.${r(x.relPago)}
      WHERE f.entity = ${c.entity} AND f.fk_soc IN (${socs}) AND f.type <> 2 ${filtroPagos} AND pf.amount > 0
        AND p.datep >= ${inicio12m(c)} AND p.datep < ${finCorte(c)}
      GROUP BY f.fk_soc
    ) pg ON pg.fk_soc = c.fk_soc
    ${joinCupo}`;
}

// ── Proyección ──────────────────────────────────────────────────────────────────────────────

/** Semanas de la proyección de vencimientos. */
export const SEMANAS_PROYECCION = 8;
const SEMANAS = Array.from({ length: SEMANAS_PROYECCION }, (_, i) => i + 1);

/** Columnas de la grilla "Proyección" (alias de `t`). */
export const CAMPOS_PROYECCION = {
  idTercero: { sql: 't.fk_soc', tipo: 'numero' },
  tercero: { sql: 't.tercero', tipo: 'texto' },
  identificacion: { sql: 't.identificacion', tipo: 'texto' },
  saldo: { sql: 't.saldo', tipo: 'numero' },
  vencido: { sql: 't.vencido', tipo: 'numero' },
  ...(Object.fromEntries(
    SEMANAS.map((k) => [`semana${k}`, { sql: `t.sem_${k}`, tipo: 'numero' }]),
  ) as Record<`semana${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`, CampoGrilla>),
  posterior: { sql: 't.posterior', tipo: 'numero' },
  sinVencimiento: { sql: 't.sin_vencimiento', tipo: 'numero' },
  notas: { sql: 't.notas', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoProyeccion = keyof typeof CAMPOS_PROYECCION;

/** Columnas numéricas de la proyección que se totalizan (todas menos tercero). */
export const TOTALES_PROYECCION = Object.fromEntries(
  Object.entries(CAMPOS_PROYECCION)
    .filter(([k]) => !['idTercero', 'tercero', 'identificacion'].includes(k))
    .map(([k, v]) => [k, v.sql]),
) as Record<Exclude<CampoProyeccion, 'idTercero' | 'tercero' | 'identificacion'>, string>;

/**
 * (Se usa como `FROM (…) t`.) Cuánto vence por semana desde el corte (semana 1 = corte a corte + 6), por tercero
 * (sqlProyeccion). saldo = vencido + semanas + posterior + sin vencimiento + notas.
 */
export function proyeccionSql(tipo: TipoEdades, c: Corte): SQL {
  const dias = sql`DATEDIFF(d.fecha_vencida, ${fc(c)})`;
  const semanas = sql.join(
    SEMANAS.map(
      (k) =>
        sql`ROUND(SUM(CASE WHEN d.valor > 0 AND ${dias} BETWEEN ${sql.raw(String(7 * (k - 1)))} AND ${sql.raw(String(7 * k - 1))}
          THEN d.valor ELSE 0 END), 2) AS ${sql.raw(`sem_${k}`)},`,
    ),
    sql` `,
  );
  return sql`SELECT d.fk_soc,
      MAX(d.tercero) AS tercero,
      MAX(d.identificacion) AS identificacion,
      ROUND(SUM(d.valor), 2) AS saldo,
      ROUND(SUM(CASE WHEN d.valor > 0 AND d.fecha_vencida < ${fc(c)} THEN d.valor ELSE 0 END), 2) AS vencido,
      ${semanas}
      ROUND(SUM(CASE WHEN d.valor > 0 AND ${dias} >= ${sql.raw(String(7 * SEMANAS_PROYECCION))} THEN d.valor ELSE 0 END), 2) AS posterior,
      ROUND(SUM(CASE WHEN d.valor > 0 AND d.fecha_vencida IS NULL THEN d.valor ELSE 0 END), 2) AS sin_vencimiento,
      ROUND(SUM(CASE WHEN d.valor < 0 THEN d.valor ELSE 0 END), 2) AS notas
    FROM (${detalleEdades(tipo, c)}) d
    GROUP BY d.fk_soc`;
}
