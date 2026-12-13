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
import { traduccionDolibarr } from './traducciones-dolibarr.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** DECIMAL(24,8) de la base → texto con 2 decimales, sin pasar por float. */
const monto = (v: unknown): string => {
  const s = nulo(v) ?? '0';
  const [e = '0', d = ''] = s.split('.');
  // Redondeo a 2 decimales (mitad hacia arriba en valor absoluto) con enteros grandes.
  const centavos = BigInt(`${e.replace('-', '')}${(d + '000').slice(0, 3)}`);
  const r = (centavos + 5n) / 10n;
  const abs = `${r / 100n}.${(r % 100n).toString().padStart(2, '0')}`;
  return s.startsWith('-') && r !== 0n ? `-${abs}` : abs;
};
const fechaValida = (v: unknown): string | null => {
  const s = nulo(v);
  return s && !s.startsWith('0000') ? s : null;
};
const nombreUsuario = (alias: string) =>
  `NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstname, ''), ' ', COALESCE(${alias}.lastname, ''))), '')`;

/** Estados de Dolibarr (Propal::STATUS_*). */
export type EstadoPresupuesto = 'borrador' | 'validado' | 'firmado' | 'no_firmado' | 'facturado';
const ESTADOS: Record<number, EstadoPresupuesto> = {
  0: 'borrador',
  1: 'validado',
  2: 'firmado',
  3: 'no_firmado',
  4: 'facturado',
};

/** Columnas del listado (comm/propal/list.php). */
/** Indicadores (KPI) del listado de presupuestos. Montos: texto decimal. */
export interface ResumenPresupuestos {
  presupuestos: number;
  borradores: number;
  /** Total de los que no son borrador (validados, firmados, no firmados y facturados). */
  total: string;
  /** Validados (abiertos, esperando respuesta del cliente). */
  abiertos: number;
  montoAbiertos: string;
  /** Abiertos cuya validez terminó antes de hoy. */
  vencidos: number;
  montoVencidos: string;
  /** Firmados o facturados. */
  ganados: number;
  montoGanados: string;
  /** No firmados (rechazados por el cliente). */
  perdidos: number;
}

/** Fila cruda del resumen (MySQL devuelve conteos y montos como texto o número). */
interface FilaResumenPresupuestos {
  presupuestos?: unknown;
  borradores?: unknown;
  total?: unknown;
  abiertos?: unknown;
  monto_abiertos?: unknown;
  vencidos?: unknown;
  monto_vencidos?: unknown;
  ganados?: unknown;
  monto_ganados?: unknown;
  perdidos?: unknown;
}

export const CAMPOS_PRESUPUESTO = {
  id: { sql: 'p.rowid', tipo: 'numero' },
  ref: { sql: 'p.ref', tipo: 'texto' },
  refCliente: { sql: "COALESCE(p.ref_client, '')", tipo: 'texto' },
  tercero: { sql: "COALESCE(s.nom, '')", tipo: 'texto' },
  nit: { sql: "COALESCE(s.siren, '')", tipo: 'texto' },
  fecha: { sql: 'p.datep', tipo: 'fecha' },
  finValidez: { sql: 'p.fin_validite', tipo: 'fecha' },
  entrega: { sql: 'p.date_livraison', tipo: 'fecha' },
  totalSinIva: { sql: 'p.total_ht', tipo: 'numero' },
  iva: { sql: 'p.total_tva', tipo: 'numero' },
  total: { sql: 'p.total_ttc', tipo: 'numero' },
  estado: { sql: 'p.fk_statut', tipo: 'lista', valores: ['0', '1', '2', '3', '4'] },
  autor: { sql: nombreUsuario('ua'), tipo: 'texto' },
  fechaCreacion: { sql: 'DATE(p.datec)', tipo: 'fecha' },
  fechaValidacion: { sql: 'DATE(p.date_valid)', tipo: 'fecha' },
  fechaCierre: { sql: 'DATE(p.date_cloture)', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoPresupuesto = keyof typeof CAMPOS_PRESUPUESTO;

export interface PresupuestoFila {
  id: number;
  ref: string;
  refCliente: string | null;
  idTercero: number;
  tercero: string | null;
  nit: string | null;
  fecha: string | null;
  finValidez: string | null;
  entrega: string | null;
  totalSinIva: string;
  iva: string;
  total: string;
  estado: EstadoPresupuesto;
  /** Validado con la fecha de fin de validez ya pasada (Dolibarr lo marca «vencido»). */
  vencido: boolean;
  autor: string | null;
  fechaCreacion: string | null;
  fechaValidacion: string | null;
  fechaCierre: string | null;
}

export interface LineaPresupuesto {
  id: number;
  idProducto: number | null;
  ref: string | null;
  producto: string | null;
  descripcion: string | null;
  servicio: boolean;
  cantidad: string;
  precio: string;
  /** Precio con IVA digitado (subprice_ttc); null si la línea se digitó sin IVA. */
  precioConIva: string | null;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

export interface PresupuestoDetalle extends PresupuestoFila {
  idCondicionPago: number | null;
  condicionPago: string | null;
  idModoPago: number | null;
  modoPago: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  validador: string | null;
  cerrador: string | null;
  lineas: LineaPresupuesto[];
  /** Facturas creadas desde el presupuesto (element_element). */
  facturas: Array<{ id: number; ref: string; estado: number; total: string }>;
}

const DESDE = sql.raw(`${P}propal p
  LEFT JOIN ${P}societe s ON s.rowid = p.fk_soc
  LEFT JOIN ${P}user ua ON ua.rowid = p.fk_user_author`);

const COLUMNAS = sql.raw(`p.rowid, p.ref, p.ref_client, p.fk_soc, s.nom, s.siren,
  DATE_FORMAT(p.datep, '%Y-%m-%d') AS datep, DATE_FORMAT(p.fin_validite, '%Y-%m-%d') AS fin_validite,
  DATE_FORMAT(p.date_livraison, '%Y-%m-%d') AS date_livraison,
  p.total_ht, p.total_tva, p.total_ttc, p.fk_statut,
  (p.fk_statut = 1 AND p.fin_validite IS NOT NULL AND p.fin_validite < NOW()) AS vencido,
  ${nombreUsuario('ua')} AS autor,
  DATE_FORMAT(p.datec, '%Y-%m-%d %H:%i:%s') AS datec,
  DATE_FORMAT(p.date_valid, '%Y-%m-%d %H:%i:%s') AS date_valid,
  DATE_FORMAT(p.date_cloture, '%Y-%m-%d %H:%i:%s') AS date_cloture`);

function aFila(f: Fila): PresupuestoFila {
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    refCliente: nulo(f.ref_client),
    idTercero: n(f.fk_soc),
    tercero: nulo(f.nom),
    nit: nulo(f.siren),
    fecha: fechaValida(f.datep),
    finValidez: fechaValida(f.fin_validite),
    entrega: fechaValida(f.date_livraison),
    totalSinIva: monto(f.total_ht),
    iva: monto(f.total_tva),
    total: monto(f.total_ttc),
    estado: ESTADOS[n(f.fk_statut)] ?? 'borrador',
    vencido: n(f.vencido) === 1,
    autor: nulo(f.autor),
    fechaCreacion: fechaValida(f.datec),
    fechaValidacion: fechaValida(f.date_valid),
    fechaCierre: fechaValida(f.date_cloture),
  };
}

/** Lectura de los presupuestos (propuestas comerciales de Dolibarr, `llx_propal`). */
@Injectable()
export class PresupuestosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** `comercial`: sin societe.client.voir, solo los presupuestos de sus terceros; null = todos. */
  private alcance(entity: number, comercial: number | null): SQL {
    const soloComercial =
      comercial === null
        ? sql``
        : sql` AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
              WHERE sc.fk_soc = p.fk_soc AND sc.fk_user = ${comercial})`;
    return sql`p.entity IN (0, ${entity})${soloComercial}`;
  }

  /** Página del listado, total de filas y suma de lo filtrado. */
  async consultar(
    c: ConsultaGrilla<CampoPresupuesto>,
    entity: number,
    comercial: number | null,
  ): Promise<{ filas: PresupuestoFila[]; total: number; sinIva: string; conIva: string }> {
    const where = sql`${this.alcance(entity, comercial)} AND ${condicionesGrilla(CAMPOS_PRESUPUESTO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total, COALESCE(SUM(p.total_ht), 0) AS sin_iva,
                   COALESCE(SUM(p.total_ttc), 0) AS con_iva
            FROM ${DESDE} WHERE ${where}`,
      ),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_PRESUPUESTO, c.orden, sql`p.rowid DESC`, 'p.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      sinIva: monto(conteo[0]?.sin_iva),
      conIva: monto(conteo[0]?.con_iva),
      filas: filas.map(aFila),
    };
  }

  /**
   * Indicadores del listado con los mismos filtros (todas las filas, no solo la página): cuántos
   * presupuestos y borradores; el total de los que no son borrador; los abiertos y cuántos de ellos
   * vencieron antes de `hoy`; y los ganados (firmados o facturados) contra los perdidos (no
   * firmados), para la tasa de cierre.
   */
  async resumen(
    c: ConsultaGrilla<CampoPresupuesto>,
    entity: number,
    comercial: number | null,
    hoy: string,
  ): Promise<ResumenPresupuestos> {
    const where = sql`${this.alcance(entity, comercial)} AND ${condicionesGrilla(CAMPOS_PRESUPUESTO, c.filtros)}`;
    const vencido = sql`p.fk_statut = 1 AND p.fin_validite IS NOT NULL AND DATE(p.fin_validite) < ${hoy}`;
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS presupuestos,
                 COALESCE(SUM(p.fk_statut = 0), 0) AS borradores,
                 CAST(COALESCE(SUM(CASE WHEN p.fk_statut IN (1, 2, 3, 4) THEN p.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS total,
                 COALESCE(SUM(p.fk_statut = 1), 0) AS abiertos,
                 CAST(COALESCE(SUM(CASE WHEN p.fk_statut = 1 THEN p.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_abiertos,
                 COALESCE(SUM(${vencido}), 0) AS vencidos,
                 CAST(COALESCE(SUM(CASE WHEN ${vencido} THEN p.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_vencidos,
                 COALESCE(SUM(p.fk_statut IN (2, 4)), 0) AS ganados,
                 CAST(COALESCE(SUM(CASE WHEN p.fk_statut IN (2, 4) THEN p.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_ganados,
                 COALESCE(SUM(p.fk_statut = 3), 0) AS perdidos
          FROM ${DESDE} WHERE ${where}`,
    );
    const f = (r ?? {}) as FilaResumenPresupuestos;
    return {
      presupuestos: n(f.presupuestos),
      borradores: n(f.borradores),
      total: monto(f.total),
      abiertos: n(f.abiertos),
      montoAbiertos: monto(f.monto_abiertos),
      vencidos: n(f.vencidos),
      montoVencidos: monto(f.monto_vencidos),
      ganados: n(f.ganados),
      montoGanados: monto(f.monto_ganados),
      perdidos: n(f.perdidos),
    };
  }

  async ficha(
    id: number,
    entity: number,
    comercial: number | null,
  ): Promise<PresupuestoDetalle | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, p.note_public, p.note_private, p.fk_cond_reglement, p.fk_mode_reglement,
                 cr.code AS condicion_codigo, cr.libelle AS condicion, cp.code AS modo_codigo, cp.libelle AS modo,
                 ${sql.raw(nombreUsuario('uv'))} AS validador, ${sql.raw(nombreUsuario('uc'))} AS cerrador
          FROM ${DESDE}
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = p.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = p.fk_mode_reglement
          LEFT JOIN ${t('user')} uv ON uv.rowid = p.fk_user_valid
          LEFT JOIN ${t('user')} uc ON uc.rowid = p.fk_user_cloture
          WHERE p.rowid = ${id} AND ${this.alcance(entity, comercial)}`,
    );
    if (!f) return null;
    const [lineas, facturas] = await Promise.all([
      this.filas(
        sql`SELECT d.rowid, d.fk_product, pr.ref, pr.label, d.description, d.product_type, d.qty,
                   d.subprice, d.subprice_ttc, d.remise_percent, d.tva_tx, d.total_ht, d.total_tva, d.total_ttc
            FROM ${t('propaldet')} d LEFT JOIN ${t('product')} pr ON pr.rowid = d.fk_product
            WHERE d.fk_propal = ${id} ORDER BY d.rang, d.rowid`,
      ),
      this.filas(
        sql`SELECT f.rowid, f.ref, f.fk_statut, f.total_ttc
            FROM ${t('element_element')} ee JOIN ${t('facture')} f ON f.rowid = ee.fk_target
            WHERE ee.sourcetype = 'propal' AND ee.fk_source = ${id} AND ee.targettype = 'facture'
            ORDER BY f.rowid`,
      ),
    ]);
    return {
      ...aFila(f),
      // Como Dolibarr: la traducción de PaymentCondition<código> / PaymentType<código>, o el texto.
      idCondicionPago: n(f.fk_cond_reglement) || null,
      idModoPago: n(f.fk_mode_reglement) || null,
      condicionPago:
        traduccionDolibarr(`PaymentCondition${texto(f.condicion_codigo)}`) ?? nulo(f.condicion),
      modoPago: traduccionDolibarr(`PaymentType${texto(f.modo_codigo)}`) ?? nulo(f.modo),
      notaPublica: nulo(f.note_public),
      notaPrivada: nulo(f.note_private),
      validador: nulo(f.validador),
      cerrador: nulo(f.cerrador),
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        idProducto: n(l.fk_product) || null,
        ref: nulo(l.ref),
        producto: nulo(l.label),
        descripcion: nulo(l.description),
        servicio: n(l.product_type) === 1,
        cantidad: nulo(l.qty) ?? '0',
        precio: nulo(l.subprice) ?? '0',
        precioConIva: Number(l.subprice_ttc ?? 0) !== 0 ? nulo(l.subprice_ttc) : null,
        descuento: nulo(l.remise_percent) ?? '0',
        iva: nulo(l.tva_tx) ?? '0',
        totalSinIva: monto(l.total_ht),
        totalIva: monto(l.total_tva),
        total: monto(l.total_ttc),
      })),
      facturas: facturas.map((x) => ({
        id: n(x.rowid),
        ref: texto(x.ref),
        estado: n(x.fk_statut),
        total: monto(x.total_ttc),
      })),
    };
  }

  /** Condiciones (traducidas como Dolibarr) y modos de pago activos, para el formulario. */
  async opcionesPago() {
    const [condiciones, modos] = await Promise.all([
      this.filas(
        sql`SELECT rowid, code, libelle FROM ${t('c_payment_term')} WHERE active = 1 ORDER BY sortorder, rowid`,
      ),
      this.filas(
        sql`SELECT id, code, libelle FROM ${t('c_paiement')} WHERE active = 1 ORDER BY libelle`,
      ),
    ]);
    return {
      condiciones: condiciones.map((f) => ({
        id: n(f.rowid),
        nombre: traduccionDolibarr(`PaymentCondition${texto(f.code)}`) ?? texto(f.libelle),
      })),
      modos: modos.map((f) => ({
        id: n(f.id),
        nombre: traduccionDolibarr(`PaymentType${texto(f.code)}`) ?? texto(f.libelle),
      })),
    };
  }

  /** Clientes activos (client 1, 2 o 3) por nombre, alias, NIT o código. */
  async buscarClientes(q: string, entity: number, comercial: number | null) {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const soloComercial =
      comercial === null
        ? sql``
        : sql`AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${comercial})`;
    const filas = await this.filas(
      sql`SELECT s.rowid, s.nom, s.name_alias, s.siren, s.cond_reglement, s.mode_reglement
          FROM ${t('societe')} s
          WHERE s.client IN (1, 2, 3) AND s.status = 1 AND s.entity IN (0, ${entity}) ${soloComercial}
            AND (s.nom LIKE ${patron} OR s.name_alias LIKE ${patron} OR s.siren LIKE ${patron}
                 OR s.code_client LIKE ${patron})
          ORDER BY s.nom LIMIT 20`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nom),
      alias: nulo(f.name_alias),
      documento: nulo(f.siren),
      condicionPago: n(f.cond_reglement) || null,
      modoPago: n(f.mode_reglement) || null,
    }));
  }

  /** Productos en venta por referencia, nombre o código de barras, con su precio de venta. */
  async buscarProductos(q: string, entity: number) {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filas = await this.filas(
      sql`SELECT p.rowid, p.ref, p.label, p.barcode, p.fk_product_type, CAST(p.tva_tx AS CHAR) AS iva,
                 CAST(p.price AS DECIMAL(24,8)) AS price, CAST(p.price_ttc AS DECIMAL(24,8)) AS price_ttc,
                 p.price_base_type
          FROM ${t('product')} p
          WHERE p.tosell = 1 AND p.entity IN (0, ${entity})
            AND (p.ref LIKE ${patron} OR p.label LIKE ${patron} OR p.barcode LIKE ${patron})
          ORDER BY p.ref LIMIT 30`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref),
      nombre: texto(f.label),
      codigoBarras: nulo(f.barcode),
      servicio: n(f.fk_product_type) === 1,
      iva: nulo(f.iva) ?? '0',
      precio: nulo(f.price) ?? '0',
      precioConIva: nulo(f.price_ttc) ?? '0',
      base: texto(f.price_base_type) === 'TTC' ? 'TTC' : 'HT',
    }));
  }
}
