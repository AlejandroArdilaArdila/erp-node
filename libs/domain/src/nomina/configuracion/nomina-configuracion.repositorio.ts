import { Inject, Injectable } from '@nestjs/common';
import {
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  literalLike,
  ordenGrilla,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { unirCuentaPago } from '../perfil/cuenta-pago-empleado.repositorio.js';
import {
  Fila,
  t,
  CampoEmpleado,
  CAMPOS_EMPLEADOS,
  n,
  texto,
  nulo,
  CI,
  CampoSeguridadSocial,
  CODIGOS_SEGURIDAD_SOCIAL,
  CAMPOS_SEGURIDAD_SOCIAL,
  CampoConcepto,
  CAMPOS_CONCEPTOS,
} from './nomina-configuracion.sql.js';
import {
  EmpleadoNomina,
  RolNomina,
  CuentasRol,
  ColumnaCuenta,
  EntidadSeguridadSocial,
  ConceptoNomina,
} from './nomina-configuracion.tipos.js';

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

  /**
   * Empleados activos de la entidad que están en el grupo de nómina (`idGrupo`); con `cuentas`, la
   * cuenta de la empresa y la cuenta de pago (para filtrar y ordenar la grilla).
   */
  private desdeEmpleados(idGrupo: number, entidad: number, cuentas = false): SQL {
    const unir = cuentas
      ? sql`LEFT JOIN ${t('bank_account')} ba ON ba.rowid = ue.fk_bank ${unirCuentaPago(sql`u.rowid`)}`
      : sql``;
    return sql`${t('user')} u
      INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      ${unir}
      WHERE u.statut = 1 AND u.entity IN (${entidad})
        AND EXISTS (SELECT 1 FROM ${t('usergroup_user')} ugu
                    WHERE ugu.fk_user = u.rowid AND ugu.fk_usergroup = ${idGrupo})`;
  }

  async empleados(
    idGrupo: number,
    entidad: number,
    c: ConsultaGrilla<CampoEmpleado>,
  ): Promise<{ filas: EmpleadoNomina[]; total: number }> {
    const desde = this.desdeEmpleados(idGrupo, entidad, true);
    const where = condicionesGrilla(CAMPOS_EMPLEADOS, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde} AND ${where}`),
      this.filas(sql`
        SELECT u.rowid, u.firstname, u.lastname, u.login, u.email, u.statut, u.gender, u.photo,
               ue.fk_bank, ue.cedula, ba.label AS bank_label, ba.bank AS bank_name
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
        idCuentaEmpresa: nulo(o.fk_bank),
        cuentaEmpresa: texto(o.bank_label) + (o.bank_name ? ` - ${texto(o.bank_name)}` : ''),
      })),
    };
  }

  /** ¿Es un empleado activo del grupo NOMINA con su fila de campos extra (la que se actualiza)? */
  async esEmpleado(idGrupo: number, entidad: number, id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT u.rowid FROM ${this.desdeEmpleados(idGrupo, entidad)} AND u.rowid = ${id}`,
    );
    return !!o;
  }

  /** Cuentas bancarias abiertas de la empresa (para elegir desde cuál se le paga al empleado). */
  async bancosAbiertos(entidad: number): Promise<Array<{ id: number; label: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, label, bank FROM ${t('bank_account')} WHERE entity IN (${entidad}) AND clos = 0`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      label: texto(o.label) + (o.bank ? ` - ${texto(o.bank)}` : ''),
    }));
  }

  /** Cuenta de la empresa desde la que se le paga al empleado (llx_user_extrafields.fk_bank). */
  async actualizarCuentaEmpresa(
    tx: LegacyEjecutor,
    idUsuario: number,
    idCuenta: number | null,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('user_extrafields')} SET fk_bank = ${idCuenta === null ? null : String(idCuenta)}
           WHERE fk_object = ${idUsuario}`,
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
}
