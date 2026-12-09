import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { diaSql } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import {
  ESTADO_EXCLUIDO,
  type NovedadDesprendible,
  type PlantillaCorreo,
  TIPO_PLANTILLA,
} from './desprendible.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

/** Tablas de novedades y deducciones que dependen de módulos o versiones del módulo. */
const TABLAS_OPCIONALES = [
  'incapacidades',
  'licencias',
  'c_licencias',
  'inasistencias',
  'libranzas_pagos',
  'deducciones_nomina',
  'c_email_senderprofile',
  'c_email_templates',
] as const;

/** Fila de empleado de la nómina (llx_nomina_liquidador.*) con su usuario. */
export interface FilaDesprendibleBd {
  fila: Fila;
  nombres: string;
  apellidos: string;
  cedula: string;
  salarioActual: unknown;
}

/** Cabecera de la nómina (llx_liquidaciones_totales). */
export interface NominaDesprendible {
  id: number;
  ref: string;
  estado: number;
  inicio: string | null;
  fin: string | null;
  pago: string | null;
}

/** Empleado de la nómina con lo que necesitan el ZIP y el correo. */
export interface EmpleadoNominaBd {
  rowid: number;
  fk_user: number;
  nombres: string;
  apellidos: string;
  cedula: string;
  email: string | null;
  personalEmail: string | null;
}

/**
 * Lecturas del desprendible de pago (getPdfPayroll, exportDesprendibles y NominaCorreo). Solo lee:
 * lo único que se escribe (el historial del envío por correo) lo hace la liquidación.
 */
@Injectable()
export class DesprendiblesRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private tablas() {
    return this.base.tablasExistentes(TABLAS_OPCIONALES);
  }

  /** La fila del empleado en la nómina, con nombre, cédula y salario actual del usuario. */
  async fila(id: number): Promise<FilaDesprendibleBd | null> {
    const [f] = await this.filas(
      sql`SELECT nl.*, ${diaSql(sql`nl.periodo_inicio`)} AS d_inicio,
                 ${diaSql(sql`nl.periodo_fin`)} AS d_fin,
                 u.firstname AS u_nombres, u.lastname AS u_apellidos, u.salary AS u_salario,
                 ue.cedula AS ue_cedula
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE nl.rowid = ${id}`,
    );
    if (!f) return null;
    return {
      fila: { ...f, periodo_inicio: f.d_inicio, periodo_fin: f.d_fin },
      nombres: texto(f.u_nombres) ?? '',
      apellidos: texto(f.u_apellidos) ?? '',
      cedula: texto(f.ue_cedula) ?? '',
      salarioActual: f.u_salario,
    };
  }

  async nomina(id: number): Promise<NominaDesprendible | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, ref, status, ${diaSql(sql`fechainicio`)} AS ini,
                 ${diaSql(sql`fechafin`)} AS fin, ${diaSql(sql`fechaconsignacion`)} AS pago
          FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      ref: texto(f.ref) ?? '',
      estado: entero(f.status),
      inicio: texto(f.ini),
      fin: texto(f.fin),
      pago: texto(f.pago),
    };
  }

  /** Empleados liquidados de la nómina (sin los excluidos), por apellido y nombre. */
  async empleados(idNomina: number, idUsuario = 0): Promise<EmpleadoNominaBd[]> {
    const filtro = idUsuario > 0 ? sql`AND nl.fk_user = ${idUsuario}` : sql``;
    const r = await this.filas(
      sql`SELECT nl.rowid, nl.fk_user, u.firstname, u.lastname, u.email, u.personal_email, ue.cedula
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE nl.fk_liquidaciones_totales = ${idNomina} AND nl.status <> ${ESTADO_EXCLUIDO}
            ${filtro}
          ORDER BY u.lastname, u.firstname, nl.rowid`,
    );
    return r.map((f) => ({
      rowid: entero(f.rowid),
      fk_user: entero(f.fk_user),
      nombres: texto(f.firstname) ?? '',
      apellidos: texto(f.lastname) ?? '',
      cedula: texto(f.cedula) ?? '',
      email: texto(f.email),
      personalEmail: texto(f.personal_email),
    }));
  }

  /**
   * Incapacidades, licencias e inasistencias del empleado que tocan el período. La fecha final de
   * las tres es el día de regreso (NominaTurnos::NOVEDADES, finExclusivo): la que regresa el primer
   * día del período no lo toca.
   */
  async novedades(idUsuario: number, inicio: string, fin: string): Promise<NovedadDesprendible[]> {
    const hay = await this.tablas();
    const [inc, lic, ina] = await Promise.all([
      hay.has('incapacidades')
        ? this.filas(
            sql`SELECT dias, origen, ${diaSql(sql`fechaInicio`)} AS ini, ${diaSql(sql`fechaFin`)} AS fin
                FROM ${t('incapacidades')}
                WHERE fk_user = ${idUsuario} AND fechaInicio <= ${fin} AND fechaFin > ${inicio}
                ORDER BY fechaInicio, rowid`,
          )
        : [],
      hay.has('licencias')
        ? this.filas(
            sql`SELECT l.dias_tomados AS dias, ${hay.has('c_licencias') ? sql`cl.label` : sql`NULL`} AS nombre,
                       ${diaSql(sql`l.fecha_ida`)} AS ini, ${diaSql(sql`l.fecha_vuelta`)} AS fin
                FROM ${t('licencias')} l
                ${hay.has('c_licencias') ? sql`LEFT JOIN ${t('c_licencias')} cl ON cl.rowid = l.fk_object` : sql``}
                WHERE l.fk_user = ${idUsuario} AND l.fecha_ida <= ${fin} AND l.fecha_vuelta > ${inicio}
                ORDER BY l.fecha_ida, l.rowid`,
          )
        : [],
      hay.has('inasistencias')
        ? this.filas(
            sql`SELECT dias, concepto AS nombre, ${diaSql(sql`fecha_inicio`)} AS ini,
                       ${diaSql(sql`fecha_fin`)} AS fin
                FROM ${t('inasistencias')}
                WHERE fk_user = ${idUsuario} AND fecha_inicio <= ${fin} AND fecha_fin > ${inicio}
                ORDER BY fecha_inicio, rowid`,
          )
        : [],
    ]);
    const out: NovedadDesprendible[] = [];
    const agregar = (f: Fila, tipo: NovedadDesprendible['tipo']) => {
      const ini = texto(f.ini);
      const regreso = texto(f.fin);
      if (!ini || !regreso) return;
      out.push({
        tipo,
        origen: tipo === 'incapacidad' ? enteroONulo(f.origen) : null,
        nombre: texto(f.nombre),
        dias: entero(f.dias),
        inicio: ini,
        regreso,
      });
    };
    for (const f of inc) agregar(f, 'incapacidad');
    for (const f of lic) agregar(f, 'licencia');
    for (const f of ina) agregar(f, 'inasistencia');
    return out;
  }

  /** Libranzas descontadas y el último registro de sanciones y anticipos de la fila. */
  async deducciones(id: number): Promise<{
    libranzas: unknown;
    nomina: { sancionPublica: unknown; sancionPrivada: unknown; anticipos: unknown } | null;
  }> {
    const hay = await this.tablas();
    const [lib, ded] = await Promise.all([
      hay.has('libranzas_pagos')
        ? this.filas(
            sql`SELECT COALESCE(SUM(value), 0) AS valor FROM ${t('libranzas_pagos')}
                WHERE fk_nomina = ${id}`,
          )
        : [],
      hay.has('deducciones_nomina')
        ? this.filas(
            sql`SELECT sancion_publica, sancion_privada, anticipos FROM ${t('deducciones_nomina')}
                WHERE fk_nomina = ${id} ORDER BY rowid DESC LIMIT 1`,
          )
        : [],
    ]);
    const d = ded[0];
    return {
      libranzas: lib[0]?.valor ?? 0,
      nomina: d
        ? {
            sancionPublica: d.sancion_publica,
            sancionPrivada: d.sancion_privada,
            anticipos: d.anticipos,
          }
        : null,
    };
  }

  /** Nombre, correo, alias y firma del usuario que envía. */
  async usuario(id: number): Promise<{
    nombre: string;
    email: string;
    alias: string;
    firma: string;
  }> {
    const conAlias = await this.base.columnaExiste('user', 'email_aliases');
    const [f] = await this.filas(
      sql`SELECT firstname, lastname, email, signature,
                 ${conAlias ? sql`email_aliases` : sql`NULL`} AS alias
          FROM ${t('user')} WHERE rowid = ${id}`,
    );
    return {
      nombre: `${texto(f?.firstname) ?? ''} ${texto(f?.lastname) ?? ''}`.trim(),
      email: texto(f?.email) ?? '',
      alias: texto(f?.alias) ?? '',
      firma: texto(f?.signature) ?? '',
    };
  }

  /** Perfiles de remitente activos, públicos o del usuario (llx_c_email_senderprofile). */
  async perfilesRemitente(
    idUsuario: number,
  ): Promise<Array<{ id: number; nombre: string; email: string }>> {
    if (!(await this.tablas()).has('c_email_senderprofile')) return [];
    const r = await this.filas(
      sql`SELECT rowid, label, email FROM ${t('c_email_senderprofile')}
          WHERE active = 1 AND (private = 0 OR private = ${idUsuario})
          ORDER BY position, rowid`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      nombre: texto(f.label) ?? '',
      email: texto(f.email) ?? '',
    }));
  }

  /** Plantillas de correo de nómina y generales, las de nómina primero (llx_c_email_templates). */
  async plantillas(idUsuario: number, entidad: number): Promise<PlantillaCorreo[]> {
    if (!(await this.tablas()).has('c_email_templates')) return [];
    const r = await this.filas(
      sql`SELECT rowid, label, topic, content, type_template FROM ${t('c_email_templates')}
          WHERE type_template IN (${TIPO_PLANTILLA}, 'all') AND active = 1
            AND entity IN (0, ${entidad}) AND (private = 0 OR fk_user = ${idUsuario})
          ORDER BY (type_template = ${TIPO_PLANTILLA}) DESC, defaultfortype DESC, position, label`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      nombre: texto(f.label) ?? '',
      asunto: texto(f.topic) ?? '',
      mensaje: texto(f.content) ?? '',
      propia: texto(f.type_template) === TIPO_PLANTILLA,
    }));
  }
}
