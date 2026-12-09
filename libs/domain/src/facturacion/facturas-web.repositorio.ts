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
import type { DefinicionExtrafield } from './campos-extra.js';
import {
  type CuentaBancaria,
  type PagoRegistrado,
  type ResumenPagoFactura,
  resumenPagoFactura,
} from './resumen-pago-factura.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Pagos, notas crédito y anticipos aplicados a la factura (lo que Dolibarr resta de lo pendiente). */
const PAGADO = `(COALESCE((SELECT SUM(pf.amount) FROM ${P}paiement_facture pf WHERE pf.fk_facture = f.rowid), 0)
  + COALESCE((SELECT SUM(re.amount_ttc) FROM ${P}societe_remise_except re WHERE re.fk_facture = f.rowid), 0))`;

/**
 * Estado como lo muestra Dolibarr (Facture::getLibStatut): borrador, pendiente de pago, pagada
 * parcialmente, pagada, abandonada.
 */
const ESTADO = `(CASE
  WHEN f.fk_statut = 0 THEN 'borrador'
  WHEN f.fk_statut = 3 THEN 'abandonada'
  WHEN f.fk_statut = 2 OR f.paye = 1 THEN 'pagada'
  WHEN ${PAGADO} <> 0 THEN 'parcial'
  ELSE 'pendiente' END)`;

/** Última transacción DIAN (la de factura electrónica o la del POS, según la factura). */
const TRANSACCION = (columna: string) => `COALESCE(
  (SELECT d.${columna} FROM ${P}facturacione_config_factura_transaccion_dian d WHERE d.fk_factura = f.rowid ORDER BY d.rowid DESC LIMIT 1),
  (SELECT d.${columna} FROM ${P}facturacione_config_factura_pos_transaccion_dian d WHERE d.fk_factura = f.rowid ORDER BY d.rowid DESC LIMIT 1))`;
/** 1 aceptada, 0 rechazada, -1 pendiente o en proceso; sin transacción: no se envía. */
const ESTADO_DIAN = `(CASE ${TRANSACCION('estado')}
  WHEN '1' THEN 'aceptada' WHEN '0' THEN 'rechazada'
  WHEN '-1' THEN 'pendiente' ELSE IF(${TRANSACCION('estado')} IS NULL, 'sin', 'pendiente') END)`;

/** Saldo por cobrar: solo en las validadas sin pagar (las demás no evalúan las subconsultas). */
const PENDIENTE = `(CASE WHEN f.fk_statut IN (1) AND f.paye = 0 THEN f.total_ttc - ${PAGADO} ELSE 0 END)`;

/** Indicadores (KPI) del listado de facturas de venta con los filtros de la grilla. */
export interface ResumenFacturasVenta {
  documentos: number;
  borradores: number;
  /** Total de las validadas (con las notas crédito restando), texto decimal. */
  total: string;
  /** Saldo de las facturas validadas sin pagar (sin las notas crédito, que van aparte) y cuántas son. */
  pendiente: string;
  porCobrar: number;
  /** Parte del saldo con vencimiento anterior a hoy. */
  vencido: string;
  /** Total de las notas crédito validadas (negativo) y cuántas son. */
  notasCredito: string;
  cantidadNotas: number;
}

/** Columnas del listado (expresiones fijas: el usuario elige campo, operador y valores). */
export const CAMPOS_FACTURA = {
  id: { sql: 'f.rowid', tipo: 'numero' },
  ref: { sql: 'f.ref', tipo: 'texto' },
  refCliente: { sql: 'f.ref_client', tipo: 'texto' },
  // 0 estándar, 1 reemplazo, 2 nota crédito, 3 anticipo, 5 situación (Facture::TYPE_*).
  tipo: { sql: 'f.type', tipo: 'lista', valores: ['0', '1', '2', '3', '5'] },
  // tipo_fac de integros: 1 electrónica, 2 POS, 3 cuenta de cobro / borrador.
  tipoFacturacion: {
    sql: "COALESCE(ef.tipo_fac, '')",
    tipo: 'lista',
    valores: ['1', '2', '3', ''],
  },
  fecha: { sql: 'f.datef', tipo: 'fecha' },
  vencimiento: { sql: 'f.date_lim_reglement', tipo: 'fecha' },
  tercero: { sql: 's.nom', tipo: 'texto' },
  documento: { sql: 's.siren', tipo: 'texto' },
  subtotal: { sql: 'f.total_ht', tipo: 'numero' },
  iva: { sql: 'f.total_tva', tipo: 'numero' },
  total: { sql: 'f.total_ttc', tipo: 'numero' },
  pagado: { sql: PAGADO, tipo: 'numero' },
  pendiente: { sql: PENDIENTE, tipo: 'numero' },
  estado: {
    sql: ESTADO,
    tipo: 'lista',
    valores: ['borrador', 'pendiente', 'parcial', 'pagada', 'abandonada'],
  },
  estadoDian: {
    sql: ESTADO_DIAN,
    tipo: 'lista',
    valores: ['aceptada', 'rechazada', 'pendiente', 'sin'],
  },
  modoPago: { sql: 'cp.libelle', tipo: 'texto' },
  usuario: { sql: 'u.login', tipo: 'texto' },
  creada: { sql: 'f.datec', tipo: 'fecha' },
  // Resto de columnas del listado de Dolibarr (compta/facture/list.php, $arrayfields).
  validada: { sql: 'f.date_valid', tipo: 'fecha' },
  cierre: { sql: 'f.date_closing', tipo: 'fecha' },
  modificada: { sql: 'f.tms', tipo: 'fecha' },
  proyectoRef: { sql: 'pj.ref', tipo: 'texto' },
  proyecto: { sql: 'pj.title', tipo: 'texto' },
  alias: { sql: 's.name_alias', tipo: 'texto' },
  codigoCliente: { sql: 's.code_client', tipo: 'texto' },
  ciudad: { sql: 's.town', tipo: 'texto' },
  codigoPostal: { sql: 's.zip', tipo: 'texto' },
  departamento: { sql: 'dep.nom', tipo: 'texto' },
  pais: { sql: 'co.code_iso', tipo: 'texto' },
  tipoTercero: { sql: 'te.libelle', tipo: 'texto' },
  condicionPago: { sql: 'cpt.libelle_facture', tipo: 'texto' },
  cuentaBancaria: { sql: 'ba.label', tipo: 'texto' },
  origen: { sql: 'cir.label', tipo: 'texto' },
  moduloPos: { sql: 'f.module_source', tipo: 'texto' },
  terminalPos: { sql: 'f.pos_source', tipo: 'texto' },
  moneda: { sql: 'f.multicurrency_code', tipo: 'texto' },
  tasaMoneda: { sql: 'f.multicurrency_tx', tipo: 'numero' },
  subtotalMoneda: { sql: 'f.multicurrency_total_ht', tipo: 'numero' },
  ivaMoneda: { sql: 'f.multicurrency_total_tva', tipo: 'numero' },
  totalMoneda: { sql: 'f.multicurrency_total_ttc', tipo: 'numero' },
  vendedores: {
    sql: `(SELECT GROUP_CONCAT(uc.login ORDER BY uc.login SEPARATOR ', ') FROM ${P}societe_commerciaux sc
      JOIN ${P}user uc ON uc.rowid = sc.fk_user WHERE sc.fk_soc = f.fk_soc)`,
    tipo: 'texto',
    ordenable: false,
  },
  notaPublica: { sql: 'f.note_public', tipo: 'texto', ordenable: false },
  notaPrivada: { sql: 'f.note_private', tipo: 'texto', ordenable: false },
  plantilla: { sql: 'fr.titre', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoFactura = keyof typeof CAMPOS_FACTURA;

const DESDE = sql.raw(`${P}facture f
  LEFT JOIN ${P}facture_extrafields ef ON ef.fk_object = f.rowid
  LEFT JOIN ${P}societe s ON s.rowid = f.fk_soc
  LEFT JOIN ${P}c_paiement cp ON cp.id = f.fk_mode_reglement
  LEFT JOIN ${P}user u ON u.rowid = f.fk_user_author
  LEFT JOIN ${P}projet pj ON pj.rowid = f.fk_projet
  LEFT JOIN ${P}c_departements dep ON dep.rowid = s.fk_departement
  LEFT JOIN ${P}c_country co ON co.rowid = s.fk_pays
  LEFT JOIN ${P}c_typent te ON te.id = s.fk_typent
  LEFT JOIN ${P}c_payment_term cpt ON cpt.rowid = f.fk_cond_reglement
  LEFT JOIN ${P}bank_account ba ON ba.rowid = f.fk_account
  LEFT JOIN ${P}c_input_reason cir ON cir.rowid = f.fk_input_reason
  LEFT JOIN ${P}facture_rec fr ON fr.rowid = f.fk_fac_rec_source`);

export interface FacturaFila {
  id: number;
  ref: string;
  refCliente: string | null;
  tipo: number;
  tipoFacturacion: string | null;
  /** 'Y-m-d'. */
  fecha: string | null;
  vencimiento: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  /** Textos decimales (2 decimales). */
  subtotal: string;
  iva: string;
  total: string;
  pagado: string;
  pendiente: string;
  estado: 'borrador' | 'pendiente' | 'parcial' | 'pagada' | 'abandonada';
  estadoDian: 'aceptada' | 'rechazada' | 'pendiente' | 'sin';
  modoPago: string | null;
  usuario: string | null;
  creada: string | null;
  /** Métodos de la venta, pagos aplicados, efectivo / cambio y crédito (como el listado de integros). */
  resumenPago: ResumenPagoFactura;
}

export interface FichaFactura extends FacturaFila {
  condicionPago: string | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  idFacturaOrigen: number | null;
  facturaOrigen: string | null;
  validada: string | null;
  validadaPor: string | null;
  /** Cuenta bancaria de la factura (fk_account). */
  cuentaBancaria: string | null;
  /** Campos adicionales de integros que se muestran (texto o número en texto). */
  extras: {
    retefuente: string | null;
    reteiva: string | null;
    reteica: string | null;
    autorretencion: string | null;
    impuestoConsumo: string | null;
    icui: string | null;
    ibua: string | null;
    icl: string | null;
    adv: string | null;
    otrosImpuestos: string | null;
    ordenCompra: string | null;
    notaFacturacion: string | null;
    metodoPago: string | null;
    errorContable: string | null;
    comprobanteValidado: string | null;
  };
}

const COLUMNAS = `f.rowid AS id, f.ref, f.ref_client, f.type, ef.tipo_fac,
  DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha, DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vencimiento,
  f.fk_soc, s.nom AS tercero, s.siren AS documento,
  CAST(f.total_ht AS DECIMAL(24,2)) AS subtotal, CAST(f.total_tva AS DECIMAL(24,2)) AS iva,
  CAST(f.total_ttc AS DECIMAL(24,2)) AS total, CAST(${PAGADO} AS DECIMAL(24,2)) AS pagado,
  CAST(${CAMPOS_FACTURA.pendiente.sql} AS DECIMAL(24,2)) AS pendiente,
  ${ESTADO} AS estado, ${ESTADO_DIAN} AS estado_dian, cp.libelle AS modo_pago, u.login AS usuario,
  DATE_FORMAT(f.datec, '%Y-%m-%d %H:%i:%s') AS creada,
  ef.metodoPago AS metodo_pago_venta, ef.efectivo AS ef_efectivo, ef.regreso AS ef_regreso,
  cp.code AS modo_pago_codigo,
  (SELECT JSON_ARRAYAGG(JSON_OBJECT('valor', CAST(pf.amount AS CHAR),
            'fecha', DATE_FORMAT(pa.datep, '%Y-%m-%d %H:%i:%s'), 'codigo', pcp.code,
            'libelle', pcp.libelle, 'cuentaRef', pba.ref, 'cuentaLabel', pba.label))
     FROM ${P}paiement_facture pf
     JOIN ${P}paiement pa ON pa.rowid = pf.fk_paiement
     LEFT JOIN ${P}c_paiement pcp ON pcp.id = pa.fk_paiement
     LEFT JOIN ${P}bank pb ON pb.rowid = pa.fk_bank
     LEFT JOIN ${P}bank_account pba ON pba.rowid = pb.fk_account
    WHERE pf.fk_facture = f.rowid) AS pagos_aplicados`;

/**
 * Columnas del listado que no están en FacturaFila (las demás de Dolibarr): campo → expresión del
 * SELECT. Fechas en texto ISO; montos con 2 decimales.
 */
const FECHA_HORA = (e: string) => `DATE_FORMAT(${e}, '%Y-%m-%d %H:%i:%s')`;
const MONTO = (e: string) => `CAST(${e} AS DECIMAL(24,2))`;
export const SELECCION_ADICIONAL: Record<string, string> = {
  validada: FECHA_HORA('f.date_valid'),
  cierre: FECHA_HORA('f.date_closing'),
  modificada: FECHA_HORA('f.tms'),
  proyectoRef: 'pj.ref',
  proyecto: 'pj.title',
  alias: 's.name_alias',
  codigoCliente: 's.code_client',
  ciudad: 's.town',
  codigoPostal: 's.zip',
  departamento: 'dep.nom',
  pais: 'co.code_iso',
  tipoTercero: 'te.libelle',
  condicionPago: 'cpt.libelle_facture',
  cuentaBancaria: 'ba.label',
  origen: 'cir.label',
  moduloPos: 'f.module_source',
  terminalPos: 'f.pos_source',
  moneda: 'f.multicurrency_code',
  tasaMoneda: 'f.multicurrency_tx',
  subtotalMoneda: MONTO('f.multicurrency_total_ht'),
  ivaMoneda: MONTO('f.multicurrency_total_tva'),
  totalMoneda: MONTO('f.multicurrency_total_ttc'),
  vendedores: CAMPOS_FACTURA.vendedores.sql,
  notaPublica: 'f.note_public',
  notaPrivada: 'f.note_private',
  plantilla: 'fr.titre',
};

/** Fila del listado: la de siempre más las columnas adicionales y los campos extra (`ex_*`). */
export type FilaListadoFactura = FacturaFila & Record<string, unknown>;

/** Columnas que se suman al listado: campos de consulta y expresión del SELECT por campo. */
export interface ColumnasListadoFactura {
  campos: Record<string, CampoGrilla>;
  seleccion: Record<string, string>;
}

function aFila(f: Fila, cuentas: Map<number, CuentaBancaria> = new Map()): FacturaFila {
  return {
    id: n(f.id),
    ref: texto(f.ref) ?? '',
    refCliente: texto(f.ref_client),
    tipo: n(f.type),
    tipoFacturacion: texto(f.tipo_fac),
    fecha: texto(f.fecha),
    vencimiento: texto(f.vencimiento),
    idTercero: n(f.fk_soc),
    tercero: texto(f.tercero),
    documento: texto(f.documento),
    subtotal: texto(f.subtotal) ?? '0.00',
    iva: texto(f.iva) ?? '0.00',
    total: texto(f.total) ?? '0.00',
    pagado: texto(f.pagado) ?? '0.00',
    pendiente: texto(f.pendiente) ?? '0.00',
    estado: (texto(f.estado) ?? 'pendiente') as FacturaFila['estado'],
    estadoDian: (texto(f.estado_dian) ?? 'sin') as FacturaFila['estadoDian'],
    modoPago: texto(f.modo_pago),
    usuario: texto(f.usuario),
    creada: texto(f.creada),
    resumenPago: resumenPagoFactura({
      metodoPagoJson: texto(f.metodo_pago_venta),
      pagos: pagos(f.pagos_aplicados),
      cuentas,
      modoPagoCodigo: texto(f.modo_pago_codigo),
      modoPagoLibelle: texto(f.modo_pago),
      efectivo: f.ef_efectivo,
      regreso: f.ef_regreso,
    }),
  };
}

/** JSON_ARRAYAGG de los pagos (mysql2 lo entrega como texto u objeto según la versión). */
function pagos(v: unknown): PagoRegistrado[] {
  let lista: unknown = v;
  if (typeof v === 'string') {
    try {
      lista = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(lista)) return [];
  return lista
    .map((x: Record<string, unknown>) => ({
      valor: texto(x.valor) ?? '0',
      fecha: texto(x.fecha),
      codigo: texto(x.codigo),
      libelle: texto(x.libelle),
      cuentaRef: texto(x.cuentaRef),
      cuentaLabel: texto(x.cuentaLabel),
    }))
    .sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? ''));
}

/**
 * Facturas de venta de la aplicación web (consulta). Lee también el nombre del tercero, el usuario
 * y el modo de pago (solo para mostrarlos), como el listado de facturas del POS.
 */
@Injectable()
export class FacturasWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Cuentas bancarias (los métodos de pago del POS guardan su rowid en idMetodo). */
  async cuentasBancarias(): Promise<Map<number, CuentaBancaria>> {
    const f = await this.filas(sql`SELECT rowid, label, ref FROM ${t('bank_account')}`);
    return new Map(
      f.map((o) => [n(o.rowid), { label: texto(o.label) ?? '', ref: texto(o.ref) ?? '' }]),
    );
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

  /**
   * `comercial`: sin `societe.client.voir`, solo las facturas de los terceros de los que ese
   * usuario es comercial (como compta/facture/list.php); null = todas.
   */
  /** Facturas que ve el usuario con esos filtros (comercial: solo las de sus terceros). */
  private dondeListado(
    campos: Record<string, CampoGrilla>,
    c: ConsultaGrilla,
    entity: number,
    comercial: number | null,
  ): SQL {
    const soloComercial =
      comercial === null
        ? sql``
        : sql` AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
              WHERE sc.fk_soc = f.fk_soc AND sc.fk_user = ${comercial})`;
    return sql`f.entity IN (0, ${entity})${soloComercial} AND ${condicionesGrilla(campos, c.filtros)}`;
  }

  /**
   * Indicadores del listado con los mismos filtros (todas las filas, no solo la página): documentos
   * y borradores, total validado (las notas crédito restan), por cobrar y vencido a `hoy`, y notas
   * crédito validadas.
   */
  async resumen(
    c: ConsultaGrilla,
    entity: number,
    adicionales: ColumnasListadoFactura,
    comercial: number | null,
    hoy: string,
  ): Promise<ResumenFacturasVenta> {
    const campos = { ...CAMPOS_FACTURA, ...adicionales.campos };
    const where = this.dondeListado(campos, c, entity, comercial);
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS documentos,
                 COALESCE(SUM(f.fk_statut = 0), 0) AS borradores,
                 CAST(COALESCE(SUM(CASE WHEN f.fk_statut IN (1, 2) THEN f.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS total,
                 CAST(COALESCE(SUM(CASE WHEN f.type <> 2 THEN ${sql.raw(PENDIENTE)} ELSE 0 END), 0) AS DECIMAL(24,2)) AS pendiente,
                 COALESCE(SUM(f.type <> 2 AND f.fk_statut = 1 AND f.paye = 0), 0) AS por_cobrar,
                 CAST(COALESCE(SUM(CASE WHEN f.type <> 2 AND f.fk_statut = 1 AND f.paye = 0 AND f.date_lim_reglement < ${hoy}
                   THEN f.total_ttc - ${sql.raw(PAGADO)} ELSE 0 END), 0) AS DECIMAL(24,2)) AS vencido,
                 CAST(COALESCE(SUM(CASE WHEN f.type = 2 AND f.fk_statut IN (1, 2) THEN f.total_ttc ELSE 0 END), 0) AS DECIMAL(24,2)) AS notas_credito,
                 COALESCE(SUM(f.type = 2 AND f.fk_statut IN (1, 2)), 0) AS cantidad_notas
          FROM ${DESDE} WHERE ${where}`,
    );
    return {
      documentos: n(r?.documentos),
      borradores: n(r?.borradores),
      total: texto(r?.total) ?? '0.00',
      pendiente: texto(r?.pendiente) ?? '0.00',
      porCobrar: n(r?.por_cobrar),
      vencido: texto(r?.vencido) ?? '0.00',
      notasCredito: texto(r?.notas_credito) ?? '0.00',
      cantidadNotas: n(r?.cantidad_notas),
    };
  }

  async consultar(
    c: ConsultaGrilla,
    entity: number,
    adicionales: ColumnasListadoFactura,
    comercial: number | null = null,
  ): Promise<{ filas: FilaListadoFactura[]; total: number }> {
    const campos = { ...CAMPOS_FACTURA, ...adicionales.campos };
    const where = this.dondeListado(campos, c, entity, comercial);
    // Los alias son nombres de campo validados (letras, números y _), nunca texto del usuario.
    const extra = Object.entries(adicionales.seleccion)
      .filter(([campo]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(campo))
      .map(([campo, expresion]) => `, ${expresion} AS \`${campo}\``)
      .join('');
    const [conteo, filas, cuentas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.filas(
        sql`SELECT ${sql.raw(COLUMNAS + extra)} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(campos, c.orden, sql`f.datef DESC, f.rowid DESC`, 'f.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
      this.cuentasBancarias(),
    ]);
    const claves = Object.keys(adicionales.seleccion);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((f) => {
        const fila: FilaListadoFactura = { ...aFila(f, cuentas) };
        for (const k of claves) fila[k] = texto(f[k]);
        return fila;
      }),
    };
  }

  /** Tercero de cada factura (de la empresa) que exista: para revisar el acceso por comercial. */
  async terceros(ids: readonly number[], entity: number): Promise<number[]> {
    if (!ids.length) return [];
    const f = await this.filas(
      sql`SELECT DISTINCT f.fk_soc FROM ${t('facture')} f
          WHERE f.rowid IN (${sql.join(
            ids.map((x) => sql`${x}`),
            sql`, `,
          )}) AND f.entity IN (0, ${entity})`,
    );
    return f.map((o) => n(o.fk_soc));
  }

  async ficha(id: number, entity: number): Promise<FichaFactura | null> {
    const [f] = await this.filas(
      sql`SELECT ${sql.raw(COLUMNAS)}, cpt.libelle_facture AS condicion, f.note_public, f.note_private,
                 f.fk_facture_source, fo.ref AS origen,
                 DATE_FORMAT(f.date_valid, '%Y-%m-%d %H:%i:%s') AS validada, uv.login AS validada_por,
                 CAST(ef.retefuente AS DECIMAL(24,2)) AS retefuente, CAST(ef.reteiva AS DECIMAL(24,2)) AS reteiva,
                 CAST(ef.reteica AS DECIMAL(24,2)) AS reteica, CAST(ef.autorretencion AS DECIMAL(24,2)) AS autorretencion,
                 CAST(ef.impuesto_consumo AS DECIMAL(24,2)) AS impuesto_consumo, CAST(ef.icui AS DECIMAL(24,2)) AS icui,
                 CAST(ef.ibua AS DECIMAL(24,2)) AS ibua, CAST(ef.icl AS DECIMAL(24,2)) AS icl,
                 CAST(ef.adv AS DECIMAL(24,2)) AS adv, CAST(ef.otros_impuestos AS DECIMAL(24,2)) AS otros_impuestos,
                 ef.orden_compra, ef.nota_facturacion, ef.metodoPago, ef.error_contable,
                 ba.label AS cuenta_bancaria,
                 DATE_FORMAT(ef.comprobante_validado, '%Y-%m-%d %H:%i:%s') AS comprobante_validado
          FROM ${DESDE}
          LEFT JOIN ${t('facture')} fo ON fo.rowid = f.fk_facture_source
          LEFT JOIN ${t('user')} uv ON uv.rowid = f.fk_user_valid
          WHERE f.rowid = ${id} AND f.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const cero = (v: unknown) => {
      const x = texto(v);
      return x === null || Number(x) === 0 ? null : x;
    };
    return {
      ...aFila(f, await this.cuentasBancarias()),
      condicionPago: texto(f.condicion),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      idFacturaOrigen: n(f.fk_facture_source) || null,
      facturaOrigen: texto(f.origen),
      validada: texto(f.validada),
      validadaPor: texto(f.validada_por),
      cuentaBancaria: texto(f.cuenta_bancaria),
      extras: {
        retefuente: cero(f.retefuente),
        reteiva: cero(f.reteiva),
        reteica: cero(f.reteica),
        autorretencion: cero(f.autorretencion),
        impuestoConsumo: cero(f.impuesto_consumo),
        icui: cero(f.icui),
        ibua: cero(f.ibua),
        icl: cero(f.icl),
        adv: cero(f.adv),
        otrosImpuestos: cero(f.otros_impuestos),
        ordenCompra: texto(f.orden_compra),
        notaFacturacion: texto(f.nota_facturacion),
        metodoPago: texto(f.metodoPago),
        errorContable: texto(f.error_contable),
        comprobanteValidado: texto(f.comprobante_validado),
      },
    };
  }

  async lineas(id: number) {
    const filas = await this.filas(
      sql`SELECT d.rowid, d.fk_product, p.ref, COALESCE(NULLIF(d.label, ''), p.label) AS nombre,
                 ${sql.raw(sqlCodigosBarras('p'))} AS codigos,
                 d.description, CAST(d.qty AS DECIMAL(24,4)) AS qty, CAST(d.subprice AS DECIMAL(24,2)) AS pu,
                 CAST(d.remise_percent AS DECIMAL(7,2)) AS descuento, CAST(d.tva_tx AS DECIMAL(7,2)) AS iva,
                 CAST(d.total_ht AS DECIMAL(24,2)) AS subtotal, CAST(d.total_tva AS DECIMAL(24,2)) AS total_iva,
                 CAST(d.total_ttc AS DECIMAL(24,2)) AS total, d.product_type,
                 CAST(de.impuesto_consumo AS DECIMAL(24,2)) AS impuesto_consumo,
                 CAST(de.icui AS DECIMAL(24,2)) AS icui, CAST(de.ibua AS DECIMAL(24,2)) AS ibua,
                 CAST(de.icl AS DECIMAL(24,2)) AS icl, CAST(de.adv AS DECIMAL(24,2)) AS adv,
                 CAST(de.otros_impuestos AS DECIMAL(24,2)) AS otros_impuestos
          FROM ${t('facturedet')} d LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          LEFT JOIN ${t('facturedet_extrafields')} de ON de.fk_object = d.rowid
          WHERE d.fk_facture = ${id} ORDER BY d.rang, d.rowid`,
    );
    const cero = (v: unknown) => {
      const x = texto(v);
      return x === null || Number(x) === 0 ? null : x;
    };
    return filas.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product) || null,
      ref: texto(f.ref),
      nombre: texto(f.nombre),
      codigoBarras: texto(f.codigos),
      descripcion: texto(f.description),
      cantidad: texto(f.qty) ?? '0',
      precio: texto(f.pu) ?? '0.00',
      descuento: texto(f.descuento) ?? '0.00',
      iva: texto(f.iva) ?? '0.00',
      subtotal: texto(f.subtotal) ?? '0.00',
      totalIva: texto(f.total_iva) ?? '0.00',
      total: texto(f.total) ?? '0.00',
      servicio: n(f.product_type) === 1,
      // Impuestos especiales de la línea (integros los guarda por línea en facturedet_extrafields)
      impuestoConsumo: cero(f.impuesto_consumo),
      icui: cero(f.icui),
      ibua: cero(f.ibua),
      icl: cero(f.icl),
      adv: cero(f.adv),
      otrosImpuestos: cero(f.otros_impuestos),
    }));
  }

  /**
   * Valores de los campos extra de la factura (expresiones de columnasExtra sobre el alias `ef`);
   * los nombres de columna ya vienen validados.
   */
  async valoresExtra(id: number, campos: Array<{ campo: string; sql: string; fecha: boolean }>) {
    if (campos.length === 0) return {} as Record<string, string | null>;
    const columnas = campos
      .map((c) =>
        c.fecha
          ? `DATE_FORMAT(${c.sql}, '%Y-%m-%d %H:%i:%s') AS \`${c.campo}\``
          : `${c.sql} AS \`${c.campo}\``,
      )
      .join(', ');
    const [f] = await this.filas(
      sql`SELECT ${sql.raw(columnas)} FROM ${t('facture_extrafields')} ef WHERE ef.fk_object = ${id}`,
    );
    return Object.fromEntries(campos.map((c) => [c.campo, texto(f?.[c.campo])]));
  }

  /**
   * Envíos de la factura al facturador electrónico (llx_facturacione_log_dian, uno por intento):
   * fecha, tipo de documento, si quedó aprobado y la respuesta de la DIAN (log_txt).
   */
  async enviosDian(id: number, tipos: readonly number[]) {
    // La tabla la comparten facturas de venta y de compra (ids de tablas distintas): solo los
    // tipos del documento (ver tiposLogVenta).
    const filas = await this.filas(
      sql`SELECT rowid, DATE_FORMAT(COALESCE(fecha_envio, tms), '%Y-%m-%d %H:%i:%s') AS fecha,
                 tipo_factura, estado, log_txt
          FROM ${t('facturacione_log_dian')}
          WHERE fk_facture = ${id} AND tipo_factura IN (${sql.join(
            tipos.map((x) => sql`${x}`),
            sql`, `,
          )})
          ORDER BY rowid DESC LIMIT 200`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      fecha: texto(f.fecha),
      tipo: n(f.tipo_factura),
      aprobado: n(f.estado) === 1,
      texto: texto(f.log_txt) ?? '',
    }));
  }

  /** La factura se transmitió como documento POS (su transacción está en la tabla POS). */
  async esTransaccionPos(id: number): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS si FROM ${t('facturacione_config_factura_pos_transaccion_dian')}
          WHERE fk_factura = ${id} LIMIT 1`,
    );
    return Boolean(f);
  }

  /** id_dian y nombre del archivo del último envío (para pedir el ZIP al facturador). */
  async archivoDian(id: number): Promise<{ numero: string | null; archivo: string | null }> {
    for (const tabla of [
      'facturacione_config_factura_transaccion_dian',
      'facturacione_config_factura_pos_transaccion_dian',
    ]) {
      const [f] = await this.filas(
        sql`SELECT id_dian, file_name FROM ${t(tabla)} WHERE fk_factura = ${id}
            ORDER BY rowid DESC LIMIT 1`,
      );
      if (f) {
        const numero = (texto(f.id_dian) ?? '').trim();
        return { numero: numero || null, archivo: (texto(f.file_name) ?? '').trim() || null };
      }
    }
    return { numero: null, archivo: null };
  }

  async pagos(id: number) {
    const filas = await this.filas(
      sql`SELECT pa.rowid, pa.ref, DATE_FORMAT(pa.datep, '%Y-%m-%d %H:%i:%s') AS fecha,
                 cp.libelle AS modo, pa.num_paiement AS numero, CAST(pf.amount AS DECIMAL(24,2)) AS valor,
                 ba.label AS cuenta
          FROM ${t('paiement_facture')} pf
          JOIN ${t('paiement')} pa ON pa.rowid = pf.fk_paiement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = pa.fk_paiement
          LEFT JOIN ${t('bank')} b ON b.rowid = pa.fk_bank
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = b.fk_account
          WHERE pf.fk_facture = ${id} ORDER BY pa.datep, pa.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref),
      fecha: texto(f.fecha),
      modo: texto(f.modo),
      numero: texto(f.numero),
      valor: texto(f.valor) ?? '0.00',
      cuenta: texto(f.cuenta),
    }));
  }

  /** Notas crédito y anticipos aplicados como descuento (llx_societe_remise_except). */
  async creditosAplicados(id: number) {
    const filas = await this.filas(
      sql`SELECT re.rowid, re.description, CAST(re.amount_ttc AS DECIMAL(24,2)) AS valor, fo.ref AS origen
          FROM ${t('societe_remise_except')} re
          LEFT JOIN ${t('facture')} fo ON fo.rowid = re.fk_facture_source
          WHERE re.fk_facture = ${id} ORDER BY re.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      descripcion: texto(f.description),
      valor: texto(f.valor) ?? '0.00',
      origen: texto(f.origen),
    }));
  }

  /** Notas crédito y facturas de reemplazo hechas sobre esta factura. */
  async relacionadas(id: number) {
    const filas = await this.filas(
      sql`SELECT r.rowid, r.ref, r.type, DATE_FORMAT(r.datef, '%Y-%m-%d') AS fecha,
                 CAST(r.total_ttc AS DECIMAL(24,2)) AS total, r.fk_statut
          FROM ${t('facture')} r WHERE r.fk_facture_source = ${id} ORDER BY r.rowid`,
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

  /** Última transacción DIAN de la factura (electrónica o POS). */
  async dian(id: number) {
    for (const tabla of [
      'facturacione_config_factura_transaccion_dian',
      'facturacione_config_factura_pos_transaccion_dian',
    ]) {
      const [f] = await this.filas(
        sql`SELECT estado, cufe, cude, qr, estado_descripcion, estado_mensaje, file_name, type_code,
                   DATE_FORMAT(date_creation, '%Y-%m-%d %H:%i:%s') AS fecha
            FROM ${t(tabla)} WHERE fk_factura = ${id} ORDER BY rowid DESC LIMIT 1`,
      );
      if (f) {
        const e = texto(f.estado);
        return {
          estado: e === '1' ? 'aceptada' : e === '0' ? 'rechazada' : 'pendiente',
          cufe: texto(f.cufe) ?? texto(f.cude),
          qr: texto(f.qr),
          descripcion: texto(f.estado_descripcion),
          mensaje: texto(f.estado_mensaje),
          archivo: texto(f.file_name),
          fecha: texto(f.fecha),
          pos: tabla.includes('_pos_'),
        } as const;
      }
    }
    return null;
  }

  /** Eventos de la agenda de la factura; `soloDe`: solo los del usuario (sin ver toda la agenda). */
  async eventos(id: number, soloDe: number | null, desde: number, cantidad: number) {
    const propio =
      soloDe === null
        ? sql``
        : sql`AND (a.fk_user_author = ${soloDe} OR a.fk_user_action = ${soloDe} OR EXISTS (
              SELECT 1 FROM ${t('actioncomm_resources')} r
              WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${soloDe}))`;
    const donde = sql`a.fk_element = ${id} AND a.elementtype = 'invoice' ${propio}`;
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
