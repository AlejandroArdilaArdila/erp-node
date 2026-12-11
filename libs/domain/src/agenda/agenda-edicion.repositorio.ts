import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const FECHA = '%Y-%m-%d %H:%i:%s';
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Tipo de evento manual de llx_c_actioncomm. */
export interface TipoEvento {
  id: number;
  codigo: string;
  nombre: string;
}

/** Los datos que se escriben en llx_actioncomm. */
export interface DatosEvento {
  idTipo: number;
  codigo: string;
  titulo: string;
  inicio: string;
  fin: string | null;
  todoElDia: boolean;
  porcentaje: number;
  prioridad: number;
  lugar: string;
  idTercero: number | null;
  idContacto: number | null;
  idPropietario: number;
  nota: string;
}

/** El evento como está guardado (para editar y para la foto de la auditoría). */
export interface EventoGuardado {
  id: number;
  entity: number;
  clase: string | null;
  codigoTipo: string | null;
  nombreTipo: string;
  idTipo: number;
  codigo: string;
  titulo: string;
  inicio: string;
  fin: string | null;
  todoElDia: boolean;
  porcentaje: number;
  prioridad: number;
  lugar: string;
  transparencia: number;
  idTercero: number | null;
  idContacto: number | null;
  idProyecto: number | null;
  idTarea: number | null;
  idPropietario: number | null;
  idAutor: number | null;
  elemento: string;
  idElemento: number | null;
  nota: string;
  usuarios: number[];
  contactos: number[];
}

@Injectable()
export class AgendaEdicionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(e: LegacyEjecutor, consulta: ReturnType<typeof sql>): Promise<Fila[]> {
    const [r] = (await e.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  /** Tipos activos que se crean a mano (todos menos los automáticos), en el orden de Dolibarr. */
  async tiposManuales(): Promise<TipoEvento[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT id, code, libelle FROM ${t('c_actioncomm')}
          WHERE active = 1 AND type <> 'systemauto' ORDER BY position, id`,
    );
    return filas.map((f) => ({ id: n(f.id), codigo: texto(f.code), nombre: texto(f.libelle) }));
  }

  /** El evento de la entidad, bloqueado para editarlo (o null). */
  async bloquear(tx: LegacyEjecutor, id: number, entity: number): Promise<EventoGuardado | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT a.id, a.entity, a.fk_action, a.code, a.label, DATE_FORMAT(a.datep, ${FECHA}) AS datep,
                 DATE_FORMAT(a.datep2, ${FECHA}) AS datep2, a.fulldayevent, a.percent, a.priority,
                 a.location, a.transparency, a.fk_soc, a.fk_contact, a.fk_project, a.fk_task,
                 a.fk_user_action, a.fk_user_author, a.elementtype, a.fk_element, a.note,
                 c.code AS tipo_codigo, c.type AS clase, c.libelle AS tipo_nombre
          FROM ${t('actioncomm')} a
          LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
          WHERE a.id = ${id} AND a.entity IN (0, ${entity})
          FOR UPDATE OF a`,
    );
    if (!f) return null;
    const recursos = await this.filas(
      tx,
      sql`SELECT element_type, fk_element FROM ${t('actioncomm_resources')}
          WHERE fk_actioncomm = ${id} ORDER BY rowid`,
    );
    const ids = (tipo: string) =>
      recursos
        .filter((r) => r.element_type === tipo)
        .map((r) => n(r.fk_element))
        .filter((x) => x > 0);
    const opcional = (v: unknown) => (n(v) > 0 ? n(v) : null);
    return {
      id: n(f.id),
      entity: n(f.entity),
      clase: f.clase === null || f.clase === undefined ? null : texto(f.clase),
      codigoTipo:
        f.tipo_codigo === null || f.tipo_codigo === undefined ? null : texto(f.tipo_codigo),
      nombreTipo: texto(f.tipo_nombre),
      idTipo: n(f.fk_action),
      codigo: texto(f.code),
      titulo: texto(f.label),
      inicio: texto(f.datep),
      fin: f.datep2 === null || f.datep2 === undefined ? null : texto(f.datep2),
      todoElDia: n(f.fulldayevent) === 1,
      porcentaje: n(f.percent),
      prioridad: n(f.priority),
      lugar: texto(f.location),
      transparencia: n(f.transparency),
      idTercero: opcional(f.fk_soc),
      idContacto: opcional(f.fk_contact),
      idProyecto: opcional(f.fk_project),
      idTarea: opcional(f.fk_task),
      idPropietario: opcional(f.fk_user_action),
      idAutor: opcional(f.fk_user_author),
      elemento: texto(f.elementtype),
      idElemento: opcional(f.fk_element),
      nota: texto(f.note),
      usuarios: ids('user'),
      contactos: ids('socpeople'),
    };
  }

  /** ActionComm::create: la fila con ref (PROV) y luego ref = id. Devuelve el id. */
  async crear(
    tx: LegacyEjecutor,
    d: DatosEvento,
    a: { entity: number; idAutor: number; ahora: string },
  ): Promise<number> {
    const [r] = (await tx.execute(
      sql`INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code,
            fk_soc, note, fk_contact, fk_user_author, fk_user_action, label, percent, priority,
            fulldayevent, location, transparency, entity, event_paid, status)
          VALUES ('(PROV)', ${a.ahora}, ${d.inicio}, ${d.fin}, ${duracion(d.inicio, d.fin)},
            ${d.idTipo}, ${d.codigo}, ${d.idTercero}, ${d.nota}, ${d.idContacto}, ${a.idAutor},
            ${d.idPropietario}, ${d.titulo}, ${d.porcentaje}, ${d.prioridad},
            ${d.todoElDia ? 1 : 0}, ${d.lugar}, 0, ${a.entity}, 0, 0)`,
    )) as unknown as [{ insertId: number }];
    const id = Number(r.insertId);
    await tx.execute(sql`UPDATE ${t('actioncomm')} SET ref = ${String(id)} WHERE id = ${id}`);
    return id;
  }

  /** ActionComm::update (sin tocar proyecto, tarea, documento vinculado ni datos del correo). */
  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    d: DatosEvento,
    idModifico: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET fk_action = ${d.idTipo}, code = ${d.codigo},
            label = ${d.titulo}, datep = ${d.inicio}, datep2 = ${d.fin},
            durationp = ${duracion(d.inicio, d.fin)}, fulldayevent = ${d.todoElDia ? 1 : 0},
            percent = ${d.porcentaje}, priority = ${d.prioridad}, location = ${d.lugar},
            fk_soc = ${d.idTercero}, fk_contact = ${d.idContacto}, note = ${d.nota},
            fk_user_action = ${d.idPropietario}, fk_user_mod = ${idModifico}
          WHERE id = ${id}`,
    );
  }

  /** Cambia solo las fechas (arrastrar en el calendario). */
  async mover(
    tx: LegacyEjecutor,
    id: number,
    inicio: string,
    fin: string | null,
    idModifico: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET datep = ${inicio}, datep2 = ${fin},
            durationp = ${duracion(inicio, fin)}, fk_user_mod = ${idModifico}
          WHERE id = ${id}`,
    );
  }

  /** ActionComm::updatePercent. */
  async porcentaje(tx: LegacyEjecutor, id: number, valor: number, idModifico: number) {
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET percent = ${valor}, fk_user_mod = ${idModifico}
          WHERE id = ${id}`,
    );
  }

  /** Usuarios y contactos asignados: se reemplazan (como ActionComm::update). */
  async asignar(
    tx: LegacyEjecutor,
    id: number,
    usuarios: number[],
    contactos: number[],
  ): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('actioncomm_resources')}
          WHERE fk_actioncomm = ${id} AND element_type IN ('user', 'socpeople')`,
    );
    for (const u of usuarios) {
      await tx.execute(
        sql`INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element,
              mandatory, transparency, answer_status)
            VALUES (${id}, 'user', ${u}, 0, 0, 0)`,
      );
    }
    for (const c of contactos) {
      await tx.execute(
        sql`INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element,
              mandatory, transparency, answer_status)
            VALUES (${id}, 'socpeople', ${c}, 0, 0, 0)`,
      );
    }
  }

  /** ActionComm::delete: categorías, recursos, recordatorios, campos adicionales y el evento. */
  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('categorie_actioncomm')} WHERE fk_actioncomm = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('actioncomm_resources')} WHERE fk_actioncomm = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('actioncomm_reminder')} WHERE fk_actioncomm = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('actioncomm_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('actioncomm')} WHERE id = ${id}`);
  }

  /** Fila de la auditoría de integros (módulo agenda_eventos, sin evento ligado). */
  async auditar(
    tx: LegacyEjecutor,
    a: {
      id: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    if (a.cambios.length === 0) return;
    await tx.execute(
      sql`INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
            fk_actioncomm, fk_user, datec, cambios)
          VALUES ('agenda_eventos', '/comm/action/card.php', 'action', ${a.id}, NULL,
            ${a.idUsuario}, ${a.ahora}, ${JSON.stringify(a.cambios)})`,
    );
  }
}

/** durationp (obsoleto en Dolibarr, pero se sigue llenando): segundos entre inicio y fin. */
function duracion(inicio: string, fin: string | null): number | null {
  if (!fin) return null;
  const s = (x: string) => Date.parse(x.replace(' ', 'T') + 'Z') / 1000;
  return Math.max(0, s(fin) - s(inicio));
}
