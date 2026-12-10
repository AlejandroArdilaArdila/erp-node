import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { SALDO_ANTICIPO_PROVEEDOR } from './egresos-proveedor.repositorio.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const MISMA = (a: SQL, b: SQL) =>
  sql`CONVERT(${a} USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(${b} USING utf8mb4) COLLATE utf8mb4_general_ci`;

/** 1 cliente, 2 proveedor, 3 usuario (empleado): tipo_fk_soc del egreso. */
export type TipoTerceroEgreso = 1 | 2 | 3;

export interface TerceroEgreso {
  id: number;
  nombre: string;
  /** code_client (subcuenta en el asiento). */
  codigo: string | null;
  documento: string | null;
}

export interface CuentaLibre {
  codigo: string;
  nombre: string;
  grupo: number | null;
  /** Sin subcuentas (se puede mover). */
  hoja: boolean;
  activa: boolean;
}

/**
 * Qué módulo generó un egreso (NominaEgresos::origenEgreso y ViaticosContabilidad::viaticoDelPago):
 * esos egresos se gestionan desde su módulo. [tabla, columna, SQL de la ref, texto].
 */
const ORIGENES: Array<[string, string, (id: number) => SQL, (ref: string) => string]> = [
  [
    'liquidaciones_totales',
    'fk_egreso',
    (id) => sql`SELECT ref FROM ${t('liquidaciones_totales')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (la nómina ${r}): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'nomina_liquidador',
    'fk_egreso',
    (id) =>
      sql`SELECT lt.ref FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE nl.fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (la nómina ${r}): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'nomina_vacaciones_pagos',
    'fk_egreso',
    (id) =>
      sql`SELECT CONCAT('VAC-', LPAD(fk_vacacion, 5, '0')) AS ref FROM ${t('nomina_vacaciones_pagos')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (el pago anticipado de vacaciones ${r}): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'vacaciones',
    'fk_egreso',
    (id) =>
      sql`SELECT CONCAT('VAC-', LPAD(rowid, 5, '0')) AS ref FROM ${t('vacaciones')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (el pago de vacaciones ${r}): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'nomina_prima_anticipos',
    'fk_egreso',
    (id) =>
      sql`SELECT CONCAT('semestre ', semestre, ' de ', anio) AS ref FROM ${t('nomina_prima_anticipos')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (el pago anticipado de prima (${r})): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'prima',
    'fk_egreso',
    (id) =>
      sql`SELECT CONCAT('semestre ', semestre, ' de ', YEAR(fecha)) AS ref FROM ${t('prima')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (la prima de servicios (${r})): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'cesantias',
    'fk_egreso',
    (id) => sql`SELECT YEAR(fecha) AS ref FROM ${t('cesantias')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (las cesantías ${r}): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'user_extrafields',
    'liquidation_fk_egreso',
    (id) =>
      sql`SELECT CONCAT(u.firstname, ' ', u.lastname) AS ref FROM ${t('user_extrafields')} ue
          INNER JOIN ${t('user')} u ON u.rowid = ue.fk_object WHERE ue.liquidation_fk_egreso = ${id}`,
    (r) =>
      `Este egreso lo generó Nómina (la liquidación de contrato de ${r}): se gestiona desde Nómina, no desde Egresos.`,
  ],
  [
    'nomina_provisiones_pagos',
    'fk_egreso',
    (id) =>
      sql`SELECT CONCAT(tipo, '|', mes, '|', anio) AS ref FROM ${t('nomina_provisiones_pagos')} WHERE fk_egreso = ${id}`,
    (r) => {
      const [tipo = '', mes = '0', anio = ''] = r.split('|');
      const tipos: Record<string, string> = {
        EPS: 'Salud (EPS)',
        AFP: 'Pensión (AFP)',
        ARL: 'Riesgos laborales (ARL)',
        CAJA: 'Caja de compensación',
        LIBRANZA: 'Libranza',
        OTRO: 'Seguridad social',
      };
      const meses = [
        '',
        'enero',
        'febrero',
        'marzo',
        'abril',
        'mayo',
        'junio',
        'julio',
        'agosto',
        'septiembre',
        'octubre',
        'noviembre',
        'diciembre',
      ];
      return `Este egreso lo generó Nómina (el pago de ${tipos[tipo] ?? tipo} de ${meses[Number(mes)] ?? mes} ${anio} (Provisiones)): se gestiona desde Nómina, no desde Egresos.`;
    },
  ],
  [
    'gastosviaticos_solicitud_viaticos',
    'fk_egreso',
    (id) => sql`SELECT ref FROM ${t('gastosviaticos_solicitud_viaticos')} WHERE fk_egreso = ${id}`,
    (r) =>
      `Este egreso pertenece al viático ${r}: se gestiona desde Gastos y viáticos, no desde aquí.`,
  ],
  [
    'gastosviaticos_solicitud_viaticos',
    'fk_egreso_complemento',
    (id) =>
      sql`SELECT ref FROM ${t('gastosviaticos_solicitud_viaticos')} WHERE fk_egreso_complemento = ${id}`,
    (r) =>
      `Este egreso pertenece al viático ${r}: se gestiona desde Gastos y viáticos, no desde aquí.`,
  ],
  [
    'gastosviaticos_historial',
    'fk_doc',
    (id) =>
      sql`SELECT v.ref FROM ${t('gastosviaticos_historial')} hi
          INNER JOIN ${t('gastosviaticos_solicitud_viaticos')} v ON v.rowid = hi.fk_viatico
          WHERE hi.tipo_doc IN ('egreso', 'egreso_complemento') AND hi.fk_doc = ${id}`,
    (r) =>
      `Este egreso pertenece al viático ${r}: se gestiona desde Gastos y viáticos, no desde aquí.`,
  ],
];

/** Lecturas del comprobante de egreso libre (tipo 3): terceros, cuentas, bancos y origen. */
@Injectable()
export class EgresosLibresRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private consultaTercero(tipo: TipoTerceroEgreso, condicion: SQL, sinRol = false) {
    if (tipo === 3) {
      return sql`SELECT u.rowid, TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS nombre,
                        NULL AS codigo, NULLIF(TRIM(COALESCE(u.login, '')), '') AS documento
                 FROM ${t('user')} u
                 WHERE u.statut = 1 AND ${condicion}`;
    }
    // Proveedores (fournisseur = 1) o clientes (client 1 o 3), activos.
    // sinRol: fondos y entidades de seguridad social de Nómina, que no siempre son proveedores.
    const deTipo = sinRol
      ? sql`1 = 1`
      : tipo === 2
        ? sql`s.fournisseur = 1`
        : sql`s.client IN (1, 3)`;
    return sql`SELECT s.rowid, s.nom AS nombre, s.code_client AS codigo, s.siren AS documento
               FROM ${t('societe')} s
               WHERE s.status = 1 AND ${deTipo} AND ${condicion}`;
  }

  private mapearTercero(f: Fila): TerceroEgreso {
    return {
      id: n(f.rowid),
      nombre: (texto(f.nombre) ?? '').trim(),
      codigo: texto(f.codigo),
      documento: texto(f.documento),
    };
  }

  async tercero(
    ej: LegacyEjecutor,
    tipo: TipoTerceroEgreso,
    id: number,
    /** Sociedad activa aunque no sea proveedor ni cliente. */
    sinRol = false,
  ): Promise<TerceroEgreso | null> {
    const alias = tipo === 3 ? sql`u.rowid` : sql`s.rowid`;
    const [f] = await this.filas(ej, this.consultaTercero(tipo, sql`${alias} = ${id}`, sinRol));
    return f ? this.mapearTercero(f) : null;
  }

  /** Búsqueda para la pantalla (nombre, documento o login). */
  async buscarTerceros(tipo: TipoTerceroEgreso, q: string): Promise<TerceroEgreso[]> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const condicion =
      tipo === 3
        ? sql`(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, '')) LIKE ${like} OR u.login LIKE ${like})`
        : sql`(s.nom LIKE ${like} OR s.siren LIKE ${like} OR s.code_client LIKE ${like} OR s.name_alias LIKE ${like})`;
    const filas = await this.filas(
      this.db,
      sql`${this.consultaTercero(tipo, condicion)} ORDER BY 2 LIMIT 30`,
    );
    return filas.map((f) => this.mapearTercero(f));
  }

  /** Cuentas del PUC por código (la primera fila si el código está repetido), con si son hoja. */
  async cuentas(ej: LegacyEjecutor, codigos: string[]): Promise<Map<string, CuentaLibre>> {
    const r = new Map<string, CuentaLibre>();
    if (codigos.length === 0) return r;
    const filas = await this.filas(
      ej,
      sql`SELECT cc.codigo, cc.nombre, cc.fk_grupo_cuenta, cc.estado,
                 NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h
                              WHERE ${MISMA(sql`CAST(h.fk_cuenta_padre AS CHAR)`, sql`cc.codigo`)}) AS hoja
          FROM ${t('cuentas_contables')} cc
          WHERE cc.codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})
          ORDER BY cc.rowid`,
    );
    for (const f of filas) {
      const codigo = texto(f.codigo) ?? '';
      if (r.has(codigo)) continue;
      r.set(codigo, {
        codigo,
        nombre: texto(f.nombre) ?? '',
        grupo: f.fk_grupo_cuenta === null ? null : n(f.fk_grupo_cuenta),
        hoja: n(f.hoja) === 1,
        activa: n(f.estado) === 1,
      });
    }
    return r;
  }

  /** Cuentas hoja activas para escoger en la pantalla (código o nombre). */
  async buscarCuentas(q: string): Promise<CuentaLibre[]> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filas = await this.filas(
      this.db,
      sql`SELECT cc.codigo, MIN(cc.nombre) AS nombre, MIN(cc.fk_grupo_cuenta) AS fk_grupo_cuenta
          FROM ${t('cuentas_contables')} cc
          WHERE cc.estado = 1 AND (cc.codigo LIKE ${`${q.replace(/[\\%_]/g, '')}%`} OR cc.nombre LIKE ${like})
            AND NOT EXISTS (SELECT 1 FROM ${t('cuentas_contables')} h
                             WHERE ${MISMA(sql`CAST(h.fk_cuenta_padre AS CHAR)`, sql`cc.codigo`)})
          GROUP BY cc.codigo ORDER BY cc.codigo LIMIT 30`,
    );
    return filas.map((f) => ({
      codigo: texto(f.codigo) ?? '',
      nombre: (texto(f.nombre) ?? '').trim(),
      grupo: f.fk_grupo_cuenta === null ? null : n(f.fk_grupo_cuenta),
      hoja: true,
      activa: true,
    }));
  }

  /**
   * Cuentas bancarias conciliables y abiertas de cada cuenta contable (integrosBancosDeCuenta): una
   * línea libre en esa cuenta mueve el dinero del banco.
   */
  async bancosPorCuenta(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Map<string, Array<{ id: number; nombre: string; caja: boolean }>>> {
    const filas = await this.filas(
      ej,
      sql`SELECT ba.rowid, ba.label, TRIM(ba.account_number) AS account_number, ba.courant FROM ${t('bank_account')} ba
          WHERE ba.clos = 0 AND ba.rappro = 1 AND ba.entity IN (0, ${entidad})
            AND TRIM(COALESCE(ba.account_number, '')) <> ''
          ORDER BY ba.label`,
    );
    const r = new Map<string, Array<{ id: number; nombre: string; caja: boolean }>>();
    for (const f of filas) {
      const c = (texto(f.account_number) ?? '').trim();
      r.set(c, [
        ...(r.get(c) ?? []),
        { id: n(f.rowid), nombre: texto(f.label) ?? '', caja: n(f.courant) === 2 },
      ]);
    }
    return r;
  }

  /** Últimos comprobantes de egreso (todos los tipos), con búsqueda por ref, tercero u observación. */
  async recientes(q: string, limite = 100) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filtro =
      q.trim() === ''
        ? sql`1 = 1`
        : sql`(e.ref LIKE ${like} OR e.observacion LIKE ${like} OR s.nom LIKE ${like}
              OR CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, '')) LIKE ${like})`;
    const filas = await this.filas(
      this.db,
      sql`SELECT e.rowid, e.ref, DATE_FORMAT(e.fecha_recibido, '%Y-%m-%d') AS fecha, e.tipo, e.tipo_fk_soc,
                 e.fk_soc, CAST(e.amount AS DECIMAL(24,2)) AS amount, e.estado, e.observacion,
                 CASE WHEN e.tipo_fk_soc = 3
                      THEN TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, '')))
                      ELSE s.nom END AS tercero,
                 CASE WHEN e.tipo = 2 AND e.estado = 10
                      THEN CAST(${sql.raw(SALDO_ANTICIPO_PROVEEDOR.replace(/\ba\.(amount|rowid)\b/g, 'e.$1'))} AS DECIMAL(24,2))
                      ELSE NULL END AS saldo
          FROM ${t('integros_comprobantes_egresos')} e
          LEFT JOIN ${t('societe')} s ON s.rowid = e.fk_soc AND e.tipo_fk_soc <> 3
          LEFT JOIN ${t('user')} u ON u.rowid = e.fk_soc AND e.tipo_fk_soc = 3
          WHERE ${filtro}
          ORDER BY e.rowid DESC LIMIT ${limite}`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      tipo: n(f.tipo) === 1 ? 'pago' : n(f.tipo) === 2 ? 'anticipo' : 'libre',
      tipoTercero:
        n(f.tipo_fk_soc) === 1 ? 'cliente' : n(f.tipo_fk_soc) === 3 ? 'empleado' : 'proveedor',
      tercero: (texto(f.tercero) ?? '').trim() || null,
      valor: texto(f.amount) ?? '0.00',
      estado: n(f.estado) === 10 ? 'validado' : n(f.estado) === 20 ? 'anulado' : 'borrador',
      observacion: texto(f.observacion),
      /** Saldo por aplicar (solo anticipos validados). */
      saldo: texto(f.saldo),
    }));
  }

  /** origen() fuera de una transacción (ficha de solo lectura). */
  origenDe(idEgreso: number): Promise<string | null> {
    return this.origen(this.db, idEgreso);
  }

  /** Mensaje si el egreso lo generó Nómina o Gastos y viáticos (null si no). */
  async origen(ej: LegacyEjecutor, idEgreso: number): Promise<string | null> {
    const existentes = new Set(
      (
        await this.filas(
          ej,
          sql`SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS c FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND (${sql.join(
                ORIGENES.map(
                  ([tabla, col]) => sql`(TABLE_NAME = ${`${P}${tabla}`} AND COLUMN_NAME = ${col})`,
                ),
                sql` OR `,
              )})`,
        )
      ).map((f) => texto(f.c)),
    );
    for (const [tabla, col, consulta, mensaje] of ORIGENES) {
      if (!existentes.has(`${P}${tabla}.${col}`)) continue;
      const [f] = await this.filas(ej, sql`${consulta(idEgreso)} LIMIT 1`);
      if (f) return mensaje(texto(f.ref) ?? '');
    }
    return null;
  }
}
