import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { phpUnserialize } from '@erp/shared';
import { sql } from 'drizzle-orm';
import type {
  CambioAuditoria,
  DatosFotoBanco,
  DatosFotoNomina,
  DefinicionExtra,
  FilaExtra,
} from './auditoria-usuario-nomina.js';
import { texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const SIMPLE = /^[A-Za-z_0-9]+$/;

async function filas(ej: LegacyEjecutor, consulta: ReturnType<typeof sql>): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

/** Valores de una fila de *_extrafields como texto (como los entrega mysqli). */
function valoresFila(f: Fila): Record<string, string | null> {
  const valores: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(f)) valores[k] = texto(v);
  return valores;
}

/**
 * Lecturas para la foto de las pestañas Perfil de Nómina y RRHH y Banco del usuario, y las filas
 * de la auditoría global de integros (llx_integros_auditoria_cambios, módulo 'usuarios') con su
 * evento de la agenda.
 */
@Injectable()
export class AuditoriaUsuarioNominaRepositorio {
  private readonly tablas = new Map<string, boolean>();

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** integrosAuditoriaHayTabla (las de algunos módulos pueden no estar instaladas). */
  async hayTabla(ej: LegacyEjecutor, tabla: string): Promise<boolean> {
    const guardada = this.tablas.get(tabla);
    if (guardada !== undefined) return guardada;
    const r = await filas(ej, sql`SHOW TABLES LIKE ${`${PREFIJO_LEGADO}${tabla}`}`);
    this.tablas.set(tabla, r.length > 0);
    return r.length > 0;
  }

  /**
   * ExtraFields::fetch_name_optionals_label tal cual (ORDER BY pos sin desempate: los campos con la
   * misma posición salen en el orden en que MySQL los devuelve, el mismo de la auditoría de integros).
   */
  async definiciones(
    ej: LegacyEjecutor,
    elemento: 'user' | 'user_rib',
    entidad: number,
  ): Promise<DefinicionExtra[]> {
    const r = await filas(
      ej,
      sql`SELECT rowid, name, label, type, size, elementtype, fieldunique, fieldrequired, param, pos,
            alwayseditable, emptyonclone, perms, langs, list, printable, showintooltip, totalizable,
            fielddefault, fieldcomputed, entity, enabled, help, aiprompt, css, cssview, csslist,
            personal_data
          FROM ${t('extrafields')} WHERE elementtype = ${elemento} ORDER BY pos`,
    );
    return r
      .filter((f) => ['0', String(entidad)].includes(texto(f.entity) ?? ''))
      .map((f) => {
        const param = texto(f.param) ?? '';
        const valor = param ? phpUnserialize(param) : false;
        const opciones: Record<string, string> = {};
        let lista: string | null = null;
        const ops = valor instanceof Map ? valor.get('options') : undefined;
        if (ops instanceof Map) {
          for (const [k, v] of ops) opciones[String(k)] = typeof v === 'string' ? v : '';
          const primera = [...ops.keys()][0];
          if (primera !== undefined) lista = String(primera);
        }
        return {
          nombre: texto(f.name) ?? '',
          etiqueta: texto(f.label) ?? '',
          tipo: texto(f.type) ?? '',
          visible: !['', '0'].includes((texto(f.list) ?? '').trim()),
          calculado: !!texto(f.fieldcomputed),
          opciones,
          lista: texto(f.type) === 'sellist' ? lista : null,
        };
      });
  }

  /** Fila de campos adicionales con el texto de sus listas sellist visibles (showOutputField). */
  async filaExtra(
    ej: LegacyEjecutor,
    tabla: 'user_extrafields' | 'user_rib_extrafields',
    id: number,
    definiciones: DefinicionExtra[],
  ): Promise<FilaExtra | null> {
    const [f] = await filas(ej, sql`SELECT * FROM ${t(tabla)} WHERE fk_object = ${id}`);
    if (!f) return null;
    const valores = valoresFila(f);
    const etiquetas: Record<string, string> = {};
    for (const d of definiciones) {
      const v = valores[d.nombre];
      if (
        d.tipo !== 'sellist' ||
        !d.visible ||
        !d.lista ||
        v === null ||
        v === undefined ||
        v === ''
      )
        continue;
      const [tablaLista = '', campoEtiqueta = '', llave = ''] = d.lista.split(':');
      const columnas = campoEtiqueta.split('|').map((c) => c.replace(/^.*\./, ''));
      const clave = llave || 'rowid';
      // Solo nombres simples (vienen de la configuración de Dolibarr).
      if (!SIMPLE.test(tablaLista) || !SIMPLE.test(clave) || !columnas.every((c) => SIMPLE.test(c)))
        continue;
      const donde =
        clave === 'rowid'
          ? sql`rowid = ${Math.trunc(Number.parseInt(v, 10)) || 0}`
          : sql`${sql.raw(clave)} = ${v}`;
      const [o] = await filas(
        ej,
        sql`SELECT ${sql.raw(columnas.join(', '))} FROM ${t(tablaLista)} WHERE ${donde} LIMIT 1`,
      );
      if (!o) {
        etiquetas[d.nombre] = '';
        continue;
      }
      etiquetas[d.nombre] =
        columnas.length > 1
          ? columnas
              .map((c) => texto(o[c]))
              .filter((x): x is string => !!x && x !== '0')
              .map((x) => `${x} `)
              .join('')
          : (texto(o[columnas[0] ?? '']) ?? '');
    }
    return { valores, etiquetas };
  }

  /** Datos de la foto 'nomina' (null si el usuario no existe). */
  async datosNomina(
    ej: LegacyEjecutor,
    id: number,
    definiciones: DefinicionExtra[],
  ): Promise<DatosFotoNomina | null> {
    const [u] = await filas(
      ej,
      sql`SELECT CAST(salary AS CHAR) AS salary, dateemployment, dateemploymentend, estado_nomina
          FROM ${t('user')} WHERE rowid = ${id}`,
    );
    if (!u) return null;
    const libranzas = (await this.hayTabla(ej, 'libranzas'))
      ? (
          await filas(
            ej,
            sql`SELECT l.rowid, l.valor, l.cuotas, l.cuotas_pagadas, l.descripcion, l.status, s.nom
                FROM ${t('libranzas')} l LEFT JOIN ${t('societe')} s ON s.rowid = l.fk_tercero
                WHERE l.fk_user = ${id} ORDER BY l.rowid`,
          )
        ).map((o) => ({
          id: Number(o.rowid),
          valor: texto(o.valor),
          cuotas: texto(o.cuotas),
          cuotasPagadas: texto(o.cuotas_pagadas),
          descripcion: texto(o.descripcion),
          status: texto(o.status),
          tercero: texto(o.nom),
        }))
      : null;
    const liquidaciones = (await this.hayTabla(ej, 'nomina_liquidador'))
      ? (
          await filas(
            ej,
            sql`SELECT rowid, ref, periodo_inicio, periodo_fin, total_neto
                FROM ${t('nomina_liquidador')} WHERE fk_user = ${id} ORDER BY rowid`,
          )
        ).map((o) => ({
          id: Number(o.rowid),
          ref: texto(o.ref),
          periodoInicio: texto(o.periodo_inicio),
          periodoFin: texto(o.periodo_fin),
          totalNeto: texto(o.total_neto),
        }))
      : null;
    const jornada = (await this.hayTabla(ej, 'nomina_jornada'))
      ? (
          await filas(
            ej,
            sql`SELECT j.rowid, j.active, s.rowid AS seg, s.day_of_week, s.time_start, s.time_end
                FROM ${t('nomina_jornada')} j
                LEFT JOIN ${t('nomina_jornada_segmento')} s ON s.fk_jornada = j.rowid
                WHERE j.fk_user = ${id} ORDER BY s.day_of_week, s.time_start`,
          )
        ).map((o) => ({
          activa: texto(o.active),
          idSegmento: o.seg === null || o.seg === undefined ? null : Number(o.seg),
          dia: texto(o.day_of_week),
          inicio: texto(o.time_start),
          fin: texto(o.time_end),
        }))
      : null;
    return {
      salario: texto(u.salary),
      fechaIngreso: texto(u.dateemployment),
      fechaRetiro: texto(u.dateemploymentend),
      estadoNomina: texto(u.estado_nomina),
      extras: await this.filaExtra(ej, 'user_extrafields', id, definiciones),
      libranzas,
      liquidaciones,
      jornada,
    };
  }

  /** Datos de la foto 'banco' (null si el usuario no existe). */
  async datosBanco(
    ej: LegacyEjecutor,
    id: number,
    definiciones: DefinicionExtra[],
  ): Promise<DatosFotoBanco | null> {
    const [u] = await filas(ej, sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id}`);
    if (!u) return null;
    const r = await filas(
      ej,
      sql`SELECT rowid, bank, number, label, default_rib, proprio, iban_prefix, bic
          FROM ${t('user_rib')} WHERE fk_user = ${id} ORDER BY rowid`,
    );
    const cuentas: DatosFotoBanco['cuentas'] = [];
    for (const o of r) {
      const idCuenta = Number(o.rowid);
      cuentas.push({
        id: idCuenta,
        banco: texto(o.bank),
        numero: texto(o.number),
        etiqueta: texto(o.label),
        predeterminada: Number(o.default_rib ?? 0) !== 0,
        titular: texto(o.proprio),
        iban: texto(o.iban_prefix),
        bic: texto(o.bic),
        extras: await this.filaExtra(ej, 'user_rib_extrafields', idCuenta, definiciones),
      });
    }
    return { cuentas };
  }

  /** Login y nombre del usuario (nombre_sql del módulo 'usuarios' de la auditoría). */
  async documento(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ login: string; nombre: string } | null> {
    const [o] = await filas(
      ej,
      sql`SELECT login, TRIM(CONCAT(COALESCE(firstname, ''), ' ', COALESCE(lastname, ''))) AS label
          FROM ${t('user')} WHERE rowid = ${id}`,
    );
    return o ? { login: texto(o.login) ?? '', nombre: texto(o.label) ?? '' } : null;
  }

  /** Evento AC_USER_MODIFY del usuario (ActionComm::create de integrosAuditoriaTabsEvento). */
  async registrarEvento(
    tx: LegacyEjecutor,
    e: {
      titulo: string;
      nota: string;
      idUsuario: number;
      idAutor: number;
      ahora: string;
      entidad: number;
    },
  ): Promise<number | null> {
    const [tipo] = await filas(
      tx,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return null;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code, note,
        fk_user_author, fk_user_action, label, percent, priority, fulldayevent, location,
        transparency, fk_element, elementtype, entity, status)
      VALUES ('(PROV)', ${e.ahora}, ${e.ahora}, ${e.ahora}, 0, ${Number(tipo.id)}, 'AC_USER_MODIFY',
        ${e.nota}, ${e.idAutor}, ${e.idAutor}, ${e.titulo}, -1, 0, 0, '', 0,
        ${e.idUsuario}, 'user', ${e.entidad}, 0)`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, mandatory,
        transparency, answer_status)
      VALUES (${idEvento}, 'user', ${e.idAutor}, 0, 0, 0)`);
    return idEvento;
  }

  /** integrosAuditoriaAgregar: la fila de cambios del módulo 'usuarios'. */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      card: string;
      idUsuario: number;
      idEvento: number | null;
      idAutor: number;
      ahora: string;
      cambios: CambioAuditoria[];
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('usuarios', ${a.card}, 'user', ${a.idUsuario}, ${a.idEvento}, ${a.idAutor},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
