import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  type FiltroGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  CAMPOS_EDADES,
  CAMPOS_POR_TERCERO,
  CAMPOS_PROYECCION,
  type CampoEdades,
  camposInternos,
  type CampoInterno,
  type CampoPorTercero,
  type CampoProyeccion,
  type Corte,
  dec,
  detalleEdades,
  fc,
  finCorte,
  inicio12m,
  porTerceroSql,
  proyeccionSql,
  SEMANAS_PROYECCION,
  tablasEdades,
  type TipoEdades,
  TOTALES_POR_TERCERO,
  TOTALES_PROYECCION,
} from './edades-sql.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nn = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Saldo hasta el cual un documento con pagos se señala como posible diferencia de redondeo. */
export const UMBRAL_REDONDEO = 100;

export interface EdadDocumentoFila {
  /** Asiento contable del documento (el mayor). */
  idAsiento: number;
  idDocumento: number;
  idTercero: number | null;
  cuenta: string | null;
  tercero: string | null;
  identificacion: string | null;
  documento: string | null;
  /** Número de la factura o nota del proveedor (solo proveedores). */
  refProveedor?: string | null;
  /** 'Y-m-d'. */
  fecha: string | null;
  /** Solo facturas (las notas crédito no vencen). */
  fechaVencimiento: string | null;
  diasMora: number;
  /** Saldo: positivo en facturas, negativo en notas crédito. */
  valor: string;
  abono: string;
  valorVencido: string;
  valor1a30: string;
  valor31a60: string;
  valor61a90: string;
  valorMas90: string;
  estado: string;
  /** Tiene pagos y le queda muy poco (≤ 100): posible diferencia de redondeo. */
  posibleRedondeo: boolean;
}

export interface TotalesEdades {
  valor: string;
  valor1a30: string;
  valor31a60: string;
  valor61a90: string;
  valorMas90: string;
}

export interface EdadPorTerceroFila {
  idTercero: number | null;
  tercero: string | null;
  identificacion: string | null;
  documentos: number;
  saldo: string;
  porVencer: string;
  vencido: string;
  notas: string;
  pctVencido: string | null;
  valor1a30: string;
  valor31a60: string;
  valor61a90: string;
  valorMas90: string;
  mayorMora: number;
  proximoVencimiento: string | null;
  calificacion: 'A' | 'B' | 'C' | 'D';
  facturado12m: string | null;
  pagado12m: string | null;
  plazoPromedio: number | null;
  diasPago: number | null;
  ultimaFactura: string | null;
  ultimoPago: string | null;
  cupo: string | null;
  pctCupo: string | null;
}
export type TotalesPorTercero = Record<keyof typeof TOTALES_POR_TERCERO, string>;

export type EdadProyeccionFila = {
  idTercero: number | null;
  tercero: string | null;
  identificacion: string | null;
} & Record<Exclude<CampoProyeccion, 'idTercero' | 'tercero' | 'identificacion'>, string>;
export type TotalesProyeccion = Record<keyof typeof TOTALES_PROYECCION, string>;

export interface DatosTercero {
  id: number;
  nombre: string | null;
  identificacion: string | null;
  telefono: string | null;
  correo: string | null;
  direccion: string | null;
  ciudad: string | null;
  codigoCondicionPago: string | null;
  condicionPago: string | null;
  codigoMedioPago: string | null;
  medioPago: string | null;
  cupo: string | null;
}

export interface PagoTerceroFila {
  /** 'Y-m-d'. */
  fechaPago: string | null;
  pago: string | null;
  idDocumento: number;
  documento: string | null;
  fechaDocumento: string | null;
  vencimiento: string | null;
  diasDesdeFactura: number;
  /** Días del pago frente al vencimiento (negativo: antes). Null en notas crédito o sin vencimiento. */
  diasVsVencimiento: number | null;
  valor: string;
  codigoMedio: string | null;
  medio: string | null;
  origen: string;
  esNota: boolean;
}

export interface MesTercero {
  /** 'Y-m'. */
  mes: string;
  facturado: string;
  notas: string;
  pagado: string;
}

const mapaTotales = (totales: Record<string, string>) =>
  sql.join(
    Object.entries(totales).map(
      ([k, col]) =>
        sql`CAST(ROUND(SUM(${sql.raw(col)}), 2) AS DECIMAL(24,2)) AS ${sql.raw(`\`${k}\``)}`,
    ),
    sql`, `,
  );

/**
 * Informes de edades de cartera de clientes y proveedores (solo lectura), igual que custom/informes
 * EdadestercerosApi: por documento, por tercero, proyección y ficha del tercero. Ver edades-sql.ts.
 */
@Injectable()
export class EdadesRepositorio {
  private readonly columnasCache = new Map<string, { hasta: number; columnas: Set<string> }>();

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** ¿Existe la columna? (informesColumnaExiste). Lista fija de tablas; se recuerda 5 min. */
  async columnaExiste(
    tabla:
      | 'societe_extrafields'
      | 'integros_paiement_rel'
      | 'integros_recibo_caja'
      | 'integros_comprobantes_egresos',
    columna: string,
  ): Promise<boolean> {
    const ahora = Date.now();
    let g = this.columnasCache.get(tabla);
    if (!g || g.hasta <= ahora) {
      const filas = await this.filas(
        sql`SELECT COLUMN_NAME AS columna FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${PREFIJO_LEGADO}${tabla}`}`,
      );
      g = { hasta: ahora + 5 * 60 * 1000, columnas: new Set(filas.map((f) => String(f.columna))) };
      this.columnasCache.set(tabla, g);
    }
    return g.columnas.has(columna);
  }

  /** Grilla por documento (listEdadesTerceros / listEdadesSuplier). */
  async porDocumento(
    tipo: TipoEdades,
    c: Corte,
    consulta: ConsultaGrilla<CampoEdades>,
    tercero?: number,
  ): Promise<{ filas: EdadDocumentoFila[]; total: number; totales: TotalesEdades }> {
    const internos = camposInternos(tipo);
    const esInterno = (k: string): k is CampoInterno => k in internos;
    const filtrosInternos = consulta.filtros.filter((f) => esInterno(f.campo)) as Array<
      FiltroGrilla<CampoInterno>
    >;
    const filtrosCalculados = consulta.filtros.filter((f) => !esInterno(f.campo));
    const filtro = sql`AND ${condicionesGrilla(internos, filtrosInternos)}
      ${tercero !== undefined ? sql`AND fa.fk_soc = ${tercero}` : sql``}`;
    const desde = sql`FROM (${detalleEdades(tipo, c, filtro)}) d
      WHERE ${condicionesGrilla(CAMPOS_EDADES, filtrosCalculados)}`;
    const predeterminado =
      tipo === 'clientes'
        ? sql`d.dias_mora DESC, d.ref_doc ASC, d.rowid ASC`
        : sql`d.dias_mora DESC, d.rowid ASC`;
    const [pagina, resumen] = await Promise.all([
      this.filas(
        sql`SELECT d.rowid, d.fk_doc, d.fk_soc, d.cuenta, d.tercero, d.identificacion, d.documento,
              d.ref_proveedor, d.fecha, d.fecha_vencida, d.dias_mora, d.estado,
              CAST(d.valor AS DECIMAL(24,2)) AS valor,
              CAST(d.abono_pago AS DECIMAL(24,2)) AS abono_pago,
              CAST(d.valor_vencido AS DECIMAL(24,2)) AS valor_vencido,
              CAST(d.valor_1_30 AS DECIMAL(24,2)) AS valor_1_30,
              CAST(d.valor_31_60 AS DECIMAL(24,2)) AS valor_31_60,
              CAST(d.valor_61_90 AS DECIMAL(24,2)) AS valor_61_90,
              CAST(d.valor_mas_90 AS DECIMAL(24,2)) AS valor_mas_90,
              (d.abono_pago <> 0 AND ABS(d.valor) <= ${UMBRAL_REDONDEO}) AS redondeo
            ${desde}
            ORDER BY ${ordenGrilla(CAMPOS_EDADES, consulta.orden, predeterminado, 'd.rowid ASC')}
            LIMIT ${consulta.cantidad} OFFSET ${consulta.desde}`,
      ),
      this.filas(
        sql`SELECT COUNT(*) AS cnt, ${mapaTotales({
          valor: 'd.valor',
          valor1a30: 'd.valor_1_30',
          valor31a60: 'd.valor_31_60',
          valor61a90: 'd.valor_61_90',
          valorMas90: 'd.valor_mas_90',
        })} ${desde}`,
      ),
    ]);
    const r = resumen[0] ?? {};
    const tot = (k: string) => texto(r[k]) ?? '0.00';
    return {
      total: n(r.cnt),
      totales: {
        valor: tot('valor'),
        valor1a30: tot('valor1a30'),
        valor31a60: tot('valor31a60'),
        valor61a90: tot('valor61a90'),
        valorMas90: tot('valorMas90'),
      },
      filas: pagina.map((f) => ({
        idAsiento: n(f.rowid),
        idDocumento: n(f.fk_doc),
        idTercero: nn(f.fk_soc),
        cuenta: texto(f.cuenta),
        tercero: texto(f.tercero),
        identificacion: texto(f.identificacion),
        documento: texto(f.documento),
        ...(tipo === 'proveedores' ? { refProveedor: texto(f.ref_proveedor) } : {}),
        fecha: texto(f.fecha),
        fechaVencimiento: texto(f.fecha_vencida),
        diasMora: n(f.dias_mora),
        valor: texto(f.valor) ?? '0.00',
        abono: texto(f.abono_pago) ?? '0.00',
        valorVencido: texto(f.valor_vencido) ?? '0.00',
        valor1a30: texto(f.valor_1_30) ?? '0.00',
        valor31a60: texto(f.valor_31_60) ?? '0.00',
        valor61a90: texto(f.valor_61_90) ?? '0.00',
        valorMas90: texto(f.valor_mas_90) ?? '0.00',
        estado: texto(f.estado) ?? '',
        posibleRedondeo: n(f.redondeo) === 1,
      })),
    };
  }

  private async conCupo(tipo: TipoEdades): Promise<boolean> {
    return tipo === 'clientes' && this.columnaExiste('societe_extrafields', 'cupo_base');
  }

  private static porTerceroFila(f: Fila): EdadPorTerceroFila {
    const cal = texto(f.calificacion);
    return {
      idTercero: nn(f.fk_soc),
      tercero: texto(f.tercero),
      identificacion: texto(f.identificacion),
      documentos: n(f.documentos),
      saldo: texto(f.saldo) ?? '0.00',
      porVencer: texto(f.por_vencer) ?? '0.00',
      vencido: texto(f.vencido) ?? '0.00',
      notas: texto(f.notas) ?? '0.00',
      pctVencido: texto(f.pct_vencido),
      valor1a30: texto(f.valor_1_30) ?? '0.00',
      valor31a60: texto(f.valor_31_60) ?? '0.00',
      valor61a90: texto(f.valor_61_90) ?? '0.00',
      valorMas90: texto(f.valor_mas_90) ?? '0.00',
      mayorMora: n(f.mayor_mora),
      proximoVencimiento: texto(f.proximo_vencimiento),
      calificacion: cal === 'A' || cal === 'B' || cal === 'C' ? cal : 'D',
      facturado12m: texto(f.facturado_12m),
      pagado12m: texto(f.pagado_12m),
      plazoPromedio: nn(f.plazo_promedio),
      diasPago: nn(f.dias_pago),
      ultimaFactura: texto(f.ultima_factura),
      ultimoPago: texto(f.ultimo_pago),
      cupo: texto(f.cupo),
      pctCupo: texto(f.pct_cupo),
    };
  }

  /** Grilla agrupada (grillaAgrupada): filtros, orden (saldo desc), página, conteo y totales. */
  private async agrupada<C extends string>(
    base: SQL,
    campos: Record<C, CampoGrilla>,
    totales: Record<string, string>,
    consulta: ConsultaGrilla<C>,
  ): Promise<{ pagina: Fila[]; total: number; totales: Record<string, string> }> {
    const desde = sql`FROM (${base}) t WHERE ${condicionesGrilla(campos, consulta.filtros)}`;
    const [pagina, resumen] = await Promise.all([
      this.filas(
        sql`SELECT t.* ${desde}
            ORDER BY ${ordenGrilla(campos, consulta.orden, sql`t.saldo DESC, t.fk_soc ASC`, 't.fk_soc ASC')}
            LIMIT ${consulta.cantidad} OFFSET ${consulta.desde}`,
      ),
      this.filas(sql`SELECT COUNT(*) AS cnt, ${mapaTotales(totales)} ${desde}`),
    ]);
    const r = resumen[0] ?? {};
    return {
      pagina,
      total: n(r.cnt),
      totales: Object.fromEntries(Object.keys(totales).map((k) => [k, texto(r[k]) ?? '0.00'])),
    };
  }

  /** Estudio de cartera por tercero (edadesPorTercero). */
  async porTercero(
    tipo: TipoEdades,
    c: Corte,
    consulta: ConsultaGrilla<CampoPorTercero>,
  ): Promise<{ filas: EdadPorTerceroFila[]; total: number; totales: TotalesPorTercero }> {
    const base = porTerceroSql(tipo, c, { conCupo: await this.conCupo(tipo) });
    const r = await this.agrupada(base, CAMPOS_POR_TERCERO, TOTALES_POR_TERCERO, consulta);
    return {
      filas: r.pagina.map((f) => EdadesRepositorio.porTerceroFila(f)),
      total: r.total,
      totales: r.totales as TotalesPorTercero,
    };
  }

  /** Proyección de vencimientos por semana y tercero (edadesProyeccion). */
  async proyeccion(
    tipo: TipoEdades,
    c: Corte,
    consulta: ConsultaGrilla<CampoProyeccion>,
  ): Promise<{ filas: EdadProyeccionFila[]; total: number; totales: TotalesProyeccion }> {
    const r = await this.agrupada(
      proyeccionSql(tipo, c),
      CAMPOS_PROYECCION,
      TOTALES_PROYECCION,
      consulta,
    );
    const semanas = Object.fromEntries(
      Array.from({ length: SEMANAS_PROYECCION }, (_, i) => i + 1).map((k) => [`semana${k}`, k]),
    );
    return {
      filas: r.pagina.map(
        (f) =>
          ({
            idTercero: nn(f.fk_soc),
            tercero: texto(f.tercero),
            identificacion: texto(f.identificacion),
            saldo: texto(f.saldo) ?? '0.00',
            vencido: texto(f.vencido) ?? '0.00',
            ...Object.fromEntries(
              Object.entries(semanas).map(([k, i]) => [k, texto(f[`sem_${i}`]) ?? '0.00']),
            ),
            posterior: texto(f.posterior) ?? '0.00',
            sinVencimiento: texto(f.sin_vencimiento) ?? '0.00',
            notas: texto(f.notas) ?? '0.00',
          }) as EdadProyeccionFila,
      ),
      total: r.total,
      totales: r.totales as TotalesProyeccion,
    };
  }

  /** Resumen del tercero: su fila de "Por tercero" con solo sus documentos (null si no tiene). */
  async resumenTercero(
    tipo: TipoEdades,
    c: Corte,
    tercero: number,
  ): Promise<EdadPorTerceroFila | null> {
    const base = porTerceroSql(tipo, c, { tercero, conCupo: await this.conCupo(tipo) });
    const [f] = await this.filas(sql`SELECT t.* FROM (${base}) t WHERE t.fk_soc = ${tercero}`);
    return f ? EdadesRepositorio.porTerceroFila(f) : null;
  }

  /** Datos de contacto y condiciones del tercero (null si no existe). */
  async datosTercero(tipo: TipoEdades, tercero: number): Promise<DatosTercero | null> {
    const cli = tipo === 'clientes';
    const conCupo = await this.conCupo(tipo);
    const [f] = await this.filas(
      sql`SELECT s.rowid, s.nom, s.siren, s.phone, s.email, s.address, s.town,
            cr.code AS cond_code, cr.libelle AS condicion_pago, cp.code AS medio_code, cp.libelle AS medio_pago,
            ${conCupo ? sql`CAST(${sql.raw(dec('se.cupo_base'))} AS DECIMAL(24,2))` : sql`NULL`} AS cupo
          FROM ${t('societe')} s
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = s.${sql.raw(cli ? 'cond_reglement' : 'cond_reglement_supplier')}
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = s.${sql.raw(cli ? 'mode_reglement' : 'mode_reglement_supplier')}
          ${conCupo ? sql`LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid` : sql``}
          WHERE s.rowid = ${tercero}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      nombre: texto(f.nom),
      identificacion: texto(f.siren),
      telefono: texto(f.phone),
      correo: texto(f.email),
      direccion: texto(f.address),
      ciudad: texto(f.town),
      codigoCondicionPago: texto(f.cond_code),
      condicionPago: texto(f.condicion_pago),
      codigoMedioPago: texto(f.medio_code),
      medioPago: texto(f.medio_pago),
      cupo: texto(f.cupo),
    };
  }

  /**
   * Pagos aplicados a documentos del tercero en los 12 meses anteriores al corte (pagosTercero), con
   * su origen: recibo de caja / egreso / nota contable (integros_paiement_rel o el encabezado del
   * documento) o pago directo. Máximo 1000.
   *
   * Corrige Dolibarr: el encabezado del recibo/egreso se unía con LEFT JOIN y repetía el pago si
   * había más de uno; aquí EXISTS. Desempate estable por la línea del pago.
   */
  async pagosTercero(tipo: TipoEdades, c: Corte, tercero: number): Promise<PagoTerceroFila[]> {
    const x = tablasEdades(tipo);
    const cli = tipo === 'clientes';
    const [conRel, conRecibo, conEgreso] = await Promise.all([
      this.columnaExiste('integros_paiement_rel', 'fk_paiement'),
      cli ? this.columnaExiste('integros_recibo_caja', 'fk_paiement') : Promise.resolve(false),
      cli
        ? Promise.resolve(false)
        : this.columnaExiste('integros_comprobantes_egresos', 'fk_paiement'),
    ]);
    const origenes: SQL[] = [];
    if (conRel) {
      origenes.push(sql`CASE rel.tipo_documento WHEN 0 THEN 'Recibo de caja'
        WHEN 1 THEN 'Comprobante de egreso' WHEN 2 THEN 'Nota contable (cruce)' ELSE NULL END`);
    }
    if (conRecibo) {
      origenes.push(sql`CASE WHEN EXISTS (SELECT 1 FROM ${t('integros_recibo_caja')} rcl
        WHERE rcl.fk_paiement = p.rowid) THEN 'Recibo de caja' END`);
    }
    if (conEgreso) {
      origenes.push(sql`CASE WHEN EXISTS (SELECT 1 FROM ${t('integros_comprobantes_egresos')} cel
        WHERE cel.fk_paiement = p.rowid) THEN 'Comprobante de egreso' END`);
    }
    const origen = sql`COALESCE(${sql.join([...origenes, sql`'Pago directo'`], sql`, `)})`;
    const joinRel = conRel
      ? sql`LEFT JOIN (SELECT fk_paiement, MIN(tipo_documento) AS tipo_documento
            FROM ${t('integros_paiement_rel')} WHERE tipo_paiement = ${sql.raw(cli ? "'customer'" : "'supplier'")}
            GROUP BY fk_paiement) rel ON rel.fk_paiement = p.rowid`
      : sql``;
    const filas = await this.filas(
      sql`SELECT DATE_FORMAT(p.datep, '%Y-%m-%d') AS fecha_pago, p.ref AS pago, f.rowid AS fk_doc,
            f.ref AS documento, DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha_documento,
            DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS vencimiento,
            DATEDIFF(p.datep, f.datef) AS dias_desde_factura,
            CASE WHEN f.date_lim_reglement IS NOT NULL THEN DATEDIFF(p.datep, f.date_lim_reglement) END AS dias_vs_vencimiento,
            CAST(${sql.raw(dec('pf.amount'))} AS DECIMAL(24,2)) AS valor,
            cp.code AS medio_code, cp.libelle AS medio, ${origen} AS origen, f.type AS tipo_doc
          FROM ${x.rel} pf
          INNER JOIN ${x.pag} p ON p.rowid = pf.${sql.raw(x.relPago)}
          INNER JOIN ${x.fac} f ON f.rowid = pf.${sql.raw(x.relFactura)}
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = p.fk_paiement
          ${joinRel}
          WHERE f.fk_soc = ${tercero} AND f.entity = ${c.entity}
            AND p.datep >= ${inicio12m(c)} AND p.datep < ${finCorte(c)}
          ORDER BY p.datep DESC, p.rowid DESC, pf.rowid DESC
          LIMIT 1000`,
    );
    return filas.map((f) => {
      const esNota = n(f.tipo_doc) === 2;
      return {
        fechaPago: texto(f.fecha_pago),
        pago: texto(f.pago),
        idDocumento: n(f.fk_doc),
        documento: texto(f.documento),
        fechaDocumento: texto(f.fecha_documento),
        vencimiento: texto(f.vencimiento),
        diasDesdeFactura: n(f.dias_desde_factura),
        // Las notas crédito no vencen: no se comparan contra vencimiento.
        diasVsVencimiento: esNota ? null : nn(f.dias_vs_vencimiento),
        valor: texto(f.valor) ?? '0.00',
        codigoMedio: texto(f.medio_code),
        medio: texto(f.medio),
        origen: texto(f.origen) ?? 'Pago directo',
        esNota,
      };
    });
  }

  /**
   * Facturado, notas crédito y pagado por mes del tercero (mensualTercero), desde `desde` ('Y-m-d',
   * primer día del primer mes) hasta el corte. Solo los meses con movimiento.
   */
  async mensualTercero(
    tipo: TipoEdades,
    c: Corte,
    tercero: number,
    desde: string,
  ): Promise<Map<string, Omit<MesTercero, 'mes'>>> {
    const x = tablasEdades(tipo);
    const total = sql.raw(dec('f.total_ttc'));
    const [fact, pag] = await Promise.all([
      this.filas(
        sql`SELECT DATE_FORMAT(f.datef, '%Y-%m') AS mes,
              CAST(ROUND(SUM(CASE WHEN f.type <> 2 THEN ${total} ELSE 0 END), 2) AS DECIMAL(24,2)) AS facturado,
              CAST(ROUND(SUM(CASE WHEN f.type = 2 THEN ABS(${total}) ELSE 0 END), 2) AS DECIMAL(24,2)) AS notas
            FROM ${x.fac} f
            WHERE f.fk_soc = ${tercero} AND f.entity = ${c.entity} AND f.fk_statut IN (1, 2)
              AND f.datef >= CAST(${desde} AS DATE) AND f.datef <= ${fc(c)}
            GROUP BY mes`,
      ),
      this.filas(
        sql`SELECT DATE_FORMAT(p.datep, '%Y-%m') AS mes,
              CAST(ROUND(SUM(${sql.raw(dec('pf.amount'))}), 2) AS DECIMAL(24,2)) AS pagado
            FROM ${x.rel} pf
            INNER JOIN ${x.pag} p ON p.rowid = pf.${sql.raw(x.relPago)}
            INNER JOIN ${x.fac} f ON f.rowid = pf.${sql.raw(x.relFactura)}
            WHERE f.fk_soc = ${tercero} AND f.entity = ${c.entity} AND f.type <> 2
              AND p.datep >= CAST(${desde} AS DATE) AND p.datep < ${finCorte(c)}
            GROUP BY mes`,
      ),
    ]);
    const meses = new Map<string, Omit<MesTercero, 'mes'>>();
    const de = (mes: string) => {
      let m = meses.get(mes);
      if (!m) meses.set(mes, (m = { facturado: '0.00', notas: '0.00', pagado: '0.00' }));
      return m;
    };
    for (const f of fact) {
      const m = de(String(f.mes));
      m.facturado = texto(f.facturado) ?? '0.00';
      m.notas = texto(f.notas) ?? '0.00';
    }
    for (const f of pag) de(String(f.mes)).pagado = texto(f.pagado) ?? '0.00';
    return meses;
  }
}
