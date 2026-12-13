import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { DOC_TYPE_RECIBO } from './motor-recibos-caja.repositorio.js';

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
    FROM ${P}integros_recibo_caja_metodos_pago mp
    JOIN ${P}bank_account ba ON ba.rowid = mp.fk_metodo_pago
   WHERE mp.fk_recibo_caja = e.rowid)`;

/**
 * Columnas del listado (como getListRecibosCajaSF de integros, sin GROUP BY/HAVING: el medio de pago
 * es una subconsulta). Corrige integros: el tipo 3 es "Libre" (integros lo mostraba como "Anticipo" y
 * no se podía filtrar); el creador borrado no saca el recibo de la lista (LEFT JOIN).
 */
export const CAMPOS_RECIBO = {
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
export type CampoRecibo = keyof typeof CAMPOS_RECIBO;

export type TipoRecibo = 'abono' | 'anticipo' | 'libre';
export type EstadoRecibo = 'borrador' | 'validado' | 'anulado';
export type TipoTerceroRecibo = 'tercero' | 'empleado';

/** Indicadores (KPI) del listado de recibos de caja. Montos: texto decimal. */
export interface ResumenRecibos {
  recibos: number;
  anulados: number;
  /** Validados: lo recaudado. */
  validados: number;
  recaudado: string;
  /** Validados que abonan facturas. */
  abonos: number;
  montoAbonos: string;
  /** Validados recibidos como anticipo. */
  anticipos: number;
  montoAnticipos: string;
  /** Borradores, aún sin validar. */
  borradores: number;
  montoBorradores: string;
}

/** Fila cruda del resumen (MySQL devuelve conteos como texto o número y DECIMAL como texto). */
interface FilaResumenRecibos {
  recibos?: unknown;
  anulados?: unknown;
  validados?: unknown;
  recaudado?: unknown;
  abonos?: unknown;
  monto_abonos?: unknown;
  anticipos?: unknown;
  monto_anticipos?: unknown;
  borradores?: unknown;
  monto_borradores?: unknown;
}

/** DECIMAL(24,2) de MySQL (llega como texto): se deja tal cual, sin pasar por número. */
const decimal = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '0.00';

export interface ReciboFila {
  id: number;
  ref: string;
  tercero: string | null;
  tipoTercero: TipoTerceroRecibo;
  idTercero: number;
  tipo: TipoRecibo;
  valor: string;
  /** Pago de Dolibarr del encabezado (los recibos de "Registrar pago" de la factura). */
  idPago: number;
  medioPago: string | null;
  estado: EstadoRecibo;
  fecha: string | null;
  observacion: string | null;
  creador: string | null;
  fechaCreacion: string | null;
  modificador: string | null;
  fechaModificacion: string | null;
}

export interface LineaAsientoRecibo {
  cuenta: string;
  nombre: string;
  tercero: string | null;
  detalle: string | null;
  debito: string;
  credito: string;
  fecha: string | null;
}

export interface ReciboDetalle extends ReciboFila {
  medios: Array<{ banco: string; valor: string }>;
  facturas: Array<{ id: number; ref: string; refCliente: string | null; valor: string }>;
  /** Notas contables, saldos iniciales e incapacidades que abonó (vienen de integros). */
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
  asiento: LineaAsientoRecibo[];
}

const DESDE = sql.raw(`${P}integros_recibo_caja e
  LEFT JOIN ${P}societe s ON s.rowid = e.fk_soc AND e.tipo_fk_soc <> 3
  LEFT JOIN ${P}user u ON u.rowid = e.fk_soc AND e.tipo_fk_soc = 3
  LEFT JOIN ${P}user uc ON uc.rowid = e.fk_user_creat
  LEFT JOIN ${P}user um ON um.rowid = e.fk_user_modif`);

const COLUMNAS = sql.raw(`e.rowid, e.ref, e.tipo, e.tipo_fk_soc, e.fk_soc, e.amount, e.estado,
  DATE_FORMAT(e.fecha_recibido, '%Y-%m-%d') AS fecha, e.observacion, ${TERCERO} AS tercero,
  ${MEDIOS} AS medio_pago, ${CAMPOS_RECIBO.creador.sql} AS creador,
  DATE_FORMAT(e.date_creation, '%Y-%m-%d %H:%i:%s') AS date_creation,
  ${CAMPOS_RECIBO.modificador.sql} AS modificador,
  DATE_FORMAT(e.date_modif, '%Y-%m-%d %H:%i:%s') AS date_modif,
  e.fk_paiement`);

function aFila(f: Fila): ReciboFila {
  const tipo = n(f.tipo);
  const estado = n(f.estado);
  const tt = n(f.tipo_fk_soc);
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    tercero: nulo(texto(f.tercero).trim()),
    tipoTercero: tt === 3 ? 'empleado' : 'tercero',
    idTercero: n(f.fk_soc),
    tipo: tipo === 1 ? 'abono' : tipo === 2 ? 'anticipo' : 'libre',
    valor: monto(f.amount),
    idPago: n(f.fk_paiement),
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

/** Listado y ficha de los recibos de caja (todos los tipos y orígenes) y anular borradores. */
@Injectable()
export class RecibosCajaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Página del listado, total de filas y suma del valor de todo lo filtrado (como integros). */
  async consultar(
    c: ConsultaGrilla<CampoRecibo>,
  ): Promise<{ filas: ReciboFila[]; total: number; valorTotal: string }> {
    const where = condicionesGrilla(CAMPOS_RECIBO, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS total, CAST(COALESCE(SUM(ROUND(e.amount, 2)), 0) AS DECIMAL(24,2)) AS valor
            FROM ${DESDE} WHERE ${where}`,
      ),
      this.filas(
        sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_RECIBO, c.orden, sql`e.rowid DESC`, 'e.rowid')}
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
   * recibos y anulados; lo recaudado (validados), separado en abonos a facturas y anticipos; y los
   * borradores que faltan por validar.
   */
  async resumen(c: ConsultaGrilla<CampoRecibo>): Promise<ResumenRecibos> {
    const where = condicionesGrilla(CAMPOS_RECIBO, c.filtros);
    const suma = (condicion: SQL) =>
      sql`CAST(COALESCE(SUM(CASE WHEN ${condicion} THEN ROUND(e.amount, 2) ELSE 0 END), 0) AS DECIMAL(24,2))`;
    const [r] = await this.filas(
      sql`SELECT COUNT(*) AS recibos,
                 COALESCE(SUM(e.estado = 20), 0) AS anulados,
                 COALESCE(SUM(e.estado = 10), 0) AS validados,
                 ${suma(sql`e.estado = 10`)} AS recaudado,
                 COALESCE(SUM(e.estado = 10 AND e.tipo = 1), 0) AS abonos,
                 ${suma(sql`e.estado = 10 AND e.tipo = 1`)} AS monto_abonos,
                 COALESCE(SUM(e.estado = 10 AND e.tipo = 2), 0) AS anticipos,
                 ${suma(sql`e.estado = 10 AND e.tipo = 2`)} AS monto_anticipos,
                 COALESCE(SUM(e.estado = 0), 0) AS borradores,
                 ${suma(sql`e.estado = 0`)} AS monto_borradores
          FROM ${DESDE} WHERE ${where}`,
    );
    const f = (r ?? {}) as FilaResumenRecibos;
    return {
      recibos: n(f.recibos),
      anulados: n(f.anulados),
      validados: n(f.validados),
      recaudado: decimal(f.recaudado),
      abonos: n(f.abonos),
      montoAbonos: decimal(f.monto_abonos),
      anticipos: n(f.anticipos),
      montoAnticipos: decimal(f.monto_anticipos),
      borradores: n(f.borradores),
      montoBorradores: decimal(f.monto_borradores),
    };
  }

  /**
   * Recibos que abonan una factura (integros_recibo_caja_detail), en cualquier estado, con lo que
   * cada uno aplicó a esa factura. Los borradores que deja integros no tienen pago todavía.
   */
  async deFactura(idFactura: number): Promise<Array<ReciboFila & { aplicado: string }>> {
    const filas = await this.filas(
      sql`SELECT ${COLUMNAS}, d.aplicado
          FROM ${DESDE}
          JOIN (SELECT fk_recibo_caja, CAST(SUM(amount) AS DECIMAL(24,2)) AS aplicado
                  FROM ${t('integros_recibo_caja_detail')}
                 WHERE fk_facture = ${idFactura} GROUP BY fk_recibo_caja) d
            ON d.fk_recibo_caja = e.rowid
          ORDER BY e.fecha_recibido, e.rowid`,
    );
    return filas.map((f) => ({ ...aFila(f), aplicado: monto(f.aplicado) }));
  }

  async ficha(id: number): Promise<ReciboDetalle | null> {
    const [f] = await this.filas(sql`SELECT ${COLUMNAS} FROM ${DESDE} WHERE e.rowid = ${id}`);
    if (!f) return null;
    const [medios, detalle, lineas, asiento] = await Promise.all([
      this.filas(
        sql`SELECT COALESCE(ba.label, CONCAT('#', mp.fk_metodo_pago)) AS banco, mp.amount
            FROM ${t('integros_recibo_caja_metodos_pago')} mp
            LEFT JOIN ${t('bank_account')} ba ON ba.rowid = mp.fk_metodo_pago
            WHERE mp.fk_recibo_caja = ${id} ORDER BY mp.rowid`,
      ),
      this.filas(
        sql`SELECT d.fk_facture, ff.ref, ff.ref_client, d.fk_nota_contable, nc.ref AS ref_nota,
                   d.fk_saldo_inicial, d.fk_nomina_liquidador, d.amount
            FROM ${t('integros_recibo_caja_detail')} d
            LEFT JOIN ${t('facture')} ff ON ff.rowid = d.fk_facture AND d.fk_facture > 0
            LEFT JOIN ${t('integros_notas_contables')} nc ON nc.rowid = d.fk_nota_contable
            WHERE d.fk_recibo_caja = ${id} ORDER BY d.rowid`,
      ),
      this.filas(
        sql`SELECT m.fk_cuenta_contable, cc.nombre AS nombre_cuenta, m.detalle, m.descripcion,
                   m.debito, m.credito,
                   NULL AS tercero
            FROM ${t('integros_recibo_caja_movimientos')} m
            LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = m.fk_cuenta_contable
            WHERE m.fk_recibo_caja = ${id} ORDER BY m.rowid`,
      ),
      this.filas(
        sql`SELECT numero_compte, label_compte, subledger_label, label_operation, debit, credit,
                   DATE_FORMAT(doc_date, '%Y-%m-%d') AS fecha
            FROM ${t('integros_accounting_bookkeeping')}
            WHERE doc_type = 'recibo_caja' AND piece_num = ${id}
            ORDER BY rowid`,
      ),
    ]);
    const facturas: ReciboDetalle['facturas'] = [];
    const otros: ReciboDetalle['otrosConceptos'] = [];
    for (const d of detalle) {
      if (n(d.fk_facture) > 0) {
        facturas.push({
          id: n(d.fk_facture),
          ref: texto(d.ref) || `#${n(d.fk_facture)}`,
          refCliente: nulo(d.ref_client),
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
        otros.push({ concepto: 'Incapacidad (nómina)', valor: monto(d.amount) });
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

  /** Clientes activos (client 1 o 3) por nombre, NIT o código, para cobrar desde Recibos. */
  async clientes(
    q: string,
  ): Promise<Array<{ id: number; nombre: string; documento: string | null }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(
      sql`SELECT s.rowid, s.nom, s.siren FROM ${t('societe')} s
          WHERE s.status = 1 AND s.client IN (1, 3)
            AND (s.nom LIKE ${like} OR s.siren LIKE ${like} OR s.code_client LIKE ${like})
          ORDER BY s.nom LIMIT 20`,
    );
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.nom), documento: nulo(o.siren) }));
  }

  /** Cabecera bloqueada para anular (FOR UPDATE). */
  async paraAnular(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<{ ref: string; estado: number } | null> {
    const [r] = await tx.execute(
      sql`SELECT ref, estado FROM ${t('integros_recibo_caja')} WHERE rowid = ${id} FOR UPDATE`,
    );
    const f = (r as unknown as Fila[])[0];
    return f ? { ref: texto(f.ref), estado: n(f.estado) } : null;
  }

  async marcarAnulado(tx: LegacyEjecutor, id: number, idUsuario: number, ahora: string) {
    await tx.execute(
      sql`UPDATE ${t('integros_recibo_caja')}
          SET estado = 20, fk_user_modif = ${idUsuario}, date_modif = ${ahora}
          WHERE rowid = ${id} AND estado = 0`,
    );
  }

  async auditoria(
    tx: LegacyEjecutor,
    a: {
      idRecibo: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element, fk_actioncomm,
            fk_user, datec, cambios)
          VALUES ('recibos_caja', '/custom/integros/src/contabilidad/contabilidad_list.php#recibos',
            'integros_recibo_caja', ${a.idRecibo}, NULL, ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`,
    );
  }

  /**
   * Datos del PDF del recibo (Documentos::descargarDocumento tipo 2 de integros): cabecera con el
   * cliente y su ciudad, medios de pago y el asiento. Corrige integros: el asiento se busca por su
   * tipo y número de documento (integros lo buscaba por la ref, que otro documento puede repetir),
   * en orden de registro, y solo recibos de la entidad.
   */
  async datosPdf(id: number, entidad: number) {
    const [r] = await this.filas(
      sql`SELECT irc.ref, irc.estado, DATE_FORMAT(irc.fecha_recibido, '%Y-%m-%d') AS fecha, irc.amount,
                 irc.observacion, s.nom, s.siren, s.phone, s.address, s.email, ccf.ciudad
          FROM ${t('integros_recibo_caja')} irc
          LEFT JOIN ${t('societe')} s ON s.rowid = irc.fk_soc
          LEFT JOIN ${t('c_ciudades_fe')} ccf ON ccf.code = s.zip
          WHERE irc.rowid = ${id} AND irc.entity = ${entidad}`,
    );
    if (!r) return null;
    const [medios, movimientos] = await Promise.all([
      this.filas(
        sql`SELECT ba.label FROM ${t('integros_recibo_caja_metodos_pago')} mp
            LEFT JOIN ${t('bank_account')} ba ON ba.rowid = mp.fk_metodo_pago
            WHERE mp.fk_recibo_caja = ${id} ORDER BY mp.rowid`,
      ),
      this.filas(
        sql`SELECT iab.numero_compte, cc.nombre AS nombre_cuenta, iab.doc_amarre_ref,
                   CASE WHEN COALESCE(iab.doc_amarre_ref, '') = '' THEN iab.label_operation ELSE '' END AS detalle,
                   iab.debit, iab.credit
            FROM ${t('integros_accounting_bookkeeping')} iab
            LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo COLLATE utf8mb4_general_ci = iab.numero_compte
            WHERE iab.doc_type = ${DOC_TYPE_RECIBO} AND iab.piece_num = ${id}
            ORDER BY iab.rowid`,
      ),
    ]);
    return {
      ref: texto(r.ref),
      /** estado 10: validado (los borradores y anulados no se envían por correo). */
      validado: Number(r.estado) === 10,
      fecha: texto(r.fecha),
      valor: texto(r.amount) || '0',
      observacion: nulo(r.observacion),
      email: texto(r.email),
      tercero: {
        nombre: texto(r.nom),
        nit: texto(r.siren),
        telefono: texto(r.phone),
        direccion: texto(r.address),
        ciudad: texto(r.ciudad),
      },
      mediosPago: medios.map((m) => texto(m.label)),
      movimientos: movimientos.map((m) => ({
        cuenta: texto(m.numero_compte),
        nombreCuenta: nulo(m.nombre_cuenta),
        tercero: '',
        facturas: texto(m.doc_amarre_ref),
        detalle: texto(m.detalle),
        debito: n(m.debit),
        credito: n(m.credit),
      })),
    };
  }
}
