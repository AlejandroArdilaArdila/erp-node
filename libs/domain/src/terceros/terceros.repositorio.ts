import { soloTercerosDelComercial } from './acceso-terceros.repositorio.js';
import { Inject, Injectable } from '@nestjs/common';
import {
  contactos,
  LEGACY_DB,
  PREFIJO_LEGADO,
  type LegacyDb,
  type LegacyEjecutor,
  terceros,
  tercerosComerciales,
} from '@erp/database';
import { and, asc, eq, inArray, like, or, sql } from 'drizzle-orm';

export interface TerceroParaDocumento {
  id: number;
  nombre: string;
  documento: string | null;
  idCondicion: number | null;
  idModo: number | null;
}

export interface ProveedorAsignado {
  id: number;
  nombre: string | null;
  rif: string | null;
  telefono: string | null;
}

@Injectable()
export class TercerosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Societe::setAsCustomer: cliente (1), o cliente y prospecto (3) si lo era y se conservan. */
  async marcarCliente(tx: LegacyEjecutor, idTercero: number, conservarProspecto: boolean) {
    await tx
      .update(terceros)
      .set({
        client: conservarProspecto ? sql`CASE WHEN client IN (2, 3) THEN 3 ELSE 1 END` : 1,
      })
      .where(eq(terceros.rowid, idTercero));
  }

  /**
   * Terceros activos de la entidad para un documento: clientes (client 1 o 3) o proveedores
   * (fournisseur 1), por nombre, alias o documento, o el tercero `id`. Con la condición y el
   * modo de pago que tiene para ventas o para compras.
   */
  async paraDocumento(
    filtro: { buscar: string } | { id: number } | { documento: string },
    tipo: 'cliente' | 'proveedor',
    entity: number,
    tx?: LegacyEjecutor,
  ): Promise<TerceroParaDocumento[]> {
    const T = (t: string) => sql.raw(`${PREFIJO_LEGADO}${t}`);
    const condicion =
      'id' in filtro
        ? sql`s.rowid = ${filtro.id}`
        : 'documento' in filtro
          ? sql`s.siren = ${filtro.documento}`
          : (() => {
              const p = `%${filtro.buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
              return sql`(s.nom LIKE ${p} OR s.name_alias LIKE ${p} OR s.siren LIKE ${p})`;
            })();
    const rol = tipo === 'cliente' ? sql`s.client IN (1, 3)` : sql`s.fournisseur = 1`;
    const pago =
      tipo === 'cliente'
        ? sql`s.cond_reglement AS cond, s.mode_reglement AS modo`
        : sql`s.cond_reglement_supplier AS cond, s.mode_reglement_supplier AS modo`;
    const [filas] = (await (tx ?? this.db).execute(
      sql`SELECT s.rowid, s.nom, s.siren, ${pago} FROM ${T('societe')} s
          WHERE s.status = 1 AND s.entity IN (0, ${entity}) AND ${rol} AND ${condicion}
          ORDER BY s.nom LIMIT 30`,
    )) as unknown as [Array<Record<string, unknown>>];
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: typeof f.nom === 'string' ? f.nom : '',
      documento: typeof f.siren === 'string' && f.siren !== '' ? f.siren : null,
      idCondicion: Number(f.cond) > 0 ? Number(f.cond) : null,
      idModo: Number(f.modo) > 0 ? Number(f.modo) : null,
    }));
  }

  /** Proveedores (fournisseur = 1) donde el usuario figura como vendedor. */
  async proveedoresAsignados(idUsuario: number): Promise<ProveedorAsignado[]> {
    const asignaciones = await this.db
      .selectDistinct({ fkSoc: tercerosComerciales.fkSoc })
      .from(tercerosComerciales)
      .where(eq(tercerosComerciales.fkUser, idUsuario));
    const ids = asignaciones.map((a) => a.fkSoc).filter((id): id is number => id !== null);
    if (ids.length === 0) {
      return [];
    }

    const filas = await this.db
      .select({
        rowid: terceros.rowid,
        nom: terceros.nom,
        tvaIntra: terceros.tvaIntra,
        phone: terceros.phone,
      })
      .from(terceros)
      .where(and(inArray(terceros.rowid, ids), eq(terceros.fournisseur, 1)))
      .orderBy(terceros.rowid);

    return filas.map((f) => ({ id: f.rowid, nombre: f.nom, rif: f.tvaIntra, telefono: f.phone }));
  }

  /**
   * Proveedores activos (fournisseur = 1, status = 1) por nombre, hasta `limite`.
   * Con `busqueda`, los que la contienen en el nombre o en el NIT. El texto va
   * tal cual dentro del LIKE, sin escapar % ni _, igual que en apipos.
   */
  async proveedoresActivos(busqueda: string | null, limite: number): Promise<ProveedorAsignado[]> {
    const patron = `%${busqueda ?? ''}%`;
    const filas = await this.db
      .select({
        rowid: terceros.rowid,
        nom: terceros.nom,
        tvaIntra: terceros.tvaIntra,
        phone: terceros.phone,
      })
      .from(terceros)
      .where(
        and(
          eq(terceros.fournisseur, 1),
          eq(terceros.status, 1),
          busqueda === null
            ? undefined
            : or(like(terceros.nom, patron), like(terceros.tvaIntra, patron)),
        ),
      )
      .orderBy(terceros.nom)
      .limit(limite);

    return filas.map((f) => ({ id: f.rowid, nombre: f.nom, rif: f.tvaIntra, telefono: f.phone }));
  }

  /** `nom` de los terceros con esos ids. */
  async nombresPorIds(ids: number[]): Promise<Array<{ id: number; nombre: string | null }>> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: terceros.rowid, nombre: terceros.nom })
      .from(terceros)
      .where(inArray(terceros.rowid, ids));
  }

  /** Nombre (nombre y apellido) de los contactos (llx_socpeople) con esos ids. */
  /**
   * Terceros activos de la empresa (cualquier rol) para la agenda: por texto o por id. Con
   * `comercial`, solo aquellos de los que ese usuario es comercial.
   */
  async paraAgenda(
    filtro: { buscar: string } | { id: number },
    entity: number,
    comercial: number | null,
  ): Promise<Array<{ id: number; nombre: string; documento: string | null }>> {
    const T = (x: string) => sql.raw(`${PREFIJO_LEGADO}${x}`);
    const condicion =
      'id' in filtro
        ? sql`s.rowid = ${filtro.id}`
        : (() => {
            const p = `%${filtro.buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
            return sql`(s.nom LIKE ${p} OR s.name_alias LIKE ${p} OR s.siren LIKE ${p})`;
          })();
    const acceso = comercial === null ? sql`1 = 1` : soloTercerosDelComercial('s.rowid', comercial);
    const [filas] = (await this.db.execute(
      sql`SELECT s.rowid, s.nom, s.siren FROM ${T('societe')} s
          WHERE s.status = 1 AND s.entity IN (0, ${entity}) AND ${condicion} AND ${acceso}
          ORDER BY s.nom LIMIT 30`,
    )) as unknown as [Array<Record<string, unknown>>];
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: typeof f.nom === 'string' ? f.nom : '',
      documento: typeof f.siren === 'string' && f.siren !== '' ? f.siren : null,
    }));
  }

  /** Contactos activos de un tercero (id y nombre), por nombre. */
  async contactosActivos(idTercero: number): Promise<Array<{ id: number; nombre: string }>> {
    const [filas] = (await this.db.execute(
      sql`SELECT rowid, TRIM(CONCAT_WS(' ', firstname, lastname)) AS nombre
          FROM ${sql.raw(`${PREFIJO_LEGADO}socpeople`)}
          WHERE fk_soc = ${idTercero} AND statut = 1
          ORDER BY lastname, firstname, rowid`,
    )) as unknown as [Array<Record<string, unknown>>];
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: typeof f.nombre === 'string' ? f.nombre : '',
    }));
  }

  async nombresContactos(ids: number[]): Promise<Array<{ id: number; nombre: string }>> {
    if (ids.length === 0) return [];
    const [filas] = (await this.db.execute(
      sql`SELECT rowid, TRIM(CONCAT_WS(' ', firstname, lastname)) AS nombre
          FROM ${sql.raw(`${PREFIJO_LEGADO}socpeople`)}
          WHERE rowid IN (${sql.join(
            ids.map((x) => sql`${x}`),
            sql`, `,
          )})`,
    )) as unknown as [Array<Record<string, unknown>>];
    return filas.map((f) => ({
      id: Number(f.rowid),
      nombre: typeof f.nombre === 'string' ? f.nombre : '',
    }));
  }

  /** nom y siren de los terceros con esos ids. */
  async basicosPorIds(
    ids: number[],
  ): Promise<Array<{ id: number; nombre: string | null; documento: string | null }>> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: terceros.rowid, nombre: terceros.nom, documento: terceros.siren })
      .from(terceros)
      .where(inArray(terceros.rowid, ids));
  }

  /** Tercero para un pedido (por id o por documento): si es cliente, estado y datos de contacto. */
  async paraPedido(filtro: { id: number } | { siren: string }) {
    const [fila] = await this.db
      .select({
        id: terceros.rowid,
        nombre: terceros.nom,
        documento: terceros.siren,
        cliente: terceros.client,
        estado: terceros.status,
      })
      .from(terceros)
      .where('id' in filtro ? eq(terceros.rowid, filtro.id) : eq(terceros.siren, filtro.siren))
      .orderBy(asc(terceros.rowid))
      .limit(1);
    return fila ?? null;
  }

  /** Nombre y correo del tercero de la entidad 1, o null. */
  async paraMensaje(id: number) {
    const [fila] = await this.db
      .select({ nombre: terceros.nom, email: terceros.email })
      .from(terceros)
      .where(and(eq(terceros.rowid, id), eq(terceros.entity, 1)))
      .limit(1);
    return fila ?? null;
  }

  /** Correo del tercero y de sus contactos activos (para validar destinos). */
  async correosDeCliente(id: number): Promise<string[]> {
    const [tercero, contactosActivos] = await Promise.all([
      this.db
        .select({ email: terceros.email })
        .from(terceros)
        .where(eq(terceros.rowid, id))
        .limit(1),
      this.db
        .select({ email: contactos.email })
        .from(contactos)
        .where(and(eq(contactos.fkSoc, id), eq(contactos.statut, 1))),
    ]);
    return [...tercero, ...contactosActivos].flatMap((f) => (f.email ? [f.email] : []));
  }

  async datosDeDocumento(id: number) {
    const [fila] = await this.db
      .select({
        nombre: terceros.nom,
        direccion: terceros.address,
        codigoPostal: terceros.zip,
        telefono: terceros.phone,
        email: terceros.email,
      })
      .from(terceros)
      .where(eq(terceros.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** Contacto activo con ese correo (el primero), o null. */
  async contactoActivoPorEmail(email: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: contactos.rowid })
      .from(contactos)
      .where(and(eq(contactos.email, email), eq(contactos.statut, 1)))
      .orderBy(asc(contactos.rowid))
      .limit(1);
    return fila?.id ?? null;
  }
}
