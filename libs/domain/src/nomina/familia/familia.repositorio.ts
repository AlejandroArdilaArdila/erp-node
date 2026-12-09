import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { listaIds } from '../comun/sql.js';
import { entero, texto } from '../comun/valores.js';
import type { DatosPersona, EmpleadoListado, FilaFamiliaBd, TipoFamilia } from './familia.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Tabla del módulo (sql/llx_nomina_empleado_familia.sql); la crea Dolibarr al actualizar nómina. */
export const TABLA_FAMILIA = 'nomina_empleado_familia';

const COLUMNAS = sql`f.rowid, f.fk_user, f.tipo, f.nombre, f.parentesco, f.tipo_referencia,
  f.tipo_documento, f.documento, DATE_FORMAT(f.fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
  f.telefono, f.telefono2, f.direccion, f.ocupacion, f.principal, f.dependiente, f.observaciones`;

function filaFamilia(o: Fila): FilaFamiliaBd {
  return {
    rowid: entero(o.rowid),
    fk_user: entero(o.fk_user),
    tipo: texto(o.tipo) ?? '',
    nombre: texto(o.nombre),
    parentesco: texto(o.parentesco),
    tipo_referencia: texto(o.tipo_referencia),
    tipo_documento: texto(o.tipo_documento),
    documento: texto(o.documento),
    fecha_nacimiento: texto(o.fecha_nacimiento),
    telefono: texto(o.telefono),
    telefono2: texto(o.telefono2),
    direccion: texto(o.direccion),
    ocupacion: texto(o.ocupacion),
    principal: entero(o.principal),
    dependiente: entero(o.dependiente),
    observaciones: texto(o.observaciones),
  };
}

function empleado(o: Fila): EmpleadoListado {
  return {
    fk_user: entero(o.fk_user),
    firstname: texto(o.firstname),
    lastname: texto(o.lastname),
    job: texto(o.job),
    statut: entero(o.statut),
    personal_mobile: texto(o.personal_mobile),
    user_mobile: texto(o.user_mobile),
    cedula: texto(o.cedula),
  };
}

/** Familia del empleado (llx_nomina_empleado_familia, NominaFamilia de custom/nomina). Solo SQL. */
@Injectable()
export class FamiliaRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** ¿Ya se actualizó el módulo nómina en Dolibarr (existe la tabla)? */
  instalada(): Promise<boolean> {
    return this.base.tablaExiste(TABLA_FAMILIA);
  }

  /** ¿El usuario es de la entidad? Con `bloquear`, deja su fila bloqueada (serializa sus cambios). */
  async existeEmpleado(
    ej: LegacyEjecutor,
    idUsuario: number,
    entidad: number,
    bloquear = false,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${idUsuario} AND entity IN (0, ${entidad})
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return r.length > 0;
  }

  /** Personas del empleado, el principal primero y después por fecha de nacimiento y nombre. */
  async deEmpleado(
    ej: LegacyEjecutor,
    idUsuario: number,
    entidad: number,
  ): Promise<FilaFamiliaBd[]> {
    const r = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS} FROM ${t(TABLA_FAMILIA)} f
          WHERE f.entity = ${entidad} AND f.fk_user = ${idUsuario}
          ORDER BY f.principal DESC, f.fecha_nacimiento IS NULL, f.fecha_nacimiento, f.nombre, f.rowid`,
    );
    return r.map(filaFamilia);
  }

  /** Empleado y tipo de una persona (bloqueada en `tx`), o null si no es de la entidad. */
  async persona(
    ej: LegacyEjecutor,
    rowid: number,
    entidad: number,
    bloquear = false,
  ): Promise<{ fkUser: number; tipo: string; principal: boolean } | null> {
    const [o] = await this.filas(
      ej,
      sql`SELECT fk_user, tipo, principal FROM ${t(TABLA_FAMILIA)}
          WHERE rowid = ${rowid} AND entity = ${entidad} ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return o
      ? {
          fkUser: entero(o.fk_user),
          tipo: texto(o.tipo) ?? '',
          principal: entero(o.principal) !== 0,
        }
      : null;
  }

  /** ¿Hay otro contacto de emergencia principal del empleado (distinto de `excepto`)? */
  async hayOtroPrincipal(
    tx: LegacyEjecutor,
    idUsuario: number,
    entidad: number,
    excepto: number,
  ): Promise<boolean> {
    const [o] = await this.filas(
      tx,
      sql`SELECT COUNT(*) AS n FROM ${t(TABLA_FAMILIA)}
          WHERE entity = ${entidad} AND fk_user = ${idUsuario} AND tipo = 'EMERGENCIA'
            AND principal = 1 AND rowid <> ${excepto}`,
    );
    return entero(o?.n) > 0;
  }

  /** Quita la marca de principal a los demás contactos de emergencia del empleado. */
  async quitarPrincipal(
    tx: LegacyEjecutor,
    idUsuario: number,
    entidad: number,
    excepto: number,
    idAutor: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t(TABLA_FAMILIA)} SET principal = 0, fk_user_modif = ${idAutor}
       WHERE entity = ${entidad} AND fk_user = ${idUsuario} AND tipo = 'EMERGENCIA'
         AND rowid <> ${excepto}`);
  }

  private valores(d: DatosPersona, principal: boolean) {
    return {
      nombre: d.nombre,
      parentesco: d.parentesco,
      tipo_referencia: d.tipoReferencia,
      tipo_documento: d.tipoDocumento,
      documento: d.documento,
      fecha_nacimiento: d.fechaNacimiento,
      telefono: d.telefono,
      telefono2: d.telefono2,
      direccion: d.direccion,
      ocupacion: d.ocupacion,
      principal: principal ? 1 : 0,
      dependiente: d.dependiente ? 1 : 0,
      observaciones: d.observaciones,
    };
  }

  async crear(
    tx: LegacyEjecutor,
    entidad: number,
    d: DatosPersona,
    principal: boolean,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    const v = this.valores(d, principal);
    const [r] = await tx.execute(sql`
      INSERT INTO ${t(TABLA_FAMILIA)} (entity, fk_user, tipo, nombre, parentesco, tipo_referencia,
        tipo_documento, documento, fecha_nacimiento, telefono, telefono2, direccion, ocupacion,
        principal, dependiente, observaciones, date_creation, fk_user_creat)
      VALUES (${entidad}, ${d.fkUser}, ${d.tipo}, ${v.nombre}, ${v.parentesco}, ${v.tipo_referencia},
        ${v.tipo_documento}, ${v.documento}, ${v.fecha_nacimiento}, ${v.telefono}, ${v.telefono2},
        ${v.direccion}, ${v.ocupacion}, ${v.principal}, ${v.dependiente}, ${v.observaciones},
        ${ahora}, ${idAutor})`);
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    rowid: number,
    d: DatosPersona,
    principal: boolean,
    idAutor: number,
  ): Promise<void> {
    const v = this.valores(d, principal);
    await tx.execute(sql`
      UPDATE ${t(TABLA_FAMILIA)}
         SET nombre = ${v.nombre}, parentesco = ${v.parentesco}, tipo_referencia = ${v.tipo_referencia},
             tipo_documento = ${v.tipo_documento}, documento = ${v.documento},
             fecha_nacimiento = ${v.fecha_nacimiento}, telefono = ${v.telefono},
             telefono2 = ${v.telefono2}, direccion = ${v.direccion}, ocupacion = ${v.ocupacion},
             principal = ${v.principal}, dependiente = ${v.dependiente},
             observaciones = ${v.observaciones}, fk_user_modif = ${idAutor}
       WHERE rowid = ${rowid}`);
  }

  async borrar(tx: LegacyEjecutor, rowid: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t(TABLA_FAMILIA)} WHERE rowid = ${rowid}`);
  }

  /** El primer contacto de emergencia que queda pasa a ser el principal. */
  async promoverPrincipal(tx: LegacyEjecutor, idUsuario: number, entidad: number): Promise<void> {
    const [o] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t(TABLA_FAMILIA)}
          WHERE entity = ${entidad} AND fk_user = ${idUsuario} AND tipo = 'EMERGENCIA'
          ORDER BY rowid LIMIT 1`,
    );
    if (o) {
      await tx.execute(
        sql`UPDATE ${t(TABLA_FAMILIA)} SET principal = 1 WHERE rowid = ${entero(o.rowid)}`,
      );
    }
  }

  private filtroEmpleados(entidad: number, retirados: boolean): SQL {
    return sql`u.employee = 1 AND u.entity IN (0, ${entidad}) ${retirados ? sql`` : sql`AND u.statut = 1`}`;
  }

  /** Empleados sin ningún contacto de emergencia (con `ids`, solo esos empleados). */
  async sinEmergencia(
    ej: LegacyEjecutor,
    entidad: number,
    retirados: boolean,
    ids: readonly number[] | null,
  ): Promise<EmpleadoListado[]> {
    if (ids && ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT u.rowid AS fk_user, u.firstname, u.lastname, u.job, u.statut, u.personal_mobile,
                 u.user_mobile, ue.cedula
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE ${this.filtroEmpleados(entidad, retirados)}
            AND NOT EXISTS (SELECT 1 FROM ${t(TABLA_FAMILIA)} f
                            WHERE f.entity = ${entidad} AND f.fk_user = u.rowid AND f.tipo = 'EMERGENCIA')
            ${ids ? sql`AND u.rowid IN (${listaIds(ids)})` : sql``}
          ORDER BY u.firstname, u.lastname, u.rowid`,
    );
    return r.map(empleado);
  }

  /** Personas de todos los empleados (de un tipo, o todos con null). */
  async listado(
    ej: LegacyEjecutor,
    entidad: number,
    tipo: TipoFamilia | null,
    retirados: boolean,
    ids: readonly number[] | null,
  ): Promise<Array<{ empleado: EmpleadoListado; persona: FilaFamiliaBd }>> {
    if (ids && ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS}, u.firstname, u.lastname, u.job, u.statut, u.personal_mobile,
                 u.user_mobile, ue.cedula
          FROM ${t(TABLA_FAMILIA)} f
          INNER JOIN ${t('user')} u ON u.rowid = f.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE f.entity = ${entidad} AND ${this.filtroEmpleados(entidad, retirados)}
            ${tipo ? sql`AND f.tipo = ${tipo}` : sql``}
            ${ids ? sql`AND f.rowid IN (${listaIds(ids)})` : sql``}
          ORDER BY u.firstname, u.lastname, FIELD(f.tipo, 'EMERGENCIA', 'CARGO', 'REFERENCIA'),
                   f.principal DESC, f.nombre, f.rowid`,
    );
    return r.map((o) => ({ empleado: empleado(o), persona: filaFamilia(o) }));
  }
}
