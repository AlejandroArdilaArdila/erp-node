import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  type CertificadoBase,
  gruposDe,
  type Registrado,
  TIPO_NOTA_CONSOLIDACION,
  type TipoRetencion,
} from './retenciones-recibidas.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
const fecha = (v: unknown): string | null => {
  const s = nulo(v);
  return s && !s.startsWith('0000') ? s.slice(0, 10) : null;
};
const lista = (valores: readonly (string | number)[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );
/** DOUBLE → DECIMAL exacto en la consulta (sin ruido de coma flotante). */
const dec = (expr: SQL) => sql`CAST(ROUND(${expr}, 2) AS DECIMAL(24,2))`;

export interface Certificado extends CertificadoBase {
  id: number;
  tercero: string;
  nit: string;
  municipio: string;
  fechaDesde: string;
  numero: string | null;
  fechaExpedicion: string | null;
  fechaRecibido: string | null;
  origen: string;
  archivo: string | null;
  nota: string | null;
}

export interface MovimientoRetencion {
  id: number;
  fecha: string;
  docType: string;
  docRef: string;
  cuenta: string;
  nombreCuenta: string;
  valor: string;
  base: string;
  detalle: string;
  idCiudadDocumento: number;
}

export interface SolicitudCertificados {
  id: number;
  idTercero: number;
  tercero: string;
  nit: string;
  email: string;
  total: string;
  estado: 'enviado' | 'error';
  error: string;
  fecha: string;
  usuario: string;
  filas: number;
}

export interface DatosCertificado {
  idTercero: number;
  tipo: TipoRetencion;
  idCiudad: number | null;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string | null;
  fechaExpedicion: string | null;
  fechaRecibido: string | null;
  nota: string | null;
}

/**
 * Lecturas y escrituras de las retenciones que le practicaron a la empresa
 * (api_retencionesrecibidas de integros). Deuda: lee el libro, terceros y ciudades de otros
 * dominios mientras no tengan servicio de lectura.
 */
@Injectable()
export class RetencionesRecibidasRepositorio {
  private hayCiudadDocumento: boolean | null = null;

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  /** Cuentas de retención recibida del tipo, sin las notas de consolidación (alias b y cc). */
  private condicionTipo(tipo: TipoRetencion | null): SQL {
    return sql`b.numero_compte LIKE '1%' AND cc.fk_grupo_cuenta IN (${lista(gruposDe(tipo))})
      AND NOT (b.doc_type = 'nota_contable' AND b.fk_doc IN (
        SELECT nc.rowid FROM ${t('integros_notas_contables')} nc WHERE nc.tipo_nota = ${TIPO_NOTA_CONSOLIDACION}))`;
  }

  private readonly joinCuenta = sql`INNER JOIN ${t('cuentas_contables')} cc
    ON CONVERT(cc.codigo USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(b.numero_compte USING utf8mb4) COLLATE utf8mb4_general_ci`;

  /**
   * Municipio de la ReteICA que trae la factura o nota crédito de venta (fk_reteica_ciudad), si la
   * empresa tiene ese campo; si no, 0 y manda la cuenta.
   */
  private async ciudadDocumento(): Promise<{ join: SQL; expr: SQL }> {
    if (this.hayCiudadDocumento === null) {
      const [o] = await this.filas(sql`
        SELECT (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = ${`${PREFIJO_LEGADO}facture_extrafields`} AND COLUMN_NAME = 'fk_reteica_ciudad') AS col,
               (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = ${`${PREFIJO_LEGADO}c_reteica_ciudad`}) AS tabla`);
      this.hayCiudadDocumento = n(o?.col) > 0 && n(o?.tabla) > 0;
    }
    if (!this.hayCiudadDocumento) return { join: sql``, expr: sql`0` };
    return {
      join: sql`LEFT JOIN ${t('facture_extrafields')} fxc ON b.doc_type IN ('customer_invoice', 'credit_note_customer') AND fxc.fk_object = b.fk_doc
        LEFT JOIN ${t('c_reteica_ciudad')} rcx ON rcx.rowid = fxc.fk_reteica_ciudad`,
      expr: sql`IFNULL(rcx.fk_ciudad, 0)`,
    };
  }

  async anios(entidad: number): Promise<number[]> {
    const f = await this.filas(sql`
      SELECT DISTINCT YEAR(b.doc_date) AS a FROM ${t('integros_accounting_bookkeeping')} b ${this.joinCuenta}
       WHERE b.entity = ${entidad} AND ${this.condicionTipo(null)}
      UNION
      SELECT DISTINCT YEAR(fecha_hasta) FROM ${t('integros_ret_certificado')} WHERE entity = ${entidad}`);
    return f.map((o) => n(o.a)).filter((a) => a > 0);
  }

  /** Fecha del saldo inicial del año ('' si no hay). */
  async fechaSaldoInicial(entidad: number, anio: number): Promise<string> {
    const [o] = await this.filas(sql`
      SELECT MIN(DATE(doc_date)) AS f FROM ${t('integros_accounting_bookkeeping')}
       WHERE entity = ${entidad} AND doc_type = 'saldo_inicial' AND YEAR(doc_date) = ${anio}`);
    return fecha(o?.f) ?? '';
  }

  /** Registrado en el libro, agrupado por tercero, cuenta, documento, día y municipio. */
  async registrado(
    entidad: number,
    anio: number,
    tipo: TipoRetencion | null,
  ): Promise<Registrado[]> {
    const c = await this.ciudadDocumento();
    const f = await this.filas(sql`
      SELECT b.fk_tercero, b.numero_compte, cc.fk_grupo_cuenta AS grupo, b.doc_type, DATE(b.doc_date) AS fecha,
             ${c.expr} AS ciudad_doc,
             ${dec(sql`SUM(CAST(b.debit AS DECIMAL(24,8)) - CAST(b.credit AS DECIMAL(24,8)))`)} AS valor,
             ${dec(sql`SUM(CASE WHEN b.debit >= b.credit THEN CAST(b.base AS DECIMAL(24,8)) ELSE -CAST(b.base AS DECIMAL(24,8)) END)`)} AS base
        FROM ${t('integros_accounting_bookkeeping')} b ${this.joinCuenta} ${c.join}
       WHERE b.entity = ${entidad} AND b.doc_date >= ${`${anio}-01-01`} AND b.doc_date < ${`${anio + 1}-01-01`}
         AND ${this.condicionTipo(tipo)}
       GROUP BY b.fk_tercero, b.numero_compte, cc.fk_grupo_cuenta, b.doc_type, DATE(b.doc_date), ${c.expr}`);
    return f.map((o) => ({
      idTercero: n(o.fk_tercero),
      cuenta: texto(o.numero_compte),
      grupo: n(o.grupo),
      docType: texto(o.doc_type),
      fecha: fecha(o.fecha) ?? '',
      idCiudadDocumento: n(o.ciudad_doc),
      valor: texto(o.valor) || '0',
      base: texto(o.base) || '0',
    }));
  }

  /** Movimientos de una fila de la conciliación (getDetalle; el periodo lo filtra el servicio). */
  async movimientos(
    entidad: number,
    anio: number,
    idTercero: number,
    tipo: TipoRetencion,
  ): Promise<MovimientoRetencion[]> {
    const c = await this.ciudadDocumento();
    const f = await this.filas(sql`
      SELECT b.rowid, DATE(b.doc_date) AS fecha, b.doc_type, b.doc_ref, b.numero_compte, LEFT(b.label_compte, 60) AS nombre,
             ${dec(sql`CAST(b.debit AS DECIMAL(24,8)) - CAST(b.credit AS DECIMAL(24,8))`)} AS valor,
             ${dec(sql`CAST(b.base AS DECIMAL(24,8))`)} AS base,
             LEFT(IFNULL(b.label_operation, ''), 80) AS detalle, ${c.expr} AS ciudad_doc
        FROM ${t('integros_accounting_bookkeeping')} b ${this.joinCuenta} ${c.join}
       WHERE b.entity = ${entidad} AND b.doc_date >= ${`${anio}-01-01`} AND b.doc_date < ${`${anio + 1}-01-01`}
         AND b.fk_tercero = ${idTercero} AND ${this.condicionTipo(tipo)}
       ORDER BY b.doc_date, b.rowid`);
    return f.map((o) => ({
      id: n(o.rowid),
      fecha: fecha(o.fecha) ?? '',
      docType: texto(o.doc_type),
      docRef: texto(o.doc_ref),
      cuenta: texto(o.numero_compte),
      nombreCuenta: texto(o.nombre),
      valor: texto(o.valor) || '0',
      base: texto(o.base) || '0',
      detalle: texto(o.detalle),
      idCiudadDocumento: n(o.ciudad_doc),
    }));
  }

  /** cuenta contable → municipio (llx_c_reteica_ciudad). */
  async municipiosPorCuenta(): Promise<Map<string, number>> {
    const f = await this.filas(sql`
      SELECT cuenta_contable, fk_ciudad FROM ${t('c_reteica_ciudad')}
       WHERE cuenta_contable IS NOT NULL AND cuenta_contable <> ''`);
    return new Map(f.map((o) => [texto(o.cuenta_contable), n(o.fk_ciudad)]));
  }

  /** Certificados que pueden caer en el año (también los del saldo inicial del año anterior). */
  async certificados(
    entidad: number,
    anio: number,
    fechaSaldoInicial: string,
    filtro: { tipo?: TipoRetencion | null; idTercero?: number; idCiudad?: number } = {},
  ): Promise<Certificado[]> {
    const condAnio =
      fechaSaldoInicial !== ''
        ? sql`(YEAR(c.fecha_hasta) = ${anio} OR (c.fecha_hasta < ${fechaSaldoInicial} AND YEAR(c.fecha_hasta) = ${anio - 1}))`
        : sql`YEAR(c.fecha_hasta) = ${anio}`;
    const f = await this.filas(sql`
      SELECT c.rowid, c.fk_soc, s.nom, s.siren, c.tipo, IFNULL(c.fk_ciudad, 0) AS fk_ciudad,
             cf.ciudad, cf.depto, c.fecha_desde, c.fecha_hasta,
             ${dec(sql`CAST(c.base AS DECIMAL(24,8))`)} AS base, ${dec(sql`CAST(c.valor AS DECIMAL(24,8))`)} AS valor,
             c.numero, c.fecha_expedicion, c.fecha_recibido, c.origen, c.archivo, c.nota
        FROM ${t('integros_ret_certificado')} c
        LEFT JOIN ${t('societe')} s ON s.rowid = c.fk_soc
        LEFT JOIN ${t('c_ciudades_fe')} cf ON cf.rowid = c.fk_ciudad
       WHERE c.entity = ${entidad} AND ${condAnio}
         ${filtro.tipo ? sql`AND c.tipo = ${filtro.tipo}` : sql``}
         ${filtro.idTercero !== undefined ? sql`AND c.fk_soc = ${filtro.idTercero}` : sql``}
         ${filtro.idCiudad !== undefined ? sql`AND IFNULL(c.fk_ciudad, 0) = ${filtro.idCiudad}` : sql``}
       ORDER BY c.fecha_hasta DESC, s.nom, c.rowid`);
    return f.map((o) => this.certificado(o));
  }

  private certificado(o: Fila): Certificado {
    const tipo = texto(o.tipo) as TipoRetencion;
    return {
      id: n(o.rowid),
      idTercero: n(o.fk_soc),
      tercero: texto(o.nom),
      nit: texto(o.siren),
      tipo,
      idCiudad: n(o.fk_ciudad),
      municipio:
        tipo === 'ica' && nulo(o.ciudad)
          ? `${texto(o.ciudad)}${nulo(o.depto) ? ` (${texto(o.depto)})` : ''}`
          : '',
      fechaDesde: fecha(o.fecha_desde) ?? '',
      fechaHasta: fecha(o.fecha_hasta) ?? '',
      base: texto(o.base) || '0',
      valor: texto(o.valor) || '0',
      numero: nulo(o.numero),
      fechaExpedicion: fecha(o.fecha_expedicion),
      fechaRecibido: fecha(o.fecha_recibido),
      origen: texto(o.origen),
      archivo: nulo(o.archivo),
      nota: nulo(o.nota),
    };
  }

  async certificadoPorId(
    id: number,
    entidad: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Certificado | null> {
    const [o] = await this.filas(
      sql`SELECT c.rowid, c.fk_soc, s.nom, s.siren, c.tipo, IFNULL(c.fk_ciudad, 0) AS fk_ciudad,
                 cf.ciudad, cf.depto, c.fecha_desde, c.fecha_hasta,
                 ${dec(sql`CAST(c.base AS DECIMAL(24,8))`)} AS base, ${dec(sql`CAST(c.valor AS DECIMAL(24,8))`)} AS valor,
                 c.numero, c.fecha_expedicion, c.fecha_recibido, c.origen, c.archivo, c.nota
            FROM ${t('integros_ret_certificado')} c
            LEFT JOIN ${t('societe')} s ON s.rowid = c.fk_soc
            LEFT JOIN ${t('c_ciudades_fe')} cf ON cf.rowid = c.fk_ciudad
           WHERE c.rowid = ${id} AND c.entity = ${entidad}`,
      ej,
    );
    return o ? this.certificado(o) : null;
  }

  /** Lo consolidado activo del año (detalle por agente, tipo, municipio y periodo de origen). */
  async consolidado(
    entidad: number,
    anio: number,
    tipo: TipoRetencion | null,
  ): Promise<
    Array<{
      idTercero: number;
      tipo: string;
      idCiudad: number;
      periodoOrigen: string;
      valor: string;
    }>
  > {
    const f = await this.filas(sql`
      SELECT d.fk_soc, c.tipo, d.fk_ciudad, d.periodo_origen,
             ${dec(sql`SUM(CAST(d.valor AS DECIMAL(24,8)))`)} AS v
        FROM ${t('integros_ret_consolidacion_det')} d
        INNER JOIN ${t('integros_ret_consolidacion')} c ON c.rowid = d.fk_consolidacion
       WHERE c.entity = ${entidad} AND c.estado = 'activa'
         AND (d.periodo_origen LIKE ${`${anio}%`} OR d.periodo_origen = ${`SI-${anio}`})
         ${tipo ? sql`AND c.tipo = ${tipo}` : sql``}
       GROUP BY d.fk_soc, c.tipo, d.fk_ciudad, d.periodo_origen`);
    return f.map((o) => ({
      idTercero: n(o.fk_soc),
      tipo: texto(o.tipo),
      idCiudad: n(o.fk_ciudad),
      periodoOrigen: texto(o.periodo_origen),
      valor: texto(o.v) || '0',
    }));
  }

  async estadosManuales(
    entidad: number,
  ): Promise<Map<string, { clave: string; estado: string; nota: string }>> {
    const f = await this.filas(sql`
      SELECT fk_soc, tipo, fk_ciudad, periodo, estado, nota FROM ${t('integros_ret_conciliacion_estado')}
       WHERE entity = ${entidad}`);
    return new Map(
      f.map((o) => {
        const clave = `${n(o.fk_soc)}|${texto(o.tipo)}|${n(o.fk_ciudad)}|${texto(o.periodo)}`;
        return [clave, { clave, estado: texto(o.estado), nota: texto(o.nota) }];
      }),
    );
  }

  /** Última solicitud de certificados enviada en el año, por clave de fila. */
  async solicitudes(
    entidad: number,
    anio: number,
  ): Promise<Array<{ claves: string; fecha: string }>> {
    const f = await this.filas(sql`
      SELECT claves, DATE(fecha) AS fecha FROM ${t('integros_ret_solicitud')}
       WHERE entity = ${entidad} AND anio = ${anio} AND estado = 'enviado' ORDER BY fecha`);
    return f.map((o) => ({ claves: texto(o.claves), fecha: fecha(o.fecha) ?? '' }));
  }

  async terceros(ids: number[]): Promise<Map<number, { nombre: string; nit: string }>> {
    const unicos = [...new Set(ids.filter((i) => i > 0))];
    if (unicos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT rowid, nom, siren FROM ${t('societe')} WHERE rowid IN (${lista(unicos)})`,
    );
    return new Map(f.map((o) => [n(o.rowid), { nombre: texto(o.nom), nit: texto(o.siren) }]));
  }

  async ciudades(ids: number[]): Promise<Map<number, string>> {
    const unicos = [...new Set(ids.filter((i) => i > 0))];
    if (unicos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT rowid, ciudad, depto FROM ${t('c_ciudades_fe')} WHERE rowid IN (${lista(unicos)})`,
    );
    return new Map(
      f.map((o) => [
        n(o.rowid),
        `${texto(o.ciudad)}${nulo(o.depto) ? ` (${texto(o.depto)})` : ''}`,
      ]),
    );
  }

  async buscarTerceros(q: string): Promise<Array<{ id: number; nombre: string; nit: string }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const empieza = `${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(sql`
      SELECT rowid, nom, siren FROM ${t('societe')}
       WHERE status = 1 AND (nom LIKE ${like} OR siren LIKE ${empieza} OR name_alias LIKE ${like})
       ORDER BY nom LIMIT 30`);
    return f.map((o) => ({ id: n(o.rowid), nombre: texto(o.nom), nit: texto(o.siren) }));
  }

  async buscarCiudades(q: string): Promise<Array<{ id: number; nombre: string }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(sql`
      SELECT rowid, ciudad, depto FROM ${t('c_ciudades_fe')}
       WHERE active = 1 AND ciudad LIKE ${like} ORDER BY ciudad LIMIT 30`);
    return f.map((o) => ({
      id: n(o.rowid),
      nombre: `${texto(o.ciudad)}${nulo(o.depto) ? ` (${texto(o.depto)})` : ''}`,
    }));
  }

  /**
   * Tercero por NIT sin separadores: el NIT completo o, si no existe, sin su último dígito (que podía
   * ser el de verificación). Primero los activos.
   */
  async terceroPorNit(base: string): Promise<{ id: number; nombre: string } | null> {
    const limpio = sql`REPLACE(REPLACE(REPLACE(siren, '.', ''), ' ', ''), '-', '')`;
    const [o] = await this.filas(sql`
      SELECT rowid, nom FROM ${t('societe')}
       WHERE ${limpio} IN (${base}, ${base.slice(0, -1)})
       ORDER BY (${limpio} = ${base}) DESC, status DESC, rowid LIMIT 1`);
    return o ? { id: n(o.rowid), nombre: texto(o.nom) } : null;
  }

  /** Municipio activo por código DANE (code o zip). */
  async ciudadPorCodigo(codigo: string): Promise<number | null> {
    const [o] = await this.filas(sql`
      SELECT rowid FROM ${t('c_ciudades_fe')} WHERE active = 1 AND (code = ${codigo} OR zip = ${codigo})
       ORDER BY rowid LIMIT 1`);
    return o ? n(o.rowid) : null;
  }

  /** Municipios activos cuyo nombre empieza por el prefijo (la comparación fina la hace el servicio). */
  async ciudadesPorPrefijo(
    prefijo: string,
  ): Promise<Array<{ id: number; ciudad: string; depto: string }>> {
    const like = `${prefijo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(sql`
      SELECT rowid, ciudad, depto FROM ${t('c_ciudades_fe')} WHERE active = 1 AND ciudad LIKE ${like}`);
    return f.map((o) => ({ id: n(o.rowid), ciudad: texto(o.ciudad), depto: texto(o.depto) }));
  }

  /** ¿Ya hay un certificado igual (agente, tipo, municipio, periodo y número)? */
  async certificadoRepetido(
    entidad: number,
    c: {
      idTercero: number;
      tipo: TipoRetencion;
      idCiudad: number;
      fechaDesde: string;
      fechaHasta: string;
      numero: string;
    },
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('integros_ret_certificado')}
           WHERE entity = ${entidad} AND fk_soc = ${c.idTercero} AND tipo = ${c.tipo}
             AND IFNULL(fk_ciudad, 0) = ${c.idCiudad} AND fecha_desde = ${c.fechaDesde}
             AND fecha_hasta = ${c.fechaHasta} AND IFNULL(numero, '') = ${c.numero} LIMIT 1`,
      ej,
    );
    return !!o;
  }

  /** Correo del agente: el del tercero o, si no tiene, el del primer contacto activo con correo. */
  async correosTerceros(
    ids: number[],
  ): Promise<Map<number, { tercero: string; contactos: string[] }>> {
    const unicos = [...new Set(ids.filter((i) => i > 0))];
    if (unicos.length === 0) return new Map();
    const [soc, gente] = await Promise.all([
      this.filas(sql`SELECT rowid, email FROM ${t('societe')} WHERE rowid IN (${lista(unicos)})`),
      this.filas(sql`
        SELECT fk_soc, email FROM ${t('socpeople')}
         WHERE fk_soc IN (${lista(unicos)}) AND statut = 1 AND email IS NOT NULL AND email <> ''
         ORDER BY rowid`),
    ]);
    const salida = new Map<number, { tercero: string; contactos: string[] }>();
    for (const o of soc) salida.set(n(o.rowid), { tercero: texto(o.email).trim(), contactos: [] });
    for (const o of gente) salida.get(n(o.fk_soc))?.contactos.push(texto(o.email).trim());
    return salida;
  }

  /** Nombre y correo del usuario (remitente «mi correo»). */
  async usuarioCorreo(id: number): Promise<{ nombre: string; email: string } | null> {
    const [o] = await this.filas(
      sql`SELECT firstname, lastname, login, email FROM ${t('user')} WHERE rowid = ${id}`,
    );
    if (!o) return null;
    const nombre = `${texto(o.firstname)} ${texto(o.lastname)}`.trim() || texto(o.login);
    return { nombre, email: texto(o.email).trim() };
  }

  async insertarSolicitud(s: {
    entidad: number;
    idTercero: number;
    anio: number;
    email: string | null;
    claves: string;
    total: string;
    estado: 'enviado' | 'error';
    error: string | null;
    fecha: string;
    idUsuario: number;
  }): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO ${t('integros_ret_solicitud')} (entity, fk_soc, anio, email, claves, total, estado, error, fecha, fk_user)
      VALUES (${s.entidad}, ${s.idTercero}, ${s.anio}, ${s.email}, ${s.claves}, ${s.total}, ${s.estado},
              ${s.error}, ${s.fecha}, ${s.idUsuario})`);
  }

  /** Historial de solicitudes de certificados del año (getSolicitudes). */
  async listarSolicitudes(entidad: number, anio: number): Promise<SolicitudCertificados[]> {
    const f = await this.filas(sql`
      SELECT s.rowid, s.fk_soc, so.nom, so.siren, s.email,
             ${dec(sql`CAST(s.total AS DECIMAL(24,8))`)} AS total, s.estado, IFNULL(s.error, '') AS error,
             DATE_FORMAT(s.fecha, '%Y-%m-%d %H:%i') AS fecha, IFNULL(u.login, '') AS usuario, s.claves
        FROM ${t('integros_ret_solicitud')} s
        LEFT JOIN ${t('societe')} so ON so.rowid = s.fk_soc
        LEFT JOIN ${t('user')} u ON u.rowid = s.fk_user
       WHERE s.entity = ${entidad} AND s.anio = ${anio}
       ORDER BY s.fecha DESC, s.rowid DESC`);
    return f.map((o) => {
      let filas: number;
      try {
        const c: unknown = JSON.parse(texto(o.claves) || '[]');
        filas = Array.isArray(c) ? c.length : 0;
      } catch {
        filas = 0;
      }
      return {
        id: n(o.rowid),
        idTercero: n(o.fk_soc),
        tercero: texto(o.nom),
        nit: texto(o.siren),
        email: texto(o.email),
        total: texto(o.total) || '0.00',
        estado: texto(o.estado) === 'enviado' ? 'enviado' : 'error',
        error: texto(o.error),
        fecha: texto(o.fecha),
        usuario: texto(o.usuario),
        filas,
      };
    });
  }

  /** Cuentas de retención del tipo que admiten movimientos: activas, auxiliares, de la clase 1. */
  async cuentasRetencion(tipo: TipoRetencion): Promise<Array<{ codigo: string; nombre: string }>> {
    const f = await this.filas(sql`
      SELECT c.codigo, c.nombre FROM ${t('cuentas_contables')} c
       WHERE c.estado = 1 AND c.codigo LIKE '1%' AND c.fk_grupo_cuenta IN (${lista(gruposDe(tipo))})
         AND NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h WHERE h.codigo LIKE CONCAT(c.codigo, '_%'))
       ORDER BY c.codigo`);
    return f.map((o) => ({ codigo: texto(o.codigo), nombre: texto(o.nombre) }));
  }

  async terceroExiste(id: number): Promise<boolean> {
    const [o] = await this.filas(sql`SELECT 1 AS x FROM ${t('societe')} WHERE rowid = ${id}`);
    return !!o;
  }

  async ciudadExiste(id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('c_ciudades_fe')} WHERE rowid = ${id} AND active = 1`,
    );
    return !!o;
  }

  async insertarCertificado(
    tx: LegacyEjecutor,
    entidad: number,
    d: DatosCertificado,
    idUsuario: number,
    ahora: string,
    origen: 'manual' | 'excel' = 'manual',
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_ret_certificado')} (entity, fk_soc, tipo, fk_ciudad, fecha_desde, fecha_hasta,
        base, valor, numero, fecha_expedicion, fecha_recibido, origen, nota, datec, fk_user_creat)
      VALUES (${entidad}, ${d.idTercero}, ${d.tipo}, ${d.idCiudad}, ${d.fechaDesde}, ${d.fechaHasta},
        ${d.base}, ${d.valor}, ${d.numero}, ${d.fechaExpedicion}, ${d.fechaRecibido}, ${origen}, ${d.nota},
        ${ahora}, ${idUsuario})`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizarCertificado(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
    d: DatosCertificado,
    idUsuario: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_ret_certificado')}
         SET fk_soc = ${d.idTercero}, tipo = ${d.tipo}, fk_ciudad = ${d.idCiudad},
             fecha_desde = ${d.fechaDesde}, fecha_hasta = ${d.fechaHasta}, base = ${d.base}, valor = ${d.valor},
             numero = ${d.numero}, fecha_expedicion = ${d.fechaExpedicion}, fecha_recibido = ${d.fechaRecibido},
             nota = ${d.nota}, fk_user_modif = ${idUsuario}
       WHERE rowid = ${id} AND entity = ${entidad}`);
  }

  async ponerArchivo(id: number, entidad: number, archivo: string | null): Promise<void> {
    await this.db.execute(sql`
      UPDATE ${t('integros_ret_certificado')} SET archivo = ${archivo}
       WHERE rowid = ${id} AND entity = ${entidad}`);
  }

  /** Borra el certificado; true si existía. */
  async eliminarCertificado(id: number, entidad: number): Promise<boolean> {
    const [r] = await this.db.execute(sql`
      DELETE FROM ${t('integros_ret_certificado')} WHERE rowid = ${id} AND entity = ${entidad}`);
    return n((r as unknown as { affectedRows: number }).affectedRows) > 0;
  }

  async guardarEstado(
    entidad: number,
    f: { idTercero: number; tipo: TipoRetencion; idCiudad: number; periodo: string },
    estado: string,
    nota: string | null,
    idUsuario: number,
  ): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO ${t('integros_ret_conciliacion_estado')} (entity, fk_soc, tipo, fk_ciudad, periodo, estado, nota, fk_user)
      VALUES (${entidad}, ${f.idTercero}, ${f.tipo}, ${f.idCiudad}, ${f.periodo}, ${estado}, ${nota}, ${idUsuario})
      ON DUPLICATE KEY UPDATE estado = VALUES(estado), nota = VALUES(nota), fk_user = VALUES(fk_user)`);
  }

  async quitarEstado(
    entidad: number,
    f: { idTercero: number; tipo: TipoRetencion; idCiudad: number; periodo: string },
  ): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM ${t('integros_ret_conciliacion_estado')}
       WHERE entity = ${entidad} AND fk_soc = ${f.idTercero} AND tipo = ${f.tipo}
         AND fk_ciudad = ${f.idCiudad} AND periodo = ${f.periodo}`);
  }
}
