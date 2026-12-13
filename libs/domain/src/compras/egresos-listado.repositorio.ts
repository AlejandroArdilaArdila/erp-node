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
import { SALDO_ANTICIPO_PROVEEDOR } from './egresos-proveedor.repositorio.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** DOUBLE de la base → texto decimal con 2 decimales (sin ruido de coma flotante). */
const monto = (v: unknown) => (Math.round(Number(v ?? 0) * 100) / 100).toFixed(2);
const nombreUsuario = (alias: string) =>
  `NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstname, ''), ' ', COALESCE(${alias}.lastname, ''))), '')`;
const fechaValida = (v: unknown): string | null => {
  const s = nulo(v);
  return s && !s.startsWith('0000') ? s : null;
};

const TERCERO = `COALESCE(CASE WHEN e.tipo_fk_soc = 3 THEN ${nombreUsuario('u')} ELSE s.nom END, '')`;
const MEDIOS = `(SELECT GROUP_CONCAT(DISTINCT ba.label ORDER BY ba.label SEPARATOR ', ')
    FROM ${P}integros_comprobantes_egresos_metodos_pago mp
    JOIN ${P}bank_account ba ON ba.rowid = mp.fk_metodo_pago
   WHERE mp.fk_egreso = e.rowid)`;

/**
 * Columnas del listado (como getListEgresosSF de integros, sin GROUP BY/HAVING: el medio de pago es
 * una subconsulta). Corrige integros: el tipo 3 es "Libre" (integros lo mostraba como "Anticipo" y
 * no se podía filtrar); el creador borrado no saca el egreso de la lista (LEFT JOIN).
 */
export const CAMPOS_EGRESO = {
  id: { sql: 'e.rowid', tipo: 'numero' },
  ref: { sql: 'e.ref', tipo: 'texto' },
  tercero: { sql: TERCERO, tipo: 'texto' },
  tipo: { sql: 'e.tipo', tipo: 'lista', valores: ['1', '2', '3'] },
  valor: { sql: 'e.amount', tipo: 'numero' },
  medioPago: { sql: `COALESCE(${MEDIOS}, '')`, tipo: 'texto' },
  estado: { sql: 'e.estado', tipo: 'lista', valores: ['0', '10', '20'] },
  fecha: { sql: 'DATE(e.fecha_recibido)', tipo: 'fecha' },
  observacion: { sql: "COALESCE(e.observacion, '')", tipo: 'texto' },
  creador: { sql: nombreUsuario('uc'), tipo: 'texto' },
  fechaCreacion: { sql: 'DATE(e.date_creation)', tipo: 'fecha' },
  modificador: { sql: nombreUsuario('um'), tipo: 'texto' },
  fechaModificacion: { sql: 'DATE(e.date_modif)', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoEgreso = keyof typeof CAMPOS_EGRESO;

export type TipoEgreso = 'pago' | 'anticipo' | 'libre';
export type EstadoEgreso = 'borrador' | 'validado' | 'anulado';
export type TipoTerceroListado = 'cliente' | 'proveedor' | 'empleado';

/** Indicadores (KPI) del listado de comprobantes de egreso. Montos: texto decimal. */
export interface ResumenEgresos {
  egresos: number;
  anulados: number;
  /** Validados: lo pagado. */
  validados: number;
  pagado: string;
  /** Validados que pagan facturas de proveedor. */
  pagos: number;
  montoPagos: string;
  /** Validados entregados como anticipo. */
  anticipos: number;
  montoAnticipos: string;
  /** Borradores, aún sin validar. */
  borradores: number;
  montoBorradores: string;
}

/** Fila cruda del resumen (MySQL devuelve conteos como texto o número y DECIMAL como texto). */
interface FilaResumenEgresos {
  egresos?: unknown;
  anulados?: unknown;
  validados?: unknown;
  pagado?: unknown;
  pagos?: unknown;
  monto_pagos?: unknown;
  anticipos?: unknown;
  monto_anticipos?: unknown;
  borradores?: unknown;
  monto_borradores?: unknown;
}

/** DECIMAL(24,2) de MySQL (llega como texto): se deja tal cual, sin pasar por número. */
const decimal = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '0.00';

export interface EgresoFila {
  id: number;
  ref: string;
  tercero: string | null;
  tipoTercero: TipoTerceroListado;
  idTercero: number;
  tipo: TipoEgreso;
  valor: string;
  /** Saldo por aplicar (solo anticipos validados). */
  saldo: string | null;
  medioPago: string | null;
  estado: EstadoEgreso;
  fecha: string | null;
  observacion: string | null;
  creador: string | null;
  fechaCreacion: string | null;
  modificador: string | null;
  fechaModificacion: string | null;
}

export interface LineaAsientoEgreso {
  cuenta: string;
  nombre: string;
  tercero: string | null;
  detalle: string | null;
  debito: string;
  credito: string;
  fecha: string | null;
}

export interface EgresoDetalle extends EgresoFila {
  medios: Array<{ banco: string; valor: string }>;
  facturas: Array<{ id: number; ref: string; refProveedor: string | null; valor: string }>;
  /** Cuentas por pagar de notas contables y saldos iniciales que pagó (vienen de integros). */
  otrosConceptos: Array<{ concepto: string; valor: string }>;
  lineas: Array<{
    cuenta: string;
    nombreCuenta: string | null;
    tercero: string | null;
    detalle: string | null;
    descripcion: string | null;
    debito: string;
    credito: string;
  }>;
  asiento: LineaAsientoEgreso[];
}

const DESDE = sql.raw(`${P}integros_comprobantes_egresos e
  LEFT JOIN ${P}societe s ON s.rowid = e.fk_soc AND e.tipo_fk_soc <> 3
  LEFT JOIN ${P}user u ON u.rowid = e.fk_soc AND e.tipo_fk_soc = 3
  LEFT JOIN ${P}user uc ON uc.rowid = e.fk_user_creat
  LEFT JOIN ${P}user um ON um.rowid = e.fk_user_modif`);

const COLUMNAS = sql.raw(`e.rowid, e.ref, e.tipo, e.tipo_fk_soc, e.fk_soc, e.amount, e.estado,
  DATE_FORMAT(e.fecha_recibido, '%Y-%m-%d') AS fecha, e.observacion, ${TERCERO} AS tercero,
  ${MEDIOS} AS medio_pago, ${CAMPOS_EGRESO.creador.sql} AS creador,
  DATE_FORMAT(e.date_creation, '%Y-%m-%d %H:%i:%s') AS date_creation,
  ${CAMPOS_EGRESO.modificador.sql} AS modificador,
  DATE_FORMAT(e.date_modif, '%Y-%m-%d %H:%i:%s') AS date_modif,
  CASE WHEN e.tipo = 2 AND e.estado = 10
       THEN CAST(${SALDO_ANTICIPO_PROVEEDOR.replace(/\ba\.(amount|rowid)\b/g, 'e.$1')} AS DECIMAL(24,2))
       ELSE NULL END AS saldo`);

function aFila(f: Fila): EgresoFila {
  const tipo = n(f.tipo);
  const estado = n(f.estado);
  const tt = n(f.tipo_fk_soc);
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    tercero: nulo(texto(f.tercero).trim()),
    tipoTercero: tt === 1 ? 'cliente' : tt === 3 ? 'empleado' : 'proveedor',
    idTercero: n(f.fk_soc),
    tipo: tipo === 1 ? 'pago' : tipo === 2 ? 'anticipo' : 'libre',
    valor: monto(f.amount),
    saldo: f.saldo === null || f.saldo === undefined ? null : monto(f.saldo),
    medioPago: nulo(f.medio_pago),
    estado: estado === 10 ? 'validado' : estado === 20 ? 'anulado' : 'borrador',
    fecha: fechaValida(f.fecha),
    observacion: nulo(f.observacion),
    creador: nulo(f.creador),
    fechaCreacion: fechaValida(f.date_creation),
    modificador: nulo(f.modificador),
    fechaModificacion: fechaValida(f.date_modif),
  };
}

/** Listado y ficha de solo lectura de los comprobantes de egreso (todos los tipos y orígenes). */
@Injectable()
export class EgresosListadoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Página del listado, total de filas y suma del valor de todo lo filtrado (como integros). */
  async consultar(
    c: ConsultaGrilla<CampoEgreso>,
  ): Promise<{ filas: EgresoFila[]; total: number; valorTotal: string }> {
    const where = condicionesGrilla(CAMPOS_EGRESO, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total, CAST(COALESCE(SUM(ROUND(e.amount, 2)), 0) AS DECIMAL(24,2)) AS valor
            FROM ${DESDE} WHERE ${where}`,
      ),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_EGRESO, c.orden, sql`e.rowid DESC`, 'e.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      valorTotal: monto(conteo[0]?.valor),
      filas: filas.map(aFila),
    };
  }

  /**
   * Indicadores del listado con los mismos filtros (todas las filas, no solo la página): cuántos
   * egresos y anulados; lo pagado (validados), separado en pagos de facturas y anticipos; y los
   * borradores que faltan por validar.
   */
  async resumen(c: ConsultaGrilla<CampoEgreso>): Promise<ResumenEgresos> {
    const where = condicionesGrilla(CAMPOS_EGRESO, c.filtros);
    const suma = (condicion: SQL) =>
      sql`CAST(COALESCE(SUM(CASE WHEN ${condicion} THEN ROUND(e.amount, 2) ELSE 0 END), 0) AS DECIMAL(24,2))`;
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS egresos,
                 COALESCE(SUM(e.estado = 20), 0) AS anulados,
                 COALESCE(SUM(e.estado = 10), 0) AS validados,
                 ${suma(sql`e.estado = 10`)} AS pagado,
                 COALESCE(SUM(e.estado = 10 AND e.tipo = 1), 0) AS pagos,
                 ${suma(sql`e.estado = 10 AND e.tipo = 1`)} AS monto_pagos,
                 COALESCE(SUM(e.estado = 10 AND e.tipo = 2), 0) AS anticipos,
                 ${suma(sql`e.estado = 10 AND e.tipo = 2`)} AS monto_anticipos,
                 COALESCE(SUM(e.estado = 0), 0) AS borradores,
                 ${suma(sql`e.estado = 0`)} AS monto_borradores
          FROM ${DESDE} WHERE ${where}`,
    );
    const f = (r ?? {}) as FilaResumenEgresos;
    return {
      egresos: n(f.egresos),
      anulados: n(f.anulados),
      validados: n(f.validados),
      pagado: decimal(f.pagado),
      pagos: n(f.pagos),
      montoPagos: decimal(f.monto_pagos),
      anticipos: n(f.anticipos),
      montoAnticipos: decimal(f.monto_anticipos),
      borradores: n(f.borradores),
      montoBorradores: decimal(f.monto_borradores),
    };
  }

  async ficha(id: number): Promise<EgresoDetalle | null> {
    const [f] = await this.filas(sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE e.rowid = ${id}`);
    if (!f) return null;
    const [medios, detalle, lineas, asiento] = await Promise.all([
      this.filas(
        sql`SELECT COALESCE(ba.label, CONCAT('#', mp.fk_metodo_pago)) AS banco, mp.amount
            FROM ${t('integros_comprobantes_egresos_metodos_pago')} mp
            LEFT JOIN ${t('bank_account')} ba ON ba.rowid = mp.fk_metodo_pago
            WHERE mp.fk_egreso = ${id} ORDER BY mp.rowid`,
      ),
      this.filas(
        sql`SELECT d.fk_facture, ff.ref, ff.ref_supplier, d.fk_nota_contable, nc.ref AS ref_nota,
                   d.fk_saldo_inicial, d.fk_nomina_liquidador, d.amount
            FROM ${t('integros_comprobantes_egresos_detail')} d
            LEFT JOIN ${t('facture_fourn')} ff ON ff.rowid = d.fk_facture AND d.fk_facture > 0
            LEFT JOIN ${t('integros_notas_contables')} nc ON nc.rowid = d.fk_nota_contable
            WHERE d.fk_egreso = ${id} ORDER BY d.rowid`,
      ),
      this.filas(
        sql`SELECT m.fk_cuenta_contable, cc.nombre AS nombre_cuenta, m.detalle, m.descripcion,
                   m.debito, m.credito,
                   CASE WHEN m.tipo_tercero = 3 THEN ${sql.raw(nombreUsuario('mu'))} ELSE ms.nom END AS tercero
            FROM ${t('integros_comprobantes_egresos_movimientos')} m
            LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = m.fk_cuenta_contable
            LEFT JOIN ${t('societe')} ms ON ms.rowid = m.fk_soc AND m.tipo_tercero <> 3
            LEFT JOIN ${t('user')} mu ON mu.rowid = m.fk_soc AND m.tipo_tercero = 3
            WHERE m.fk_egreso = ${id} ORDER BY m.rowid`,
      ),
      this.filas(
        sql`SELECT numero_compte, label_compte, subledger_label, label_operation, debit, credit,
                   DATE_FORMAT(doc_date, '%Y-%m-%d') AS fecha
            FROM ${t('integros_accounting_bookkeeping')}
            WHERE doc_type = 'certificado_egreso' AND piece_num = ${id}
            ORDER BY rowid`,
      ),
    ]);
    const facturas: EgresoDetalle['facturas'] = [];
    const otros: EgresoDetalle['otrosConceptos'] = [];
    for (const d of detalle) {
      if (n(d.fk_facture) > 0) {
        facturas.push({
          id: n(d.fk_facture),
          ref: texto(d.ref) || `#${n(d.fk_facture)}`,
          refProveedor: nulo(d.ref_supplier),
          valor: monto(d.amount),
        });
      } else if (n(d.fk_nota_contable) > 0) {
        otros.push({
          concepto: `Nota contable ${texto(d.ref_nota) || `#${n(d.fk_nota_contable)}`}`,
          valor: monto(d.amount),
        });
      } else if (n(d.fk_saldo_inicial) > 0) {
        otros.push({ concepto: 'Saldo inicial', valor: monto(d.amount) });
      } else if (n(d.fk_nomina_liquidador) > 0) {
        otros.push({ concepto: 'Nómina', valor: monto(d.amount) });
      }
    }
    return {
      ...aFila(f),
      medios: medios.map((m) => ({ banco: texto(m.banco), valor: monto(m.amount) })),
      facturas,
      otrosConceptos: otros,
      lineas: lineas.map((l) => ({
        cuenta: texto(l.fk_cuenta_contable),
        nombreCuenta: nulo(l.nombre_cuenta),
        tercero: nulo(l.tercero),
        detalle: nulo(l.detalle),
        descripcion: nulo(l.descripcion),
        debito: monto(l.debito),
        credito: monto(l.credito),
      })),
      asiento: asiento.map((a) => ({
        cuenta: texto(a.numero_compte),
        nombre: texto(a.label_compte).replace(/\s+/g, ' ').trim(),
        tercero: nulo(a.subledger_label),
        detalle: nulo(a.label_operation),
        debito: monto(a.debit),
        credito: monto(a.credit),
        fecha: nulo(a.fecha),
      })),
    };
  }

  /**
   * Datos del PDF del comprobante de egreso (Documentos::descargarDocumento tipo 1 de integros):
   * el tercero (proveedor o cliente, o el empleado con su tercero relacionado), medios de pago y el
   * asiento con la referencia de cada línea: `interna` (la ref del documento cruzado), `externa`
   * (la del proveedor, o el detalle de la nota contable; la de siempre) o `ambas`. Corrige
   * integros: el asiento se busca por su tipo y número de documento (no por la ref) y en orden.
   */
  async datosPdf(id: number, entidad: number, referencia: 'interna' | 'externa' | 'ambas') {
    const [e] = await this.filas(
      sql`SELECT e.ref, e.estado, DATE_FORMAT(e.fecha_recibido, '%Y-%m-%d') AS fecha, e.amount, e.observacion,
                 COALESCE(s.nom, COALESCE(NULLIF(srel.nom, ''), CONCAT(u.firstname, ' ', u.lastname))) AS nom,
                 COALESCE(s.siren, COALESCE(NULLIF(srel.siren, ''), ue_u.cedula), '') AS siren,
                 COALESCE(s.phone, srel.phone, u.office_phone, '') AS phone,
                 COALESCE(s.address, srel.address, u.address, '') AS address,
                 COALESCE(s.email, srel.email, u.email, '') AS email,
                 ccf.ciudad
          FROM ${t('integros_comprobantes_egresos')} e
          LEFT JOIN ${t('societe')} s ON s.rowid = e.fk_soc AND (e.tipo_fk_soc IN (1, 2) OR e.tipo_fk_soc IS NULL)
          LEFT JOIN ${t('user')} u ON u.rowid = e.fk_soc AND e.tipo_fk_soc = 3
          LEFT JOIN ${t('user_extrafields')} ue_u ON ue_u.fk_object = u.rowid
          LEFT JOIN ${t('societe')} srel ON srel.rowid = ue_u.fk_societe AND ue_u.fk_societe > 0
          LEFT JOIN ${t('c_ciudades_fe')} ccf ON ccf.code = COALESCE(s.zip, '')
          WHERE e.rowid = ${id} AND e.entity = ${entidad}`,
    );
    if (!e) return null;
    const columna =
      referencia === 'interna'
        ? sql.raw('iab.doc_amarre_ref')
        : referencia === 'ambas'
          ? sql.raw(`CASE
              WHEN iab.doc_amarre_type = 'nota_contable' AND ncd.detalle IS NOT NULL
                THEN CONCAT(iab.doc_amarre_ref, ' - ', ncd.detalle)
              WHEN COALESCE(iab.doc_amarre_type, '') != 'nota_contable' AND ff.ref_supplier IS NOT NULL AND ff.ref_supplier != ''
                THEN CONCAT(iab.doc_amarre_ref, ' - ', ff.ref_supplier)
              ELSE iab.doc_amarre_ref END`)
          : sql.raw(
              `CASE WHEN iab.doc_amarre_type = 'nota_contable' THEN ncd.detalle ELSE ff.ref_supplier END`,
            );
    const [medios, movimientos] = await Promise.all([
      this.filas(
        sql`SELECT ba.label FROM ${t('integros_comprobantes_egresos_metodos_pago')} mp
            LEFT JOIN ${t('bank_account')} ba ON ba.rowid = mp.fk_metodo_pago
            WHERE mp.fk_egreso = ${id} ORDER BY mp.rowid`,
      ),
      this.filas(
        sql`SELECT iab.numero_compte, cc.nombre AS nombre_cuenta, ${columna} AS facturas,
                   CASE WHEN COALESCE(iab.doc_amarre_ref, '') = '' THEN iab.label_operation ELSE '' END AS detalle,
                   iab.debit, iab.credit
            FROM ${t('integros_accounting_bookkeeping')} iab
            LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo COLLATE utf8mb4_general_ci = iab.numero_compte
            LEFT JOIN ${t('facture_fourn')} ff ON ff.ref COLLATE utf8mb4_general_ci = iab.doc_amarre_ref AND ff.entity = iab.entity
            LEFT JOIN (
              SELECT ced.fk_nota_contable, ced.fk_cuenta_contable,
                     GROUP_CONCAT(DISTINCT NULLIF(ncm.detalle, '') SEPARATOR ', ') AS detalle
                FROM ${t('integros_comprobantes_egresos_detail')} ced
                JOIN ${t('integros_nota_contable_movimientos')} ncm ON ncm.rowid = ced.fk_ncm_mov
               WHERE ced.fk_egreso = ${id} AND ced.fk_nota_contable IS NOT NULL
               GROUP BY ced.fk_nota_contable, ced.fk_cuenta_contable
            ) ncd ON iab.doc_amarre_type = 'nota_contable'
                 AND ncd.fk_nota_contable = iab.fk_doc
                 AND ncd.fk_cuenta_contable = iab.numero_compte
            WHERE iab.doc_type = 'certificado_egreso' AND iab.piece_num = ${id}
            ORDER BY iab.rowid`,
      ),
    ]);
    return {
      ref: texto(e.ref),
      /** estado 10: validado (los borradores y anulados no se envían por correo). */
      validado: Number(e.estado) === 10,
      fecha: texto(e.fecha),
      valor: texto(e.amount) || '0',
      observacion: nulo(e.observacion),
      email: texto(e.email),
      tercero: {
        nombre: texto(e.nom),
        nit: texto(e.siren),
        telefono: texto(e.phone),
        direccion: texto(e.address),
        ciudad: texto(e.ciudad),
      },
      mediosPago: medios.map((m) => texto(m.label)),
      movimientos: movimientos.map((m) => ({
        cuenta: texto(m.numero_compte),
        nombreCuenta: nulo(m.nombre_cuenta),
        tercero: '',
        facturas: texto(m.facturas),
        detalle: texto(m.detalle),
        debito: n(m.debit),
        credito: n(m.credit),
      })),
    };
  }
}
