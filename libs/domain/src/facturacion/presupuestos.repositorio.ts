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
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

export interface PresupuestoDetalle extends PresupuestoFila {
  condicionPago: string | null;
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

  async ficha(
    id: number,
    entity: number,
    comercial: number | null,
  ): Promise<PresupuestoDetalle | null> {
    const [f] = await this.filas(
      sql`SELECT ${COLUMNAS}, p.note_public, p.note_private,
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
                   d.subprice, d.remise_percent, d.tva_tx, d.total_ht, d.total_tva, d.total_ttc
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
}
