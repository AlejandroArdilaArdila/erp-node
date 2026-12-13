import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { listaIds, listaTextos } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { ProductoElemento } from './dotacion-entregas.reglas.js';
import type {
  DatosFichaEmpleado,
  ElementoGrupo,
  EmpleadoBase,
} from './dotacion-empleados.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const dec = (v: unknown): Decimal => Decimal.desdeValorPhp(v ?? 0);

/**
 * Tablas del módulo (sql/llx_nomina_dotacion_*.sql); las crea Dolibarr al actualizar nómina.
 * Las de entregas están en dotacion-entregas.repositorio.ts.
 */
export const TABLAS_DOTACION = [
  'nomina_dotacion_emisor',
  'nomina_dotacion_elemento',
  'nomina_dotacion_elemento_producto',
  'nomina_dotacion_grupo',
  'nomina_dotacion_grupo_elemento',
  'nomina_dotacion_grupo_cargo',
  'nomina_dotacion_empleado',
  'nomina_dotacion_medida',
  'nomina_dotacion_periodo',
  'nomina_dotacion_entrega',
  'nomina_dotacion_entrega_det',
  'nomina_dotacion_devolucion',
] as const;

export interface EmisorFila {
  rowid: number;
  label: string;
  fk_soc: number | null;
  tercero: string | null;
  nit: string | null;
  tipo: string;
  formato_carga: string;
  meses_inactividad: number | null;
  saldo_minimo: string;
  costo_reposicion: string;
  sin_efectivo: number;
}

export interface DatosEmisor {
  label: string;
  fkSoc: number;
  tipo: string;
  formato: string;
  meses: number | null;
  saldoMinimo: string;
  costoReposicion: string;
  sinEfectivo: boolean;
}

export interface ElementoFila {
  rowid: number;
  label: string;
  tipo: string;
  tipo_medida: string;
  grupos: number;
}

export interface GrupoFila {
  rowid: number;
  label: string;
  forma_entrega: string | null;
  note: string | null;
}

/** Configuración de dotación (NominaDotacion y NominaDotacionStock de custom/nomina). Solo SQL. */
@Injectable()
export class DotacionRepositorio {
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

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** ¿Ya se actualizó el módulo nómina en Dolibarr (existen todas las tablas)? */
  async instalada(): Promise<boolean> {
    return (await this.base.tablasExistentes(TABLAS_DOTACION)).size === TABLAS_DOTACION.length;
  }

  /* ───────────── Catálogos externos ───────────── */

  /** Tipos de contrato activos (diccionario CONTRATO). */
  async contratos(ej: LegacyEjecutor): Promise<Array<{ id: number; descripcion: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, descripcion FROM ${t('c_nomina_configuracion_seguridad_social')}
          WHERE code = 'CONTRATO' AND active = 1 ORDER BY descripcion`,
    );
    return r.map((o) => ({ id: entero(o.rowid), descripcion: texto(o.descripcion) ?? '' }));
  }

  /** Salario mínimo del año (o el último registrado). */
  async smmlv(ej: LegacyEjecutor, anio: number): Promise<{ valor: Decimal; anio: number | null }> {
    const [o] = await this.filas(
      ej,
      sql`SELECT CAST(smmlv AS CHAR) AS smmlv, anio FROM ${t('c_salario_minimo_legal_vigente')}
          ORDER BY (anio = ${anio}) DESC, anio DESC LIMIT 1`,
    );
    return o ? { valor: dec(o.smmlv), anio: entero(o.anio) } : { valor: Decimal.CERO, anio: null };
  }

  /** Formatos de acta (documentos con uso DOTACION activos); [] sin el módulo de documentos. */
  async actasDisponibles(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Array<{ id: number; label: string; code: string; disenado: number }>> {
    if (!(await this.base.tablaExiste('nomina_documento_tipo', ej))) return [];
    const r = await this.filas(
      ej,
      sql`SELECT rowid, label, code,
                 (plantilla_docx IS NOT NULL AND plantilla_docx <> '') AS disenado
          FROM ${t('nomina_documento_tipo')}
          WHERE entity = ${entidad} AND active = 1 AND uso = 'DOTACION' ORDER BY position, label`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      label: texto(o.label) ?? '',
      code: texto(o.code) ?? '',
      disenado: entero(o.disenado) ? 1 : 0,
    }));
  }

  /** Usuarios activos de la entidad (para elegir quiénes entregan). */
  async usuariosActivos(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Array<{ id: number; label: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, firstname, lastname, login FROM ${t('user')}
          WHERE statut = 1 AND entity IN (0, ${entidad}) ORDER BY firstname, lastname, rowid`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      label:
        `${texto(o.firstname) ?? ''} ${texto(o.lastname) ?? ''}`.trim() || (texto(o.login) ?? ''),
    }));
  }

  /**
   * Quiénes entregan si no se eligieron: usuarios activos no administradores con el permiso
   * nomina.dotacion.write (directo o por grupo).
   */
  async conPermisoEntregar(ej: LegacyEjecutor, entidad: number): Promise<number[]> {
    const r = await this.filas(
      ej,
      sql`SELECT DISTINCT u.rowid FROM ${t('user')} u
          WHERE u.statut = 1 AND u.admin = 0 AND u.entity IN (0, ${entidad}) AND EXISTS (
            SELECT 1 FROM ${t('rights_def')} rd
            WHERE rd.module = 'nomina' AND rd.perms = 'dotacion' AND rd.subperms = 'write'
              AND rd.entity = ${entidad}
              AND (EXISTS (SELECT 1 FROM ${t('user_rights')} ur
                           WHERE ur.fk_user = u.rowid AND ur.fk_id = rd.id)
                OR EXISTS (SELECT 1 FROM ${t('usergroup_user')} ug
                           INNER JOIN ${t('usergroup_rights')} gr ON gr.fk_usergroup = ug.fk_usergroup
                           WHERE ug.fk_user = u.rowid AND gr.fk_id = rd.id)))
          ORDER BY u.rowid`,
    );
    return r.map((o) => entero(o.rowid));
  }

  /** Correo y nombre de un usuario (avisos por correo). */
  async correoUsuario(ej: LegacyEjecutor, id: number): Promise<string | null> {
    const [o] = await this.filas(ej, sql`SELECT email FROM ${t('user')} WHERE rowid = ${id}`);
    const c = texto(o?.email)?.trim() ?? '';
    return c === '' ? null : c;
  }

  /** Terceros activos para elegir el emisor (por nombre o NIT), más el ya elegido. */
  async buscarTerceros(
    ej: LegacyEjecutor,
    q: string,
    incluir: number,
    entidad: number,
  ): Promise<Array<{ id: number; label: string }>> {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const r = await this.filas(
      ej,
      sql`SELECT s.rowid, s.nom, s.siren FROM ${t('societe')} s
          WHERE (s.status = 1 AND s.entity IN (0, ${entidad})
                 ${q === '' ? sql`` : sql`AND (s.nom LIKE ${patron} OR s.siren LIKE ${patron})`})
             ${incluir > 0 ? sql`OR s.rowid = ${incluir}` : sql``}
          ORDER BY s.fournisseur DESC, s.nom LIMIT 30`,
    );
    return r.map((o) => {
      const nit = texto(o.siren);
      return { id: entero(o.rowid), label: (texto(o.nom) ?? '') + (nit ? ` — ${nit}` : '') };
    });
  }

  async existeTercero(ej: LegacyEjecutor, id: number, entidad: number): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${id} AND entity IN (0, ${entidad})`,
    );
    return r.length > 0;
  }

  /** ¿El usuario es de la entidad? Con `bloquear`, deja su fila bloqueada. */
  async existeUsuario(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    bloquear = false,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} AND entity IN (0, ${entidad})
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return r.length > 0;
  }

  /** ¿Existe el registro activo de la entidad? (emisor, elemento o grupo). */
  async activoExiste(
    ej: LegacyEjecutor,
    tabla: 'nomina_dotacion_emisor' | 'nomina_dotacion_elemento' | 'nomina_dotacion_grupo',
    id: number,
    entidad: number,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t(tabla)} WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`,
    );
    return r.length > 0;
  }

  /** ¿Otro registro (distinto de `excepto`) con el mismo nombre? Bloquea en `tx`. */
  async nombreUsado(
    ej: LegacyEjecutor,
    tabla: 'nomina_dotacion_emisor' | 'nomina_dotacion_elemento' | 'nomina_dotacion_grupo',
    label: string,
    excepto: number,
    entidad: number,
    soloActivos: boolean,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t(tabla)}
          WHERE entity = ${entidad} AND label = ${label} AND rowid <> ${excepto}
          ${soloActivos ? sql`AND active = 1` : sql``}`,
    );
    return r.length > 0;
  }

  /* ───────────── Emisores ───────────── */

  async emisores(ej: LegacyEjecutor, entidad: number): Promise<EmisorFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT e.rowid, e.label, e.fk_soc, e.tipo, e.formato_carga, e.meses_inactividad,
                 CAST(e.saldo_minimo AS CHAR) AS saldo_minimo,
                 CAST(e.costo_reposicion AS CHAR) AS costo_reposicion, e.sin_efectivo,
                 s.nom AS tercero, s.siren AS nit
          FROM ${t('nomina_dotacion_emisor')} e
          LEFT JOIN ${t('societe')} s ON s.rowid = e.fk_soc
          WHERE e.entity = ${entidad} AND e.active = 1 ORDER BY e.label, e.rowid`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      label: texto(o.label) ?? '',
      fk_soc: enteroONulo(o.fk_soc) || null,
      tercero: texto(o.tercero),
      nit: texto(o.nit),
      tipo: texto(o.tipo) ?? '',
      formato_carga: texto(o.formato_carga) ?? '',
      meses_inactividad: enteroONulo(o.meses_inactividad),
      saldo_minimo: dec(o.saldo_minimo).toString(),
      costo_reposicion: dec(o.costo_reposicion).toString(),
      sin_efectivo: entero(o.sin_efectivo),
    }));
  }

  async crearEmisor(
    tx: LegacyEjecutor,
    entidad: number,
    d: DatosEmisor,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_dotacion_emisor')} (entity, label, fk_soc, tipo, formato_carga,
            meses_inactividad, saldo_minimo, costo_reposicion, sin_efectivo, active, date_creation,
            fk_user_creat)
          VALUES (${entidad}, ${d.label}, ${d.fkSoc}, ${d.tipo}, ${d.formato}, ${d.meses},
            ${d.saldoMinimo}, ${d.costoReposicion}, ${d.sinEfectivo ? 1 : 0}, 1, ${ahora}, ${idAutor})`,
    );
  }

  async actualizarEmisor(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
    d: DatosEmisor,
    idAutor: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_emisor')}
         SET label = ${d.label}, fk_soc = ${d.fkSoc}, tipo = ${d.tipo}, formato_carga = ${d.formato},
             meses_inactividad = ${d.meses}, saldo_minimo = ${d.saldoMinimo},
             costo_reposicion = ${d.costoReposicion}, sin_efectivo = ${d.sinEfectivo ? 1 : 0},
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`);
  }

  /** Borrado lógico (las fases siguientes lo referencian). */
  async desactivarEmisor(tx: LegacyEjecutor, id: number, entidad: number, idAutor: number) {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_emisor')} SET active = 0, fk_user_modif = ${idAutor}
       WHERE rowid = ${id} AND entity = ${entidad}`);
  }

  /* ───────────── Elementos ───────────── */

  async elementos(ej: LegacyEjecutor, entidad: number): Promise<ElementoFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT e.rowid, e.label, e.tipo, e.tipo_medida,
                 (SELECT COUNT(*) FROM ${t('nomina_dotacion_grupo_elemento')} ge
                  INNER JOIN ${t('nomina_dotacion_grupo')} g ON g.rowid = ge.fk_grupo AND g.active = 1
                  WHERE ge.fk_elemento = e.rowid) AS grupos
          FROM ${t('nomina_dotacion_elemento')} e
          WHERE e.entity = ${entidad} AND e.active = 1 ORDER BY e.label, e.rowid`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      label: texto(o.label) ?? '',
      tipo: texto(o.tipo) ?? '',
      tipo_medida: texto(o.tipo_medida) ?? '',
      grupos: entero(o.grupos),
    }));
  }

  async crearElemento(
    tx: LegacyEjecutor,
    entidad: number,
    d: { label: string; tipo: string; tipoMedida: string },
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_dotacion_elemento')} (entity, label, tipo, tipo_medida, active,
            date_creation, fk_user_creat)
          VALUES (${entidad}, ${d.label}, ${d.tipo}, ${d.tipoMedida}, 1, ${ahora}, ${idAutor})`,
    );
  }

  async actualizarElemento(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
    d: { label: string; tipo: string; tipoMedida: string },
    idAutor: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_elemento')}
         SET label = ${d.label}, tipo = ${d.tipo}, tipo_medida = ${d.tipoMedida},
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`);
  }

  /** Grupos activos que usan el elemento (nombres). */
  async gruposDeElemento(ej: LegacyEjecutor, id: number): Promise<string[]> {
    const r = await this.filas(
      ej,
      sql`SELECT g.label FROM ${t('nomina_dotacion_grupo_elemento')} ge
          INNER JOIN ${t('nomina_dotacion_grupo')} g ON g.rowid = ge.fk_grupo AND g.active = 1
          WHERE ge.fk_elemento = ${id} ORDER BY g.label`,
    );
    return r.map((o) => texto(o.label) ?? '');
  }

  /** Borrado lógico que libera el nombre ('… (eliminado N)'). */
  async desactivarElemento(tx: LegacyEjecutor, id: number, entidad: number, idAutor: number) {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_elemento')}
         SET active = 0, label = CONCAT(LEFT(label, 80), ' (eliminado ', rowid, ')'),
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`);
  }

  /** Productos por elemento y talla (la talla vacía = cualquiera primero). */
  async productosPorElemento(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Map<number, ProductoElemento[]>> {
    const r = await this.filas(
      ej,
      sql`SELECT ep.fk_elemento, ep.medida, ep.fk_product, p.ref, p.label
          FROM ${t('nomina_dotacion_elemento_producto')} ep
          LEFT JOIN ${t('product')} p ON p.rowid = ep.fk_product
          WHERE ep.entity = ${entidad}
          ORDER BY ep.fk_elemento, ep.medida = '' DESC, LENGTH(ep.medida), ep.medida`,
    );
    const out = new Map<number, ProductoElemento[]>();
    for (const o of r) {
      const k = entero(o.fk_elemento);
      out.set(k, [
        ...(out.get(k) ?? []),
        {
          medida: texto(o.medida) ?? '',
          fk_product: entero(o.fk_product),
          ref: texto(o.ref) ?? '',
          label: texto(o.label) ?? '',
        },
      ]);
    }
    return out;
  }

  /** Reemplaza los productos del elemento. */
  async guardarProductos(
    tx: LegacyEjecutor,
    entidad: number,
    idElemento: number,
    filas: ReadonlyArray<[string, number]>,
  ): Promise<void> {
    await tx.execute(sql`
      DELETE FROM ${t('nomina_dotacion_elemento_producto')}
       WHERE entity = ${entidad} AND fk_elemento = ${idElemento}`);
    for (const [medida, producto] of filas) {
      await tx.execute(sql`
        INSERT INTO ${t('nomina_dotacion_elemento_producto')} (entity, fk_elemento, medida, fk_product)
        VALUES (${entidad}, ${idElemento}, ${medida}, ${producto})`);
    }
  }

  /* ───────────── Grupos ───────────── */

  async grupos(ej: LegacyEjecutor, entidad: number): Promise<GrupoFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, label, forma_entrega, note FROM ${t('nomina_dotacion_grupo')}
          WHERE entity = ${entidad} AND active = 1 ORDER BY label, rowid`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      label: texto(o.label) ?? '',
      forma_entrega: texto(o.forma_entrega) || null,
      note: texto(o.note),
    }));
  }

  /** Elementos activos de los grupos, por nombre. */
  async elementosDeGrupos(
    ej: LegacyEjecutor,
    ids: readonly number[],
  ): Promise<Array<ElementoGrupo & { fk_grupo: number }>> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT ge.fk_grupo, ge.fk_elemento, ge.cantidad, el.label, el.tipo, el.tipo_medida
          FROM ${t('nomina_dotacion_grupo_elemento')} ge
          INNER JOIN ${t('nomina_dotacion_elemento')} el ON el.rowid = ge.fk_elemento AND el.active = 1
          WHERE ge.fk_grupo IN (${listaIds(ids)}) ORDER BY el.label, el.rowid`,
    );
    return r.map((o) => ({
      fk_grupo: entero(o.fk_grupo),
      fk_elemento: entero(o.fk_elemento),
      label: texto(o.label) ?? '',
      cantidad: entero(o.cantidad),
      tipo: texto(o.tipo) ?? '',
      tipo_medida: texto(o.tipo_medida) ?? '',
    }));
  }

  /** Cargo → grupo (activo), con el nombre del grupo. */
  async cargosAsignados(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Array<{ cargo: string; fk_grupo: number; grupo: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT gc.cargo, g.rowid, g.label FROM ${t('nomina_dotacion_grupo_cargo')} gc
          INNER JOIN ${t('nomina_dotacion_grupo')} g ON g.rowid = gc.fk_grupo AND g.active = 1
          WHERE gc.entity = ${entidad} ORDER BY gc.cargo`,
    );
    return r.map((o) => ({
      cargo: texto(o.cargo) ?? '',
      fk_grupo: entero(o.rowid),
      grupo: texto(o.label) ?? '',
    }));
  }

  /** Cargos que ya están en otro grupo (choques), bloqueados en `tx`. */
  async cargosEnOtroGrupo(
    tx: LegacyEjecutor,
    entidad: number,
    cargos: readonly string[],
    grupo: number,
  ): Promise<string[]> {
    if (cargos.length === 0) return [];
    const r = await this.filas(
      tx,
      sql`SELECT gc.cargo, g.label FROM ${t('nomina_dotacion_grupo_cargo')} gc
          INNER JOIN ${t('nomina_dotacion_grupo')} g ON g.rowid = gc.fk_grupo
          WHERE gc.entity = ${entidad} AND gc.cargo IN (${listaTextos(cargos)})
            AND gc.fk_grupo <> ${grupo}
          ORDER BY gc.cargo FOR UPDATE`,
    );
    return r.map((o) => `${texto(o.cargo) ?? ''} (en ${texto(o.label) ?? ''})`);
  }

  async crearGrupo(
    tx: LegacyEjecutor,
    entidad: number,
    d: { label: string; forma: string | null; note: string | null },
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_dotacion_grupo')} (entity, label, forma_entrega, note, active,
            date_creation, fk_user_creat)
          VALUES (${entidad}, ${d.label}, ${d.forma}, ${d.note}, 1, ${ahora}, ${idAutor})`,
    );
  }

  async actualizarGrupo(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
    d: { label: string; forma: string | null; note: string | null },
    idAutor: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_grupo')}
         SET label = ${d.label}, forma_entrega = ${d.forma}, note = ${d.note},
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`);
  }

  /** Reemplaza elementos y cargos del grupo. */
  async reemplazarContenidoGrupo(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
    elementos: ReadonlyArray<[number, number]>,
    cargos: readonly string[],
  ): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('nomina_dotacion_grupo_elemento')} WHERE fk_grupo = ${id}`,
    );
    for (const [el, cant] of elementos) {
      await tx.execute(sql`
        INSERT INTO ${t('nomina_dotacion_grupo_elemento')} (fk_grupo, fk_elemento, cantidad)
        VALUES (${id}, ${el}, ${cant})`);
    }
    await tx.execute(sql`
      DELETE FROM ${t('nomina_dotacion_grupo_cargo')} WHERE fk_grupo = ${id} AND entity = ${entidad}`);
    for (const c of cargos) {
      await tx.execute(sql`
        INSERT INTO ${t('nomina_dotacion_grupo_cargo')} (entity, fk_grupo, cargo)
        VALUES (${entidad}, ${id}, ${c})`);
    }
  }

  /** Grupo activo a copiar con sus elementos. */
  async grupoParaCopiar(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<{
    forma: string | null;
    note: string | null;
    elementos: Array<[number, number]>;
  } | null> {
    const [g] = await this.filas(
      ej,
      sql`SELECT forma_entrega, note FROM ${t('nomina_dotacion_grupo')}
          WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`,
    );
    if (!g) return null;
    const r = await this.filas(
      ej,
      sql`SELECT fk_elemento, cantidad FROM ${t('nomina_dotacion_grupo_elemento')}
          WHERE fk_grupo = ${id} ORDER BY rowid`,
    );
    return {
      forma: texto(g.forma_entrega) || null,
      note: texto(g.note),
      elementos: r.map((o) => [entero(o.fk_elemento), entero(o.cantidad)]),
    };
  }

  /** Borrado lógico: libera el nombre, quita sus cargos y lo quita de las excepciones. */
  async desactivarGrupo(tx: LegacyEjecutor, id: number, entidad: number, idAutor: number) {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_grupo')}
         SET active = 0, label = CONCAT(LEFT(label, 80), ' (eliminado ', rowid, ')'),
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id} AND entity = ${entidad} AND active = 1`);
    await tx.execute(sql`
      DELETE FROM ${t('nomina_dotacion_grupo_cargo')} WHERE fk_grupo = ${id} AND entity = ${entidad}`);
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_empleado')} SET fk_grupo = NULL
       WHERE fk_grupo = ${id} AND entity = ${entidad}`);
  }

  /* ───────────── Empleados ───────────── */

  /**
   * Empleados con su excepción de dotación (todos los de la entidad activos con salario, o uno).
   */
  async empleados(
    ej: LegacyEjecutor,
    entidad: number,
    idUsuario: number | null,
  ): Promise<EmpleadoBase[]> {
    const r = await this.filas(
      ej,
      sql`SELECT u.rowid, u.firstname, u.lastname, u.job, CAST(u.salary AS CHAR) AS salary, u.statut,
                 DATE_FORMAT(COALESCE(ue.fechaingreso, u.dateemployment), '%Y-%m-%d') AS fechaingreso,
                 ue.tipo_contrato, ue.cedula, de.forma_entrega AS emp_forma, de.aplica AS emp_aplica,
                 de.motivo AS emp_motivo, gm.rowid AS grupo_manual_activo
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('nomina_dotacion_empleado')} de ON de.fk_user = u.rowid AND de.entity = ${entidad}
          LEFT JOIN ${t('nomina_dotacion_grupo')} gm ON gm.rowid = de.fk_grupo AND gm.active = 1
          WHERE u.entity IN (0, ${entidad})
            ${idUsuario ? sql`AND u.rowid = ${idUsuario}` : sql`AND u.statut = 1 AND u.salary > 0`}
          ORDER BY u.rowid`,
    );
    return r.map((o) => ({
      fk_user: entero(o.rowid),
      nombre: `${texto(o.firstname) ?? ''} ${texto(o.lastname) ?? ''}`.trim(),
      cedula: texto(o.cedula),
      job: texto(o.job),
      activo: entero(o.statut) === 1,
      salario: dec(o.salary),
      fechaIngreso: texto(o.fechaingreso),
      tipoContrato: entero(o.tipo_contrato),
      aplicaManual: texto(o.emp_aplica),
      motivo: texto(o.emp_motivo),
      grupoManual: enteroONulo(o.grupo_manual_activo) || null,
      formaManual: texto(o.emp_forma) || null,
    }));
  }

  /** Medidas guardadas (de un empleado o de todos): fk_user → tipo → talla. */
  async medidas(
    ej: LegacyEjecutor,
    entidad: number,
    idUsuario: number | null,
  ): Promise<Map<number, Map<string, string>>> {
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, tipo_medida, valor FROM ${t('nomina_dotacion_medida')}
          WHERE entity = ${entidad} ${idUsuario ? sql`AND fk_user = ${idUsuario}` : sql``}`,
    );
    const out = new Map<number, Map<string, string>>();
    for (const o of r) {
      const u = entero(o.fk_user);
      const m = out.get(u) ?? new Map<string, string>();
      m.set(texto(o.tipo_medida) ?? '', texto(o.valor) ?? '');
      out.set(u, m);
    }
    return out;
  }

  /** Guarda la excepción del empleado (una fila por empleado). */
  async guardarExcepcion(
    tx: LegacyEjecutor,
    entidad: number,
    d: DatosFichaEmpleado,
    idAutor: number,
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('nomina_dotacion_empleado')} (entity, fk_user, fk_grupo, forma_entrega, aplica,
        motivo, fk_user_modif)
      VALUES (${entidad}, ${d.fkUser}, ${d.fkGrupo}, ${d.forma}, ${d.aplica}, ${d.motivo}, ${idAutor})
      ON DUPLICATE KEY UPDATE fk_grupo = VALUES(fk_grupo), forma_entrega = VALUES(forma_entrega),
        aplica = VALUES(aplica), motivo = VALUES(motivo), fk_user_modif = VALUES(fk_user_modif)`);
  }

  /** Guarda (o borra con '') la talla del empleado para un tipo de medida. */
  async guardarMedida(
    tx: LegacyEjecutor,
    entidad: number,
    idUsuario: number,
    tipo: string,
    valor: string,
    idAutor: number,
  ): Promise<void> {
    if (valor === '') {
      await tx.execute(sql`
        DELETE FROM ${t('nomina_dotacion_medida')}
         WHERE entity = ${entidad} AND fk_user = ${idUsuario} AND tipo_medida = ${tipo}`);
      return;
    }
    await tx.execute(sql`
      INSERT INTO ${t('nomina_dotacion_medida')} (entity, fk_user, tipo_medida, valor, fk_user_modif)
      VALUES (${entidad}, ${idUsuario}, ${tipo}, ${valor}, ${idAutor})
      ON DUPLICATE KEY UPDATE valor = VALUES(valor), fk_user_modif = VALUES(fk_user_modif)`);
  }
}
