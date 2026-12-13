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
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AlcanceFacturasProveedor,
  condicionAlcance,
} from './facturas-proveedor.repositorio.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const FECHA_HORA = (e: string) => `DATE_FORMAT(${e}, '%Y-%m-%d %H:%i:%s')`;
const FECHA = (e: string) => `DATE_FORMAT(${e}, '%Y-%m-%d')`;
const MONTO = (e: string) => `CAST(${e} AS DECIMAL(24,2))`;

/**
 * Estados de CommandeFournisseur: 0 borrador, 1 validada, 2 aprobada, 3 pedida al proveedor,
 * 4 recibida parcialmente, 5 recibida, 6 y 7 cancelada (antes / después de pedirla), 9 rechazada.
 * Corrige integros: su filtro "Cancelado" solo buscaba el estado 6 y no traía las del 7.
 */
export const ESTADO_ORDEN_SQL = `(CASE o.fk_statut
  WHEN 0 THEN 'borrador' WHEN 1 THEN 'validada' WHEN 2 THEN 'aprobada' WHEN 3 THEN 'pedida'
  WHEN 4 THEN 'recibida_parcial' WHEN 5 THEN 'recibida' WHEN 6 THEN 'cancelada' WHEN 7 THEN 'cancelada'
  WHEN 9 THEN 'rechazada' ELSE 'borrador' END)`;
export const ESTADOS_ORDEN = [
  'borrador',
  'validada',
  'aprobada',
  'pedida',
  'recibida_parcial',
  'recibida',
  'cancelada',
  'rechazada',
] as const;
export type EstadoOrdenCompra = (typeof ESTADOS_ORDEN)[number];

/**
 * Órdenes de venta de las que salió (llx_element_element). Corrige integros: las unía con un LEFT
 * JOIN que repetía la orden de compra una vez por cada orden de venta.
 */
const ORDENES_VENTA = `(SELECT GROUP_CONCAT(c.ref ORDER BY c.ref SEPARATOR ', ')
  FROM ${P}element_element ee JOIN ${P}commande c ON c.rowid = ee.fk_source
  WHERE ee.sourcetype = 'commande' AND ee.targettype = 'order_supplier' AND ee.fk_target = o.rowid)`;

/** Total de las facturas de proveedor hechas desde la orden (no abandonadas). */
const FACTURADO = `COALESCE((SELECT SUM(ff.total_ttc) FROM ${P}element_element ee
  JOIN ${P}facture_fourn ff ON ff.rowid = ee.fk_target
  WHERE ee.sourcetype = 'order_supplier' AND ee.targettype = 'invoice_supplier'
    AND ee.fk_source = o.rowid AND ff.fk_statut <> 3), 0)`;

/**
 * Unidades pedidas y recibidas (recepciones de Dolibarr, llx_receptiondet_batch). Dolibarr guarda
 * el tipo de origen como 'supplier_order' u 'order_supplier' según el camino (y vacío en datos
 * migrados de commande_fournisseur_dispatch): se aceptan todos, como su dispatch.php.
 */
const PEDIDO = `COALESCE((SELECT SUM(d.qty) FROM ${P}commande_fournisseurdet d WHERE d.fk_commande = o.rowid AND d.product_type = 0), 0)`;
const RECIBIDO = `COALESCE((SELECT SUM(rb.qty) FROM ${P}receptiondet_batch rb
  WHERE rb.fk_element = o.rowid AND (rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))), 0)`;
/** Porcentaje recibido de las unidades de producto (0 sin productos). */
const AVANCE_RECEPCION = `(CASE WHEN ${PEDIDO} > 0 THEN LEAST(100, ROUND(${RECIBIDO} * 100 / ${PEDIDO})) ELSE 0 END)`;

/** Indicadores (KPI) del listado de órdenes de compra. Montos: texto decimal. */
export interface ResumenOrdenesCompra {
  ordenes: number;
  borradores: number;
  /** Total de las validadas a recibidas (sin borradores, canceladas ni rechazadas). */
  total: string;
  porAprobar: number;
  montoPorAprobar: string;
  /** Aprobadas, pedidas al proveedor o recibidas en parte. */
  porRecibir: number;
  montoPorRecibir: string;
  /** Recibidas (total o parcial) sin facturar; el monto es lo que falta facturar. */
  porFacturar: number;
  montoPorFacturar: string;
}

/** Fila cruda del resumen (MySQL devuelve los conteos y montos como texto o número). */
interface FilaResumenOrdenes {
  ordenes?: unknown;
  borradores?: unknown;
  total?: unknown;
  por_aprobar?: unknown;
  monto_por_aprobar?: unknown;
  por_recibir?: unknown;
  monto_por_recibir?: unknown;
  por_facturar?: unknown;
  monto_por_facturar?: unknown;
}

/** Columnas del listado (expresiones fijas: el usuario elige campo, operador y valores). */
export const CAMPOS_ORDEN_COMPRA = {
  id: { sql: 'o.rowid', tipo: 'numero' },
  ref: { sql: 'o.ref', tipo: 'texto' },
  refProveedor: { sql: 'o.ref_supplier', tipo: 'texto' },
  tercero: { sql: 's.nom', tipo: 'texto' },
  documento: { sql: 's.siren', tipo: 'texto' },
  fecha: { sql: 'o.date_commande', tipo: 'fecha' },
  entrega: { sql: 'o.date_livraison', tipo: 'fecha' },
  subtotal: { sql: 'o.total_ht', tipo: 'numero' },
  iva: { sql: 'o.total_tva', tipo: 'numero' },
  total: { sql: 'o.total_ttc', tipo: 'numero' },
  facturado: { sql: FACTURADO, tipo: 'numero' },
  facturada: {
    sql: "IF(o.billed = 1, '1', '0')",
    tipo: 'lista',
    valores: ['1', '0'],
  },
  recepcion: { sql: AVANCE_RECEPCION, tipo: 'numero' },
  estado: {
    sql: ESTADO_ORDEN_SQL,
    tipo: 'lista',
    valores: ESTADOS_ORDEN,
  },
  almacen: { sql: 'al.ref', tipo: 'texto' },
  usuario: { sql: 'u.login', tipo: 'texto' },
  creada: { sql: 'o.date_creation', tipo: 'fecha' },
  // Las demás (fourn/commande/list.php y el listado de integros).
  almacenDestino: { sql: 'ald.ref', tipo: 'texto' },
  centroCostos: { sql: 'cc.titulo', tipo: 'texto' },
  ordenesVenta: { sql: ORDENES_VENTA, tipo: 'texto', ordenable: false },
  ciudad: { sql: 'COALESCE(ciu.ciudad, s.town)', tipo: 'texto' },
  validada: { sql: 'o.date_valid', tipo: 'fecha' },
  aprobada: { sql: 'o.date_approve', tipo: 'fecha' },
  modificada: { sql: 'o.tms', tipo: 'fecha' },
  condicionPago: { sql: 'cpt.libelle_facture', tipo: 'texto' },
  modoPago: { sql: 'cp.libelle', tipo: 'texto' },
  proyectoRef: { sql: 'pj.ref', tipo: 'texto' },
  proyecto: { sql: 'pj.title', tipo: 'texto' },
  moneda: { sql: 'o.multicurrency_code', tipo: 'texto' },
  totalMoneda: { sql: 'o.multicurrency_total_ttc', tipo: 'numero' },
  notaPublica: { sql: 'o.note_public', tipo: 'texto', ordenable: false },
  notaPrivada: { sql: 'o.note_private', tipo: 'texto', ordenable: false },
} satisfies Record<string, CampoGrilla>;
export type CampoOrdenCompra = keyof typeof CAMPOS_ORDEN_COMPRA;

/** Expresión del SELECT de las columnas que no están en la fila de siempre. */
export const SELECCION_ADICIONAL_ORDEN: Record<string, string> = {
  almacenDestino: 'ald.ref',
  centroCostos: 'cc.titulo',
  ordenesVenta: ORDENES_VENTA,
  ciudad: 'COALESCE(ciu.ciudad, s.town)',
  validada: FECHA_HORA('o.date_valid'),
  aprobada: FECHA_HORA('o.date_approve'),
  modificada: FECHA_HORA('o.tms'),
  condicionPago: 'cpt.libelle_facture',
  modoPago: 'cp.libelle',
  proyectoRef: 'pj.ref',
  proyecto: 'pj.title',
  moneda: 'o.multicurrency_code',
  totalMoneda: MONTO('o.multicurrency_total_ttc'),
  notaPublica: 'o.note_public',
  notaPrivada: 'o.note_private',
};

const DESDE = sql.raw(`${P}commande_fournisseur o
  LEFT JOIN ${P}commande_fournisseur_extrafields oe ON oe.fk_object = o.rowid
  LEFT JOIN ${P}societe s ON s.rowid = o.fk_soc
  LEFT JOIN ${P}c_country co ON co.rowid = s.fk_pays
  LEFT JOIN ${P}c_ciudades_fe ciu ON co.code = 'CO' AND ciu.rowid = s.town
  LEFT JOIN ${P}c_paiement cp ON cp.id = o.fk_mode_reglement
  LEFT JOIN ${P}c_payment_term cpt ON cpt.rowid = o.fk_cond_reglement
  LEFT JOIN ${P}user u ON u.rowid = o.fk_user_author
  LEFT JOIN ${P}entrepot al ON al.rowid = oe.fk_almacen_compra
  LEFT JOIN ${P}entrepot ald ON ald.rowid = oe.fk_almacen_destino
  LEFT JOIN ${P}integros_centros_costos cc ON cc.rowid = oe.fk_centro_costos
  LEFT JOIN ${P}projet pj ON pj.rowid = o.fk_projet`);

const COLUMNAS = `o.rowid AS id, o.ref, o.ref_supplier, o.fk_soc, s.nom AS tercero, s.siren AS documento,
  ${FECHA('o.date_commande')} AS fecha, ${FECHA('o.date_livraison')} AS entrega,
  ${MONTO('o.total_ht')} AS subtotal, ${MONTO('o.total_tva')} AS iva, ${MONTO('o.total_ttc')} AS total,
  ${MONTO(FACTURADO)} AS facturado, o.billed, ${AVANCE_RECEPCION} AS recepcion,
  ${ESTADO_ORDEN_SQL} AS estado, o.fk_statut, al.ref AS almacen, u.login AS usuario,
  ${FECHA_HORA('o.date_creation')} AS creada`;

export interface OrdenCompraFila {
  id: number;
  ref: string;
  refProveedor: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  /** Fecha del pedido ('Y-m-d'); null mientras no se valida. */
  fecha: string | null;
  entrega: string | null;
  /** Textos decimales (2 decimales). */
  subtotal: string;
  iva: string;
  total: string;
  facturado: string;
  facturada: boolean;
  /** Porcentaje recibido de las unidades de producto. */
  recepcion: number;
  estado: EstadoOrdenCompra;
  /** Estado de Dolibarr (6 y 7 son las dos cancelaciones). */
  estadoDolibarr: number;
  almacen: string | null;
  usuario: string | null;
  creada: string | null;
}

export type FilaListadoOrdenCompra = OrdenCompraFila & Record<string, unknown>;

export interface ColumnasListadoOrdenCompra {
  campos: Record<string, CampoGrilla>;
  seleccion: Record<string, string>;
}

export interface FichaOrdenCompra extends OrdenCompraFila {
  condicionPago: string | null;
  idCondicionPago: number | null;
  modoPago: string | null;
  idModoPago: number | null;
  metodoPedido: string | null;
  cuentaBancaria: string | null;
  proyectoRef: string | null;
  proyecto: string | null;
  moneda: string | null;
  tasaMoneda: string | null;
  almacenDestino: string | null;
  idAlmacen: number | null;
  centroCostos: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  /** Quién y cuándo validó y aprobó (primer y segundo nivel). */
  validada: string | null;
  validadaPor: string | null;
  aprobada: string | null;
  aprobadaPor: string | null;
  aprobada2: string | null;
  aprobada2Por: string | null;
  modificada: string | null;
  recibidaEl: string | null;
  /** Línea (categoría de proveedor) con la que se armó la orden (columna propia del ERP). */
  idLinea: number | null;
  linea: string | null;
  codigoLinea: string | null;
  /** % de descuento global informativo (se aplica en el egreso); null: sin descuento. */
  descuentoGlobal: string | null;
}

function aFila(f: Fila): OrdenCompraFila {
  return {
    id: n(f.id),
    ref: texto(f.ref) ?? '',
    refProveedor: texto(f.ref_supplier),
    idTercero: n(f.fk_soc),
    tercero: texto(f.tercero),
    documento: texto(f.documento),
    fecha: texto(f.fecha),
    entrega: texto(f.entrega),
    subtotal: texto(f.subtotal) ?? '0.00',
    iva: texto(f.iva) ?? '0.00',
    total: texto(f.total) ?? '0.00',
    facturado: texto(f.facturado) ?? '0.00',
    facturada: n(f.billed) === 1,
    recepcion: n(f.recepcion),
    estado: (texto(f.estado) ?? 'borrador') as EstadoOrdenCompra,
    estadoDolibarr: n(f.fk_statut),
    almacen: texto(f.almacen),
    usuario: texto(f.usuario),
    creada: texto(f.creada),
  };
}

/**
 * Órdenes de compra (pedidos a proveedor) de la aplicación web, en consulta: listado, ficha y lo
 * que la rodea (líneas con lo recibido y las precomandas, recepciones, facturas, órdenes de venta
 * de origen, historial de estados y eventos).
 */
@Injectable()
export class OrdenesCompraRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private alcance(a: AlcanceFacturasProveedor): SQL {
    return condicionAlcance(a, 'o', 'oe');
  }

  async consultar(
    c: ConsultaGrilla,
    alcance: AlcanceFacturasProveedor,
    adicionales: ColumnasListadoOrdenCompra,
  ): Promise<{ filas: FilaListadoOrdenCompra[]; total: number }> {
    const campos = { ...CAMPOS_ORDEN_COMPRA, ...adicionales.campos };
    const where = sql`${this.alcance(alcance)} AND ${condicionesGrilla(campos, c.filtros)}`;
    // Los alias son nombres de campo validados (letras, números y _), nunca texto del usuario.
    const extra = Object.entries(adicionales.seleccion)
      .filter(([campo]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(campo))
      .map(([campo, expresion]) => `, ${expresion} AS \`${campo}\``)
      .join('');
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${sql.raw(COLUMNAS + extra)} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql`o.date_creation DESC, o.rowid DESC`, 'o.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    const claves = Object.keys(adicionales.seleccion);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((f) => {
        const fila: FilaListadoOrdenCompra = { ...aFila(f) };
        for (const k of claves) fila[k] = texto(f[k]);
        return fila;
      }),
    };
  }

  /**
   * Indicadores del listado con los mismos filtros (todas las filas, no solo la página): cuántas
   * órdenes y borradores; el total de las que siguen en firme (validadas a recibidas: sin
   * borradores, canceladas ni rechazadas); las que esperan aprobación y las que esperan llegar
   * (aprobadas, pedidas o recibidas en parte), con su total; y lo que falta facturar de las
   * recibidas (total o parcial) sin marcar como facturadas. Lo facturado solo se calcula en esas.
   */
  async resumen(
    c: ConsultaGrilla,
    alcance: AlcanceFacturasProveedor,
    adicionales: ColumnasListadoOrdenCompra,
  ): Promise<ResumenOrdenesCompra> {
    const campos = { ...CAMPOS_ORDEN_COMPRA, ...adicionales.campos };
    const where = sql`${this.alcance(alcance)} AND ${condicionesGrilla(campos, c.filtros)}`;
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS ordenes,
                 COALESCE(SUM(o.fk_statut = 0), 0) AS borradores,
                 CAST(COALESCE(SUM(CASE WHEN o.fk_statut IN (1, 2, 3, 4, 5) THEN o.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS total,
                 COALESCE(SUM(o.fk_statut = 1), 0) AS por_aprobar,
                 CAST(COALESCE(SUM(CASE WHEN o.fk_statut = 1 THEN o.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_por_aprobar,
                 COALESCE(SUM(o.fk_statut IN (2, 3, 4)), 0) AS por_recibir,
                 CAST(COALESCE(SUM(CASE WHEN o.fk_statut IN (2, 3, 4) THEN o.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_por_recibir,
                 COALESCE(SUM(o.fk_statut IN (4, 5) AND o.billed = 0), 0) AS por_facturar,
                 CAST(COALESCE(SUM(CASE WHEN o.fk_statut IN (4, 5) AND o.billed = 0
                   THEN GREATEST(o.total_ttc - ${sql.raw(FACTURADO)}, 0) ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_por_facturar
          FROM ${DESDE} WHERE ${where}`,
    );
    const fila = (r ?? {}) as FilaResumenOrdenes;
    return {
      ordenes: n(fila.ordenes),
      borradores: n(fila.borradores),
      total: texto(fila.total) ?? '0.00',
      porAprobar: n(fila.por_aprobar),
      montoPorAprobar: texto(fila.monto_por_aprobar) ?? '0.00',
      porRecibir: n(fila.por_recibir),
      montoPorRecibir: texto(fila.monto_por_recibir) ?? '0.00',
      porFacturar: n(fila.por_facturar),
      montoPorFacturar: texto(fila.monto_por_facturar) ?? '0.00',
    };
  }

  async ficha(id: number, alcance: AlcanceFacturasProveedor): Promise<FichaOrdenCompra | null> {
    const [f] = await this.filas(
      sql`SELECT ${sql.raw(COLUMNAS)}, cpt.libelle_facture AS condicion, cp.libelle AS modo, o.fk_cond_reglement, o.fk_mode_reglement,
                 im.libelle AS metodo_pedido, ba.label AS cuenta, pj.ref AS proyecto_ref, pj.title AS proyecto,
                 o.multicurrency_code, o.multicurrency_tx, ald.ref AS almacen_destino, oe.fk_almacen_compra,
                 cc.titulo AS centro_costos, o.note_public, o.note_private,
                 o.erp_fk_linea, cl.label AS linea, cl.codigo AS codigo_linea,
                 CAST(o.erp_descuento_global AS CHAR) AS descuento_global,
                 ${sql.raw(FECHA_HORA('o.date_valid'))} AS validada, uv.login AS validada_por,
                 ${sql.raw(FECHA_HORA('o.date_approve'))} AS aprobada, ua.login AS aprobada_por,
                 ${sql.raw(FECHA_HORA('o.date_approve2'))} AS aprobada2, ua2.login AS aprobada2_por,
                 ${sql.raw(FECHA_HORA('o.tms'))} AS modificada, ${sql.raw(FECHA_HORA('o.date_reception'))} AS recibida_el
          FROM ${DESDE}
          LEFT JOIN ${t('c_input_method')} im ON im.rowid = o.fk_input_method
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = o.fk_account
          LEFT JOIN ${t('user')} uv ON uv.rowid = o.fk_user_valid
          LEFT JOIN ${t('user')} ua ON ua.rowid = o.fk_user_approve
          LEFT JOIN ${t('user')} ua2 ON ua2.rowid = o.fk_user_approve2
          LEFT JOIN ${t('categorie')} cl ON cl.rowid = o.erp_fk_linea
          WHERE o.rowid = ${id} AND ${this.alcance(alcance)}`,
    );
    if (!f) return null;
    return {
      ...aFila(f),
      condicionPago: texto(f.condicion),
      idCondicionPago: n(f.fk_cond_reglement) || null,
      modoPago: texto(f.modo),
      idModoPago: n(f.fk_mode_reglement) || null,
      metodoPedido: texto(f.metodo_pedido),
      cuentaBancaria: texto(f.cuenta),
      proyectoRef: texto(f.proyecto_ref),
      proyecto: texto(f.proyecto),
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      almacenDestino: texto(f.almacen_destino),
      idAlmacen: n(f.fk_almacen_compra) || null,
      centroCostos: texto(f.centro_costos),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      validada: texto(f.validada),
      validadaPor: texto(f.validada_por),
      aprobada: texto(f.aprobada),
      aprobadaPor: texto(f.aprobada_por),
      aprobada2: texto(f.aprobada2),
      aprobada2Por: texto(f.aprobada2_por),
      modificada: texto(f.modificada),
      recibidaEl: texto(f.recibida_el),
      idLinea: n(f.erp_fk_linea) || null,
      linea: texto(f.linea),
      codigoLinea: texto(f.codigo_linea),
      // Sin ceros de más ("5.0000" → "5"); 0 es sin descuento.
      descuentoGlobal:
        texto(f.descuento_global) && Number(f.descuento_global) !== 0
          ? Decimal.desdeTexto(String(f.descuento_global)).toString()
          : null,
    };
  }

  /**
   * Lo que el PDF necesita además de la ficha: códigos de la condición y el modo de pago (para
   * traducirlos como Dolibarr), fecha de creación, cuenta bancaria y moneda. El acceso a la orden
   * ya lo verificó la ficha.
   */
  async datosPdf(id: number): Promise<{
    codigoCondicion: string | null;
    condicion: string | null;
    condicionDocumento: string | null;
    codigoModo: string | null;
    modo: string | null;
    creada: string | null;
    banco: string | null;
    numeroCuenta: string | null;
    moneda: string | null;
    /** Correo del proveedor (destinatario propuesto al enviar la orden). */
    correo: string;
  } | null> {
    const [f] = await this.filas(
      sql`SELECT s.email AS correo, cpt.code AS codigo_condicion, cpt.libelle AS condicion, cpt.libelle_facture AS condicion_doc,
                 cp.code AS codigo_modo, cp.libelle AS modo, DATE_FORMAT(o.date_creation, '%Y-%m-%d') AS creada,
                 COALESCE(NULLIF(ba.bank, ''), ba.label) AS banco, ba.number AS numero_cuenta, o.multicurrency_code
          FROM ${t('commande_fournisseur')} o
          LEFT JOIN ${t('societe')} s ON s.rowid = o.fk_soc
          LEFT JOIN ${t('c_payment_term')} cpt ON cpt.rowid = o.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = o.fk_mode_reglement
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = o.fk_account
          WHERE o.rowid = ${id}`,
    );
    if (!f) return null;
    return {
      codigoCondicion: texto(f.codigo_condicion),
      condicion: texto(f.condicion),
      condicionDocumento: texto(f.condicion_doc),
      codigoModo: texto(f.codigo_modo),
      modo: texto(f.modo),
      creada: texto(f.creada),
      banco: texto(f.banco),
      numeroCuenta: texto(f.numero_cuenta),
      moneda: texto(f.multicurrency_code),
      correo: texto(f.correo) ?? '',
    };
  }

  /** Líneas con lo recibido (recepciones) y las precomandas de clientes que cubren. */
  async lineas(id: number) {
    const filas = await this.filas(
      sql`SELECT d.rowid, d.fk_product, COALESCE(NULLIF(d.ref, ''), p.ref) AS ref,
                 COALESCE(NULLIF(d.label, ''), p.label) AS nombre, d.description,
                 ${sql.raw(sqlCodigosBarras('p'))} AS codigos,
                 CAST(d.qty AS DECIMAL(24,4)) AS qty, CAST(d.subprice AS DECIMAL(24,4)) AS pu,
                 CAST(d.subprice_ttc AS DECIMAL(24,4)) AS pu_ttc, CAST(d.remise_percent AS DECIMAL(7,2)) AS descuento,
                 CAST(d.tva_tx AS DECIMAL(7,3)) AS iva, CAST(d.total_ht AS DECIMAL(24,2)) AS subtotal,
                 CAST(d.total_tva AS DECIMAL(24,2)) AS total_iva, CAST(d.total_ttc AS DECIMAL(24,2)) AS total,
                 d.product_type,
                 CAST(COALESCE((SELECT SUM(rb.qty) FROM ${t('receptiondet_batch')} rb
                   WHERE rb.fk_elementdet = d.rowid AND (rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))), 0) AS DECIMAL(24,4)) AS recibido,
                 (SELECT JSON_ARRAYAGG(JSON_OBJECT('ref', pc.ref, 'cliente', sc.nom, 'cantidad', CAST(l.qty AS CHAR)))
                    FROM ${t('integros_precommande_compra_link')} l
                    JOIN ${t('integros_precommande')} pc ON pc.rowid = l.fk_precommande
                    LEFT JOIN ${t('societe')} sc ON sc.rowid = COALESCE(l.fk_soc_cliente, pc.fk_soc)
                   WHERE l.fk_commande_fournisseurdet = d.rowid) AS precomandas
          FROM ${t('commande_fournisseurdet')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_commande = ${id} ORDER BY d.rang, d.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product) || null,
      ref: texto(f.ref),
      nombre: texto(f.nombre),
      codigoBarras: texto(f.codigos),
      descripcion: texto(f.description),
      cantidad: texto(f.qty) ?? '0',
      recibido: texto(f.recibido) ?? '0',
      precio: texto(f.pu) ?? '0',
      precioConImpuestos: texto(f.pu_ttc) ?? '0',
      descuento: texto(f.descuento) ?? '0.00',
      iva: texto(f.iva) ?? '0',
      subtotal: texto(f.subtotal) ?? '0.00',
      totalIva: texto(f.total_iva) ?? '0.00',
      total: texto(f.total) ?? '0.00',
      servicio: n(f.product_type) === 1,
      precomandas: jsonLista(f.precomandas).map((x) => ({
        ref: texto(x.ref) ?? '',
        cliente: texto(x.cliente),
        cantidad: texto(x.cantidad) ?? '0',
      })),
    }));
  }

  /** Recepciones de la orden con lo recibido en cada una. */
  async recepciones(id: number) {
    const filas = await this.filas(
      sql`SELECT r.rowid, r.ref, r.fk_statut, ${sql.raw(FECHA_HORA('COALESCE(r.date_reception, r.date_creation)'))} AS fecha,
                 CAST(SUM(rb.qty) AS DECIMAL(24,4)) AS cantidad,
                 GROUP_CONCAT(DISTINCT e.ref ORDER BY e.ref SEPARATOR ', ') AS bodegas, u.login AS usuario
          FROM ${t('receptiondet_batch')} rb
          JOIN ${t('reception')} r ON r.rowid = rb.fk_reception
          LEFT JOIN ${t('entrepot')} e ON e.rowid = rb.fk_entrepot
          LEFT JOIN ${t('user')} u ON u.rowid = r.fk_user_author
          WHERE rb.fk_element = ${id} AND (rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))
          GROUP BY r.rowid, r.ref, r.fk_statut, r.date_reception, r.date_creation, u.login
          ORDER BY r.rowid`,
    );
    return filas.map((f) => {
      const e = n(f.fk_statut);
      return {
        id: n(f.rowid),
        ref: texto(f.ref) ?? '',
        estado: e === 0 ? 'borrador' : e === 2 ? 'cerrada' : 'validada',
        fecha: texto(f.fecha),
        cantidad: texto(f.cantidad) ?? '0',
        bodegas: texto(f.bodegas),
        usuario: texto(f.usuario),
      } as const;
    });
  }

  /**
   * Lo recibido sin recepción de Dolibarr (dispatch.php del núcleo y erp-node): una fila por
   * despacho, la más reciente primero.
   */
  async despachos(id: number) {
    const filas = await this.filas(
      sql`SELECT rb.rowid, rb.fk_elementdet, ${sql.raw(FECHA_HORA('rb.datec'))} AS fecha,
                 COALESCE(NULLIF(d.ref, ''), p.ref) AS ref, p.label AS nombre,
                 CAST(rb.qty AS DECIMAL(24,4)) AS cantidad, e.ref AS bodega, u.login AS usuario,
                 rb.comment, rb.status
          FROM ${t('receptiondet_batch')} rb
          LEFT JOIN ${t('commande_fournisseurdet')} d ON d.rowid = rb.fk_elementdet
          LEFT JOIN ${t('product')} p ON p.rowid = rb.fk_product
          LEFT JOIN ${t('entrepot')} e ON e.rowid = rb.fk_entrepot
          LEFT JOIN ${t('user')} u ON u.rowid = rb.fk_user
          WHERE rb.fk_element = ${id} AND rb.fk_reception IS NULL
            AND (rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))
          ORDER BY rb.rowid DESC`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      idLinea: n(f.fk_elementdet),
      fecha: texto(f.fecha),
      ref: texto(f.ref),
      nombre: texto(f.nombre),
      cantidad: texto(f.cantidad) ?? '0',
      bodega: texto(f.bodega),
      usuario: texto(f.usuario),
      comentario: texto(f.comment),
      /** SUPPLIER_ORDER_USE_DISPATCH_STATUS: 0 por aprobar, 1 aprobado, 2 rechazado. */
      estado: n(f.status),
    }));
  }

  /** Facturas de proveedor hechas desde la orden. */
  async facturas(id: number, entidad: number) {
    const filas = await this.filas(
      sql`SELECT ff.rowid, ff.ref, ff.ref_supplier, DATE_FORMAT(ff.datef, '%Y-%m-%d') AS fecha,
                 CAST(ff.total_ttc AS DECIMAL(24,2)) AS total, ff.fk_statut, ff.paye
          FROM ${t('element_element')} ee
          JOIN ${t('facture_fourn')} ff ON ff.rowid = ee.fk_target
          WHERE ee.sourcetype = 'order_supplier' AND ee.targettype = 'invoice_supplier'
            AND ee.fk_source = ${id} AND ff.entity IN (0, ${entidad})
          ORDER BY ff.rowid`,
    );
    return filas.map((f) => {
      const e = n(f.fk_statut);
      return {
        id: n(f.rowid),
        ref: texto(f.ref) ?? '',
        refProveedor: texto(f.ref_supplier),
        fecha: texto(f.fecha),
        total: texto(f.total) ?? '0.00',
        estado:
          e === 0
            ? 'borrador'
            : e === 3
              ? 'abandonada'
              : e === 2 || n(f.paye) === 1
                ? 'pagada'
                : 'pendiente',
      } as const;
    });
  }

  /** Órdenes de venta de las que salió la orden de compra. */
  async ordenesVenta(id: number) {
    const filas = await this.filas(
      sql`SELECT c.rowid, c.ref, DATE_FORMAT(c.date_commande, '%Y-%m-%d') AS fecha, s.nom AS cliente,
                 CAST(c.total_ttc AS DECIMAL(24,2)) AS total
          FROM ${t('element_element')} ee
          JOIN ${t('commande')} c ON c.rowid = ee.fk_source
          LEFT JOIN ${t('societe')} s ON s.rowid = c.fk_soc
          WHERE ee.sourcetype = 'commande' AND ee.targettype = 'order_supplier' AND ee.fk_target = ${id}
          ORDER BY c.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      cliente: texto(f.cliente),
      total: texto(f.total) ?? '0.00',
    }));
  }

  /** Historial de cambios de estado (llx_commande_fournisseur_log). */
  /** Proveedores activos para una orden nueva (nombre, alias o documento), como el selector de Dolibarr. */
  async buscarProveedores(q: string, alcance: AlcanceFacturasProveedor) {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const comercial =
      alcance.comercial === null
        ? sql``
        : sql`AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${alcance.comercial})`;
    const filas = await this.filas(
      sql`SELECT s.rowid, s.nom, s.name_alias, s.siren, s.cond_reglement_supplier, s.mode_reglement_supplier
          FROM ${t('societe')} s
          WHERE s.fournisseur = 1 AND s.status = 1 AND s.entity IN (0, ${alcance.entidad}) ${comercial}
            AND (s.nom LIKE ${patron} OR s.name_alias LIKE ${patron} OR s.siren LIKE ${patron}
                 OR s.code_fournisseur LIKE ${patron})
          ORDER BY s.nom LIMIT 20`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      alias: texto(f.name_alias),
      documento: texto(f.siren),
      condicionPago: n(f.cond_reglement_supplier) || null,
      modoPago: n(f.mode_reglement_supplier) || null,
    }));
  }

  /**
   * Productos que se compran (ref, nombre, código de barras o ref del proveedor), primero los que
   * el proveedor tiene en su lista de precios, con su precio unitario (la tarifa de cantidad 1).
   */
  async buscarProductos(q: string, idProveedor: number, entidad: number) {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const tarifa = sql`(SELECT pfp.rowid FROM ${t('product_fournisseur_price')} pfp
      WHERE pfp.fk_product = p.rowid AND pfp.fk_soc = ${idProveedor} AND pfp.entity IN (0, ${entidad})
        AND COALESCE(pfp.status, 1) = 1
      ORDER BY pfp.quantity, pfp.unitprice LIMIT 1)`;
    const filas = await this.filas(
      sql`SELECT x.*, CAST(pf.unitprice AS DECIMAL(24,8)) AS precio, CAST(pf.tva_tx AS CHAR) AS iva_tarifa,
                 CAST(pf.remise_percent AS CHAR) AS descuento, pf.ref_fourn,
                 CAST(pf.quantity AS CHAR) AS minimo
          FROM (SELECT p.rowid, p.ref, p.label, p.barcode, CAST(p.tva_tx AS CHAR) AS iva,
                       p.fk_product_type, ${tarifa} AS id_tarifa
                FROM ${t('product')} p
                WHERE p.tobuy = 1 AND p.entity IN (0, ${entidad})
                  AND (p.ref LIKE ${patron} OR p.label LIKE ${patron} OR p.barcode LIKE ${patron}
                       OR EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} r
                                  WHERE r.fk_product = p.rowid AND r.fk_soc = ${idProveedor} AND r.ref_fourn LIKE ${patron}))
                ORDER BY (${tarifa}) IS NULL, p.ref LIMIT 30) x
          LEFT JOIN ${t('product_fournisseur_price')} pf ON pf.rowid = x.id_tarifa
          ORDER BY x.id_tarifa IS NULL, x.ref`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      codigoBarras: texto(f.barcode),
      servicio: n(f.fk_product_type) === 1,
      iva: texto(f.iva_tarifa) ?? texto(f.iva) ?? '0',
      tarifa: f.id_tarifa
        ? {
            precio: texto(f.precio) ?? '0',
            descuento: texto(f.descuento) ?? '0',
            refProveedor: texto(f.ref_fourn),
            cantidadMinima: texto(f.minimo) ?? '1',
          }
        : null,
    }));
  }

  /** Condiciones y modos de pago activos (diccionarios de Dolibarr). */
  async opcionesPago() {
    const [condiciones, modos] = await Promise.all([
      this.filas(
        sql`SELECT rowid, libelle_facture AS nombre FROM ${t('c_payment_term')} WHERE active = 1 ORDER BY sortorder, rowid`,
      ),
      this.filas(
        sql`SELECT id, libelle AS nombre FROM ${t('c_paiement')} WHERE active = 1 ORDER BY libelle`,
      ),
    ]);
    return {
      condiciones: condiciones.map((f) => ({ id: n(f.rowid), nombre: texto(f.nombre) ?? '' })),
      modos: modos.map((f) => ({ id: n(f.id), nombre: texto(f.nombre) ?? '' })),
    };
  }

  async historial(id: number) {
    const filas = await this.filas(
      sql`SELECT l.rowid, ${sql.raw(FECHA_HORA('l.datelog'))} AS fecha, l.fk_statut, l.comment, u.login
          FROM ${t('commande_fournisseur_log')} l
          LEFT JOIN ${t('user')} u ON u.rowid = l.fk_user
          WHERE l.fk_commande = ${id} ORDER BY l.datelog, l.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      fecha: texto(f.fecha),
      estadoDolibarr: n(f.fk_statut),
      comentario: texto(f.comment),
      usuario: texto(f.login),
    }));
  }

  /** Eventos de la agenda de la orden; `soloDe`: solo los del usuario. */
  async eventos(id: number, soloDe: number | null, desde: number, cantidad: number) {
    const propio =
      soloDe === null
        ? sql``
        : sql`AND (a.fk_user_author = ${soloDe} OR a.fk_user_action = ${soloDe} OR EXISTS (
              SELECT 1 FROM ${t('actioncomm_resources')} r
              WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${soloDe}))`;
    const donde = sql`a.fk_element = ${id} AND a.elementtype = 'order_supplier' ${propio}`;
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

/** JSON_ARRAYAGG (mysql2 lo entrega como texto u objeto según la versión). */
function jsonLista(v: unknown): Array<Record<string, unknown>> {
  let lista: unknown = v;
  if (typeof v === 'string') {
    try {
      lista = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(lista) ? (lista as Array<Record<string, unknown>>) : [];
}
