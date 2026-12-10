import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  gruposPuestoTrabajo,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
  puestosTrabajo,
  recursosPuestoTrabajo,
  usuarios,
} from '@erp/database';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';

/*
 * Puestos de trabajo (llx_workstation_workstation) con sus grupos de usuarios
 * (llx_workstation_workstation_usergroup) y recursos o máquinas (llx_workstation_workstation_resource,
 * de llx_resource). Tarifas DOUBLE de la base: CAST a DECIMAL (texto) al leer y texto decimal al
 * escribir, nunca number.
 */

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/** Puesto con los nombres de sus grupos (columna de la grilla, como el filtro de grupos del clásico). */
const GRUPOS = `(SELECT GROUP_CONCAT(g.nom ORDER BY g.nom SEPARATOR ', ')
  FROM ${PREFIJO_LEGADO}workstation_workstation_usergroup wug
  JOIN ${PREFIJO_LEGADO}usergroup g ON g.rowid = wug.fk_usergroup
  WHERE wug.fk_workstation = w.rowid)`;

/** Columnas del listado (expresiones SQL fijas: el usuario elige campo, operador y valores). */
export const CAMPOS_PUESTO_TRABAJO = {
  id: { sql: 'w.rowid', tipo: 'numero' },
  ref: { sql: 'w.ref', tipo: 'texto' },
  etiqueta: { sql: 'w.label', tipo: 'texto' },
  tipo: { sql: "COALESCE(w.type, '')", tipo: 'lista', valores: ['HUMAN', 'MACHINE', 'BOTH'] },
  operarios: { sql: 'w.nb_operators_required', tipo: 'numero' },
  tarifaOperario: { sql: 'w.thm_operator_estimated', tipo: 'numero' },
  tarifaMaquina: { sql: 'w.thm_machine_estimated', tipo: 'numero' },
  grupos: { sql: GRUPOS, tipo: 'texto' },
  estado: { sql: 'w.status', tipo: 'lista', valores: ['0', '1'] },
  creado: { sql: 'w.date_creation', tipo: 'fecha' },
  modificado: { sql: 'w.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoPuestoTrabajo = keyof typeof CAMPOS_PUESTO_TRABAJO;

/** Tipo de puesto (llx_workstation_workstation.type). */
export type TipoPuesto = 'HUMAN' | 'MACHINE' | 'BOTH';

export interface PuestoTrabajoFila {
  id: number;
  ref: string;
  etiqueta: string | null;
  /** 'HUMAN', 'MACHINE', 'BOTH' (o lo que haya en la base). */
  tipo: string | null;
  operarios: number | null;
  /** Texto decimal (tarifa por hora estimada); null si no tiene. */
  tarifaOperario: string | null;
  tarifaMaquina: string | null;
  /** Nombres de los grupos de usuarios, separados por coma. */
  grupos: string | null;
  /** 1 activo, 0 inactivo. */
  estado: number;
  /** 'Y-m-d H:i:s', hora local. */
  creado: string | null;
  modificado: string | null;
}

/** Puesto leído para la ficha (sin grupos ni recursos). */
export interface PuestoLeido extends Omit<PuestoTrabajoFila, 'grupos'> {
  creadoPor: string | null;
  modificadoPor: string | null;
}

/** Datos para guardar un puesto (ya validados). Tarifas: texto decimal o null. */
export interface DatosPuesto {
  ref: string;
  etiqueta: string;
  tipo: TipoPuesto;
  operarios: number | null;
  tarifaOperario: string | null;
  tarifaMaquina: string | null;
}

/** Cuántos registros usan el puesto (las tablas hijas de Workstation::$childtables). */
export interface UsosPuesto {
  productos: number;
  lineasLista: number;
  lineasOrden: number;
}

type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const entero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const decimal = (col: unknown) => sql<string | null>`CAST(${col} AS DECIMAL(24,8))`;
const fecha = (col: unknown) => sql<string | null>`DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s')`;
/** Texto decimal a DOUBLE sin pasar por number. */
const doble = (v: string | null) => (v === null ? null : sql`${v}`);

@Injectable()
export class PuestosTrabajoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: ReturnType<typeof sql>): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoPuestoTrabajo>,
    entity: number,
  ): Promise<{ filas: PuestoTrabajoFila[]; total: number }> {
    const where = sql`w.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_PUESTO_TRABAJO, c.filtros)}`;
    const orden = ordenGrilla(
      CAMPOS_PUESTO_TRABAJO,
      c.orden,
      sql`w.ref ASC, w.rowid ASC`,
      'w.rowid',
    );
    const desde = t('workstation_workstation');
    const [conteo, datos] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${desde} w WHERE ${where}`),
      this.filas(
        this.db,
        sql`
        SELECT w.rowid AS id, w.ref, w.label AS etiqueta, w.type AS tipo,
               w.nb_operators_required AS operarios,
               CAST(w.thm_operator_estimated AS DECIMAL(24,8)) AS tarifaOperario,
               CAST(w.thm_machine_estimated AS DECIMAL(24,8)) AS tarifaMaquina,
               ${sql.raw(GRUPOS)} AS grupos, w.status AS estado,
               DATE_FORMAT(w.date_creation, '%Y-%m-%d %H:%i:%s') AS creado,
               DATE_FORMAT(w.tms, '%Y-%m-%d %H:%i:%s') AS modificado
        FROM ${desde} w
        WHERE ${where}
        ORDER BY ${orden}
        LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: Number(conteo[0]?.total ?? 0),
      filas: datos.map((f) => ({
        id: Number(f.id),
        ref: String(f.ref as string),
        etiqueta: texto(f.etiqueta),
        tipo: texto(f.tipo),
        operarios: entero(f.operarios),
        tarifaOperario: texto(f.tarifaOperario),
        tarifaMaquina: texto(f.tarifaMaquina),
        grupos: texto(f.grupos),
        estado: Number(f.estado ?? 0),
        creado: texto(f.creado),
        modificado: texto(f.modificado),
      })),
    };
  }

  async puesto(ej: LegacyEjecutor, id: number, entity: number): Promise<PuestoLeido | null> {
    const w = puestosTrabajo;
    const creador = alias(usuarios, 'uc');
    const modificador = alias(usuarios, 'um');
    const [f] = await ej
      .select({
        id: w.rowid,
        ref: w.ref,
        etiqueta: w.label,
        tipo: w.type,
        estado: w.status,
        operarios: w.nbOperatorsRequired,
        tarifaOperario: decimal(w.thmOperatorEstimated),
        tarifaMaquina: decimal(w.thmMachineEstimated),
        creado: fecha(w.dateCreation),
        modificado: fecha(w.tms),
        creadoPor: creador.login,
        modificadoPor: modificador.login,
      })
      .from(w)
      .leftJoin(creador, eq(creador.rowid, w.fkUserCreat))
      .leftJoin(modificador, eq(modificador.rowid, w.fkUserModif))
      .where(and(eq(w.rowid, id), sql`${w.entity} IN (0, ${entity})`))
      .limit(1);
    return f ?? null;
  }

  /** Grupos del puesto con su nombre (null si el grupo ya no existe), por nombre. */
  async grupos(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<Array<{ id: number; nombre: string | null }>> {
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT wug.fk_usergroup AS id, g.nom AS nombre
          FROM ${t('workstation_workstation_usergroup')} wug
          LEFT JOIN ${t('usergroup')} g ON g.rowid = wug.fk_usergroup
          WHERE wug.fk_workstation = ${id} AND wug.fk_usergroup > 0
          ORDER BY g.nom, wug.fk_usergroup`,
    );
    return filas.map((f) => ({ id: Number(f.id), nombre: texto(f.nombre) }));
  }

  /** Recursos (máquinas) del puesto con su ref (null si ya no existe), por ref. */
  async recursos(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<Array<{ id: number; nombre: string | null }>> {
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT wr.fk_resource AS id, r.ref AS nombre
          FROM ${t('workstation_workstation_resource')} wr
          LEFT JOIN ${t('resource')} r ON r.rowid = wr.fk_resource
          WHERE wr.fk_workstation = ${id} AND wr.fk_resource > 0
          ORDER BY r.ref, wr.fk_resource`,
    );
    return filas.map((f) => ({ id: Number(f.id), nombre: texto(f.nombre) }));
  }

  /** Recursos de la entidad que se pueden asignar (FormResource::select_resource_list). */
  async recursosDisponibles(entity: number): Promise<Array<{ id: number; nombre: string }>> {
    const filas = await this.filas(
      this.db,
      sql`SELECT rowid AS id, ref AS nombre FROM ${t('resource')}
          WHERE entity IN (0, ${entity}) ORDER BY ref, rowid`,
    );
    return filas.map((f) => ({ id: Number(f.id), nombre: texto(f.nombre) ?? `#${String(f.id)}` }));
  }

  /**
   * Siguiente ref de mod_workstation_standard::getNextValue: MAX del número después de
   * 'WKSTATION-' en TODA la tabla (el clásico no filtra por entidad), + 1, a 4 dígitos (o más
   * desde 10000). Llamar dentro del candado de puestos.
   */
  async siguienteRef(ej: LegacyEjecutor, prefijo: string): Promise<string> {
    const desde = prefijo.length + 2;
    const [f] = await this.filas(
      ej,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM ${desde}) AS SIGNED)) AS max
          FROM ${t('workstation_workstation')}
          WHERE ref LIKE ${`${prefijo}-%`}`,
    );
    const siguiente = Math.trunc(Number(f?.max ?? 0)) + 1;
    return `${prefijo}-${siguiente >= 10_000 ? String(siguiente) : String(siguiente).padStart(4, '0')}`;
  }

  /** Otro puesto de la entidad ya tiene esa ref (el clásico no lo revisa: la tabla no tiene índice único). */
  async refEnUso(
    ej: LegacyEjecutor,
    ref: string,
    entity: number,
    excepto: number | null,
  ): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT COUNT(*) AS n FROM ${t('workstation_workstation')}
          WHERE ref = ${ref} AND entity IN (0, ${entity}) AND rowid <> ${excepto ?? 0}`,
    );
    return Number(f?.n ?? 0) > 0;
  }

  /** Ids de recursos que existen en la entidad (de los pedidos). */
  async recursosExistentes(ej: LegacyEjecutor, ids: number[], entity: number): Promise<number[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT rowid AS id FROM ${t('resource')}
          WHERE rowid IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )}) AND entity IN (0, ${entity})`,
    );
    return filas.map((f) => Number(f.id));
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(
      sql`SELECT rowid FROM ${t('workstation_workstation')} WHERE rowid = ${id} FOR UPDATE`,
    );
  }

  /** Workstation::create (createCommon): entidad, fecha y usuario de creación. */
  async crear(
    ej: LegacyEjecutor,
    d: DatosPuesto & { estado: number; entity: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const [r] = await ej.insert(puestosTrabajo).values({
      entity: d.entity,
      ref: d.ref,
      label: d.etiqueta,
      type: d.tipo,
      status: d.estado,
      nbOperatorsRequired: d.operarios,
      thmOperatorEstimated: doble(d.tarifaOperario),
      thmMachineEstimated: doble(d.tarifaMaquina),
      dateCreation: d.ahora,
      fkUserCreat: d.idUsuario,
    });
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Workstation::update (updateCommon): fk_user_modif; tms lo actualiza la base. */
  async actualizar(
    ej: LegacyEjecutor,
    id: number,
    d: DatosPuesto & { idUsuario: number },
  ): Promise<void> {
    await ej
      .update(puestosTrabajo)
      .set({
        ref: d.ref,
        label: d.etiqueta,
        type: d.tipo,
        nbOperatorsRequired: d.operarios,
        thmOperatorEstimated: doble(d.tarifaOperario),
        thmMachineEstimated: doble(d.tarifaMaquina),
        fkUserModif: d.idUsuario,
      })
      .where(eq(puestosTrabajo.rowid, id));
  }

  /** setStatusCommon: solo la columna status. */
  async cambiarEstado(ej: LegacyEjecutor, id: number, estado: number): Promise<void> {
    await ej.update(puestosTrabajo).set({ status: estado }).where(eq(puestosTrabajo.rowid, id));
  }

  /** WorkstationUserGroup::deleteAllGroupsOfWorkstation + createCommon por grupo. */
  async reemplazarGrupos(ej: LegacyEjecutor, id: number, grupos: number[]): Promise<void> {
    await ej.delete(gruposPuestoTrabajo).where(eq(gruposPuestoTrabajo.fkWorkstation, id));
    if (grupos.length > 0) {
      await ej
        .insert(gruposPuestoTrabajo)
        .values(grupos.map((g) => ({ fkWorkstation: id, fkUsergroup: g })));
    }
  }

  /** WorkstationResource::deleteAllResourcesOfWorkstation + createCommon por recurso. */
  async reemplazarRecursos(ej: LegacyEjecutor, id: number, recursos: number[]): Promise<void> {
    await ej.delete(recursosPuestoTrabajo).where(eq(recursosPuestoTrabajo.fkWorkstation, id));
    if (recursos.length > 0) {
      await ej
        .insert(recursosPuestoTrabajo)
        .values(recursos.map((r) => ({ fkWorkstation: id, fkResource: r })));
    }
  }

  /** CommonObject::isObjectUsed con Workstation::$childtables. */
  async usos(ej: LegacyEjecutor, id: number): Promise<UsosPuesto> {
    const [f] = await this.filas(
      ej,
      sql`SELECT
            (SELECT COUNT(*) FROM ${t('product')} WHERE fk_default_workstation = ${id}) AS productos,
            (SELECT COUNT(*) FROM ${t('bom_bomline')} WHERE fk_default_workstation = ${id}) AS lineasLista,
            (SELECT COUNT(*) FROM ${t('mrp_production')} WHERE fk_default_workstation = ${id}) AS lineasOrden`,
    );
    return {
      productos: Number(f?.productos ?? 0),
      lineasLista: Number(f?.lineasLista ?? 0),
      lineasOrden: Number(f?.lineasOrden ?? 0),
    };
  }

  /**
   * Workstation::delete (deleteCommon): grupos y recursos (childtablesoncascade), vínculos con otros
   * objetos (deleteObjectLinked) y el puesto. La tabla de campos adicionales no existe en la base.
   */
  async eliminar(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.delete(gruposPuestoTrabajo).where(eq(gruposPuestoTrabajo.fkWorkstation, id));
    await ej.delete(recursosPuestoTrabajo).where(eq(recursosPuestoTrabajo.fkWorkstation, id));
    await ej.execute(
      sql`DELETE FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'workstation')
             OR (fk_target = ${id} AND targettype = 'workstation')`,
    );
    await ej.delete(puestosTrabajo).where(eq(puestosTrabajo.rowid, id));
  }
}
