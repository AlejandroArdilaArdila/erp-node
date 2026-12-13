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
import { traduccionDolibarr } from '@erp/domain/facturacion';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** DECIMAL(24,8) de la base → texto con 2 decimales, sin pasar por float. */
export const monto = (v: unknown): string => {
  const s = nulo(v) ?? '0';
  const [e = '0', d = ''] = s.split('.');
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

/** Estados de Dolibarr (Commande::STATUS_*). */
export type EstadoPedido = 'anulado' | 'borrador' | 'validado' | 'en_proceso' | 'entregado';
const ESTADOS: Record<number, EstadoPedido> = {
  [-1]: 'anulado',
  0: 'borrador',
  1: 'validado',
  2: 'en_proceso',
  3: 'entregado',
};

/** Columnas del listado (commande/list.php). */
export const CAMPOS_PEDIDO = {
  id: { sql: 'c.rowid', tipo: 'numero' },
  ref: { sql: 'c.ref', tipo: 'texto' },
  refCliente: { sql: "COALESCE(c.ref_client, '')", tipo: 'texto' },
  tercero: { sql: "COALESCE(s.nom, '')", tipo: 'texto' },
  nit: { sql: "COALESCE(s.siren, '')", tipo: 'texto' },
  fecha: { sql: 'c.date_commande', tipo: 'fecha' },
  entrega: { sql: 'c.date_livraison', tipo: 'fecha' },
  totalSinIva: { sql: 'c.total_ht', tipo: 'numero' },
  iva: { sql: 'c.total_tva', tipo: 'numero' },
  total: { sql: 'c.total_ttc', tipo: 'numero' },
  estado: { sql: 'c.fk_statut', tipo: 'lista', valores: ['-1', '0', '1', '2', '3'] },
  facturado: { sql: 'c.facture', tipo: 'lista', valores: ['0', '1'] },
  origen: { sql: "COALESCE(c.module_source, '')", tipo: 'texto' },
  autor: { sql: nombreUsuario('ua'), tipo: 'texto' },
  fechaCreacion: { sql: 'DATE(c.date_creation)', tipo: 'fecha' },
  fechaValidacion: { sql: 'DATE(c.date_valid)', tipo: 'fecha' },
  fechaCierre: { sql: 'DATE(c.date_cloture)', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoPedido = keyof typeof CAMPOS_PEDIDO;

/** Indicadores (KPI) del listado de pedidos. Montos: texto decimal. */
export interface ResumenPedidos {
  pedidos: number;
  borradores: number;
  anulados: number;
  /** Total de los validados, en proceso y entregados. */
  total: string;
  /** Validados o en proceso. */
  porEntregar: number;
  montoPorEntregar: string;
  /** Por entregar con la entrega prevista antes de hoy. */
  atrasados: number;
  montoAtrasado: string;
  /** Validados a entregados sin facturar. */
  porFacturar: number;
  montoPorFacturar: string;
}

/** Fila cruda del resumen (MySQL devuelve conteos y montos como texto o número). */
interface FilaResumenPedidos {
  pedidos?: unknown;
  borradores?: unknown;
  anulados?: unknown;
  total?: unknown;
  por_entregar?: unknown;
  monto_por_entregar?: unknown;
  atrasados?: unknown;
  monto_atrasado?: unknown;
  por_facturar?: unknown;
  monto_por_facturar?: unknown;
}

export interface PedidoFila {
  id: number;
  ref: string;
  refCliente: string | null;
  idTercero: number;
  tercero: string | null;
  nit: string | null;
  fecha: string | null;
  entrega: string | null;
  totalSinIva: string;
  iva: string;
  total: string;
  estado: EstadoPedido;
  facturado: boolean;
  /** module_source: de dónde vino (p. ej. el POS). */
  origen: string | null;
  autor: string | null;
  fechaCreacion: string | null;
  fechaValidacion: string | null;
  fechaCierre: string | null;
}

export interface LineaPedido {
  id: number;
  idProducto: number | null;
  ref: string | null;
  producto: string | null;
  descripcion: string | null;
  servicio: boolean;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
  /** Descuento de integros: % (0) o monto en pesos sin IVA (1). */
  tipoDescuento: number;
  montoDescuento: string;
  /** Cantidad 0 al cambiarla: la línea queda como opción y no suma (special_code 3). */
  opcion: boolean;
}

export interface DocumentoVinculado {
  id: number;
  ref: string;
  estado: number;
  total: string;
}

export interface PedidoDetalle extends PedidoFila {
  condicionPago: string | null;
  modoPago: string | null;
  idCondicionPago: number | null;
  idModoPago: number | null;
  /** Tiempo de entrega (c_availability). */
  idDisponibilidad: number | null;
  disponibilidad: string | null;
  /** Origen de la solicitud (c_input_reason). */
  idOrigenSolicitud: number | null;
  origenSolicitud: string | null;
  /** Fecha y hora de entrega (AAAA-MM-DD HH:MM). */
  entregaHora: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  validador: string | null;
  cerrador: string | null;
  lineas: LineaPedido[];
  /** Facturas creadas desde el pedido (element_element commande → facture). */
  facturas: DocumentoVinculado[];
  /** Presupuestos de los que salió el pedido (element_element propal → commande). */
  presupuestos: DocumentoVinculado[];
}

const DESDE = sql.raw(`${P}commande c
  LEFT JOIN ${P}societe s ON s.rowid = c.fk_soc
  LEFT JOIN ${P}user ua ON ua.rowid = c.fk_user_author`);

const COLUMNAS = sql.raw(`c.rowid, c.ref, c.ref_client, c.fk_soc, s.nom, s.siren,
  DATE_FORMAT(c.date_commande, '%Y-%m-%d') AS date_commande,
  DATE_FORMAT(c.date_livraison, '%Y-%m-%d') AS date_livraison,
  c.total_ht, c.total_tva, c.total_ttc, c.fk_statut, c.facture, c.module_source,
  ${nombreUsuario('ua')} AS autor,
  DATE_FORMAT(c.date_creation, '%Y-%m-%d %H:%i:%s') AS date_creation,
  DATE_FORMAT(c.date_valid, '%Y-%m-%d %H:%i:%s') AS date_valid,
  DATE_FORMAT(c.date_cloture, '%Y-%m-%d %H:%i:%s') AS date_cloture`);

function aFila(f: Fila): PedidoFila {
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    refCliente: nulo(f.ref_client),
    idTercero: n(f.fk_soc),
    tercero: nulo(f.nom),
    nit: nulo(f.siren),
    fecha: fechaValida(f.date_commande),
    entrega: fechaValida(f.date_livraison),
    totalSinIva: monto(f.total_ht),
    iva: monto(f.total_tva),
    total: monto(f.total_ttc),
    estado: ESTADOS[n(f.fk_statut)] ?? 'borrador',
    facturado: n(f.facture) === 1,
    origen: nulo(f.module_source),
    autor: nulo(f.autor),
    fechaCreacion: fechaValida(f.date_creation),
    fechaValidacion: fechaValida(f.date_valid),
    fechaCierre: fechaValida(f.date_cloture),
  };
}

const aVinculado = (x: Fila): DocumentoVinculado => ({
  id: n(x.rowid),
  ref: texto(x.ref),
  estado: n(x.fk_statut),
  total: monto(x.total_ttc),
});

/** Lectura de los pedidos de venta de Dolibarr (`llx_commande`) para la web. */
@Injectable()
export class PedidosWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** `comercial`: sin societe.client.voir, solo los pedidos de sus terceros; null = todos. */
  private alcance(entity: number, comercial: number | null): SQL {
    const soloComercial =
      comercial === null
        ? sql``
        : sql` AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
              WHERE sc.fk_soc = c.fk_soc AND sc.fk_user = ${comercial})`;
    return sql`c.entity IN (0, ${entity})${soloComercial}`;
  }

  /** Página del listado, total de filas y suma de lo filtrado. */
  async consultar(
    c: ConsultaGrilla<CampoPedido>,
    entity: number,
    comercial: number | null,
  ): Promise<{ filas: PedidoFila[]; total: number; sinIva: string; conIva: string }> {
    const where = sql`${this.alcance(entity, comercial)} AND ${condicionesGrilla(CAMPOS_PEDIDO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total, COALESCE(SUM(c.total_ht), 0) AS sin_iva,
                   COALESCE(SUM(c.total_ttc), 0) AS con_iva
            FROM ${DESDE} WHERE ${where}`,
      ),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_PEDIDO, c.orden, sql`c.rowid DESC`, 'c.rowid')}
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
   * pedidos, borradores y anulados; el total de los que siguen en firme (validados a entregados);
   * los que faltan por entregar y cuántos de esos tienen la entrega prevista antes de `hoy`; y lo
   * que falta facturar (validados a entregados sin marcar como facturados).
   */
  async resumen(
    c: ConsultaGrilla<CampoPedido>,
    entity: number,
    comercial: number | null,
    hoy: string,
  ): Promise<ResumenPedidos> {
    const where = sql`${this.alcance(entity, comercial)} AND ${condicionesGrilla(CAMPOS_PEDIDO, c.filtros)}`;
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS pedidos,
                 COALESCE(SUM(c.fk_statut = 0), 0) AS borradores,
                 COALESCE(SUM(c.fk_statut = -1), 0) AS anulados,
                 CAST(COALESCE(SUM(CASE WHEN c.fk_statut IN (1, 2, 3) THEN c.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS total,
                 COALESCE(SUM(c.fk_statut IN (1, 2)), 0) AS por_entregar,
                 CAST(COALESCE(SUM(CASE WHEN c.fk_statut IN (1, 2) THEN c.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_por_entregar,
                 COALESCE(SUM(c.fk_statut IN (1, 2) AND c.date_livraison IS NOT NULL AND DATE(c.date_livraison) < ${hoy}), 0) AS atrasados,
                 CAST(COALESCE(SUM(CASE WHEN c.fk_statut IN (1, 2) AND c.date_livraison IS NOT NULL AND DATE(c.date_livraison) < ${hoy}
                   THEN c.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_atrasado,
                 COALESCE(SUM(c.fk_statut IN (1, 2, 3) AND c.facture = 0), 0) AS por_facturar,
                 CAST(COALESCE(SUM(CASE WHEN c.fk_statut IN (1, 2, 3) AND c.facture = 0 THEN c.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS monto_por_facturar
          FROM ${DESDE} WHERE ${where}`,
    );
    const f = (r ?? {}) as FilaResumenPedidos;
    return {
      pedidos: n(f.pedidos),
      borradores: n(f.borradores),
      anulados: n(f.anulados),
      total: monto(f.total),
      porEntregar: n(f.por_entregar),
      montoPorEntregar: monto(f.monto_por_entregar),
      atrasados: n(f.atrasados),
      montoAtrasado: monto(f.monto_atrasado),
      porFacturar: n(f.por_facturar),
      montoPorFacturar: monto(f.monto_por_facturar),
    };
  }

  /** Cabecera, líneas y documentos vinculados; null si no existe o no está a su alcance. */
  async ficha(id: number, entity: number, comercial: number | null): Promise<PedidoDetalle | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, c.note_public, c.note_private,
                 cr.code AS condicion_codigo, cr.libelle AS condicion,
                 cp.code AS modo_codigo, cp.libelle AS modo,
                 c.fk_cond_reglement, c.fk_mode_reglement, c.fk_availability, c.fk_input_reason,
                 av.code AS disponibilidad_codigo, av.label AS disponibilidad,
                 ir.code AS origen_codigo, ir.label AS origen_solicitud,
                 DATE_FORMAT(c.date_livraison, '%Y-%m-%d %H:%i') AS entrega_hora,
                 ${sql.raw(nombreUsuario('uv'))} AS validador, ${sql.raw(nombreUsuario('uc'))} AS cerrador
          FROM ${DESDE}
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = c.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = c.fk_mode_reglement
          LEFT JOIN ${t('c_availability')} av ON av.rowid = c.fk_availability
          LEFT JOIN ${t('c_input_reason')} ir ON ir.rowid = c.fk_input_reason
          LEFT JOIN ${t('user')} uv ON uv.rowid = c.fk_user_valid
          LEFT JOIN ${t('user')} uc ON uc.rowid = c.fk_user_cloture
          WHERE c.rowid = ${id} AND ${this.alcance(entity, comercial)}`,
    );
    if (!f) return null;
    const [lineas, facturas, presupuestos] = await Promise.all([
      this.filas(
        // e.* primero: sus columnas (tipo_descuento, monto_descuento) pueden no existir en otra
        // empresa, y las de la línea que siguen pisan rowid.
        sql`SELECT e.*, d.rowid, d.fk_product, pr.ref, COALESCE(pr.label, d.label) AS label,
                   d.description, d.product_type, d.qty, d.subprice, d.remise_percent, d.tva_tx,
                   d.total_ht, d.total_tva, d.total_ttc, d.special_code
            FROM ${t('commandedet')} d LEFT JOIN ${t('product')} pr ON pr.rowid = d.fk_product
            LEFT JOIN ${t('commandedet_extrafields')} e ON e.fk_object = d.rowid
            WHERE d.fk_commande = ${id} ORDER BY d.rang, d.rowid`,
      ),
      this.filas(
        // En las dos direcciones, como fetchObjectLinked de Dolibarr
        sql`SELECT f.rowid, f.ref, f.fk_statut, f.total_ttc FROM ${t('facture')} f
            WHERE f.rowid IN (
              SELECT ee.fk_target FROM ${t('element_element')} ee
               WHERE ee.sourcetype = 'commande' AND ee.fk_source = ${id} AND ee.targettype = 'facture'
              UNION
              SELECT ee.fk_source FROM ${t('element_element')} ee
               WHERE ee.targettype = 'commande' AND ee.fk_target = ${id} AND ee.sourcetype = 'facture')
            ORDER BY f.rowid`,
      ),
      this.filas(
        sql`SELECT p.rowid, p.ref, p.fk_statut, p.total_ttc FROM ${t('propal')} p
            WHERE p.rowid IN (
              SELECT ee.fk_source FROM ${t('element_element')} ee
               WHERE ee.sourcetype = 'propal' AND ee.targettype = 'commande' AND ee.fk_target = ${id}
              UNION
              SELECT ee.fk_target FROM ${t('element_element')} ee
               WHERE ee.sourcetype = 'commande' AND ee.fk_source = ${id} AND ee.targettype = 'propal')
            ORDER BY p.rowid`,
      ),
    ]);
    return {
      ...aFila(f),
      // Como Dolibarr: la traducción de PaymentCondition<código> / PaymentType<código>, o el texto.
      condicionPago:
        traduccionDolibarr(`PaymentCondition${texto(f.condicion_codigo)}`) ?? nulo(f.condicion),
      modoPago: traduccionDolibarr(`PaymentType${texto(f.modo_codigo)}`) ?? nulo(f.modo),
      idCondicionPago: n(f.fk_cond_reglement) || null,
      idModoPago: n(f.fk_mode_reglement) || null,
      idDisponibilidad: n(f.fk_availability) || null,
      disponibilidad:
        traduccionDolibarr(`AvailabilityType${texto(f.disponibilidad_codigo)}`) ??
        nulo(f.disponibilidad),
      idOrigenSolicitud: n(f.fk_input_reason) || null,
      origenSolicitud:
        traduccionDolibarr(`DemandReasonType${texto(f.origen_codigo)}`) ?? nulo(f.origen_solicitud),
      entregaHora: nulo(f.entrega_hora),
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
        descuento: nulo(l.remise_percent) ?? '0',
        iva: nulo(l.tva_tx) ?? '0',
        totalSinIva: monto(l.total_ht),
        totalIva: monto(l.total_tva),
        total: monto(l.total_ttc),
        tipoDescuento: n(l.tipo_descuento) === 1 ? 1 : 0,
        montoDescuento: nulo(l.monto_descuento) ?? '0',
        opcion: n(l.special_code) === 3,
      })),
      facturas: facturas.map(aVinculado),
      presupuestos: presupuestos.map(aVinculado),
    };
  }
}
