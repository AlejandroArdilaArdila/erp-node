import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import { type Concepto, type Rol, type DatosConcepto, type Empleado } from './turnos.tipos.js';
import { type Fila, t, COLUMNAS_CONCEPTO, aConcepto, lista } from './turnos.sql.js';

/**
 * Turnos rotativos de nómina (custom/nomina/class/nomina_turnos.class.php): catálogo de conceptos
 * (llx_nomina_turnos_tipo) y empleados rotativos con su rol y horario. Las asignaciones están en
 * TurnosAsignacionRepositorio y el período, el exceso semanal y las marcas en
 * TurnosPeriodoRepositorio.
 */
@Injectable()
export class TurnosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async afectadas(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  // ── Catálogo ────────────────────────────────────────────────────────────────────────────

  async roles(ej: LegacyEjecutor): Promise<Rol[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, codigo, descripcion FROM ${t('c_nomina_roles')}
          WHERE active = 1 ORDER BY descripcion`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      codigo: texto(f.codigo) ?? '',
      descripcion: texto(f.descripcion) ?? '',
    }));
  }

  async existeRol(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('c_nomina_roles')} WHERE rowid = ${id}`,
    );
    return r.length > 0;
  }

  /** Conceptos activos generales (rol null) o de un rol. */
  async conceptos(ej: LegacyEjecutor, rol: number | null): Promise<Concepto[]> {
    const r = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS_CONCEPTO} FROM ${t('nomina_turnos_tipo')}
          WHERE ${rol === null ? sql`fk_rol IS NULL` : sql`fk_rol = ${rol}`} AND active = 1
          ORDER BY rowid`,
    );
    return r.map(aConcepto);
  }

  async concepto(ej: LegacyEjecutor, id: number, bloquear = false): Promise<Concepto | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS_CONCEPTO} FROM ${t('nomina_turnos_tipo')} WHERE rowid = ${id}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return f ? aConcepto(f) : null;
  }

  /** Conceptos activos de algún rol con esos códigos, con la descripción del rol. */
  async conceptosDeRolesConCodigos(
    ej: LegacyEjecutor,
    codigos: string[],
  ): Promise<Array<{ codigo: string; fkRol: number; horas: string; rolDescripcion: string }>> {
    if (codigos.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT tt.codigo, tt.fk_rol, tt.horas, r.descripcion AS rol_descripcion
          FROM ${t('nomina_turnos_tipo')} tt
          INNER JOIN ${t('c_nomina_roles')} r ON r.rowid = tt.fk_rol
          WHERE tt.codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )}) AND tt.fk_rol IS NOT NULL AND tt.active = 1
          ORDER BY tt.rowid`,
    );
    return r.map((f) => ({
      codigo: texto(f.codigo) ?? '',
      fkRol: entero(f.fk_rol),
      horas: texto(f.horas) ?? '0',
      rolDescripcion: texto(f.rol_descripcion) ?? '',
    }));
  }

  /** ¿Hay otro concepto activo con ese código en el mismo alcance (null = generales)? */
  async codigoExiste(
    ej: LegacyEjecutor,
    rol: number | null,
    codigo: string,
    excluir: number,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('nomina_turnos_tipo')}
          WHERE ${rol === null ? sql`fk_rol IS NULL` : sql`fk_rol = ${rol}`}
            AND codigo = ${codigo} AND active = 1 AND rowid <> ${excluir}
          FOR UPDATE`,
    );
    return r.length > 0;
  }

  async crearConcepto(tx: LegacyEjecutor, rol: number | null, d: DatosConcepto): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_turnos_tipo')}
            (fk_rol, codigo, horas, hora_inicio, hora_fin, aplica_almuerzo, hora_inicio_almuerzo,
             duracion_almuerzo_min, aplica_break, hora_inicio_break, duracion_break_min,
             es_laborable, descripcion, color, active)
          VALUES (${rol}, ${d.codigo}, ${d.horas}, ${d.horaInicio}, ${d.horaFin},
                  ${d.aplicaAlmuerzo ? 1 : 0}, ${d.horaInicioAlmuerzo}, ${d.duracionAlmuerzoMin},
                  ${d.aplicaBreak ? 1 : 0}, ${d.horaInicioBreak}, ${d.duracionBreakMin},
                  ${d.esLaborable ? 1 : 0}, ${d.descripcion}, ${d.color}, 1)`,
    );
  }

  async actualizarConcepto(tx: LegacyEjecutor, id: number, d: DatosConcepto): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_tipo')}
          SET codigo = ${d.codigo}, horas = ${d.horas}, hora_inicio = ${d.horaInicio},
              hora_fin = ${d.horaFin}, aplica_almuerzo = ${d.aplicaAlmuerzo ? 1 : 0},
              hora_inicio_almuerzo = ${d.horaInicioAlmuerzo},
              duracion_almuerzo_min = ${d.duracionAlmuerzoMin},
              aplica_break = ${d.aplicaBreak ? 1 : 0}, hora_inicio_break = ${d.horaInicioBreak},
              duracion_break_min = ${d.duracionBreakMin}, es_laborable = ${d.esLaborable ? 1 : 0},
              descripcion = ${d.descripcion}, color = ${d.color}
          WHERE rowid = ${id}`,
    );
  }

  /** Baja lógica de un concepto; 0 si no existe. */
  async bajaConcepto(tx: LegacyEjecutor, id: number): Promise<number> {
    return this.afectadas(
      tx,
      sql`UPDATE ${t('nomina_turnos_tipo')} SET active = 0 WHERE rowid = ${id}`,
    );
  }

  /** rowid de los conceptos generales activos con esos códigos. */
  async generalesPorCodigo(ej: LegacyEjecutor, codigos: string[]): Promise<Map<string, number>> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, codigo FROM ${t('nomina_turnos_tipo')}
          WHERE fk_rol IS NULL AND active = 1 AND codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})
          ORDER BY rowid`,
    );
    return new Map(r.map((f) => [texto(f.codigo) ?? '', entero(f.rowid)]));
  }

  // ── Empleados ───────────────────────────────────────────────────────────────────────────

  /** Empleados activos rotativos (es_rotativo = 1) con su rol (getEmpleadosRotativos). */
  async empleadosRotativos(ej: LegacyEjecutor): Promise<Empleado[]> {
    const r = await this.filas(
      ej,
      sql`SELECT u.rowid, u.firstname, u.lastname, ue.cedula, ue.rol_nomina,
                 r.descripcion AS rol_descripcion
          FROM ${t('user')} u
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = ue.rol_nomina
          WHERE u.statut = 1 AND ue.es_rotativo = 1 AND NOT (u.admin = 1 AND u.entity = 0)
          ORDER BY u.lastname, u.firstname, u.rowid`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      nombres: texto(f.firstname) ?? '',
      apellidos: texto(f.lastname) ?? '',
      cedula: texto(f.cedula),
      rol: enteroONulo(f.rol_nomina),
      rolDescripcion: texto(f.rol_descripcion),
    }));
  }

  /** Bloquea (FOR UPDATE) las filas de los usuarios; devuelve los que existen. */
  async bloquearUsuarios(tx: LegacyEjecutor, ids: readonly number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid IN (${lista(ids)}) ORDER BY rowid FOR UPDATE`,
    );
    return new Set(r.map((f) => entero(f.rowid)));
  }

  async existeUsuario(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(ej, sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id}`);
    return r.length > 0;
  }

  async rolEmpleado(ej: LegacyEjecutor, id: number): Promise<number | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rol_nomina FROM ${t('user_extrafields')} WHERE fk_object = ${id} LIMIT 1`,
    );
    return f ? enteroONulo(f.rol_nomina) : null;
  }

  async nombres(ej: LegacyEjecutor, ids: readonly number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      ej,
      sql`SELECT rowid, firstname, lastname FROM ${t('user')} WHERE rowid IN (${lista(ids)})`,
    );
    return new Map(
      r.map((f) => [
        entero(f.rowid),
        `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim(),
      ]),
    );
  }

  /** Días de la semana con franjas en el horario laboral activo (propio o perfil de integrosac). */
  async diasHorario(
    ej: LegacyEjecutor,
    ids: readonly number[],
    conPerfiles: boolean,
  ): Promise<Map<number, Set<number>>> {
    const out = new Map<number, Set<number>>();
    if (ids.length === 0) return out;
    const consultas = [
      sql`SELECT j.fk_user, s.day_of_week FROM ${t('nomina_jornada')} j
          JOIN ${t('nomina_jornada_segmento')} s ON s.fk_jornada = j.rowid
          WHERE j.active = 1 AND j.fk_iac_profile IS NULL AND j.fk_user IN (${lista(ids)})`,
    ];
    if (conPerfiles) {
      consultas.push(
        sql`SELECT j.fk_user, s.day_of_week FROM ${t('nomina_jornada')} j
            JOIN ${t('iac_schedule_segment')} s ON s.fk_profile = j.fk_iac_profile
            WHERE j.active = 1 AND j.fk_iac_profile IS NOT NULL AND j.fk_user IN (${lista(ids)})`,
      );
    }
    for (const c of consultas) {
      for (const f of await this.filas(ej, c)) {
        const id = entero(f.fk_user);
        const dias = out.get(id) ?? new Set<number>();
        dias.add(entero(f.day_of_week));
        out.set(id, dias);
      }
    }
    return out;
  }
}
