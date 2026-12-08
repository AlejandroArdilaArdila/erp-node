import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  literalLike,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  type CambioAuditoria,
  dineroNomina,
  fechaNomina,
  type Foto,
  numeroAuditoria,
  poner,
} from './auditoria-nomina.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null => (v === null || v === undefined ? null : texto(v));
const n = (v: unknown) => Number(v ?? 0);
/** Collation de la comparación de códigos de cuenta (como el PHP: las tablas no coinciden). */
const CI = sql.raw('COLLATE utf8mb4_general_ci');

/** Entidades de seguridad social que se configuran (las demás filas son porcentajes y riesgos). */
export const CODIGOS_SEGURIDAD_SOCIAL = ['EPS', 'ARL', 'AFP', 'CAJA', 'CESANTIAS'] as const;

/** Grupo de Dolibarr de los empleados de nómina (como el liquidador y Vacaciones). */
const GRUPO_NOMINA = 'NOMINA';

export const CAMPOS_EMPLEADOS = {
  nombre: { sql: "CONCAT(u.firstname, ' ', u.lastname)", tipo: 'texto' },
  cedula: { sql: 'ue.cedula', tipo: 'texto' },
  banco: { sql: "CONCAT(COALESCE(ba.label, ''), ' ', COALESCE(ba.bank, ''))", tipo: 'texto' },
  tipoCuenta: { sql: 'ue.account_type', tipo: 'texto' },
  numeroCuenta: { sql: 'ue.account_number', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoEmpleado = keyof typeof CAMPOS_EMPLEADOS;

export const CAMPOS_SEGURIDAD_SOCIAL = {
  code: { sql: 'ss.code', tipo: 'texto' },
  descripcion: { sql: 'ss.descripcion', tipo: 'texto' },
  tercero: { sql: 's.nom', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoSeguridadSocial = keyof typeof CAMPOS_SEGURIDAD_SOCIAL;

export const CAMPOS_CONCEPTOS = {
  codigo: { sql: 'c.codigo_concepto', tipo: 'texto' },
  concepto: { sql: 'c.label_interfaz', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoConcepto = keyof typeof CAMPOS_CONCEPTOS;

export interface EmpleadoNomina {
  id: number;
  nombres: string;
  apellidos: string;
  nombre: string;
  login: string;
  email: string | null;
  estado: number;
  genero: string | null;
  /** Archivo de la foto del perfil (documents/users/<id>/), o null. */
  foto: string | null;
  cedula: string | null;
  idBanco: string | null;
  banco: string;
  tipoCuenta: string | null;
  numeroCuenta: string | null;
}

export interface RolNomina {
  id: number;
  codigo: string;
  descripcion: string;
}

/** Cuentas de una fila (entidad o concepto) para un rol. */
export interface CuentasRol {
  idConfiguracion: number | null;
  idRol: number;
  rol: string;
  rolDescripcion: string;
  cuentaDebito: string | null;
  cuentaCredito: string | null;
  nombreDebito: string | null;
  nombreCredito: string | null;
  /** Solo conceptos: cuentas al 100 %. */
  cuentaDebito100?: string | null;
  cuentaCredito100?: string | null;
  nombreDebito100?: string | null;
  nombreCredito100?: string | null;
}

export interface EntidadSeguridadSocial {
  id: number;
  code: string;
  descripcion: string;
  /** Id del tercero (columna valor), como texto; null si no tiene. */
  idTercero: string | null;
  tercero: string;
  cuentasPorRol: Record<string, CuentasRol>;
}

export interface ConceptoNomina {
  id: number;
  codigo: string;
  concepto: string;
  naturaleza: string | null;
  cuentasPorRol: Record<string, CuentasRol>;
}

export interface BonoAsignado {
  id: number;
  idConcepto: number;
  concepto: string;
  /** Texto decimal. */
  valor: string;
  desde: string | null;
  hasta: string | null;
}

export interface DeduccionAsignada {
  /** 0 = deducción global sin asignación propia. */
  idAsignacion: number;
  idConcepto: number;
  concepto: string;
  valor: string;
  desde: string | null;
  hasta: string | null;
  /** Motivo por el que no se edita ni se quita ('' si se puede). */
  bloqueo: string;
}

/** Una columna de cuenta que se cambia (nombre real de la columna). */
export type ColumnaCuenta =
  'cuenta_debito' | 'cuenta_credito' | 'cuenta_debito_100' | 'cuenta_credito_100';

/** Auditoría global de integros: el registro de una foto con cambios. */
export interface RegistroAuditoria {
  modulo: string;
  card: string;
  elementtype: string;
  idElemento: number;
  idUsuario: number;
  ahora: string;
  cambios: CambioAuditoria[];
}

/**
 * Datos de Configuración de nómina (custom/nomina/configuracion.php y su API ConfiguracionApi):
 * empleados del grupo NOMINA con su cuenta bancaria, bonos y deducciones recurrentes, entidades de
 * seguridad social y conceptos con sus cuentas por rol, y las fotos de la auditoría.
 *
 * Lee para mostrar (sin escribir) tablas de otros dominios que aún no exponen estas consultas:
 * llx_user / llx_usergroup (auth), llx_bank_account (bancos), llx_societe (terceros),
 * llx_cuentas_contables (contabilidad) y llx_gastosviaticos_solicitud_viaticos (viáticos).
 */
@Injectable()
export class NominaConfiguracionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ------------------------------------------------------------------ empleados y su banco

  private desdeEmpleados(entidad: number): SQL {
    return sql`${t('user')} u
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      LEFT JOIN ${t('bank_account')} ba ON ba.rowid = ue.fk_bank
      WHERE u.statut = 1 AND u.entity IN (${entidad})
        AND EXISTS (SELECT 1 FROM ${t('usergroup_user')} ugu
                    INNER JOIN ${t('usergroup')} ug ON ug.rowid = ugu.fk_usergroup
                    WHERE ugu.fk_user = u.rowid AND ug.nom = ${GRUPO_NOMINA})`;
  }

  async empleados(
    entidad: number,
    c: ConsultaGrilla<CampoEmpleado>,
  ): Promise<{ filas: EmpleadoNomina[]; total: number }> {
    const desde = this.desdeEmpleados(entidad);
    const where = condicionesGrilla(CAMPOS_EMPLEADOS, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde} AND ${where}`),
      this.filas(sql`
        SELECT u.rowid, u.firstname, u.lastname, u.login, u.email, u.statut, u.gender, u.photo,
               ue.fk_bank, ue.cedula, ue.account_type, ue.account_number,
               ba.label AS bank_label, ba.bank AS bank_name
          FROM ${desde} AND ${where}
         ORDER BY ${ordenGrilla(CAMPOS_EMPLEADOS, c.orden, sql`u.lastname ASC, u.firstname ASC, u.rowid`, 'u.rowid')}
         LIMIT ${c.cantidad} OFFSET ${c.desde}`),
    ]);
    return {
      total: n(conteo[0]?.total),
      filas: filas.map((o) => ({
        id: n(o.rowid),
        nombres: texto(o.firstname),
        apellidos: texto(o.lastname),
        nombre: `${texto(o.firstname)} ${texto(o.lastname)}`,
        login: texto(o.login),
        email: nulo(o.email),
        estado: n(o.statut),
        genero: nulo(o.gender),
        foto: o.photo ? texto(o.photo) : null,
        cedula: nulo(o.cedula),
        idBanco: nulo(o.fk_bank),
        banco: texto(o.bank_label) + (o.bank_name ? ` - ${texto(o.bank_name)}` : ''),
        tipoCuenta: nulo(o.account_type),
        numeroCuenta: nulo(o.account_number),
      })),
    };
  }

  /** ¿Es un empleado activo del grupo NOMINA con su fila de campos extra (la que se actualiza)? */
  async esEmpleado(entidad: number, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT u.rowid FROM ${this.desdeEmpleados(entidad)} AND u.rowid = ${id}`,
    );
    return !!o;
  }

  /** Cuentas bancarias abiertas de la entidad (lista para elegir el banco del empleado). */
  async bancosAbiertos(entidad: number): Promise<Array<{ id: number; label: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label, bank FROM ${t('bank_account')} WHERE entity IN (${entidad}) AND clos = 0`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      label: texto(o.label) + (o.bank ? ` - ${texto(o.bank)}` : ''),
    }));
  }

  async actualizarBanco(
    tx: LegacyEjecutor,
    idUsuario: number,
    cambios: Array<{
      columna: 'fk_bank' | 'account_type' | 'account_number';
      valor: string | null;
    }>,
  ): Promise<void> {
    if (cambios.length === 0) return;
    const sets = sql.join(
      cambios.map((c) => sql`${sql.raw(c.columna)} = ${c.valor}`),
      sql`, `,
    );
    await tx.execute(
      sql`UPDATE ${t('user_extrafields')} SET ${sets} WHERE fk_object = ${idUsuario}`,
    );
  }

  // ------------------------------------------------------------------ bonos recurrentes

  async catalogoBonos(): Promise<Array<{ id: number; label: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label FROM ${t('c_bonos_recurrentes')} WHERE active = 1`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.label) }));
  }

  async bonos(idUsuario: number): Promise<BonoAsignado[]> {
    const f = await this.filas(sql`
      SELECT ub.fk_object, ub.rowid, ub.value, ub.fecha_inicio, ub.fecha_fin, c.label
        FROM ${t('user_bonus')} ub
        INNER JOIN ${t('c_bonos_recurrentes')} c ON c.rowid = ub.fk_object
       WHERE ub.fk_user = ${idUsuario}
       ORDER BY ub.rowid`);
    return f.map((o) => ({
      id: n(o.rowid),
      idConcepto: n(o.fk_object),
      concepto: texto(o.label),
      valor: texto(o.value),
      desde: nulo(o.fecha_inicio),
      hasta: nulo(o.fecha_fin),
    }));
  }

  async existeConceptoBono(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_bonos_recurrentes')} WHERE rowid = ${id}`,
      ej,
    );
    return !!o;
  }

  async crearConceptoBono(tx: LegacyEjecutor, label: string): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('c_bonos_recurrentes')} (label, active) VALUES (${label}, 1)`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async borrarBonos(tx: LegacyEjecutor, idUsuario: number, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t('user_bonus')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )}) AND fk_user = ${idUsuario}`,
    );
  }

  /** Crea (id 0) o actualiza (solo si es del empleado) una asignación de bono o deducción. */
  async guardarAsignacion(
    tx: LegacyEjecutor,
    tabla: 'user_bonus' | 'user_deductions',
    a: {
      id: number;
      idUsuario: number;
      idConcepto: number;
      valor: string;
      desde: string | null;
      hasta: string | null;
      ahora: string;
    },
  ): Promise<void> {
    if (a.id > 0) {
      await tx.execute(sql`
        UPDATE ${t(tabla)}
           SET value = ${a.valor}, fk_object = ${a.idConcepto}, tms = ${a.ahora},
               fecha_inicio = ${a.desde}, fecha_fin = ${a.hasta}
         WHERE rowid = ${a.id} AND fk_user = ${a.idUsuario}`);
    } else {
      await tx.execute(sql`
        INSERT INTO ${t(tabla)} (tms, value, fk_object, fk_user, fecha_inicio, fecha_fin)
        VALUES (${a.ahora}, ${a.valor}, ${a.idConcepto}, ${a.idUsuario}, ${a.desde}, ${a.hasta})`);
    }
  }

  // ------------------------------------------------------------------ deducciones recurrentes

  /** Catálogo de deducciones activas (con su valor por defecto, texto). */
  async catalogoDeducciones(): Promise<Array<{ id: number; label: string; valor: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label, value FROM ${t('c_deducciones_recurrentes')} WHERE active = 1`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.label), valor: texto(o.value) }));
  }

  /** Globales y propias del empleado (con su valor personal o el del catálogo). */
  async deducciones(idUsuario: number): Promise<Omit<DeduccionAsignada, 'bloqueo'>[]> {
    const f = await this.filas(sql`
      SELECT c.rowid AS id_concepto, c.label, c.value AS valor_defecto, ud.rowid AS id_asignacion,
             ud.value AS valor_personal, ud.fecha_inicio, ud.fecha_fin
        FROM ${t('c_deducciones_recurrentes')} c
        LEFT JOIN ${t('user_deductions')} ud ON ud.fk_object = c.rowid AND ud.fk_user = ${idUsuario}
       WHERE (c.global = 1 OR ud.fk_user = ${idUsuario}) AND c.active = 1
       ORDER BY c.rowid, ud.rowid`);
    return f.map((o) => ({
      idAsignacion: n(o.id_asignacion),
      idConcepto: n(o.id_concepto),
      concepto: texto(o.label),
      valor:
        o.valor_personal !== null && o.valor_personal !== undefined
          ? texto(o.valor_personal)
          : texto(o.valor_defecto),
      desde: nulo(o.fecha_inicio),
      hasta: nulo(o.fecha_fin),
    }));
  }

  /**
   * Conceptos de deducción que generó Gastos y viáticos (cobro del saldo de un viático): el hook
   * comprobarEditabilidadDeduccion de gastosviaticos. Devuelve concepto → ref del viático.
   */
  async deduccionesDeViaticos(
    idsConcepto: number[],
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Map<number, string>> {
    const ids = [...new Set(idsConcepto.filter((i) => i > 0))];
    if (ids.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT fk_deduccion_nomina AS id, MIN(ref) AS ref
            FROM ${t('gastosviaticos_solicitud_viaticos')}
           WHERE fk_deduccion_nomina IN (${sql.join(
             ids.map((i) => sql`${i}`),
             sql`, `,
           )})
           GROUP BY fk_deduccion_nomina`,
      ej,
    );
    return new Map(f.map((o) => [n(o.id), texto(o.ref)]));
  }

  /** Concepto (fk_object) de cada asignación de user_deductions (conceptoDeAsignacion). */
  async conceptosDeAsignaciones(ej: LegacyEjecutor, ids: number[]): Promise<Map<number, number>> {
    const unicos = [...new Set(ids.filter((i) => i > 0))];
    if (unicos.length === 0) return new Map();
    const f = await this.filas(
      sql`SELECT rowid, fk_object FROM ${t('user_deductions')} WHERE rowid IN (${sql.join(
        unicos.map((i) => sql`${i}`),
        sql`, `,
      )})`,
      ej,
    );
    return new Map(f.map((o) => [n(o.rowid), n(o.fk_object)]));
  }

  async existeConceptoDeduccion(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_deducciones_recurrentes')} WHERE rowid = ${id}`,
      ej,
    );
    return !!o;
  }

  async crearConceptoDeduccion(tx: LegacyEjecutor, label: string, valor: string): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('c_deducciones_recurrentes')} (label, value, global, active)
          VALUES (${label}, ${valor}, 0, 1)`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async borrarDeducciones(tx: LegacyEjecutor, idUsuario: number, ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t('user_deductions')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )}) AND fk_user = ${idUsuario}`,
    );
  }

  // ------------------------------------------------------------------ roles y cuentas por rol

  /** Roles activos de nómina (por descripción). */
  async roles(ej: LegacyEjecutor | LegacyDb = this.db): Promise<RolNomina[]> {
    const f = await this.filas(
      sql`SELECT rowid, codigo, descripcion FROM ${t('c_nomina_roles')} WHERE active = 1 ORDER BY descripcion`,
      ej,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      codigo: texto(o.codigo),
      descripcion: texto(o.descripcion),
    }));
  }

  /** _configPorRol: cuentas por rol de varias filas (activas), con el nombre de cada cuenta. */
  private async cuentasPorRol(
    tabla: 'c_nomina_config_contable' | 'c_nomina_config_contable_ss',
    columnaFk: 'fk_concepto' | 'fk_entidad_ss',
    ids: number[],
    roles: RolNomina[],
  ): Promise<Map<number, Record<string, CuentasRol>>> {
    const con100 = tabla === 'c_nomina_config_contable';
    const configs = new Map<string, Fila>();
    if (ids.length > 0) {
      const extra = con100
        ? sql`, cc.cuenta_debito_100, cc.cuenta_credito_100, cd1.nombre AS nombre_debito_100, cc1.nombre AS nombre_credito_100`
        : sql``;
      const joins100 = con100
        ? sql`LEFT JOIN ${t('cuentas_contables')} cd1 ON cc.cuenta_debito_100 ${CI} = cd1.codigo ${CI}
              LEFT JOIN ${t('cuentas_contables')} cc1 ON cc.cuenta_credito_100 ${CI} = cc1.codigo ${CI}`
        : sql``;
      const f = await this.filas(sql`
        SELECT cc.rowid, cc.${sql.raw(columnaFk)} AS fk, cc.fk_rol, cc.cuenta_debito, cc.cuenta_credito,
               cd.nombre AS nombre_debito, ccr.nombre AS nombre_credito ${extra}
          FROM ${t(tabla)} cc
          LEFT JOIN ${t('cuentas_contables')} cd ON cc.cuenta_debito ${CI} = cd.codigo ${CI}
          LEFT JOIN ${t('cuentas_contables')} ccr ON cc.cuenta_credito ${CI} = ccr.codigo ${CI}
          ${joins100}
         WHERE cc.active = 1 AND cc.${sql.raw(columnaFk)} IN (${sql.join(
           ids.map((i) => sql`${i}`),
           sql`, `,
         )})
         ORDER BY cc.rowid`);
      // Si hay varias filas para el mismo par gana la última (como el arreglo del PHP).
      for (const o of f) configs.set(`${n(o.fk)}|${n(o.fk_rol)}`, o);
    }
    const salida = new Map<number, Record<string, CuentasRol>>();
    for (const id of ids) {
      const porRol: Record<string, CuentasRol> = {};
      for (const rol of roles) {
        const c = configs.get(`${id}|${rol.id}`);
        const cuentas: CuentasRol = {
          idConfiguracion: c ? n(c.rowid) : null,
          idRol: rol.id,
          rol: rol.codigo,
          rolDescripcion: rol.descripcion,
          cuentaDebito: c ? nulo(c.cuenta_debito) : null,
          cuentaCredito: c ? nulo(c.cuenta_credito) : null,
          nombreDebito: c ? nulo(c.nombre_debito) : null,
          nombreCredito: c ? nulo(c.nombre_credito) : null,
        };
        if (con100) {
          cuentas.cuentaDebito100 = c ? nulo(c.cuenta_debito_100) : null;
          cuentas.cuentaCredito100 = c ? nulo(c.cuenta_credito_100) : null;
          cuentas.nombreDebito100 = c ? nulo(c.nombre_debito_100) : null;
          cuentas.nombreCredito100 = c ? nulo(c.nombre_credito_100) : null;
        }
        porRol[rol.codigo] = cuentas;
      }
      salida.set(id, porRol);
    }
    return salida;
  }

  async rolActivo(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_nomina_roles')} WHERE rowid = ${id} AND active = 1`,
      ej,
    );
    return !!o;
  }

  /** ¿La cuenta existe en el PUC y está activa? */
  async cuentaActiva(ej: LegacyEjecutor, codigo: string): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT codigo FROM ${t('cuentas_contables')} WHERE codigo ${CI} = ${codigo} AND estado = 1 LIMIT 1`,
      ej,
    );
    return !!o;
  }

  /**
   * Crea o actualiza la configuración (fila, rol, entidad) cambiando solo esas columnas; las nuevas
   * quedan activas. INSERT … ON DUPLICATE KEY sobre el índice único (rol, fila, entidad).
   */
  async guardarCuentasRol(
    tx: LegacyEjecutor,
    tabla: 'c_nomina_config_contable' | 'c_nomina_config_contable_ss',
    a: {
      columnaFk: 'fk_concepto' | 'fk_entidad_ss';
      idFila: number;
      idRol: number;
      entidad: number;
      cambios: Array<{ columna: ColumnaCuenta; valor: string | null }>;
    },
  ): Promise<void> {
    if (a.cambios.length === 0) return;
    const columnas = sql.join(
      a.cambios.map((c) => sql.raw(c.columna)),
      sql`, `,
    );
    const valores = sql.join(
      a.cambios.map((c) => sql`${c.valor}`),
      sql`, `,
    );
    const actualizar = sql.join(
      a.cambios.map((c) => sql`${sql.raw(c.columna)} = VALUES(${sql.raw(c.columna)})`),
      sql`, `,
    );
    await tx.execute(sql`
      INSERT INTO ${t(tabla)} (${sql.raw(a.columnaFk)}, fk_rol, ${columnas}, active, entity)
      VALUES (${a.idFila}, ${a.idRol}, ${valores}, 1, ${a.entidad})
      ON DUPLICATE KEY UPDATE ${actualizar}`);
  }

  // ------------------------------------------------------------------ seguridad social

  async seguridadSocial(
    c: ConsultaGrilla<CampoSeguridadSocial>,
  ): Promise<{ filas: EntidadSeguridadSocial[]; total: number; roles: RolNomina[] }> {
    const codigos = sql.join(
      CODIGOS_SEGURIDAD_SOCIAL.map((x) => sql`${x}`),
      sql`, `,
    );
    const desde = sql`${t('c_nomina_configuracion_seguridad_social')} ss
      LEFT JOIN ${t('societe')} s ON s.rowid = CAST(ss.valor AS UNSIGNED)
      WHERE ss.code IN (${codigos}) AND ${condicionesGrilla(CAMPOS_SEGURIDAD_SOCIAL, c.filtros)}`;
    const [conteo, filas, roles] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde}`),
      this.filas(sql`
        SELECT ss.rowid, ss.code, ss.descripcion, ss.valor, s.nom AS nombre_tercero FROM ${desde}
         ORDER BY ${ordenGrilla(CAMPOS_SEGURIDAD_SOCIAL, c.orden, sql`ss.code, ss.descripcion, ss.rowid`, 'ss.rowid')}
         LIMIT ${c.cantidad} OFFSET ${c.desde}`),
      this.roles(),
    ]);
    const cuentas = await this.cuentasPorRol(
      'c_nomina_config_contable_ss',
      'fk_entidad_ss',
      filas.map((o) => n(o.rowid)),
      roles,
    );
    return {
      total: n(conteo[0]?.total),
      roles,
      filas: filas.map((o) => ({
        id: n(o.rowid),
        code: texto(o.code),
        descripcion: texto(o.descripcion),
        idTercero: o.valor === null || o.valor === undefined ? null : texto(o.valor),
        tercero: texto(o.nombre_tercero),
        cuentasPorRol: cuentas.get(n(o.rowid)) ?? {},
      })),
    };
  }

  /** Entidad de seguridad social configurable (EPS, ARL, AFP, CAJA, CESANTIAS), o null. */
  async entidadConfigurable(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_nomina_configuracion_seguridad_social')}
           WHERE rowid = ${id} AND code IN (${sql.join(
             CODIGOS_SEGURIDAD_SOCIAL.map((x) => sql`${x}`),
             sql`, `,
           )})`,
      ej,
    );
    return !!o;
  }

  async terceroActivo(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${id} AND status = 1`,
      ej,
    );
    return !!o;
  }

  async asignarTerceroSeguridadSocial(
    tx: LegacyEjecutor,
    id: number,
    idTercero: number | null,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('c_nomina_configuracion_seguridad_social')} SET valor = ${idTercero === null ? null : String(idTercero)} WHERE rowid = ${id}`,
    );
  }

  // ------------------------------------------------------------------ conceptos

  async conceptos(
    c: ConsultaGrilla<CampoConcepto>,
  ): Promise<{ filas: ConceptoNomina[]; total: number; roles: RolNomina[] }> {
    const desde = sql`${t('c_nomina_conceptos')} c
      WHERE c.active = 1 AND ${condicionesGrilla(CAMPOS_CONCEPTOS, c.filtros)}`;
    const [conteo, filas, roles] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde}`),
      this.filas(sql`
        SELECT c.rowid, c.codigo_concepto, c.label_interfaz, c.tipo_naturaleza FROM ${desde}
         ORDER BY ${ordenGrilla(CAMPOS_CONCEPTOS, c.orden, sql`c.label_interfaz, c.rowid`, 'c.rowid')}
         LIMIT ${c.cantidad} OFFSET ${c.desde}`),
      this.roles(),
    ]);
    const cuentas = await this.cuentasPorRol(
      'c_nomina_config_contable',
      'fk_concepto',
      filas.map((o) => n(o.rowid)),
      roles,
    );
    return {
      total: n(conteo[0]?.total),
      roles,
      filas: filas.map((o) => ({
        id: n(o.rowid),
        codigo: texto(o.codigo_concepto),
        concepto: texto(o.label_interfaz),
        naturaleza: nulo(o.tipo_naturaleza),
        cuentasPorRol: cuentas.get(n(o.rowid)) ?? {},
      })),
    };
  }

  async conceptoExiste(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT rowid FROM ${t('c_nomina_conceptos')} WHERE rowid = ${id}`,
      ej,
    );
    return !!o;
  }

  // ------------------------------------------------------------------ búsquedas de los combos

  /** Terceros activos cuyo nombre contiene el texto (20, por nombre). */
  async buscarTerceros(q: string): Promise<Array<{ id: number; label: string }>> {
    const filtro = q === '' ? sql`` : sql` AND nom LIKE ${`%${literalLike(q)}%`}`;
    const f = await this.filas(
      sql`SELECT rowid, nom FROM ${t('societe')} WHERE status = 1${filtro} ORDER BY nom ASC LIMIT 20`,
    );
    return f.map((o) => ({ id: n(o.rowid), label: texto(o.nom) }));
  }

  /** Cuentas activas del PUC cuyo código o nombre contiene el texto (30, por código). */
  async buscarCuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    const like = `%${literalLike(q)}%`;
    const filtro = q === '' ? sql`` : sql` AND (codigo LIKE ${like} OR nombre LIKE ${like})`;
    const f = await this.filas(
      sql`SELECT codigo, nombre FROM ${t('cuentas_contables')} WHERE estado = 1${filtro} ORDER BY codigo ASC LIMIT 30`,
    );
    return f.map((o) => ({ codigo: texto(o.codigo), nombre: texto(o.nombre) }));
  }

  // ------------------------------------------------------------------ fotos de la auditoría

  /** nominaViaticosFotoBonosDeducciones. */
  private async fotoBonosDeducciones(ej: LegacyEjecutor, f: Foto, id: number): Promise<void> {
    const vigencia = (o: Fila) => {
      if (!o.fecha_inicio && !o.fecha_fin) return '';
      const desde = o.fecha_inicio ? `desde ${fechaNomina(texto(o.fecha_inicio))}` : '';
      const hasta = o.fecha_fin ? `hasta ${fechaNomina(texto(o.fecha_fin))}` : '';
      return ` (${desde}${o.fecha_inicio && o.fecha_fin ? ' ' : ''}${hasta})`;
    };
    const inactivo = (o: Fila, sufijo: string) =>
      o.active !== null && o.active !== undefined && n(o.active) === 0 ? sufijo : '';
    for (const o of await this.filas(
      sql`SELECT ub.rowid, ub.value, ub.fecha_inicio, ub.fecha_fin, c.label, c.active
            FROM ${t('user_bonus')} ub LEFT JOIN ${t('c_bonos_recurrentes')} c ON c.rowid = ub.fk_object
           WHERE ub.fk_user = ${id} ORDER BY ub.rowid`,
      ej,
    )) {
      poner(
        f,
        `bono_${n(o.rowid)}`,
        `Bono: ${o.label ? texto(o.label) : `#${n(o.rowid)}`}`,
        dineroNomina(texto(o.value)) + vigencia(o) + inactivo(o, ' - inactivo'),
      );
    }
    for (const o of await this.filas(
      sql`SELECT ud.rowid, ud.value, ud.fecha_inicio, ud.fecha_fin, c.label, c.active
            FROM ${t('user_deductions')} ud LEFT JOIN ${t('c_deducciones_recurrentes')} c ON c.rowid = ud.fk_object
           WHERE ud.fk_user = ${id} ORDER BY ud.rowid`,
      ej,
    )) {
      poner(
        f,
        `deduccion_${n(o.rowid)}`,
        `Deducción: ${o.label ? texto(o.label) : `#${n(o.rowid)}`}`,
        dineroNomina(texto(o.value)) + vigencia(o) + inactivo(o, ' - inactiva'),
      );
    }
    for (const o of await this.filas(
      sql`SELECT c.rowid, c.label, c.value, c.active FROM ${t('c_deducciones_recurrentes')} c
           WHERE c.fk_user = ${id}
             AND NOT EXISTS (SELECT 1 FROM ${t('user_deductions')} ud WHERE ud.fk_object = c.rowid AND ud.fk_user = c.fk_user)`,
      ej,
    )) {
      poner(
        f,
        `deduccion_cat_${n(o.rowid)}`,
        `Deducción: ${texto(o.label)}`,
        dineroNomina(texto(o.value)) + (n(o.active) ? '' : ' - inactiva'),
      );
    }
  }

  /** nominaViaticosFotoEmpleado(id, 'configuracion'): banco, tipo y número de cuenta, bonos y deducciones. */
  async fotoEmpleado(ej: LegacyEjecutor, id: number): Promise<Foto> {
    const f: Foto = new Map();
    const [e] = await this.filas(
      sql`SELECT ue.fk_bank, ue.account_type, ue.account_number, ba.label, ba.bank
            FROM ${t('user_extrafields')} ue LEFT JOIN ${t('bank_account')} ba ON ba.rowid = ue.fk_bank
           WHERE ue.fk_object = ${id}`,
      ej,
    );
    if (e) {
      poner(
        f,
        'fk_bank',
        'Banco',
        e.label ? texto(e.label) + (e.bank ? ` - ${texto(e.bank)}` : '') : texto(e.fk_bank),
      );
      poner(f, 'account_type', 'Tipo de cuenta', nulo(e.account_type));
      poner(f, 'account_number', 'N° de cuenta', nulo(e.account_number));
    }
    await this.fotoBonosDeducciones(ej, f, id);
    return f;
  }

  /** nominaViaticosFotoConfiguracion(entidad, 'seguridad_social'). */
  async fotoSeguridadSocial(ej: LegacyEjecutor, entidad: number): Promise<Foto> {
    const f: Foto = new Map();
    for (const o of await this.filas(
      sql`SELECT ss.rowid, ss.code, ss.descripcion, ss.valor, s.nom
            FROM ${t('c_nomina_configuracion_seguridad_social')} ss
            LEFT JOIN ${t('societe')} s ON s.rowid = ss.valor
           WHERE ss.active = 1 ORDER BY ss.rowid`,
      ej,
    )) {
      const valor = Number(o.valor ?? 0);
      poner(
        f,
        `ss_${n(o.rowid)}`,
        `${texto(o.code)} ${texto(o.descripcion)}: Tercero`,
        valor ? (o.nom ? texto(o.nom) : `#${Math.trunc(valor)}`) : '',
      );
    }
    for (const o of await this.filas(
      sql`SELECT c.fk_entidad_ss, c.fk_rol, c.cuenta_debito, c.cuenta_credito, ss.code, ss.descripcion,
                 r.descripcion AS rol
            FROM ${t('c_nomina_config_contable_ss')} c
            LEFT JOIN ${t('c_nomina_configuracion_seguridad_social')} ss ON ss.rowid = c.fk_entidad_ss
            LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = c.fk_rol
           WHERE c.entity = ${entidad} ORDER BY c.fk_entidad_ss, c.fk_rol`,
      ej,
    )) {
      const pre = `ssrol_${n(o.fk_entidad_ss)}_${n(o.fk_rol)}`;
      const etq = `${`${texto(o.code)} ${texto(o.descripcion)}`.trim()} - rol ${o.rol ? texto(o.rol) : `#${n(o.fk_rol)}`}`;
      poner(f, `${pre}_debito`, `${etq}: cuenta débito`, nulo(o.cuenta_debito));
      poner(f, `${pre}_credito`, `${etq}: cuenta crédito`, nulo(o.cuenta_credito));
    }
    return f;
  }

  /** nominaViaticosFotoConfiguracion(entidad, 'conceptos'): solo débito y crédito (no las del 100 %). */
  async fotoConceptos(ej: LegacyEjecutor, entidad: number): Promise<Foto> {
    const f: Foto = new Map();
    for (const o of await this.filas(
      sql`SELECT c.fk_concepto, c.fk_rol, c.cuenta_debito, c.cuenta_credito, k.label_interfaz,
                 r.descripcion AS rol
            FROM ${t('c_nomina_config_contable')} c
            LEFT JOIN ${t('c_nomina_conceptos')} k ON k.rowid = c.fk_concepto
            LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = c.fk_rol
           WHERE c.entity = ${entidad} ORDER BY c.fk_concepto, c.fk_rol`,
      ej,
    )) {
      const pre = `concepto_${n(o.fk_concepto)}_${n(o.fk_rol)}`;
      const etq = `${o.label_interfaz ? texto(o.label_interfaz) : `Concepto #${n(o.fk_concepto)}`} - rol ${o.rol ? texto(o.rol) : `#${n(o.fk_rol)}`}`;
      poner(f, `${pre}_debito`, `${etq}: cuenta débito`, nulo(o.cuenta_debito));
      poner(f, `${pre}_credito`, `${etq}: cuenta crédito`, nulo(o.cuenta_credito));
    }
    return f;
  }

  /** nominaViaticosFotoConfiguracion(entidad, 'anio'): valores de cada año fiscal. */
  async fotoAnios(ej: LegacyEjecutor): Promise<Foto> {
    const f: Foto = new Map();
    for (const o of await this.filas(
      sql`SELECT anio_fiscal, salario_minimo, auxilio_transporte, uvt, uvt_retencion
            FROM ${t('c_nomina_configuracion')} ORDER BY anio_fiscal`,
      ej,
    )) {
      const anio = texto(o.anio_fiscal);
      const pre = `anio_${anio}_`;
      poner(f, `${pre}smmlv`, `Año ${anio}: salario mínimo`, dineroNomina(nulo(o.salario_minimo)));
      poner(
        f,
        `${pre}aux`,
        `Año ${anio}: auxilio de transporte`,
        dineroNomina(nulo(o.auxilio_transporte)),
      );
      poner(f, `${pre}uvt`, `Año ${anio}: UVT`, dineroNomina(nulo(o.uvt)));
      poner(
        f,
        `${pre}uvt_ret`,
        `Año ${anio}: UVT retención`,
        numeroAuditoria(nulo(o.uvt_retencion)),
      );
    }
    return f;
  }

  /** integrosAuditoriaAgregar: una fila de la auditoría global, sin evento de agenda. */
  async registrarAuditoria(tx: LegacyEjecutor, r: RegistroAuditoria): Promise<void> {
    if (r.cambios.length === 0 || r.idElemento <= 0) return;
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES (${r.modulo}, ${r.card}, ${r.elementtype}, ${r.idElemento}, NULL, ${r.idUsuario},
        ${r.ahora}, ${JSON.stringify(r.cambios)})`);
  }
}
