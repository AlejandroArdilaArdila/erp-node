import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { soloTercerosDelComercial } from '@erp/domain/terceros';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const FECHA = '%Y-%m-%d %H:%i:%s';

/** Qué eventos ve quien consulta (comm/action/list.php). */
export interface AlcanceAgenda {
  entity: number;
  /** Solo los asignados a este usuario (fk_user_action o llx_actioncomm_resources). */
  asignadoA: number | null;
  /** Sin «ver todos los clientes»: solo eventos sin tercero o de sus terceros. */
  comercial: number | null;
}

export interface EventoFila {
  id: number;
  ref: string | null;
  codigo: string | null;
  codigoTipo: string | null;
  clase: string | null;
  tipoOriginal: string | null;
  titulo: string;
  inicio: string;
  fin: string;
  todoElDia: boolean;
  porcentaje: number;
  lugar: string | null;
  prioridad: number;
  idTercero: number | null;
  idContacto: number | null;
  idAsignado: number | null;
  idAutor: number | null;
  elemento: string | null;
  idElemento: number | null;
  /** datep2 vacío (evento sin hora de fin). */
  sinFin: boolean;
}

export interface EventoDetalle extends EventoFila {
  nota: string | null;
  creado: string | null;
  modificado: string | null;
  idModifico: number | null;
  asignados: number[];
  correo: { asunto: string | null; de: string | null; para: string | null } | null;
}

/** Eventos automáticos: los del tipo AC_OTH_AUTO (c_actioncomm.type = 'systemauto'). */
const AUTOMATICO = sql`c.type = 'systemauto'`;

@Injectable()
export class AgendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = (await this.db.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  private alcance(a: AlcanceAgenda): SQL {
    const partes: SQL[] = [sql`a.entity IN (0, ${a.entity})`];
    if (a.asignadoA !== null) {
      partes.push(sql`(a.fk_user_action = ${a.asignadoA} OR EXISTS (
        SELECT 1 FROM ${t('actioncomm_resources')} r
        WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${a.asignadoA}))`);
    }
    if (a.comercial !== null) {
      partes.push(sql`(a.fk_soc IS NULL OR ${soloTercerosDelComercial('a.fk_soc', a.comercial)})`);
    }
    return sql.join(partes, sql` AND `);
  }

  private fila(f: Fila): EventoFila {
    return {
      id: n(f.id),
      ref: texto(f.ref),
      codigo: texto(f.code),
      codigoTipo: texto(f.tipo_codigo),
      clase: texto(f.clase),
      tipoOriginal: texto(f.libelle),
      titulo: texto(f.label) ?? '',
      inicio: texto(f.inicio) ?? '',
      fin: texto(f.fin) ?? texto(f.inicio) ?? '',
      todoElDia: n(f.fulldayevent) === 1,
      porcentaje: f.percent === null || f.percent === undefined ? -1 : n(f.percent),
      lugar: texto(f.location) || null,
      prioridad: n(f.priority),
      idTercero: n(f.fk_soc) > 0 ? n(f.fk_soc) : null,
      idContacto: n(f.fk_contact) > 0 ? n(f.fk_contact) : null,
      idAsignado: n(f.fk_user_action) > 0 ? n(f.fk_user_action) : null,
      idAutor: n(f.fk_user_author) > 0 ? n(f.fk_user_author) : null,
      elemento: texto(f.elementtype) || null,
      idElemento: n(f.fk_element) > 0 ? n(f.fk_element) : null,
      sinFin: n(f.sin_fin) === 1,
    };
  }

  private readonly columnas = sql`a.id, a.ref, a.code, c.code AS tipo_codigo, c.type AS clase,
    c.libelle, a.label, DATE_FORMAT(a.datep, ${FECHA}) AS inicio,
    DATE_FORMAT(COALESCE(a.datep2, a.datep), ${FECHA}) AS fin, a.datep2 IS NULL AS sin_fin,
    a.fulldayevent, a.percent,
    a.location, a.priority, a.fk_soc, a.fk_contact, a.fk_user_action, a.fk_user_author,
    a.elementtype, a.fk_element`;

  /**
   * Eventos que se cruzan con [desde, hasta) (empiezan antes de `hasta` y terminan desde `desde`).
   * `automaticos`: false = solo los que no son automáticos; true = solo los automáticos (con
   * `codigos` opcional para una categoría). Hasta `limite` + 1 filas (para saber si se cortó).
   */
  async eventos(
    alcance: AlcanceAgenda,
    desde: string,
    hasta: string,
    filtro: { automaticos: boolean; codigos?: string[]; idTercero?: number | null },
    limite: number,
  ): Promise<EventoFila[]> {
    const partes: SQL[] = [
      this.alcance(alcance),
      sql`a.datep < ${hasta}`,
      sql`COALESCE(a.datep2, a.datep) >= ${desde}`,
      filtro.automaticos ? AUTOMATICO : sql`(c.type IS NULL OR c.type <> 'systemauto')`,
    ];
    if (filtro.codigos?.length) {
      partes.push(
        sql`a.code IN (${sql.join(
          filtro.codigos.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      );
    }
    if (filtro.idTercero) partes.push(sql`a.fk_soc = ${filtro.idTercero}`);
    const filas = await this.filas(
      sql`SELECT ${this.columnas}
          FROM ${t('actioncomm')} a
          LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
          WHERE ${sql.join(partes, sql` AND `)}
          ORDER BY a.datep, a.id
          LIMIT ${limite + 1}`,
    );
    return filas.map((f) => this.fila(f));
  }

  /** Eventos automáticos del rango contados por día y código. */
  async automaticosPorDia(
    alcance: AlcanceAgenda,
    desde: string,
    hasta: string,
    idTercero: number | null,
  ): Promise<Array<{ dia: string; codigo: string; cantidad: number }>> {
    const filas = await this.filas(
      sql`SELECT DATE_FORMAT(a.datep, '%Y-%m-%d') AS dia, a.code, COUNT(*) AS cantidad
          FROM ${t('actioncomm')} a
          JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
          WHERE ${this.alcance(alcance)} AND ${AUTOMATICO}
            AND a.datep >= ${desde} AND a.datep < ${hasta}
            ${idTercero ? sql`AND a.fk_soc = ${idTercero}` : sql``}
          GROUP BY dia, a.code`,
    );
    return filas.map((f) => ({
      dia: texto(f.dia) ?? '',
      codigo: texto(f.code) ?? '',
      cantidad: n(f.cantidad),
    }));
  }

  /**
   * Pendientes del usuario (los que no son automáticos, sin terminar: 0 ≤ % < 100): vencidos (su
   * fin ya pasó), de hoy y de los próximos 7 días.
   */
  async pendientes(
    alcance: AlcanceAgenda,
    ahora: string,
    hoy: string,
    manana: string,
    enUnaSemana: string,
  ): Promise<{ vencidos: number; hoy: number; proximos: number }> {
    const [f] = await this.filas(
      sql`SELECT
            SUM(COALESCE(a.datep2, a.datep) < ${ahora}) AS vencidos,
            SUM(a.datep >= ${hoy} AND a.datep < ${manana}) AS hoy,
            SUM(a.datep >= ${manana} AND a.datep < ${enUnaSemana}) AS proximos
          FROM ${t('actioncomm')} a
          LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
          WHERE ${this.alcance(alcance)} AND (c.type IS NULL OR c.type <> 'systemauto')
            AND a.percent >= 0 AND a.percent < 100`,
    );
    return { vencidos: n(f?.vencidos), hoy: n(f?.hoy), proximos: n(f?.proximos) };
  }

  /** Un evento con su nota, asignados y correo, si quien consulta lo puede ver. */
  async detalle(alcance: AlcanceAgenda, id: number): Promise<EventoDetalle | null> {
    const [f] = await this.filas(
      sql`SELECT ${this.columnas}, a.note, DATE_FORMAT(a.datec, ${FECHA}) AS creado,
                 DATE_FORMAT(a.tms, ${FECHA}) AS modificado, a.fk_user_mod,
                 a.email_subject, a.email_from, a.email_to
          FROM ${t('actioncomm')} a
          LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
          WHERE a.id = ${id} AND ${this.alcance(alcance)}`,
    );
    if (!f) return null;
    const recursos = await this.filas(
      sql`SELECT fk_element FROM ${t('actioncomm_resources')}
          WHERE fk_actioncomm = ${id} AND element_type = 'user' ORDER BY rowid`,
    );
    const base = this.fila(f);
    const asignados = [
      ...new Set([
        ...(base.idAsignado ? [base.idAsignado] : []),
        ...recursos.map((r) => n(r.fk_element)).filter((x) => x > 0),
      ]),
    ];
    const asunto = texto(f.email_subject);
    return {
      ...base,
      nota: texto(f.note) || null,
      creado: texto(f.creado),
      modificado: texto(f.modificado),
      idModifico: n(f.fk_user_mod) > 0 ? n(f.fk_user_mod) : null,
      asignados,
      correo:
        asunto || texto(f.email_from) || texto(f.email_to)
          ? { asunto, de: texto(f.email_from), para: texto(f.email_to) }
          : null,
    };
  }
}
