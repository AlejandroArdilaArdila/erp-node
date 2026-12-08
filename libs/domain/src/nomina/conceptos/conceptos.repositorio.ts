import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { motivoViatico } from '../comun/deducciones-externas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/**
 * Catálogos de retención en la fuente de la nómina (custom/nomina/sql/llx_nomina_config.sql):
 * code 1 son los del sistema, code 2 los que agrega el usuario.
 */
export const CATALOGOS = {
  retenciones: 'c_retencion_debito',
  retencionesSemestrales: 'c_retencion_salarios_semestrales',
  noConstitutivos: 'c_ingresos_no_constitutivos',
  noConstitutivosSemestrales: 'c_ingresos_no_constitutivos_semestrales',
  rentasExentas: 'c_rentas_exentas',
  rentasExentasSemestrales: 'c_rentas_exentas_semestrales',
} as const;
export type Catalogo = keyof typeof CATALOGOS;

/** Fila de un catálogo tal como la entrega mysqli a PHP (todas las columnas, en texto). */
export type FilaCatalogo = Record<string, string | null>;

export interface BonoVigenteFila {
  id: number;
  label: string;
  cuenta: string | null;
  valor: string;
}

export interface DeduccionFila {
  id: number;
  global: string | null;
  idUsuario: string | null;
  label: string;
  cuenta: string | null;
  /** Valor del catálogo (columna de texto). */
  valor: string | null;
  /** Valor asignado al empleado (user_deductions), si lo hay. */
  valorAsignado: string | null;
  fechaInicio: string | null;
  fechaFin: string | null;
}

export interface BonoUsuarioFila {
  id: number;
  label: string;
  cuenta: string | null;
  idAsignacion: number;
  valor: string;
  fechaInicio: string | null;
  fechaFin: string | null;
}

export interface LibranzaFila {
  rowid: number;
  fk_user_creat: number;
  valor: string | null;
  cuotas: number;
  cuotas_pagadas: number;
  descripcion: string | null;
  fk_user: number;
  status: number;
  fk_tercero: number | null;
}

/** Asignación de un bono o una deducción a un empleado con su vigencia. */
export interface Asignacion {
  idConcepto: number;
  idUsuario: number;
  valor: string;
  fechaInicio: string | null;
  fechaFin: string | null;
  ahora: string;
}

const fecha = (v: unknown): string | null => {
  const s = texto(v);
  return s === null ? null : s.slice(0, 10);
};

/**
 * Cuotas de una libranza ya pagadas: las cargadas a mano más las descontadas en nóminas pagadas
 * de liquidaciones pagadas (empleados::sqlCuotasPagadasLibranza).
 */
const CUOTAS_PAGADAS = sql`(l.cuotas_pagadas + (SELECT COUNT(*) FROM ${t('libranzas_pagos')} lp
    JOIN ${t('nomina_liquidador')} nl ON nl.rowid = lp.fk_nomina AND nl.status = 2
    JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales AND lt.status = 2
    WHERE lp.fk_libranza = l.rowid))`;

/**
 * Conceptos recurrentes de la nómina: bonos (llx_c_bonos_recurrentes + llx_user_bonus),
 * deducciones (llx_c_deducciones_recurrentes + llx_user_deductions), libranzas y los catálogos
 * de retención (api_nomina.class.php y Liquidador::getSumBonuses/getListBonuses/getRetListAdditional).
 */
@Injectable()
export class ConceptosRepositorio {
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
    return Number((r as unknown as { insertId: number }).insertId);
  }

  private async afectadas(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** Cuáles de estas tablas existen (otras instalaciones pueden no tener el módulo). */
  tablasExistentes(ej: LegacyEjecutor, nombres: string[]): Promise<Set<string>> {
    return this.base.tablasExistentes(nombres, ej);
  }

  // ── Catálogos de retención ─────────────────────────────────────────────────

  async catalogo(ej: LegacyEjecutor, catalogo: Catalogo, codigo: 1 | 2): Promise<FilaCatalogo[]> {
    const r = await this.filas(
      ej,
      sql`SELECT * FROM ${t(CATALOGOS[catalogo])} WHERE code = ${codigo} ORDER BY rowid`,
    );
    return r.map((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, texto(v)])));
  }

  async agregarAlCatalogo(tx: LegacyEjecutor, catalogo: Catalogo, label: string): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t(CATALOGOS[catalogo])} (label, code, active) VALUES (${label}, 2, 1)`,
    );
  }

  // ── Comunes ────────────────────────────────────────────────────────────────

  async existeUsuario(ej: LegacyEjecutor, id: number, entidad: number): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} AND entity IN (0, ${entidad})`,
    );
    return r.length > 0;
  }

  /** Nombre de cada código de cuenta contable (vacío si el módulo contable no está). */
  async nombresCuentas(ej: LegacyEjecutor, codigos: string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(codigos.filter((c) => c !== ''))];
    if (!unicos.length) return new Map();
    if (!(await this.tablasExistentes(ej, ['cuentas_contables'])).has('cuentas_contables')) {
      return new Map();
    }
    const r = await this.filas(
      ej,
      sql`SELECT codigo, nombre FROM ${t('cuentas_contables')}
          WHERE codigo IN (${sql.join(
            unicos.map((c) => sql`${c}`),
            sql`, `,
          )})`,
    );
    return new Map(r.map((o) => [texto(o.codigo) ?? '', texto(o.nombre) ?? '']));
  }

  /** ¿Existe la cuenta contable? true si no está el módulo contable (no hay contra qué validar). */
  async existeCuenta(ej: LegacyEjecutor, codigo: string): Promise<boolean> {
    if (!(await this.tablasExistentes(ej, ['cuentas_contables'])).has('cuentas_contables')) {
      return true;
    }
    const r = await this.filas(
      ej,
      sql`SELECT codigo FROM ${t('cuentas_contables')} WHERE codigo = ${codigo} LIMIT 1`,
    );
    return r.length > 0;
  }

  // ── Bonos recurrentes ──────────────────────────────────────────────────────

  /** Bonos activos del empleado cuya vigencia se solapa con [inicio, fin] (getListBonuses). */
  async bonosVigentes(
    ej: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<BonoVigenteFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT br.rowid, br.label, br.cuenta_contable, CAST(ub.value AS CHAR) AS value
          FROM ${t('user_bonus')} ub
          INNER JOIN ${t('c_bonos_recurrentes')} br ON ub.fk_object = br.rowid
          WHERE ub.fk_user = ${idUsuario} AND br.active = 1
            AND (ub.fecha_inicio IS NULL OR ub.fecha_inicio <= ${fin})
            AND (ub.fecha_fin IS NULL OR ub.fecha_fin >= ${inicio})
          ORDER BY ub.rowid`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      label: texto(o.label) ?? '',
      cuenta: texto(o.cuenta_contable),
      valor: texto(o.value) ?? '0',
    }));
  }

  /** Bonos activos asignados al empleado, con o sin vigencia (getBonuses). */
  async bonosUsuario(ej: LegacyEjecutor, idUsuario: number): Promise<BonoUsuarioFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT c.rowid, c.label, c.cuenta_contable, ub.rowid AS idbonus,
                 CAST(ub.value AS CHAR) AS value, ub.fecha_inicio, ub.fecha_fin
          FROM ${t('c_bonos_recurrentes')} c
          INNER JOIN ${t('user_bonus')} ub ON ub.fk_object = c.rowid AND ub.fk_user = ${idUsuario}
          WHERE c.active = 1
          ORDER BY ub.rowid`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      label: texto(o.label) ?? '',
      cuenta: texto(o.cuenta_contable),
      idAsignacion: entero(o.idbonus),
      valor: texto(o.value) ?? '0',
      fechaInicio: fecha(o.fecha_inicio),
      fechaFin: fecha(o.fecha_fin),
    }));
  }

  async crearBono(
    tx: LegacyEjecutor,
    b: { label: string; activo: boolean; cuenta: string | null },
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('c_bonos_recurrentes')} (label, active, cuenta_contable)
          VALUES (${b.label}, ${b.activo ? 1 : 0}, ${b.cuenta})`,
    );
  }

  async asignarBono(tx: LegacyEjecutor, a: Asignacion): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('user_bonus')} (tms, value, fk_object, fk_user, fecha_inicio, fecha_fin)
          VALUES (${a.ahora}, ${a.valor}, ${a.idConcepto}, ${a.idUsuario}, ${a.fechaInicio},
                  ${a.fechaFin})`,
    );
  }

  /** El bono del catálogo, bloqueado; null si no existe. */
  async bono(tx: LegacyEjecutor, id: number): Promise<{ activo: boolean } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT active FROM ${t('c_bonos_recurrentes')} WHERE rowid = ${id} FOR UPDATE`,
    );
    return f ? { activo: entero(f.active) === 1 } : null;
  }

  async desactivarBono(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`UPDATE ${t('c_bonos_recurrentes')} SET active = 0 WHERE rowid = ${id}`);
  }

  async cuentaBono(tx: LegacyEjecutor, id: number, cuenta: string | null): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('c_bonos_recurrentes')} SET cuenta_contable = ${cuenta} WHERE rowid = ${id}`,
    );
  }

  /** Quita el bono a todos los empleados. */
  async quitarBonoATodos(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('user_bonus')} WHERE fk_object = ${id}`);
  }

  /** Asignaciones del bono al empleado, bloqueadas. */
  async asignacionesBono(tx: LegacyEjecutor, idBono: number, idUsuario: number): Promise<number[]> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user_bonus')}
          WHERE fk_object = ${idBono} AND fk_user = ${idUsuario} ORDER BY rowid FOR UPDATE`,
    );
    return r.map((o) => entero(o.rowid));
  }

  /** Cambia el valor de todas las asignaciones del bono al empleado (updateBonusAdditional). */
  async valorBonoUsuario(
    tx: LegacyEjecutor,
    idBono: number,
    idUsuario: number,
    valor: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('user_bonus')} SET value = ${valor}
          WHERE fk_object = ${idBono} AND fk_user = ${idUsuario}`,
    );
  }

  /** Cambia el valor (y tms) de una asignación de bono (setBonuses). */
  async valorAsignacionBono(
    tx: LegacyEjecutor,
    idAsignacion: number,
    valor: string,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('user_bonus')} SET tms = ${ahora}, value = ${valor}
          WHERE rowid = ${idAsignacion}`,
    );
  }

  // ── Deducciones recurrentes ────────────────────────────────────────────────

  /** Deducciones asignadas al empleado y vigentes en [inicio, fin] (paso 1 de getRetListAdditional). */
  async deduccionesAsignadas(
    ej: LegacyEjecutor,
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<DeduccionFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT c.rowid, c.global, c.fk_user, c.label, c.value, c.cuenta_contable,
                 CAST(ud.value AS CHAR) AS ud_value, ud.fecha_inicio, ud.fecha_fin
          FROM ${t('c_deducciones_recurrentes')} c
          INNER JOIN ${t('user_deductions')} ud ON ud.fk_object = c.rowid AND ud.fk_user = ${idUsuario}
          WHERE c.active = 1
            AND (ud.fecha_inicio IS NULL OR ud.fecha_inicio <= ${fin})
            AND (ud.fecha_fin IS NULL OR ud.fecha_fin >= ${inicio})
          ORDER BY ud.rowid`,
    );
    return r.map(aDeduccion);
  }

  /**
   * Deducciones del catálogo que aplican sin asignación al empleado: las globales (paso 2) o las
   * antiguas con fk_user en el catálogo (paso 3).
   */
  async deduccionesSinAsignar(
    ej: LegacyEjecutor,
    idUsuario: number,
    tipo: 'globales' | 'antiguas',
  ): Promise<DeduccionFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT c.rowid, c.global, c.fk_user, c.label, c.value, c.cuenta_contable
          FROM ${t('c_deducciones_recurrentes')} c
          WHERE c.active = 1
            AND ${tipo === 'globales' ? sql`c.global = 1` : sql`c.fk_user = ${idUsuario}`}
            AND c.rowid NOT IN (
              SELECT fk_object FROM ${t('user_deductions')} WHERE fk_user = ${idUsuario})
          ORDER BY c.rowid`,
    );
    return r.map(aDeduccion);
  }

  /** Todo el catálogo de deducciones con el valor asignado al empleado (getDeductions). */
  async catalogoDeduccionesConValor(
    ej: LegacyEjecutor,
    idUsuario: number,
  ): Promise<Array<{ id: number; label: string; valor: string | null }>> {
    const r = await this.filas(
      ej,
      sql`SELECT c.rowid, c.label,
                 (SELECT CAST(ud.value AS CHAR) FROM ${t('user_deductions')} ud
                  WHERE ud.fk_object = c.rowid AND ud.fk_user = ${idUsuario}
                  ORDER BY ud.rowid LIMIT 1) AS value
          FROM ${t('c_deducciones_recurrentes')} c
          ORDER BY c.rowid`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      label: texto(o.label) ?? '',
      valor: texto(o.value),
    }));
  }

  async crearDeduccion(
    tx: LegacyEjecutor,
    d: {
      label: string;
      valor: string;
      global: boolean;
      idUsuario: number | null;
      activo: boolean;
      cuenta: string | null;
    },
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('c_deducciones_recurrentes')}
            (label, value, global, fk_user, active, cuenta_contable)
          VALUES (${d.label}, ${d.valor}, ${d.global ? 1 : 0}, ${d.idUsuario},
                  ${d.activo ? 1 : 0}, ${d.cuenta})`,
    );
  }

  async asignarDeduccion(tx: LegacyEjecutor, a: Asignacion): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('user_deductions')} (tms, value, fk_object, fk_user, fecha_inicio, fecha_fin)
          VALUES (${a.ahora}, ${a.valor}, ${a.idConcepto}, ${a.idUsuario}, ${a.fechaInicio},
                  ${a.fechaFin})`,
    );
  }

  /** La deducción del catálogo, bloqueada; null si no existe. */
  async deduccion(tx: LegacyEjecutor, id: number): Promise<{ activa: boolean } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT active FROM ${t('c_deducciones_recurrentes')} WHERE rowid = ${id} FOR UPDATE`,
    );
    return f ? { activa: entero(f.active) === 1 } : null;
  }

  async desactivarDeduccion(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('c_deducciones_recurrentes')} SET active = 0 WHERE rowid = ${id}`,
    );
  }

  async cuentaDeduccion(tx: LegacyEjecutor, id: number, cuenta: string | null): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('c_deducciones_recurrentes')} SET cuenta_contable = ${cuenta}
          WHERE rowid = ${id}`,
    );
  }

  async quitarDeduccionAUsuario(tx: LegacyEjecutor, id: number, idUsuario: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('user_deductions')} WHERE fk_object = ${id} AND fk_user = ${idUsuario}`,
    );
  }

  /** Asignaciones de la deducción al empleado, bloqueadas. */
  async asignacionesDeduccion(
    tx: LegacyEjecutor,
    idDeduccion: number,
    idUsuario: number,
  ): Promise<number[]> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user_deductions')}
          WHERE fk_object = ${idDeduccion} AND fk_user = ${idUsuario} ORDER BY rowid FOR UPDATE`,
    );
    return r.map((o) => entero(o.rowid));
  }

  async valorAsignacionDeduccion(
    tx: LegacyEjecutor,
    idAsignacion: number,
    valor: string,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('user_deductions')} SET tms = ${ahora}, value = ${valor}
          WHERE rowid = ${idAsignacion}`,
    );
  }

  /**
   * Deducciones que generó otro módulo y no se tocan desde nómina, con el motivo (el hook
   * comprobarEditabilidadDeduccion; hoy solo lo implementa gastosviaticos: el cobro del saldo de
   * un viático en cuotas).
   */
  async deduccionesProtegidas(ej: LegacyEjecutor, ids: number[]): Promise<Map<number, string>> {
    const refs = await this.base.deduccionesDeViaticos(ids, ej);
    return new Map([...refs].map(([id, ref]) => [id, motivoViatico(ref)]));
  }

  // ── Libranzas ──────────────────────────────────────────────────────────────

  /** Libranzas activas con cuotas pendientes, cuotas_pagadas con las de nóminas pagadas. */
  async libranzasPendientes(ej: LegacyEjecutor, idUsuario: number): Promise<LibranzaFila[]> {
    const r = await this.filas(
      ej,
      sql`SELECT * FROM (
            SELECT l.rowid, l.fk_user_creat, CAST(l.valor AS CHAR) AS valor, l.cuotas,
                   l.descripcion, l.fk_user, l.status, l.fk_tercero, ${CUOTAS_PAGADAS} AS pagadas_real
            FROM ${t('libranzas')} l
            WHERE l.fk_user = ${idUsuario} AND l.status = 1) x
          WHERE x.pagadas_real < x.cuotas
          ORDER BY x.rowid`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      fk_user_creat: entero(o.fk_user_creat),
      valor: texto(o.valor),
      cuotas: entero(o.cuotas),
      cuotas_pagadas: entero(o.pagadas_real),
      descripcion: texto(o.descripcion),
      fk_user: entero(o.fk_user),
      status: entero(o.status),
      fk_tercero: o.fk_tercero === null || o.fk_tercero === undefined ? null : entero(o.fk_tercero),
    }));
  }
}

function aDeduccion(o: Fila): DeduccionFila {
  return {
    id: entero(o.rowid),
    global: texto(o.global),
    idUsuario: texto(o.fk_user),
    label: texto(o.label) ?? '',
    cuenta: texto(o.cuenta_contable),
    valor: texto(o.value),
    valorAsignado: o.ud_value === undefined ? null : texto(o.ud_value),
    fechaInicio: fecha(o.fecha_inicio),
    fechaFin: fecha(o.fecha_fin),
  };
}
