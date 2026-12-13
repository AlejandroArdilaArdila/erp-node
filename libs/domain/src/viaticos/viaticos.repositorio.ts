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

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
const nombreUsuario = (alias: string) =>
  `TRIM(CONCAT(COALESCE(${alias}.firstname, ''), ' ', COALESCE(${alias}.lastname, '')))`;

/**
 * Monto decimal de la base → texto con hasta 2 decimales, sin pasar por float ("1500", "12.5").
 * Los montos del viático son INT; los del asiento, DECIMAL.
 */
export const montoViatico = (v: unknown): string => {
  const s = nulo(v) ?? '0';
  const negativo = s.startsWith('-');
  const [e = '0', d = ''] = (negativo ? s.slice(1) : s).split('.');
  const centavos = BigInt(`${e}${(d + '000').slice(0, 3)}`);
  const r = (centavos + 5n) / 10n;
  const dec = (r % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  const abs = `${r / 100n}${dec ? `.${dec}` : ''}`;
  return negativo && r !== 0n ? `-${abs}` : abs;
};

/** Estados del viático (llx_gastosviaticos_solicitud_viaticos.estado). */
export const ESTADOS_VIATICO: Record<number, string> = {
  0: 'Borrador',
  1: 'Solicitado',
  2: 'Aprobado',
  3: 'Desembolsado',
  4: 'Legalizado',
  5: 'Anulado',
};

/** Estado de un egreso o recibo anulado en integros. */
export const PAGO_ANULADO = 20;

/**
 * Consulta base del listado (api_viaticos::sqlBaseListado): un viático por fila, con el gastado
 * calculado desde sus gastos y el saldo de los desembolsados y legalizados.
 */
const BASE = sql.raw(`SELECT sv.rowid, sv.ref, sv.estado, sv.fk_solicitante, sv.entity,
    ${nombreUsuario('u1')} AS solicitante, ${nombreUsuario('u2')} AS aprobador,
    sv.descripcion,
    DATE_FORMAT(sv.fecha_solicitud, '%Y-%m-%d') AS fecha_solicitud,
    DATE_FORMAT(sv.fecha_aprobacion, '%Y-%m-%d') AS fecha_aprobacion,
    DATE_FORMAT(sv.fecha_entrega_dinero, '%Y-%m-%d') AS fecha_entrega_dinero,
    DATE_FORMAT(sv.fecha_cierre, '%Y-%m-%d') AS fecha_cierre,
    sv.monto_solicitado, sv.monto_aprobado,
    COALESCE(g.total, 0) AS monto_gastado,
    CASE WHEN sv.estado IN (3, 4) THEN sv.monto_aprobado - COALESCE(g.total, 0) END AS saldo,
    sv.fk_egreso, eg.ref AS ref_egreso,
    CASE WHEN sv.estado = 3 AND sv.fecha_entrega_dinero IS NOT NULL
      THEN DATEDIFF(CURDATE(), DATE(sv.fecha_entrega_dinero)) END AS dias_abierto
  FROM ${P}gastosviaticos_solicitud_viaticos sv
  LEFT JOIN (SELECT fk_solicitud, SUM(valor) AS total FROM ${P}gastosviaticos_gastos
    GROUP BY fk_solicitud) g ON g.fk_solicitud = sv.rowid
  LEFT JOIN ${P}user u1 ON u1.rowid = sv.fk_solicitante
  LEFT JOIN ${P}user u2 ON u2.rowid = sv.fk_aprobador
  LEFT JOIN ${P}integros_comprobantes_egresos eg ON eg.rowid = sv.fk_egreso`);

/** Columnas del listado que se filtran u ordenan (sobre la consulta base, alias t). */
export const CAMPOS_VIATICO = {
  id: { sql: 't.rowid', tipo: 'numero' },
  ref: { sql: "COALESCE(t.ref, '')", tipo: 'texto' },
  estado: { sql: 't.estado', tipo: 'lista', valores: ['0', '1', '2', '3', '4', '5'] },
  solicitante: { sql: 't.solicitante', tipo: 'texto' },
  aprobador: { sql: 't.aprobador', tipo: 'texto' },
  descripcion: { sql: "COALESCE(t.descripcion, '')", tipo: 'texto' },
  fechaSolicitud: { sql: 't.fecha_solicitud', tipo: 'fecha' },
  fechaAprobacion: { sql: 't.fecha_aprobacion', tipo: 'fecha' },
  fechaEntrega: { sql: 't.fecha_entrega_dinero', tipo: 'fecha' },
  fechaCierre: { sql: 't.fecha_cierre', tipo: 'fecha' },
  montoSolicitado: { sql: 't.monto_solicitado', tipo: 'numero' },
  montoAprobado: { sql: 't.monto_aprobado', tipo: 'numero' },
  montoGastado: { sql: 't.monto_gastado', tipo: 'numero' },
  saldo: { sql: 't.saldo', tipo: 'numero' },
  refEgreso: { sql: "COALESCE(t.ref_egreso, '')", tipo: 'texto' },
  diasAbierto: { sql: 't.dias_abierto', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoViatico = keyof typeof CAMPOS_VIATICO;

export interface ViaticoFila {
  id: number;
  ref: string;
  estado: number;
  estadoTexto: string;
  solicitante: string;
  aprobador: string;
  descripcion: string;
  fechaSolicitud: string | null;
  fechaAprobacion: string | null;
  fechaEntrega: string | null;
  fechaCierre: string | null;
  montoSolicitado: string;
  montoAprobado: string;
  montoGastado: string;
  /** Aprobado − gastado; solo desembolsados y legalizados. Negativo: gastó de más. */
  saldo: string | null;
  idEgreso: number | null;
  refEgreso: string | null;
  /** Días desde el desembolso de los que siguen sin legalizar. */
  diasAbierto: number | null;
}

export interface ResumenViaticos {
  porAprobar: number;
  montoPorAprobar: string;
  sinLegalizar: number;
  saldoAbierto: string;
  vencidos: number;
  legalizadoAnio: string;
  cantLegalizadoAnio: number;
}

/** Viático con lo necesario para la ficha (ViaticosContabilidad::viatico). */
export interface ViaticoBase {
  id: number;
  ref: string;
  estado: number;
  idSolicitante: number;
  solicitante: string;
  idAprobador: number | null;
  aprobador: string;
  descripcion: string;
  montoSolicitado: string;
  montoAprobado: string;
  fechaSolicitud: string | null;
  fechaAprobacion: string | null;
  fechaEntrega: string | null;
  fechaCierre: string | null;
  idEgreso: number | null;
  idNotaLegalizacion: number | null;
  idReciboReintegro: number | null;
  idEgresoComplemento: number | null;
  idDeduccionNomina: number | null;
  cantGastos: number;
}

export interface GastoViatico {
  id: number;
  fecha: string | null;
  concepto: string;
  tercero: string | null;
  cuenta: string;
  cuentaNombre: string | null;
  centroCostos: string | null;
  valor: string;
  base: string;
  sinSoporte: boolean;
  soportes: number;
}

export interface TotalesGastos {
  gastado: string;
  sinSoporte: string;
  cantSinSoporte: number;
}

/** Documento contable amarrado: egreso (1), nota contable (2) o recibo de caja (0). */
export interface DocumentoContableViatico {
  id: number;
  ref: string;
  existe: boolean;
  anulado: boolean;
  valor: string | null;
  fecha: string | null;
}

export interface LineaAsiento {
  cuenta: string;
  nombre: string | null;
  debito: string;
  credito: string;
}

export interface HistorialViatico {
  fecha: string;
  accion: string;
  detalle: string;
  usuario: string;
}

export interface CuentaContable {
  codigo: string;
  nombre: string;
  activa: boolean;
  hijas: number;
}

export interface GastoParaValidar {
  valor: string;
  fecha: string | null;
  cuentaExiste: boolean;
  cuentaActiva: boolean;
  hijas: number;
}

export interface EgresoDesembolso {
  ref: string;
  estado: number;
  monto: string;
  idTercero: number;
  tipoTercero: string;
}

export interface CuotaNomina {
  id: number;
  desde: string;
  hasta: string;
  valor: string;
}

export interface NominaDeduccion {
  ref: string;
  validada: boolean;
  valor: string;
  inicio: string | null;
  fin: string | null;
}

export interface DeduccionNomina {
  id: number;
  etiqueta: string;
  activa: boolean;
  cuotas: CuotaNomina[];
  nominas: NominaDeduccion[];
}

function aFila(f: Fila): ViaticoFila {
  const estado = n(f.estado);
  return {
    id: n(f.rowid),
    ref: texto(f.ref),
    estado,
    estadoTexto: ESTADOS_VIATICO[estado] ?? '',
    solicitante: texto(f.solicitante),
    aprobador: texto(f.aprobador),
    descripcion: texto(f.descripcion),
    fechaSolicitud: nulo(f.fecha_solicitud),
    fechaAprobacion: nulo(f.fecha_aprobacion),
    fechaEntrega: nulo(f.fecha_entrega_dinero),
    fechaCierre: nulo(f.fecha_cierre),
    montoSolicitado: montoViatico(f.monto_solicitado),
    montoAprobado: montoViatico(f.monto_aprobado),
    montoGastado: montoViatico(f.monto_gastado),
    saldo: f.saldo === null || f.saldo === undefined ? null : montoViatico(f.saldo),
    idEgreso: n(f.fk_egreso) || null,
    refEgreso: nulo(f.ref_egreso),
    diasAbierto: f.dias_abierto === null || f.dias_abierto === undefined ? null : n(f.dias_abierto),
  };
}

/** Soportes del gasto: la columna JSON llega leída (lista u objeto) o como texto. */
export function contarSoportes(v: unknown): number {
  let e: unknown = v;
  if (typeof v === 'string') {
    try {
      e = JSON.parse(v);
    } catch {
      return 0;
    }
  }
  if (Array.isArray(e)) return e.length;
  return e && typeof e === 'object' ? Object.keys(e).length : 0;
}

/** Nombres de los archivos de soporte del gasto (columna JSON `evidencia`), en su orden. */
export function listaSoportes(v: unknown): string[] {
  let e: unknown = v;
  if (typeof v === 'string') {
    try {
      e = JSON.parse(v);
    } catch {
      return [];
    }
  }
  const valores = Array.isArray(e) ? e : e && typeof e === 'object' ? Object.values(e) : [];
  return valores.filter((x): x is string => typeof x === 'string' && x !== '');
}

/** Lectura de Gastos y viáticos (custom/gastosviaticos) para la web. */
@Injectable()
export class ViaticosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** `solicitante`: sin «ver todos», solo los del propio usuario; null = todos. */
  private alcance(entity: number, solicitante: number | null): SQL {
    return solicitante === null
      ? sql`t.entity = ${entity}`
      : sql`t.entity = ${entity} AND t.fk_solicitante = ${solicitante}`;
  }

  async consultar(
    c: ConsultaGrilla<CampoViatico>,
    entity: number,
    solicitante: number | null,
  ): Promise<{ filas: ViaticoFila[]; total: number }> {
    const where = sql`${this.alcance(entity, solicitante)} AND ${condicionesGrilla(CAMPOS_VIATICO, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM (${BASE}) AS t WHERE ${where}`),
      this.filas(
        sql`SELECT t.* FROM (${BASE}) AS t WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_VIATICO, c.orden, sql`t.rowid DESC`, 't.rowid')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }

  /**
   * Indicadores (KPI) del listado. Con `filtros` cuenta solo los viáticos que pasan los filtros de
   * la grilla (la página y el orden no cuentan); sin ellos, todos los del alcance del usuario.
   */
  async resumen(
    entity: number,
    solicitante: number | null,
    anio: number,
    diasAlerta: number,
    filtros: ConsultaGrilla<CampoViatico>['filtros'] = [],
  ): Promise<ResumenViaticos> {
    const [o] = await this.filas(
      sql`SELECT
            SUM(t.estado = 1) AS por_aprobar,
            COALESCE(SUM(CASE WHEN t.estado = 1 THEN t.monto_solicitado END), 0) AS monto_por_aprobar,
            SUM(t.estado = 3) AS sin_legalizar,
            COALESCE(SUM(CASE WHEN t.estado = 3 THEN t.saldo END), 0) AS saldo_abierto,
            SUM(t.estado = 3 AND t.dias_abierto > ${diasAlerta}) AS vencidos,
            COALESCE(SUM(CASE WHEN t.estado = 4 AND YEAR(t.fecha_cierre) = ${anio}
              THEN t.monto_gastado END), 0) AS legalizado_anio,
            SUM(t.estado = 4 AND YEAR(t.fecha_cierre) = ${anio}) AS cant_legalizado_anio
          FROM (${BASE}) AS t
          WHERE ${this.alcance(entity, solicitante)} AND ${condicionesGrilla(CAMPOS_VIATICO, filtros)}`,
    );
    return {
      porAprobar: n(o?.por_aprobar),
      montoPorAprobar: montoViatico(o?.monto_por_aprobar),
      sinLegalizar: n(o?.sin_legalizar),
      saldoAbierto: montoViatico(o?.saldo_abierto),
      vencidos: n(o?.vencidos),
      legalizadoAnio: montoViatico(o?.legalizado_anio),
      cantLegalizadoAnio: n(o?.cant_legalizado_anio),
    };
  }

  /** Si la tabla tiene la columna (las de reintegro y cierre llegan al reinicializar el módulo). */
  async columnas(): Promise<Set<string>> {
    const r = await this.filas(
      sql`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${P}gastosviaticos_solicitud_viaticos`}`,
    );
    return new Set(r.map((x) => texto(x.c)));
  }

  /** null si no existe o es de otra entidad. */
  async viatico(id: number, entity: number, cols: Set<string>): Promise<ViaticoBase | null> {
    const col = (c: string) => sql.raw(cols.has(c) ? `sv.${c}` : 'NULL');
    const [f] = await this.filas(
      sql`SELECT sv.rowid, sv.ref, sv.estado, sv.fk_solicitante, sv.fk_aprobador, sv.descripcion,
                 sv.monto_solicitado, sv.monto_aprobado,
                 DATE_FORMAT(sv.fecha_solicitud, '%Y-%m-%d') AS fecha_solicitud,
                 DATE_FORMAT(sv.fecha_aprobacion, '%Y-%m-%d') AS fecha_aprobacion,
                 DATE_FORMAT(sv.fecha_entrega_dinero, '%Y-%m-%d') AS fecha_entrega_dinero,
                 DATE_FORMAT(sv.fecha_cierre, '%Y-%m-%d') AS fecha_cierre,
                 sv.fk_egreso, ${col('fk_nota_legalizacion')} AS fk_nota_legalizacion,
                 ${col('fk_recibo_reintegro')} AS fk_recibo_reintegro,
                 ${col('fk_egreso_complemento')} AS fk_egreso_complemento,
                 ${col('fk_deduccion_nomina')} AS fk_deduccion_nomina,
                 (SELECT COUNT(*) FROM ${t('gastosviaticos_gastos')} g WHERE g.fk_solicitud = sv.rowid) AS cant_gastos,
                 ${sql.raw(nombreUsuario('u1'))} AS solicitante,
                 ${sql.raw(nombreUsuario('u2'))} AS aprobador
          FROM ${t('gastosviaticos_solicitud_viaticos')} sv
          LEFT JOIN ${t('user')} u1 ON u1.rowid = sv.fk_solicitante
          LEFT JOIN ${t('user')} u2 ON u2.rowid = sv.fk_aprobador
          WHERE sv.rowid = ${id} AND sv.entity = ${entity}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref),
      estado: n(f.estado),
      idSolicitante: n(f.fk_solicitante),
      solicitante: texto(f.solicitante),
      idAprobador: n(f.fk_aprobador) || null,
      aprobador: n(f.fk_aprobador) ? texto(f.aprobador) : '',
      descripcion: texto(f.descripcion),
      montoSolicitado: montoViatico(f.monto_solicitado),
      montoAprobado: montoViatico(f.monto_aprobado),
      fechaSolicitud: nulo(f.fecha_solicitud),
      fechaAprobacion: nulo(f.fecha_aprobacion),
      fechaEntrega: nulo(f.fecha_entrega_dinero),
      fechaCierre: nulo(f.fecha_cierre),
      idEgreso: n(f.fk_egreso) || null,
      idNotaLegalizacion: n(f.fk_nota_legalizacion) || null,
      idReciboReintegro: n(f.fk_recibo_reintegro) || null,
      idEgresoComplemento: n(f.fk_egreso_complemento) || null,
      idDeduccionNomina: n(f.fk_deduccion_nomina) || null,
      cantGastos: n(f.cant_gastos),
    };
  }

  async gastos(id: number): Promise<GastoViatico[]> {
    const r = await this.filas(
      sql`SELECT g.rowid, DATE_FORMAT(g.fecha, '%Y-%m-%d') AS fecha, g.concepto, g.valor, g.base,
                 g.gastos_sin_soporte, g.evidencia, g.fk_cuenta_contable, cc.nombre AS cuenta_nombre,
                 cco.titulo AS centro_costos,
                 CASE WHEN g.tipo_tercero = 2 THEN s.nom ELSE ${sql.raw(nombreUsuario('u'))} END AS tercero
          FROM ${t('gastosviaticos_gastos')} g
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = g.fk_cuenta_contable
          LEFT JOIN ${t('societe')} s ON g.tipo_tercero = 2 AND s.rowid = g.fk_tercero
          LEFT JOIN ${t('user')} u ON g.tipo_tercero <> 2 AND u.rowid = g.fk_tercero
          LEFT JOIN ${t('integros_centros_costos')} cco ON cco.rowid = g.fk_centro_costos
          WHERE g.fk_solicitud = ${id} ORDER BY g.fecha, g.rowid`,
    );
    return r.map((g) => {
      return { ...this.gasto(g), soportes: contarSoportes(g.evidencia) };
    });
  }

  private gasto(g: Fila): Omit<GastoViatico, 'soportes'> {
    return {
      id: n(g.rowid),
      fecha: nulo(g.fecha),
      concepto: texto(g.concepto),
      tercero: nulo(g.tercero),
      cuenta: texto(g.fk_cuenta_contable),
      cuentaNombre: nulo(g.cuenta_nombre),
      centroCostos: nulo(g.centro_costos),
      valor: montoViatico(g.valor),
      base: montoViatico(g.base),
      sinSoporte: n(g.gastos_sin_soporte) === 1,
    };
  }

  async totalesGastos(id: number): Promise<TotalesGastos> {
    const [o] = await this.filas(
      sql`SELECT COALESCE(SUM(valor), 0) AS total,
                 COALESCE(SUM(CASE WHEN gastos_sin_soporte = 1 THEN valor END), 0) AS sin_soporte,
                 COALESCE(SUM(gastos_sin_soporte = 1), 0) AS cant_sin_soporte
          FROM ${t('gastosviaticos_gastos')} WHERE fk_solicitud = ${id}`,
    );
    return {
      gastado: montoViatico(o?.total),
      sinSoporte: montoViatico(o?.sin_soporte),
      cantSinSoporte: n(o?.cant_sin_soporte),
    };
  }

  /** Egreso (1), nota contable (2) o recibo de caja (0) amarrado al viático. */
  async documento(tipo: 0 | 1 | 2, id: number): Promise<DocumentoContableViatico> {
    const tabla = t(
      {
        0: 'integros_recibo_caja',
        1: 'integros_comprobantes_egresos',
        2: 'integros_notas_contables',
      }[tipo],
    );
    const monto =
      tipo === 2
        ? sql`(SELECT SUM(m.debito) FROM ${t('integros_nota_contable_movimientos')} m WHERE m.fk_nota_contable = d.rowid)`
        : sql`d.amount`;
    const [o] = await this.filas(
      sql`SELECT d.ref, d.estado, ${monto} AS valor, DATE_FORMAT(d.fecha_recibido, '%Y-%m-%d') AS fecha
          FROM ${tabla} d WHERE d.rowid = ${id}`,
    );
    if (!o) return { id, ref: `#${id}`, existe: false, anulado: false, valor: null, fecha: null };
    return {
      id,
      ref: texto(o.ref),
      existe: true,
      anulado: n(o.estado) === PAGO_ANULADO,
      valor: montoViatico(o.valor),
      fecha: nulo(o.fecha),
    };
  }

  /** Asiento real de la legalización (por la nota contable o, en los viejos, por el viático). */
  async asientoReal(id: number, idNota: number | null): Promise<LineaAsiento[]> {
    const filtro =
      idNota !== null
        ? sql`b.doc_type = 'nota_contable' AND b.piece_num = ${idNota}`
        : sql`b.doc_type = 'gastos_viaticos' AND b.piece_num = ${id}`;
    const r = await this.filas(
      sql`SELECT b.numero_compte AS cuenta, b.label_compte AS nombre,
                 SUM(b.debit) AS debito, SUM(b.credit) AS credito
          FROM ${t('integros_accounting_bookkeeping')} b WHERE ${filtro}
          GROUP BY b.numero_compte, b.label_compte
          ORDER BY SUM(b.debit) DESC, b.numero_compte`,
    );
    return r.map((o) => ({
      cuenta: texto(o.cuenta),
      nombre: nulo(o.nombre),
      debito: montoViatico(o.debito),
      credito: montoViatico(o.credito),
    }));
  }

  async historial(id: number): Promise<HistorialViatico[]> {
    const r = await this.filas(
      sql`SELECT DATE_FORMAT(h.fecha, '%Y-%m-%d %H:%i:%s') AS fecha, h.accion, h.detalle,
                 ${sql.raw(nombreUsuario('u'))} AS usuario
          FROM ${t('gastosviaticos_historial')} h LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user
          WHERE h.fk_viatico = ${id} ORDER BY h.fecha DESC, h.rowid DESC`,
    );
    return r.map((o) => ({
      fecha: texto(o.fecha),
      accion: texto(o.accion),
      detalle: texto(o.detalle),
      usuario: texto(o.usuario),
    }));
  }

  async cuenta(codigo: string): Promise<CuentaContable | null> {
    const [o] = await this.filas(
      sql`SELECT cc.codigo, cc.nombre, cc.estado,
                 (SELECT COUNT(*) FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = cc.codigo) AS hijas
          FROM ${t('cuentas_contables')} cc WHERE cc.codigo = ${codigo}`,
    );
    return o
      ? {
          codigo: texto(o.codigo),
          nombre: texto(o.nombre),
          activa: n(o.estado) === 1,
          hijas: n(o.hijas),
        }
      : null;
  }

  /** Tipos de nota contable activos con numeración propia (para la nota de la legalización). */
  async tiposNota(): Promise<Array<{ id: number; etiqueta: string; mascara: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label, mascara FROM ${t('c_integros_tipos_nota_contable')}
           WHERE active = 1 AND mascara <> '' ORDER BY label`,
    );
    return f.map((o) => ({ id: n(o.rowid), etiqueta: texto(o.label), mascara: texto(o.mascara) }));
  }

  async tipoNota(id: number): Promise<{ activo: boolean; mascara: string } | null> {
    const [o] = await this.filas(
      sql`SELECT active, mascara FROM ${t('c_integros_tipos_nota_contable')} WHERE rowid = ${id}`,
    );
    return o ? { activo: n(o.active) === 1, mascara: texto(o.mascara) } : null;
  }

  async egreso(id: number): Promise<EgresoDesembolso | null> {
    const [o] = await this.filas(
      sql`SELECT ref, estado, amount, fk_soc, tipo_fk_soc
          FROM ${t('integros_comprobantes_egresos')} WHERE rowid = ${id}`,
    );
    return o
      ? {
          ref: texto(o.ref),
          estado: n(o.estado),
          monto: montoViatico(o.amount),
          idTercero: n(o.fk_soc),
          tipoTercero: texto(o.tipo_fk_soc),
        }
      : null;
  }

  async gastosParaValidar(id: number): Promise<GastoParaValidar[]> {
    const r = await this.filas(
      sql`SELECT g.valor, DATE_FORMAT(g.fecha, '%Y-%m-%d') AS fecha, cc.estado AS cuenta_estado,
                 cc.codigo AS existe,
                 (SELECT COUNT(*) FROM ${t('cuentas_contables')} h WHERE h.fk_cuenta_padre = cc.codigo) AS hijas
          FROM ${t('gastosviaticos_gastos')} g
          LEFT JOIN ${t('cuentas_contables')} cc ON cc.codigo = g.fk_cuenta_contable
          WHERE g.fk_solicitud = ${id}`,
    );
    return r.map((g) => ({
      valor: montoViatico(g.valor),
      fecha: nulo(g.fecha),
      cuentaExiste: nulo(g.existe) !== null,
      cuentaActiva: n(g.cuenta_estado) === 1,
      hijas: n(g.hijas),
    }));
  }

  /** Recibo (0) o egreso (1) vigente y su valor; null si no existe o está anulado. */
  async pagoVigente(tipo: 0 | 1, id: number): Promise<string | null> {
    const tabla = t(tipo === 0 ? 'integros_recibo_caja' : 'integros_comprobantes_egresos');
    const [o] = await this.filas(sql`SELECT estado, amount FROM ${tabla} WHERE rowid = ${id}`);
    return o && n(o.estado) !== PAGO_ANULADO ? montoViatico(o.amount) : null;
  }

  /** Deducción recurrente de nómina del cobro, con sus cuotas y lo descontado en nóminas. */
  async deduccionNomina(id: number): Promise<DeduccionNomina | null> {
    const [c] = await this.filas(
      sql`SELECT rowid, label, active FROM ${t('c_deducciones_recurrentes')} WHERE rowid = ${id}`,
    );
    if (!c) return null;
    const [nominas, cuotas] = await Promise.all([
      this.filas(
        sql`SELECT lt.ref, lt.status, DATE_FORMAT(nl.periodo_inicio, '%Y-%m-%d') AS ini,
                   DATE_FORMAT(nl.periodo_fin, '%Y-%m-%d') AS fin, SUM(d.valor) AS valor
            FROM ${t('deducciones')} d
            INNER JOIN ${t('nomina_liquidador')} nl ON nl.rowid = d.fk_liquidacion
            INNER JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
            WHERE d.fk_c_deducciones_recurrentes = ${id}
            GROUP BY lt.rowid, lt.ref, lt.status, nl.periodo_inicio, nl.periodo_fin
            ORDER BY lt.fechainicio`,
      ),
      this.filas(
        sql`SELECT rowid, DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS desde,
                   DATE_FORMAT(fecha_fin, '%Y-%m-%d') AS hasta, value
            FROM ${t('user_deductions')} WHERE fk_object = ${id} ORDER BY fecha_inicio`,
      ),
    ]);
    return {
      id,
      etiqueta: texto(c.label),
      activa: n(c.active) === 1,
      nominas: nominas.map((o) => ({
        ref: texto(o.ref),
        validada: n(o.status) === 2,
        valor: montoViatico(o.valor),
        inicio: nulo(o.ini),
        fin: nulo(o.fin),
      })),
      cuotas: cuotas.map((o) => ({
        id: n(o.rowid),
        desde: texto(o.desde),
        hasta: texto(o.hasta),
        valor: montoViatico(o.value),
      })),
    };
  }
}
