import { Inject, Injectable } from '@nestjs/common';
import {
  type CamposGrilla,
  type ConsultaGrilla,
  condicionesGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Columna de llx_user que escribe el perfil (lista cerrada: nunca viene del usuario). */
export type ColumnaUsuario = 'salary' | 'is_assistant';

export interface OpcionLista {
  id: string;
  label: string;
}

export interface LibranzaPerfil {
  id: number;
  descripcion: string | null;
  nombre_tercero: string | null;
  valor: string;
  cuotas: number;
  pagadas: number;
  resta: string;
}

export interface CuentaPerfil {
  id: number;
  bank: string | null;
  number: string | null;
  default_rib: boolean;
  codigo_banco: string;
  tipo_cuenta: string;
}

export interface LiquidacionPerfil {
  rowid: number;
  ref: string | null;
  fecha: string | null;
  periodo_inicio: string | null;
  periodo_fin: string | null;
  fecha_liquidacion: string | null;
  total_devengado: string | null;
}

/** Columnas de la grilla de liquidaciones del usuario (las del grid de perfil.js). */
export const CAMPOS_LIQUIDACIONES = {
  rowid: { sql: 'n.rowid', tipo: 'numero' },
  ref: { sql: 'n.ref', tipo: 'texto' },
  fecha: { sql: 'n.fecha', tipo: 'fecha' },
  periodo_inicio: { sql: 'n.periodo_inicio', tipo: 'fecha' },
  periodo_fin: { sql: 'n.periodo_fin', tipo: 'fecha' },
  fecha_liquidacion: { sql: 'n.fecha_liquidacion', tipo: 'fecha' },
  total_devengado: { sql: 'n.total_devengado', tipo: 'numero' },
} as const satisfies CamposGrilla;
export type CampoLiquidacion = keyof typeof CAMPOS_LIQUIDACIONES;

/**
 * Cuotas de una libranza ya pagadas: las que se cargaron a mano más las descontadas en nóminas
 * pagadas de liquidaciones pagadas (empleados::sqlCuotasPagadasLibranza).
 */
const CUOTAS_PAGADAS = sql`(l.cuotas_pagadas + (SELECT COUNT(*) FROM ${t('libranzas_pagos')} lp
    JOIN ${t('nomina_liquidador')} nl ON nl.rowid = lp.fk_nomina AND nl.status = 2
    JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales AND lt.status = 2
    WHERE lp.fk_libranza = l.rowid))`;

/**
 * Perfil de nómina del usuario (custom/nomina/class/api_perfil.class.php): datos de nómina en
 * llx_user y llx_user_extrafields, libranzas, listas de la pantalla, historial de operaciones
 * y el log de consultas (llx_user_historial).
 */
@Injectable()
export class PerfilNominaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: ReturnType<typeof sql>): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async afectadas(ej: LegacyEjecutor, consulta: ReturnType<typeof sql>): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** El usuario de la entidad (o de todas, entity 0); null si no existe. */
  async usuario(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<{ id: number; login: string; salario: string | null } | null> {
    const [u] = await this.filas(
      ej,
      sql`SELECT rowid, login, CAST(salary AS CHAR) AS salary FROM ${t('user')}
          WHERE rowid = ${id} AND entity IN (0, ${entidad})`,
    );
    return u
      ? { id: entero(u.rowid), login: texto(u.login) ?? '', salario: texto(u.salary) }
      : null;
  }

  /** Bloquea la fila del usuario: serializa los cambios de su perfil (y sus fotos de auditoría). */
  async bloquearUsuario(tx: LegacyEjecutor, id: number, entidad: number): Promise<boolean> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} AND entity IN (0, ${entidad})
          FOR UPDATE`,
    );
    return r.length > 0;
  }

  /**
   * Campos adicionales del usuario registrados en llx_extrafields (nombre y tipo), en el orden de
   * fetch_name_optionals_label (ORDER BY pos, sin desempate).
   */
  async camposAdicionales(
    ej: LegacyEjecutor,
    entidad: number,
  ): Promise<Array<{ nombre: string; tipo: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT name, type FROM ${t('extrafields')}
          WHERE elementtype = 'user' AND entity IN (0, ${entidad}) ORDER BY pos`,
    );
    return r.map((f) => ({ nombre: texto(f.name) ?? '', tipo: texto(f.type) ?? '' }));
  }

  /** Fila de llx_user_extrafields (columna → valor), o null si el usuario no la tiene. */
  async extras(ej: LegacyEjecutor, id: number): Promise<Record<string, string | null> | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT * FROM ${t('user_extrafields')} WHERE fk_object = ${id}`,
    );
    if (!f) return null;
    const r: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(f)) r[k] = texto(v);
    return r;
  }

  /** Cuentas del usuario para elegir la predeterminada (predeterminadas primero). */
  async cuentas(ej: LegacyEjecutor, id: number): Promise<CuentaPerfil[]> {
    const r = await this.filas(
      ej,
      sql`SELECT ur.rowid, ur.bank, ur.number, ur.default_rib,
                 COALESCE(bach.codigo, uref.codigo_banco_pago, '') AS codigo_banco,
                 COALESCE(uref.tipo_cuenta, 'S') AS tipo_cuenta_ef
          FROM ${t('user_rib')} ur
          LEFT JOIN ${t('user_rib_extrafields')} uref ON uref.fk_object = ur.rowid
          LEFT JOIN ${t('c_bancos_ach')} bach ON bach.rowid = uref.fk_banco_pago
          WHERE ur.fk_user = ${id}
          ORDER BY ur.default_rib DESC, ur.rowid ASC`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      bank: texto(o.bank),
      number: texto(o.number),
      default_rib: entero(o.default_rib) !== 0,
      codigo_banco: texto(o.codigo_banco) ?? '',
      tipo_cuenta: texto(o.tipo_cuenta_ef) ?? 'S',
    }));
  }

  /** Libranzas activas del usuario con sus cuotas pagadas y el saldo. */
  async libranzas(ej: LegacyEjecutor, id: number): Promise<LibranzaPerfil[]> {
    const r = await this.filas(
      ej,
      sql`SELECT l.rowid, l.descripcion, l.valor, l.cuotas, ${CUOTAS_PAGADAS} AS pagadas,
                 (GREATEST(l.cuotas - ${CUOTAS_PAGADAS}, 0) * l.valor) AS resta,
                 s.nom AS nombre_tercero
          FROM ${t('libranzas')} l
          LEFT JOIN ${t('societe')} s ON l.fk_tercero = s.rowid
          WHERE l.fk_user = ${id} AND l.status = 1
          ORDER BY l.rowid`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      descripcion: texto(o.descripcion),
      nombre_tercero: texto(o.nombre_tercero),
      valor: texto(o.valor) ?? '0',
      cuotas: entero(o.cuotas),
      pagadas: entero(o.pagadas),
      resta: texto(o.resta) ?? '0',
    }));
  }

  /** Contactos::getUserConf: opciones de un código de seguridad social (id → descripción). */
  async seguridadSocial(ej: LegacyEjecutor, codigo: string): Promise<OpcionLista[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, descripcion FROM ${t('c_nomina_configuracion_seguridad_social')}
          WHERE code = ${codigo} ORDER BY rowid`,
    );
    return r.map((o) => ({ id: texto(o.rowid) ?? '', label: texto(o.descripcion) ?? '' }));
  }

  /** Contactos::getUserConfContract: conceptos de contratos activos. */
  async conceptosContratos(
    ej: LegacyEjecutor,
  ): Promise<Array<{ id: string; label: string; value: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, label, value FROM ${t('c_conceptos_contratos')} WHERE active = 1
          ORDER BY rowid`,
    );
    return r.map((o) => ({
      id: texto(o.rowid) ?? '',
      label: texto(o.label) ?? '',
      value: texto(o.value) ?? '',
    }));
  }

  /** Tarifas de ICA activas (llx_c_ica). */
  async ica(
    ej: LegacyEjecutor,
  ): Promise<Array<{ id: string; label: string; concept: string; value: string; city: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, label, concept, value, city FROM ${t('c_ica')} WHERE active = 1
          ORDER BY rowid`,
    );
    return r.map((o) => ({
      id: texto(o.rowid) ?? '',
      label: texto(o.label) ?? '',
      concept: texto(o.concept) ?? '',
      value: texto(o.value) ?? '',
      city: texto(o.city) ?? 'Sin Ciudad',
    }));
  }

  async roles(ej: LegacyEjecutor): Promise<OpcionLista[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, descripcion FROM ${t('c_nomina_roles')} WHERE active = 1 ORDER BY rowid`,
    );
    return r.map((o) => ({ id: texto(o.rowid) ?? '', label: texto(o.descripcion) ?? '' }));
  }

  async centrosCostos(ej: LegacyEjecutor): Promise<OpcionLista[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, titulo FROM ${t('integros_centros_costos')} ORDER BY rowid`,
    );
    return r.map((o) => ({ id: texto(o.rowid) ?? '', label: texto(o.titulo) ?? '' }));
  }

  /** Nombre del tercero relacionado (solo para mostrarlo). */
  async tercero(ej: LegacyEjecutor, id: number): Promise<{ id: number; label: string } | null> {
    const [o] = await this.filas(
      ej,
      sql`SELECT rowid, nom FROM ${t('societe')} WHERE rowid = ${id}`,
    );
    return o ? { id: entero(o.rowid), label: texto(o.nom) ?? '' } : null;
  }

  // ── Escrituras ──────────────────────────────────────────────────────────────────────────

  async valorUsuario(tx: LegacyEjecutor, id: number, columna: ColumnaUsuario): Promise<string> {
    const [o] = await this.filas(
      tx,
      sql`SELECT CAST(${sql.raw(columna)} AS CHAR) AS v FROM ${t('user')} WHERE rowid = ${id}`,
    );
    return texto(o?.v) ?? '';
  }

  async actualizarUsuario(
    tx: LegacyEjecutor,
    id: number,
    columna: ColumnaUsuario,
    valor: string | null,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('user')} SET ${sql.raw(columna)} = ${valor} WHERE rowid = ${id}`,
    );
  }

  /** Valor actual de una columna de llx_user_extrafields ('' si no hay). */
  async valorExtra(tx: LegacyEjecutor, id: number, columna: string): Promise<string> {
    const [o] = await this.filas(
      tx,
      sql`SELECT CAST(${sql.raw(columna)} AS CHAR) AS v FROM ${t('user_extrafields')}
          WHERE fk_object = ${id}`,
    );
    return texto(o?.v) ?? '';
  }

  /**
   * Guarda una columna de llx_user_extrafields; si el usuario aún no tiene la fila, la crea (como
   * api_perfil). `columna` sale de la lista cerrada del servicio, nunca de la petición.
   */
  async guardarExtra(
    tx: LegacyEjecutor,
    id: number,
    columna: string,
    valor: string | null,
  ): Promise<void> {
    const col = sql.raw(columna);
    const [existe] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user_extrafields')} WHERE fk_object = ${id} FOR UPDATE`,
    );
    if (existe) {
      await tx.execute(
        sql`UPDATE ${t('user_extrafields')} SET ${col} = ${valor} WHERE fk_object = ${id}`,
      );
    } else {
      await tx.execute(
        sql`INSERT INTO ${t('user_extrafields')} (fk_object, ${col}) VALUES (${id}, ${valor})`,
      );
    }
  }

  /** llx_nomina_operaciones: cambio de salario o de seguridad social. */
  async registrarOperacion(
    tx: LegacyEjecutor,
    o: { idUsuario: number; idAutor: number; anterior: string; nuevo: string; tipo: number },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('nomina_operaciones')} (fk_user, fk_user_creat, anterior, nuevo, tipo)
      VALUES (${o.idUsuario}, ${o.idAutor}, ${o.anterior.slice(0, 300)}, ${o.nuevo.slice(0, 300)},
        ${o.tipo})`);
  }

  async agregarLibranza(
    tx: LegacyEjecutor,
    l: {
      idUsuario: number;
      idAutor: number;
      valor: string;
      cuotas: number;
      pagadas: number;
      descripcion: string;
      idTercero: number;
    },
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('libranzas')} (fk_user_creat, valor, cuotas, cuotas_pagadas, descripcion,
        fk_user, fk_tercero, status)
      VALUES (${l.idAutor}, ${l.valor}, ${l.cuotas}, ${l.pagadas}, ${l.descripcion}, ${l.idUsuario},
        ${l.idTercero}, 1)`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Anula (status 0) una libranza del usuario; 0 si no es suya o no existe. */
  async anularLibranza(tx: LegacyEjecutor, idLibranza: number, idUsuario: number) {
    return this.afectadas(
      tx,
      sql`UPDATE ${t('libranzas')} SET status = 0 WHERE rowid = ${idLibranza}
          AND fk_user = ${idUsuario}`,
    );
  }

  async existeLibranza(tx: LegacyEjecutor, idLibranza: number, idUsuario: number) {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('libranzas')} WHERE rowid = ${idLibranza} AND fk_user = ${idUsuario}`,
    );
    return r.length > 0;
  }

  /** Liquidaciones de nómina del usuario para la grilla (filtradas, ordenadas y paginadas). */
  async liquidaciones(
    id: number,
    c: ConsultaGrilla<CampoLiquidacion>,
  ): Promise<{ filas: LiquidacionPerfil[]; total: number }> {
    const where = sql`n.fk_user = ${id} AND ${condicionesGrilla(CAMPOS_LIQUIDACIONES, c.filtros)}`;
    const orden = ordenGrilla(CAMPOS_LIQUIDACIONES, c.orden, sql`n.rowid ASC`, 'n.rowid ASC');
    const [conteo, datos] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT COUNT(*) AS total FROM ${t('nomina_liquidador')} n WHERE ${where}`,
      ),
      this.filas(
        this.db,
        sql`SELECT n.rowid, n.ref, n.fecha, n.periodo_inicio, n.periodo_fin, n.fecha_liquidacion,
                   n.total_devengado
            FROM ${t('nomina_liquidador')} n WHERE ${where}
            ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return {
      total: entero(conteo[0]?.total),
      filas: datos.map((o) => ({
        rowid: entero(o.rowid),
        ref: texto(o.ref),
        fecha: texto(o.fecha),
        periodo_inicio: texto(o.periodo_inicio),
        periodo_fin: texto(o.periodo_fin),
        fecha_liquidacion: texto(o.fecha_liquidacion),
        total_devengado: texto(o.total_devengado),
      })),
    };
  }

  /** Liquidador::addUserAction: una línea en el log de nómina (llx_user_historial). */
  async registrarHistorial(
    ej: LegacyEjecutor,
    h: { idAutor: number; idUsuario: number; descripcion: string; ahora: string },
  ): Promise<void> {
    await ej.execute(sql`
      INSERT INTO ${t('user_historial')} (tms, fk_user_creat, descripcion, fk_user, fecha,
        fecha_inicio, fecha_fin, datos_adicionales)
      VALUES (${h.ahora}, ${h.idAutor}, ${h.descripcion.slice(0, 200)}, ${h.idUsuario}, ${h.ahora},
        NULL, NULL, NULL)`);
  }
}
