import { Inject, Injectable } from '@nestjs/common';
import {
  contactos,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  terceros,
  tercerosComerciales,
} from '@erp/database';
import { and, asc, eq, inArray, like, or, sql } from 'drizzle-orm';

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
