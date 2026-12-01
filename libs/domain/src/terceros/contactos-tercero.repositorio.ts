import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nOnulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Campos que se editan de un contacto (llx_socpeople y sus roles). */
export interface DatosContacto {
  nombre: string | null;
  /** lastname: obligatorio. */
  apellido: string;
  /** c_civility.code */
  tratamiento: string | null;
  cargo: string | null;
  direccion: string | null;
  codigoPostal: string | null;
  ciudad: string | null;
  idPais: number | null;
  idDepartamento: number | null;
  telefono: string | null;
  telefonoPersonal: string | null;
  movil: string | null;
  fax: string | null;
  correo: string | null;
  /** 'Y-m-d' o null. */
  cumpleanos: string | null;
  privado: boolean;
  notaPublica: string | null;
  notaPrivada: string | null;
  /** c_type_contact.rowid de "Contacto por defecto para…" (llx_societe_contacts). */
  roles: number[];
  /** Extrafield sync_ecommerce. */
  sincronizarEcommerce: boolean;
}

export interface ContactoFicha extends DatosContacto {
  id: number;
  idTercero: number;
  activo: boolean;
  creado: string | null;
  modificado: string | null;
  idCreadoPor: number | null;
}

/** Contacto → etiqueta, para el detalle de auditoría. */
export const ETIQUETAS_CONTACTO: Record<keyof DatosContacto, string> = {
  nombre: 'Nombre',
  apellido: 'Apellido',
  tratamiento: 'Tratamiento',
  cargo: 'Cargo',
  direccion: 'Dirección',
  codigoPostal: 'Código postal',
  ciudad: 'Ciudad',
  idPais: 'País',
  idDepartamento: 'Departamento',
  telefono: 'Teléfono',
  telefonoPersonal: 'Teléfono personal',
  movil: 'Móvil',
  fax: 'Fax',
  correo: 'Correo',
  cumpleanos: 'Cumpleaños',
  privado: 'Privado',
  notaPublica: 'Nota pública',
  notaPrivada: 'Nota privada',
  roles: 'Contacto por defecto para',
  sincronizarEcommerce: 'Sincronizar a e-commerce',
};

/** Módulos activos cuyos roles de contacto externo se ofrecen (c_type_contact.element). */
export const ELEMENTOS_ROL = [
  'propal',
  'commande',
  'facture',
  'supplier_proposal',
  'order_supplier',
  'invoice_supplier',
] as const;

/** Dónde se usa un contacto (impide eliminarlo; se puede desactivar). */
export interface UsosContacto {
  documentos: number;
  facturasContacto: number;
  eventos: number;
  usuarios: number;
}

/** llx_socpeople de un tercero para la pestaña Contactos de la aplicación web. */
@Injectable()
export class ContactosTerceroRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private static readonly CAMPOS = sql`p.rowid AS id, p.fk_soc, p.firstname, p.lastname,
    p.civility, p.poste, p.address, p.zip, p.town, p.fk_pays, p.fk_departement, p.phone,
    p.phone_perso, p.phone_mobile, p.fax, p.email, DATE_FORMAT(p.birthday, '%Y-%m-%d') AS birthday,
    p.priv, p.note_public, p.note_private, p.statut, p.fk_user_creat,
    DATE_FORMAT(p.datec, '%Y-%m-%d %H:%i:%s') AS creado,
    DATE_FORMAT(p.tms, '%Y-%m-%d %H:%i:%s') AS modificado, ef.sync_ecommerce`;

  /**
   * Contactos del tercero que puede ver el usuario: los públicos y sus privados (como
   * show_contacts de Dolibarr); `idUsuario` null = todos (administrador). Por apellido.
   */
  async deTercero(
    idTercero: number,
    idUsuario: number | null,
    entity: number,
  ): Promise<ContactoFicha[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT ${ContactosTerceroRepositorio.CAMPOS}
          FROM ${t('socpeople')} p
          LEFT JOIN ${t('socpeople_extrafields')} ef ON ef.fk_object = p.rowid
          WHERE p.fk_soc = ${idTercero} AND p.entity IN (0, ${entity})
            ${idUsuario === null ? sql`` : sql`AND (p.priv = 0 OR p.fk_user_creat = ${idUsuario})`}
          ORDER BY p.lastname, p.firstname, p.rowid`,
    );
    const roles = await this.rolesDe(
      this.db,
      filas.map((f) => n(f.id)),
    );
    return filas.map((f) => aContacto(f, roles.get(n(f.id)) ?? []));
  }

  async ficha(ej: LegacyEjecutor, id: number, entity: number): Promise<ContactoFicha | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${ContactosTerceroRepositorio.CAMPOS}
          FROM ${t('socpeople')} p
          LEFT JOIN ${t('socpeople_extrafields')} ef ON ef.fk_object = p.rowid
          WHERE p.rowid = ${id} AND p.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const roles = await this.rolesDe(ej, [id]);
    return aContacto(f, roles.get(id) ?? []);
  }

  private async rolesDe(ej: LegacyEjecutor, ids: number[]): Promise<Map<number, number[]>> {
    if (ids.length === 0) return new Map();
    const filas = await this.filas(
      ej,
      sql`SELECT fk_socpeople, fk_c_type_contact FROM ${t('societe_contacts')}
          WHERE fk_socpeople IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )}) ORDER BY fk_c_type_contact`,
    );
    const r = new Map<number, number[]>();
    for (const f of filas) {
      const k = n(f.fk_socpeople);
      r.set(k, [...(r.get(k) ?? []), n(f.fk_c_type_contact)]);
    }
    return r;
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('socpeople')} WHERE rowid = ${id} FOR UPDATE`);
  }

  private columnas(d: DatosContacto, idAutor: number): SQL {
    return sql`firstname = ${d.nombre}, lastname = ${d.apellido}, civility = ${d.tratamiento},
      poste = ${d.cargo}, address = ${d.direccion}, zip = ${d.codigoPostal}, town = ${d.ciudad},
      fk_pays = ${d.idPais ?? 0}, fk_departement = ${d.idDepartamento},
      phone = ${d.telefono}, phone_perso = ${d.telefonoPersonal}, phone_mobile = ${d.movil},
      fax = ${d.fax}, email = ${d.correo}, birthday = ${d.cumpleanos}, priv = ${d.privado ? 1 : 0},
      note_public = ${d.notaPublica}, note_private = ${d.notaPrivada}, fk_user_modif = ${idAutor}`;
  }

  async crear(
    tx: LegacyEjecutor,
    idTercero: number,
    d: DatosContacto,
    entity: number,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('socpeople')} SET ${this.columnas(d, idAutor)}, fk_soc = ${idTercero},
          entity = ${entity}, datec = ${ahora}, fk_user_creat = ${idAutor}, statut = 1`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosContacto, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('socpeople')} SET ${this.columnas(d, idAutor)} WHERE rowid = ${id}`,
    );
  }

  async cambiarEstado(tx: LegacyEjecutor, id: number, activo: boolean, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('socpeople')} SET statut = ${activo ? 1 : 0}, fk_user_modif = ${idAutor}
          WHERE rowid = ${id}`,
    );
  }

  /** Solo la columna declarada sync_ecommerce; las demás del extrafield (PrestaShop) se conservan. */
  async guardarExtras(tx: LegacyEjecutor, id: number, sincronizar: boolean) {
    await tx.execute(
      sql`INSERT INTO ${t('socpeople_extrafields')} SET fk_object = ${id},
          sync_ecommerce = ${sincronizar ? 1 : 0}
          ON DUPLICATE KEY UPDATE sync_ecommerce = ${sincronizar ? 1 : 0}`,
    );
  }

  /** Contact::updateRoles: reemplaza los roles del contacto. */
  async guardarRoles(
    tx: LegacyEjecutor,
    id: number,
    idTercero: number,
    roles: number[],
    entity: number,
    ahora: string,
  ) {
    await tx.execute(sql`DELETE FROM ${t('societe_contacts')} WHERE fk_socpeople = ${id}`);
    for (const r of roles) {
      await tx.execute(
        sql`INSERT INTO ${t('societe_contacts')} (entity, date_creation, fk_soc, fk_c_type_contact,
            fk_socpeople) VALUES (${entity}, ${ahora}, ${idTercero}, ${r}, ${id})`,
      );
    }
  }

  /**
   * Dónde se usa el contacto: documentos, campo "contacto" de facturas, agenda (sin sus propios
   * eventos automáticos AC_CONTACT_*) y usuarios.
   */
  async usos(ej: LegacyEjecutor, id: number): Promise<UsosContacto> {
    const [f] = await this.filas(
      ej,
      sql`SELECT
        (SELECT COUNT(*) FROM ${t('element_contact')} ec
           JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact AND tc.source = 'external'
           WHERE ec.fk_socpeople = ${id}) AS documentos,
        (SELECT COUNT(*) FROM ${t('facture_extrafields')} WHERE contacto = ${String(id)}) AS facturasContacto,
        (SELECT COUNT(*) FROM ${t('actioncomm')} WHERE fk_contact = ${id}
           AND code NOT LIKE 'AC\\_CONTACT\\_%') AS eventos,
        (SELECT COUNT(*) FROM ${t('user')} WHERE fk_socpeople = ${id}) AS usuarios`,
    );
    return {
      documentos: n(f?.documentos),
      facturasContacto: n(f?.facturasContacto),
      eventos: n(f?.eventos),
      usuarios: n(f?.usuarios),
    };
  }

  /** Borra el contacto y sus datos propios (solo si no tiene usos). */
  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    for (const tabla of ['societe_contacts', 'categorie_contact']) {
      await tx.execute(sql`DELETE FROM ${t(tabla)} WHERE fk_socpeople = ${id}`);
    }
    await tx.execute(sql`DELETE FROM ${t('notify_def')} WHERE fk_contact = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('user_alert')} WHERE fk_contact = ${id} AND type = 1`);
    // Sus eventos automáticos (AC_CONTACT_*) se conservan como historial, sin la referencia.
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET fk_contact = NULL,
            fk_element = IF(elementtype = 'contact', NULL, fk_element)
          WHERE fk_contact = ${id}`,
    );
    await tx.execute(sql`DELETE FROM ${t('socpeople_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('socpeople')} WHERE rowid = ${id}`);
  }

  /** ¿Está (o estuvo) en la tienda en línea? */
  async enEcommerce(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('integrosecommerce_customer')}
          WHERE element = 'contact' AND fk_object = ${id} LIMIT 1`,
    );
    return Boolean(f);
  }

  /** Cola de la tienda en línea para el contacto (integrosecommerce_mark_customer). */
  async marcarEcommerce(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_customer')} (element, fk_object, pending, date_change)
          VALUES ('contact', ${id}, 1, UTC_TIMESTAMP())
          ON DUPLICATE KEY UPDATE pending = 1, date_change = UTC_TIMESTAMP(), error_type = NULL`,
    );
  }

  /** Evento de agenda AC_CONTACT_* (ligado al contacto y a su tercero). */
  async registrarEvento(
    tx: LegacyEjecutor,
    e: {
      codigo: string;
      titulo: string;
      nota: string;
      idContacto: number | null;
      idTercero: number;
      idAutor: number;
      ahora: string;
      entity: number;
    },
  ): Promise<number | null> {
    const [tipo] = await this.filas(
      tx,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return null;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code, note,
        fk_user_author, fk_user_action, label, percent, priority, fulldayevent, location,
        transparency, fk_soc, fk_contact, fk_element, elementtype, entity, status)
      VALUES ('(PROV)', ${e.ahora}, ${e.ahora}, ${e.ahora}, 0, ${n(tipo.id)}, ${e.codigo},
        ${e.nota}, ${e.idAutor}, ${e.idAutor}, ${e.titulo.slice(0, 255)}, -1, 0, 0, '', 0,
        ${e.idTercero}, ${e.idContacto}, ${e.idContacto}, 'contact', ${e.entity}, 0)`);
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

  /** Detalle de cambios de la auditoría de integros (pestaña "contactos" del tercero). */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      idTercero: number;
      idEvento: number | null;
      idAutor: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('terceros', '/societe/contact.php', 'societe', ${a.idTercero}, ${a.idEvento},
        ${a.idAutor}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }

  // ── Catálogos ────────────────────────────────────────────────────────────────────────────

  async catalogos() {
    const [tratamientos, roles] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT code, label FROM ${t('c_civility')} WHERE active = 1 ORDER BY rowid`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, element, code, libelle FROM ${t('c_type_contact')}
            WHERE source = 'external' AND active = 1 AND element IN (${sql.join(
              ELEMENTOS_ROL.map((e) => sql`${e}`),
              sql`, `,
            )}) ORDER BY element, position, rowid`,
      ),
    ]);
    return {
      tratamientos: tratamientos.map((f) => ({
        codigo: String(f.code),
        texto: texto(f.label) ?? String(f.code),
      })),
      roles: roles.map((f) => ({
        id: n(f.id),
        elemento: String(f.element),
        codigo: String(f.code),
        texto: texto(f.libelle) ?? '',
      })),
    };
  }

  async tratamientoExiste(ej: LegacyEjecutor, codigo: string): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('c_civility')} WHERE code = ${codigo} AND active = 1`,
    );
    return Boolean(f);
  }

  async rolesValidos(ej: LegacyEjecutor, ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const filas = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('c_type_contact')} WHERE source = 'external' AND active = 1
          AND rowid IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    return new Set(filas.map((f) => n(f.rowid)));
  }
}

function aContacto(f: Fila, roles: number[]): ContactoFicha {
  return {
    id: n(f.id),
    idTercero: n(f.fk_soc),
    nombre: texto(f.firstname),
    apellido: texto(f.lastname) ?? '',
    tratamiento: texto(f.civility),
    cargo: texto(f.poste),
    direccion: texto(f.address),
    codigoPostal: texto(f.zip),
    ciudad: texto(f.town),
    idPais: nOnulo(f.fk_pays) || null,
    idDepartamento: nOnulo(f.fk_departement) || null,
    telefono: texto(f.phone),
    telefonoPersonal: texto(f.phone_perso),
    movil: texto(f.phone_mobile),
    fax: texto(f.fax),
    correo: texto(f.email),
    cumpleanos: texto(f.birthday),
    privado: n(f.priv) === 1,
    notaPublica: texto(f.note_public),
    notaPrivada: texto(f.note_private),
    roles,
    sincronizarEcommerce: n(f.sync_ecommerce) === 1,
    activo: n(f.statut) === 1,
    creado: texto(f.creado),
    modificado: texto(f.modificado),
    idCreadoPor: nOnulo(f.fk_user_creat) || null,
  };
}
