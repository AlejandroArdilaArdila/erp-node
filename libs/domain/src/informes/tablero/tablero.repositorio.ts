import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { Rango } from './periodos.js';

/**
 * Consultas del tablero de inicio de la aplicación web (reemplaza los widgets de la página de
 * inicio de Dolibarr, `core/boxes/box_*.php`). Solo lectura.
 *
 * Es un informe: cruza tablas de varios dominios (facturas, terceros, productos, stock, POS) como
 * el resto del dominio `informes`; no escribe en ninguna.
 *
 * Criterios comunes (corrigen a los widgets de Dolibarr):
 *  - "Venta" = factura validada o pagada (fk_statut 1 o 2; sin borradores ni abandonadas) de tipo
 *    estándar, reemplazo o nota crédito; la nota crédito RESTA (Dolibarr sumaba solo estándar en
 *    unos widgets y todo en otros). Importe con impuestos (total_ttc), el que ve el cajero.
 *  - Fechas como rango `[desde, hasta)` sobre la columna, nunca `DATE(col) = ?`.
 *  - Montos como DECIMAL de MySQL y texto en JSON (exactos), nunca float.
 */
const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/** Facturas que cuentan como venta. */
const ES_VENTA = sql`f.fk_statut IN (1, 2) AND f.type IN (0, 1, 2)`;
/** Total con impuestos de la factura; la nota crédito siempre en negativo. */
const VENTA_TTC = sql`(CASE WHEN f.type = 2 THEN -ABS(f.total_ttc) ELSE f.total_ttc END)`;
/** Dinero como texto exacto con 2 decimales. */
const dinero = (expr: SQL) => sql`CAST(IFNULL(${expr}, 0) AS DECIMAL(24,2))`;

/** Saldo pendiente de una factura de cliente: total − pagos − créditos aplicados. */
const SALDO_CLIENTE = sql`(f.total_ttc
  - IFNULL((SELECT SUM(pf.amount) FROM ${t('paiement_facture')} pf WHERE pf.fk_facture = f.rowid), 0)
  - IFNULL((SELECT SUM(re.amount_ttc) FROM ${t('societe_remise_except')} re WHERE re.fk_facture = f.rowid), 0))`;
/** Factura de cliente pendiente de pago (validada, no pagada, no nota crédito). */
const PENDIENTE_CLIENTE = sql`f.fk_statut = 1 AND f.paye = 0 AND f.type IN (0, 1, 3)`;

const SALDO_PROVEEDOR = sql`(ff.total_ttc
  - IFNULL((SELECT SUM(pf.amount) FROM ${t('paiementfourn_facturefourn')} pf WHERE pf.fk_facturefourn = ff.rowid), 0)
  - IFNULL((SELECT SUM(re.amount_ttc) FROM ${t('societe_remise_except')} re WHERE re.fk_invoice_supplier = ff.rowid), 0))`;
const PENDIENTE_PROVEEDOR = sql`ff.fk_statut = 1 AND ff.paye = 0 AND ff.type IN (0, 1, 3)`;

/**
 * Tercero genérico de las ventas sin cliente identificado: el "Consumidor final" que usa el POS
 * (mismo criterio que terceros: por nombre, sin distinguir mayúsculas) o el NIT genérico de la DIAN.
 */
const ES_CONSUMIDOR_FINAL = sql`(s.nom = 'Consumidor final' OR s.siren = '222222222222')`;

/** "Nombre Apellido" o login del usuario `u`. */
const NOMBRE_USUARIO = sql`COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.firstname, u.lastname)), ''), u.login)`;

export interface TotalVentas {
  total: string;
  cantidad: number;
}
export interface PuntoSerie {
  clave: string;
  total: string;
  cantidad: number;
}
export interface FacturaResumen {
  id: number;
  ref: string;
  idTercero: number | null;
  tercero: string | null;
  fecha: string | null;
  vence: string | null;
  total: string;
  saldo: string;
  estado: number;
  pagada: boolean;
}
export interface Cartera {
  total: string;
  cantidad: number;
  vencido: string;
  cantidadVencidas: number;
}
export interface ClienteCupo {
  id: number;
  nombre: string;
  cupo: string;
  saldo: string;
}
export interface DocumentoResumen {
  id: number;
  ref: string;
  tercero: string | null;
  fecha: string | null;
  total: string;
  estado: number;
}
export interface ResumenDocumentos {
  cantidad: number;
  total: string;
  recientes: DocumentoResumen[];
}
export interface TerceroRanking {
  id: number;
  nombre: string;
  total: string;
  facturas: number;
}
export interface TerceroReciente {
  id: number;
  nombre: string;
  fecha: string | null;
  cliente: boolean;
  proveedor: boolean;
  prospecto: boolean;
}
export interface ProductoRanking {
  id: number;
  ref: string;
  nombre: string;
  cantidad: string;
  total: string;
}
export interface ProductoStock {
  id: number;
  ref: string;
  nombre: string;
  stock: string;
  minimo: string | null;
}
export interface MovimientoStock {
  id: number;
  fecha: string;
  idProducto: number;
  ref: string | null;
  producto: string | null;
  almacen: string | null;
  cantidad: string;
  etiqueta: string | null;
  usuario: string | null;
}
export interface ResumenMovimientos {
  entradas: number;
  unidadesEntrada: string;
  salidas: number;
  unidadesSalida: string;
}
export interface MedioPago {
  medio: string;
  total: string;
  pagos: number;
}
export interface CajaAbierta {
  id: number;
  usuario: string;
  apertura: string;
  base: string;
  ventas: string;
  facturas: number;
}
export interface CierresDelDia {
  cantidad: number;
  total: string;
}
export interface EstadoDian {
  estado: number;
  cantidad: number;
}
export interface DocumentoDian {
  idFactura: number;
  ref: string | null;
  tercero: string | null;
  fecha: string;
  estado: number;
  mensaje: string | null;
}
export interface EventoAgenda {
  id: number;
  titulo: string;
  inicio: string;
  fin: string | null;
  diaCompleto: boolean;
  porcentaje: number;
  lugar: string | null;
  tercero: string | null;
  responsable: string | null;
}
export interface Cumpleanos {
  id: number;
  nombre: string;
  fecha: string;
}
export interface IngresoUsuario {
  id: number;
  nombre: string;
  fecha: string;
  admin: boolean;
}
export interface EventoSistema {
  id: number;
  fecha: string;
  codigo: string | null;
  titulo: string;
  usuario: string | null;
}

type Fila = Record<string, unknown>;
/** Texto de un valor de MySQL (texto, número o DECIMAL en texto); '' si es NULL. */
const aTexto = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'bigint'
      ? `${v}`
      : v === null || v === undefined
        ? ''
        : JSON.stringify(v);
const texto = (v: unknown): string | null => (v === null || v === undefined ? null : aTexto(v));
const n = (v: unknown): number => Number(v ?? 0);
const monto = (v: unknown): string => (v === null || v === undefined ? '0.00' : aTexto(v));

@Injectable()
export class TableroRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [resultado] = await this.db.execute(consulta);
    return resultado as unknown as Fila[];
  }

  // ── Ventas ────────────────────────────────────────────────────────────────────────────────

  /** Ventas por fecha de factura (datef) en el rango. */
  async ventas(r: Rango): Promise<TotalVentas> {
    const [f] = await this.filas(sql`
      SELECT ${dinero(sql`SUM(${VENTA_TTC})`)} AS total, COUNT(*) AS cantidad
      FROM ${t('facture')} f
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta}`);
    return { total: monto(f?.total), cantidad: n(f?.cantidad) };
  }

  /**
   * Ventas del día `r` creadas antes de `limite` (hora de creación): para comparar con otro día
   * "hasta la misma hora".
   */
  async ventasHastaHora(r: Rango, limite: string): Promise<TotalVentas> {
    const [f] = await this.filas(sql`
      SELECT ${dinero(sql`SUM(${VENTA_TTC})`)} AS total, COUNT(*) AS cantidad
      FROM ${t('facture')} f
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta} AND f.datec < ${limite}`);
    return { total: monto(f?.total), cantidad: n(f?.cantidad) };
  }

  /** Ventas por mes ('YYYY-MM') en el rango. */
  async ventasPorMes(r: Rango): Promise<PuntoSerie[]> {
    const filas = await this.filas(sql`
      SELECT DATE_FORMAT(f.datef, '%Y-%m') AS clave, ${dinero(sql`SUM(${VENTA_TTC})`)} AS total,
             COUNT(*) AS cantidad
      FROM ${t('facture')} f
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta}
      GROUP BY clave ORDER BY clave`);
    return filas.map((f) => ({
      clave: aTexto(f.clave),
      total: monto(f.total),
      cantidad: n(f.cantidad),
    }));
  }

  /** Ventas por hora de creación ('00'…'23') en el rango. */
  async ventasPorHora(r: Rango): Promise<PuntoSerie[]> {
    const filas = await this.filas(sql`
      SELECT DATE_FORMAT(f.datec, '%H') AS clave, ${dinero(sql`SUM(${VENTA_TTC})`)} AS total,
             COUNT(*) AS cantidad
      FROM ${t('facture')} f
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta}
      GROUP BY clave ORDER BY clave`);
    return filas.map((f) => ({
      clave: aTexto(f.clave),
      total: monto(f.total),
      cantidad: n(f.cantidad),
    }));
  }

  /**
   * Recaudo por medio de pago (pagos de clientes con fecha en el rango). El POS guarda en
   * `fk_paiement` el id de la cuenta (llx_bank_account: "Efectivo", "CREDIBANCO"…) y no el de
   * llx_c_paiement; los pagos de facturas del POS (con fk_apertura) toman el nombre de la cuenta.
   */
  async recaudoPorMedio(r: Rango): Promise<MedioPago[]> {
    const filas = await this.filas(sql`
      SELECT x.medio, ${dinero(sql`SUM(x.monto)`)} AS total, COUNT(*) AS pagos
      FROM (
        SELECT p.rowid, p.amount AS monto,
               CASE WHEN MAX(fe.fk_apertura) IS NOT NULL
                    THEN COALESCE(MAX(ba.label), CONCAT('Medio ', p.fk_paiement))
                    ELSE COALESCE(MAX(cp.libelle), MAX(ba.label), 'Sin medio') END AS medio
        FROM ${t('paiement')} p
        JOIN ${t('paiement_facture')} pf ON pf.fk_paiement = p.rowid
        LEFT JOIN ${t('facture_extrafields')} fe ON fe.fk_object = pf.fk_facture
        LEFT JOIN ${t('bank_account')} ba ON ba.rowid = p.fk_paiement
        LEFT JOIN ${t('c_paiement')} cp ON cp.id = p.fk_paiement
        WHERE p.datep >= ${r.desde} AND p.datep < ${r.hasta}
        GROUP BY p.rowid, p.amount, p.fk_paiement
      ) x
      GROUP BY x.medio ORDER BY SUM(x.monto) DESC`);
    return filas.map((f) => ({ medio: aTexto(f.medio), total: monto(f.total), pagos: n(f.pagos) }));
  }

  // ── Facturas de clientes ─────────────────────────────────────────────────────────────────

  async cartera(hoy: string): Promise<Cartera> {
    const [f] = await this.filas(sql`
      SELECT ${dinero(sql`SUM(x.saldo)`)} AS total, COUNT(*) AS cantidad,
             ${dinero(sql`SUM(CASE WHEN x.vence < ${hoy} THEN x.saldo END)`)} AS vencido,
             SUM(x.vence < ${hoy}) AS vencidas
      FROM (SELECT ${SALDO_CLIENTE} AS saldo, f.date_lim_reglement AS vence
            FROM ${t('facture')} f WHERE ${PENDIENTE_CLIENTE}) x`);
    return {
      total: monto(f?.total),
      cantidad: n(f?.cantidad),
      vencido: monto(f?.vencido),
      cantidadVencidas: n(f?.vencidas),
    };
  }

  private facturaResumen(f: Fila): FacturaResumen {
    return {
      id: n(f.id),
      ref: aTexto(f.ref),
      idTercero: f.idTercero === null ? null : n(f.idTercero),
      tercero: texto(f.tercero),
      fecha: texto(f.fecha),
      vence: texto(f.vence),
      total: monto(f.total),
      saldo: monto(f.saldo),
      estado: n(f.estado),
      pagada: n(f.pagada) === 1,
    };
  }

  /** Últimas facturas validadas (por fecha de validación, luego id). */
  async ultimasFacturas(limite: number): Promise<FacturaResumen[]> {
    const filas = await this.filas(sql`
      SELECT f.rowid AS id, f.ref, f.fk_soc AS idTercero, s.nom AS tercero,
             DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
             DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vence,
             ${dinero(VENTA_TTC)} AS total,
             ${dinero(sql`CASE WHEN f.paye = 0 AND f.type IN (0, 1, 3) THEN ${SALDO_CLIENTE} ELSE 0 END`)} AS saldo,
             f.fk_statut AS estado, f.paye AS pagada
      FROM ${t('facture')} f
      LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
      WHERE f.fk_statut IN (1, 2)
      ORDER BY f.rowid DESC
      LIMIT ${limite}`);
    return filas.map((f) => this.facturaResumen(f));
  }

  /** Facturas pendientes de pago, la más vencida primero. */
  async facturasPendientes(limite: number): Promise<FacturaResumen[]> {
    const filas = await this.filas(sql`
      SELECT f.rowid AS id, f.ref, f.fk_soc AS idTercero, s.nom AS tercero,
             DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
             DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vence,
             ${dinero(sql`f.total_ttc`)} AS total, ${dinero(SALDO_CLIENTE)} AS saldo,
             f.fk_statut AS estado, f.paye AS pagada
      FROM ${t('facture')} f
      LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
      WHERE ${PENDIENTE_CLIENTE}
      ORDER BY f.date_lim_reglement IS NULL, f.date_lim_reglement, f.rowid
      LIMIT ${limite}`);
    return filas.map((f) => this.facturaResumen(f));
  }

  /** Clientes cuyo saldo pendiente supera el cupo de crédito (outstanding_limit). */
  async clientesSobreCupo(limite: number): Promise<ClienteCupo[]> {
    const filas = await this.filas(sql`
      SELECT s.rowid AS id, s.nom AS nombre, ${dinero(sql`s.outstanding_limit`)} AS cupo,
             ${dinero(sql`SUM(${SALDO_CLIENTE})`)} AS saldo
      FROM ${t('facture')} f
      JOIN ${t('societe')} s ON s.rowid = f.fk_soc
      WHERE ${PENDIENTE_CLIENTE} AND s.outstanding_limit > 0
      GROUP BY s.rowid, s.nom, s.outstanding_limit
      HAVING SUM(${SALDO_CLIENTE}) > s.outstanding_limit
      ORDER BY SUM(${SALDO_CLIENTE}) - s.outstanding_limit DESC
      LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      nombre: aTexto(f.nombre),
      cupo: monto(f.cupo),
      saldo: monto(f.saldo),
    }));
  }

  // ── Proveedores ──────────────────────────────────────────────────────────────────────────

  async cuentasPorPagar(hoy: string): Promise<Cartera> {
    const [f] = await this.filas(sql`
      SELECT ${dinero(sql`SUM(x.saldo)`)} AS total, COUNT(*) AS cantidad,
             ${dinero(sql`SUM(CASE WHEN x.vence < ${hoy} THEN x.saldo END)`)} AS vencido,
             SUM(x.vence < ${hoy}) AS vencidas
      FROM (SELECT ${SALDO_PROVEEDOR} AS saldo, ff.date_lim_reglement AS vence
            FROM ${t('facture_fourn')} ff WHERE ${PENDIENTE_PROVEEDOR}) x`);
    return {
      total: monto(f?.total),
      cantidad: n(f?.cantidad),
      vencido: monto(f?.vencido),
      cantidadVencidas: n(f?.vencidas),
    };
  }

  /** Facturas de proveedor pendientes de pago, la más vencida primero. */
  async facturasProveedorPendientes(limite: number): Promise<FacturaResumen[]> {
    const filas = await this.filas(sql`
      SELECT ff.rowid AS id, COALESCE(NULLIF(ff.ref_supplier, ''), ff.ref) AS ref,
             ff.fk_soc AS idTercero, s.nom AS tercero,
             DATE_FORMAT(ff.datef, '%Y-%m-%d') AS fecha,
             DATE_FORMAT(ff.date_lim_reglement, '%Y-%m-%d') AS vence,
             ${dinero(sql`ff.total_ttc`)} AS total, ${dinero(SALDO_PROVEEDOR)} AS saldo,
             ff.fk_statut AS estado, ff.paye AS pagada
      FROM ${t('facture_fourn')} ff
      LEFT JOIN ${t('societe')} s ON s.rowid = ff.fk_soc
      WHERE ${PENDIENTE_PROVEEDOR}
      ORDER BY ff.date_lim_reglement IS NULL, ff.date_lim_reglement, ff.rowid
      LIMIT ${limite}`);
    return filas.map((f) => this.facturaResumen(f));
  }

  /** Compras (facturas de proveedor validadas o pagadas) por mes en el rango. */
  async comprasPorMes(r: Rango): Promise<PuntoSerie[]> {
    const filas = await this.filas(sql`
      SELECT DATE_FORMAT(ff.datef, '%Y-%m') AS clave,
             ${dinero(sql`SUM(CASE WHEN ff.type = 2 THEN -ABS(ff.total_ttc) ELSE ff.total_ttc END)`)} AS total,
             COUNT(*) AS cantidad
      FROM ${t('facture_fourn')} ff
      WHERE ff.fk_statut IN (1, 2) AND ff.type IN (0, 1, 2)
        AND ff.datef >= ${r.desde} AND ff.datef < ${r.hasta}
      GROUP BY clave ORDER BY clave`);
    return filas.map((f) => ({
      clave: aTexto(f.clave),
      total: monto(f.total),
      cantidad: n(f.cantidad),
    }));
  }

  // ── Documentos comerciales (presupuestos y pedidos) ──────────────────────────────────────

  private async documentos(
    tabla: string,
    alias: string,
    fecha: string,
    condicion: SQL,
    limite: number,
  ): Promise<ResumenDocumentos> {
    const a = sql.raw(alias);
    const desde = sql`${t(tabla)} ${a} LEFT JOIN ${t('societe')} s ON s.rowid = ${a}.fk_soc`;
    const [resumen, recientes] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS cantidad, ${dinero(sql`SUM(${a}.total_ttc)`)} AS total
                     FROM ${t(tabla)} ${a} WHERE ${condicion}`),
      this.filas(sql`
        SELECT ${a}.rowid AS id, ${a}.ref, s.nom AS tercero,
               DATE_FORMAT(${sql.raw(`${alias}.${fecha}`)}, '%Y-%m-%d') AS fecha,
               ${dinero(sql`${a}.total_ttc`)} AS total, ${a}.fk_statut AS estado
        FROM ${desde} WHERE ${condicion}
        ORDER BY ${a}.rowid DESC LIMIT ${limite}`),
    ]);
    return {
      cantidad: n(resumen[0]?.cantidad),
      total: monto(resumen[0]?.total),
      recientes: recientes.map((f) => ({
        id: n(f.id),
        ref: aTexto(f.ref),
        tercero: texto(f.tercero),
        fecha: texto(f.fecha),
        total: monto(f.total),
        estado: n(f.estado),
      })),
    };
  }

  /** Presupuestos validados (abiertos, sin firmar). */
  presupuestosAbiertos(limite: number): Promise<ResumenDocumentos> {
    return this.documentos('propal', 'p', 'datep', sql`p.fk_statut = 1`, limite);
  }

  /** Presupuestos abiertos cuya validez ya terminó. */
  async presupuestosVencidos(hoy: string): Promise<number> {
    const [f] = await this.filas(sql`
      SELECT COUNT(*) AS cantidad FROM ${t('propal')} p
      WHERE p.fk_statut = 1 AND p.fin_validite < ${hoy}`);
    return n(f?.cantidad);
  }

  /** Pedidos de venta validados o en proceso (por entregar). */
  pedidosPorEntregar(limite: number): Promise<ResumenDocumentos> {
    return this.documentos('commande', 'c', 'date_commande', sql`c.fk_statut IN (1, 2)`, limite);
  }

  /** Pedidos de venta entregados que no se han facturado. */
  pedidosPorFacturar(limite: number): Promise<ResumenDocumentos> {
    return this.documentos(
      'commande',
      'c',
      'date_commande',
      sql`c.fk_statut = 3 AND c.facture = 0`,
      limite,
    );
  }

  /** Pedidos a proveedor enviados o recibidos en parte (por recibir). */
  pedidosProveedorPorRecibir(limite: number): Promise<ResumenDocumentos> {
    return this.documentos(
      'commande_fournisseur',
      'cf',
      'date_commande',
      sql`cf.fk_statut IN (3, 4)`,
      limite,
    );
  }

  /** Pedidos a proveedor validados que esperan aprobación. */
  pedidosProveedorPorAprobar(limite: number): Promise<ResumenDocumentos> {
    return this.documentos(
      'commande_fournisseur',
      'cf',
      'date_creation',
      sql`cf.fk_statut = 1`,
      limite,
    );
  }

  // ── Terceros ─────────────────────────────────────────────────────────────────────────────

  /**
   * Clientes que más compraron en el rango, sin el consumidor final (el cliente genérico del POS
   * se llevaría casi todo el ranking en un comercio minorista; su venta va aparte).
   */
  async mejoresClientes(r: Rango, limite: number): Promise<TerceroRanking[]> {
    const filas = await this.filas(sql`
      SELECT s.rowid AS id, s.nom AS nombre, ${dinero(sql`SUM(${VENTA_TTC})`)} AS total,
             COUNT(*) AS facturas
      FROM ${t('facture')} f
      JOIN ${t('societe')} s ON s.rowid = f.fk_soc
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta}
        AND NOT ${ES_CONSUMIDOR_FINAL}
      GROUP BY s.rowid, s.nom
      ORDER BY SUM(${VENTA_TTC}) DESC
      LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      nombre: aTexto(f.nombre),
      total: monto(f.total),
      facturas: n(f.facturas),
    }));
  }

  /** Ventas al consumidor final en el rango. */
  async ventasConsumidorFinal(r: Rango): Promise<TotalVentas> {
    const [f] = await this.filas(sql`
      SELECT ${dinero(sql`SUM(${VENTA_TTC})`)} AS total, COUNT(*) AS cantidad
      FROM ${t('facture')} f
      JOIN ${t('societe')} s ON s.rowid = f.fk_soc
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta} AND ${ES_CONSUMIDOR_FINAL}`);
    return { total: monto(f?.total), cantidad: n(f?.cantidad) };
  }

  /** Terceros creados en el rango (clientes, prospectos y proveedores). */
  async tercerosCreados(r: Rango): Promise<number> {
    const [f] = await this.filas(sql`
      SELECT COUNT(*) AS cantidad FROM ${t('societe')} s
      WHERE s.datec >= ${r.desde} AND s.datec < ${r.hasta}`);
    return n(f?.cantidad);
  }

  async ultimosTerceros(limite: number): Promise<TerceroReciente[]> {
    const filas = await this.filas(sql`
      SELECT s.rowid AS id, s.nom AS nombre, DATE_FORMAT(s.datec, '%Y-%m-%d %H:%i:%s') AS fecha,
             s.client AS cliente, s.fournisseur AS proveedor
      FROM ${t('societe')} s
      ORDER BY s.rowid DESC LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      nombre: aTexto(f.nombre),
      fecha: texto(f.fecha),
      cliente: [1, 3].includes(n(f.cliente)),
      prospecto: [2, 3].includes(n(f.cliente)),
      proveedor: n(f.proveedor) === 1,
    }));
  }

  // ── Productos y stock ────────────────────────────────────────────────────────────────────

  /** Productos más vendidos en el rango, por importe (las notas crédito restan). */
  async productosMasVendidos(r: Rango, limite: number): Promise<ProductoRanking[]> {
    const filas = await this.filas(sql`
      SELECT p.rowid AS id, p.ref, p.label AS nombre,
             CAST(SUM(CASE WHEN f.type = 2 THEN -ABS(d.qty) ELSE d.qty END) AS DECIMAL(24,2)) AS cantidad,
             ${dinero(sql`SUM(CASE WHEN f.type = 2 THEN -ABS(d.total_ttc) ELSE d.total_ttc END)`)} AS total
      FROM ${t('facturedet')} d
      JOIN ${t('facture')} f ON f.rowid = d.fk_facture
      JOIN ${t('product')} p ON p.rowid = d.fk_product
      WHERE ${ES_VENTA} AND f.datef >= ${r.desde} AND f.datef < ${r.hasta}
      GROUP BY p.rowid, p.ref, p.label
      ORDER BY SUM(CASE WHEN f.type = 2 THEN -ABS(d.total_ttc) ELSE d.total_ttc END) DESC
      LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      ref: aTexto(f.ref),
      nombre: aTexto(f.nombre),
      cantidad: monto(f.cantidad),
      total: monto(f.total),
    }));
  }

  /** Stock real de cada producto almacenable (suma de llx_product_stock, no la caché p.stock). */
  private readonly stockProducto = sql`
    FROM ${t('product')} p
    LEFT JOIN (SELECT ps.fk_product, SUM(ps.reel) AS reel FROM ${t('product_stock')} ps
               GROUP BY ps.fk_product) st ON st.fk_product = p.rowid
    WHERE p.fk_product_type = 0 AND (p.tosell = 1 OR p.tobuy = 1)`;

  /** Productos por debajo de su stock mínimo (seuil_stock_alerte), con mayor faltante primero. */
  async productosBajoMinimo(
    limite: number,
  ): Promise<{ cantidad: number; productos: ProductoStock[] }> {
    const condicion = sql`p.seuil_stock_alerte > 0 AND IFNULL(st.reel, 0) < p.seuil_stock_alerte`;
    const [conteo, productos] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS cantidad ${this.stockProducto} AND ${condicion}`),
      this.filas(sql`
        SELECT p.rowid AS id, p.ref, p.label AS nombre,
               CAST(IFNULL(st.reel, 0) AS DECIMAL(24,2)) AS stock,
               CAST(p.seuil_stock_alerte AS DECIMAL(24,2)) AS minimo
        ${this.stockProducto} AND ${condicion}
        ORDER BY p.seuil_stock_alerte - IFNULL(st.reel, 0) DESC LIMIT ${limite}`),
    ]);
    return { cantidad: n(conteo[0]?.cantidad), productos: productos.map(aProductoStock) };
  }

  /** Productos con stock negativo (vendidos sin existencias): el más negativo primero. */
  async productosStockNegativo(
    limite: number,
  ): Promise<{ cantidad: number; productos: ProductoStock[] }> {
    const condicion = sql`st.reel < 0`;
    const [conteo, productos] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS cantidad ${this.stockProducto} AND ${condicion}`),
      this.filas(sql`
        SELECT p.rowid AS id, p.ref, p.label AS nombre, CAST(st.reel AS DECIMAL(24,2)) AS stock,
               CAST(NULLIF(p.seuil_stock_alerte, 0) AS DECIMAL(24,2)) AS minimo
        ${this.stockProducto} AND ${condicion}
        ORDER BY st.reel LIMIT ${limite}`),
    ]);
    return { cantidad: n(conteo[0]?.cantidad), productos: productos.map(aProductoStock) };
  }

  async resumenMovimientos(r: Rango): Promise<ResumenMovimientos> {
    const [f] = await this.filas(sql`
      SELECT SUM(m.value > 0) AS entradas,
             CAST(IFNULL(SUM(CASE WHEN m.value > 0 THEN m.value END), 0) AS DECIMAL(24,2)) AS unidadesEntrada,
             SUM(m.value < 0) AS salidas,
             CAST(IFNULL(SUM(CASE WHEN m.value < 0 THEN -m.value END), 0) AS DECIMAL(24,2)) AS unidadesSalida
      FROM ${t('stock_mouvement')} m
      WHERE m.datem >= ${r.desde} AND m.datem < ${r.hasta}`);
    return {
      entradas: n(f?.entradas),
      unidadesEntrada: monto(f?.unidadesEntrada),
      salidas: n(f?.salidas),
      unidadesSalida: monto(f?.unidadesSalida),
    };
  }

  async ultimosMovimientos(limite: number): Promise<MovimientoStock[]> {
    const filas = await this.filas(sql`
      SELECT m.rowid AS id, DATE_FORMAT(m.datem, '%Y-%m-%d %H:%i:%s') AS fecha,
             m.fk_product AS idProducto, p.ref, p.label AS producto, e.ref AS almacen,
             CAST(m.value AS DECIMAL(24,2)) AS cantidad, m.label AS etiqueta,
             ${NOMBRE_USUARIO} AS usuario
      FROM ${t('stock_mouvement')} m
      LEFT JOIN ${t('product')} p ON p.rowid = m.fk_product
      LEFT JOIN ${t('entrepot')} e ON e.rowid = m.fk_entrepot
      LEFT JOIN ${t('user')} u ON u.rowid = m.fk_user_author
      ORDER BY m.rowid DESC LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      fecha: aTexto(f.fecha),
      idProducto: n(f.idProducto),
      ref: texto(f.ref),
      producto: texto(f.producto),
      almacen: texto(f.almacen),
      cantidad: monto(f.cantidad),
      etiqueta: texto(f.etiqueta),
      usuario: texto(f.usuario),
    }));
  }

  // ── POS ──────────────────────────────────────────────────────────────────────────────────

  /** Cajas abiertas (estado 1) con lo vendido en esa apertura. */
  async cajasAbiertas(): Promise<CajaAbierta[]> {
    const filas = await this.filas(sql`
      SELECT a.rowid AS id, ${NOMBRE_USUARIO} AS usuario,
             DATE_FORMAT(a.fecha_apertura, '%Y-%m-%d %H:%i:%s') AS apertura,
             ${dinero(sql`a.base`)} AS base,
             ${dinero(sql`(SELECT SUM(${VENTA_TTC}) FROM ${t('facture_extrafields')} fe
                           JOIN ${t('facture')} f ON f.rowid = fe.fk_object
                           WHERE fe.fk_apertura = a.rowid AND ${ES_VENTA})`)} AS ventas,
             (SELECT COUNT(*) FROM ${t('facture_extrafields')} fe
              JOIN ${t('facture')} f ON f.rowid = fe.fk_object
              WHERE fe.fk_apertura = a.rowid AND ${ES_VENTA}) AS facturas
      FROM ${t('integrospos_terminal_aperturacierre')} a
      LEFT JOIN ${t('user')} u ON u.rowid = a.fk_user
      WHERE a.estado = 1
      ORDER BY a.fecha_apertura`);
    return filas.map((f) => ({
      id: n(f.id),
      usuario: aTexto(f.usuario),
      apertura: aTexto(f.apertura),
      base: monto(f.base),
      ventas: monto(f.ventas),
      facturas: n(f.facturas),
    }));
  }

  async cierres(r: Rango): Promise<CierresDelDia> {
    const [f] = await this.filas(sql`
      SELECT COUNT(*) AS cantidad, ${dinero(sql`SUM(a.total_ventas)`)} AS total
      FROM ${t('integrospos_terminal_aperturacierre')} a
      WHERE a.estado = 2 AND a.fecha_cierre >= ${r.desde} AND a.fecha_cierre < ${r.hasta}`);
    return { cantidad: n(f?.cantidad), total: monto(f?.total) };
  }

  // ── DIAN ─────────────────────────────────────────────────────────────────────────────────

  /** Última transacción DIAN de cada factura creada en el rango, contada por estado. */
  async estadosDian(r: Rango): Promise<EstadoDian[]> {
    const filas = await this.filas(sql`
      SELECT d.estado, COUNT(*) AS cantidad
      FROM ${t('facturacione_config_factura_transaccion_dian')} d
      WHERE d.rowid IN (SELECT MAX(x.rowid) FROM ${t('facturacione_config_factura_transaccion_dian')} x
                        WHERE x.date_creation >= ${r.desde} AND x.date_creation < ${r.hasta}
                        GROUP BY x.fk_factura)
      GROUP BY d.estado`);
    return filas.map((f) => ({ estado: n(f.estado), cantidad: n(f.cantidad) }));
  }

  /** Documentos sin aceptar (rechazados o sin enviar), el más reciente primero. */
  async documentosDianPendientes(limite: number): Promise<DocumentoDian[]> {
    const filas = await this.filas(sql`
      SELECT d.fk_factura AS idFactura, f.ref, s.nom AS tercero,
             DATE_FORMAT(d.date_creation, '%Y-%m-%d %H:%i:%s') AS fecha, d.estado,
             COALESCE(NULLIF(d.estado_mensaje, ''), d.estado_descripcion) AS mensaje
      FROM ${t('facturacione_config_factura_transaccion_dian')} d
      LEFT JOIN ${t('facture')} f ON f.rowid = d.fk_factura
      LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
      WHERE d.estado <> 1
        AND d.rowid IN (SELECT MAX(x.rowid) FROM ${t('facturacione_config_factura_transaccion_dian')} x
                        GROUP BY x.fk_factura)
      ORDER BY d.estado, d.date_creation DESC
      LIMIT ${limite}`);
    return filas.map((f) => ({
      idFactura: n(f.idFactura),
      ref: texto(f.ref),
      tercero: texto(f.tercero),
      fecha: aTexto(f.fecha),
      estado: n(f.estado),
      mensaje: texto(f.mensaje)?.slice(0, 300) ?? null,
    }));
  }

  // ── Agenda y actividad ───────────────────────────────────────────────────────────────────

  /**
   * Eventos de agenda ingresados por personas (sin los automáticos), de un usuario o de todos
   * (idUsuario null). `pendientes`: vencidos sin terminar; si no, los que empiezan en el rango.
   */
  async eventos(
    idUsuario: number | null,
    filtro: { rango: Rango } | { vencidosAntesDe: string },
    limite: number,
  ): Promise<EventoAgenda[]> {
    const deUsuario =
      idUsuario === null
        ? sql`1 = 1`
        : sql`(a.fk_user_action = ${idUsuario} OR a.fk_user_author = ${idUsuario})`;
    const cuando =
      'rango' in filtro
        ? sql`a.datep >= ${filtro.rango.desde} AND a.datep < ${filtro.rango.hasta}`
        : sql`a.datep < ${filtro.vencidosAntesDe} AND a.percent >= 0 AND a.percent < 100`;
    const filas = await this.filas(sql`
      SELECT a.id, a.label AS titulo, DATE_FORMAT(a.datep, '%Y-%m-%d %H:%i:%s') AS inicio,
             DATE_FORMAT(a.datep2, '%Y-%m-%d %H:%i:%s') AS fin, a.fulldayevent AS diaCompleto,
             a.percent AS porcentaje, a.location AS lugar, s.nom AS tercero,
             ${NOMBRE_USUARIO} AS responsable
      FROM ${t('actioncomm')} a
      JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
      LEFT JOIN ${t('societe')} s ON s.rowid = a.fk_soc
      LEFT JOIN ${t('user')} u ON u.rowid = a.fk_user_action
      WHERE c.type <> 'systemauto' AND ${deUsuario} AND ${cuando}
      ORDER BY a.datep ${sql.raw('rango' in filtro ? 'ASC' : 'DESC')}
      LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      titulo: aTexto(f.titulo),
      inicio: aTexto(f.inicio),
      fin: texto(f.fin),
      diaCompleto: n(f.diaCompleto) === 1,
      porcentaje: n(f.porcentaje),
      lugar: texto(f.lugar),
      tercero: texto(f.tercero),
      responsable: texto(f.responsable),
    }));
  }

  /** Usuarios activos que cumplen años entre hoy y `dias` días más (fechas 'MM-DD'). */
  async cumpleanos(dias: string[]): Promise<Cumpleanos[]> {
    if (dias.length === 0) return [];
    const filas = await this.filas(sql`
      SELECT u.rowid AS id, ${NOMBRE_USUARIO} AS nombre, DATE_FORMAT(u.birth, '%m-%d') AS fecha
      FROM ${t('user')} u
      WHERE u.statut = 1 AND u.birth IS NOT NULL
        AND DATE_FORMAT(u.birth, '%m-%d') IN (${sql.join(
          dias.map((d) => sql`${d}`),
          sql`, `,
        )})`);
    return filas
      .map((f) => ({ id: n(f.id), nombre: aTexto(f.nombre), fecha: aTexto(f.fecha) }))
      .sort((a, b) => dias.indexOf(a.fecha) - dias.indexOf(b.fecha));
  }

  async ultimosIngresos(limite: number): Promise<IngresoUsuario[]> {
    const filas = await this.filas(sql`
      SELECT u.rowid AS id, ${NOMBRE_USUARIO} AS nombre,
             DATE_FORMAT(u.datelastlogin, '%Y-%m-%d %H:%i:%s') AS fecha, u.admin
      FROM ${t('user')} u
      WHERE u.datelastlogin IS NOT NULL AND u.statut = 1
      ORDER BY u.datelastlogin DESC LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      nombre: aTexto(f.nombre),
      fecha: aTexto(f.fecha),
      admin: n(f.admin) === 1,
    }));
  }

  async usuariosConIngreso(r: Rango): Promise<number> {
    const [f] = await this.filas(sql`
      SELECT COUNT(*) AS cantidad FROM ${t('user')} u
      WHERE u.datelastlogin >= ${r.desde} AND u.datelastlogin < ${r.hasta}`);
    return n(f?.cantidad);
  }

  /** Eventos automáticos (quién validó, creó o modificó qué), el más reciente primero. */
  async eventosSistema(limite: number): Promise<EventoSistema[]> {
    const filas = await this.filas(sql`
      SELECT a.id, DATE_FORMAT(a.datep, '%Y-%m-%d %H:%i:%s') AS fecha, a.code AS codigo,
             a.label AS titulo, ${NOMBRE_USUARIO} AS usuario
      FROM ${t('actioncomm')} a
      JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
      LEFT JOIN ${t('user')} u ON u.rowid = a.fk_user_author
      WHERE c.type = 'systemauto'
      ORDER BY a.id DESC LIMIT ${limite}`);
    return filas.map((f) => ({
      id: n(f.id),
      fecha: aTexto(f.fecha),
      codigo: texto(f.codigo),
      titulo: aTexto(f.titulo),
      usuario: texto(f.usuario),
    }));
  }
}

function aProductoStock(f: Fila): ProductoStock {
  return {
    id: n(f.id),
    ref: aTexto(f.ref),
    nombre: aTexto(f.nombre),
    stock: monto(f.stock),
    minimo: texto(f.minimo),
  };
}
