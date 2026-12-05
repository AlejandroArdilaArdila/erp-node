import { Inject, Injectable } from '@nestjs/common';
import { accesosProveedor, contactos, LEGACY_DB, type LegacyDb, terceros } from '@erp/database';
import { and, asc, eq, type SQL } from 'drizzle-orm';

/** Acceso de proveedor habilitado, con su contacto y su tercero. */
export interface AccesoProveedor {
  id: number;
  idContacto: number;
  idProveedor: number;
  passCrypted: string | null;
  apiKey: string | null;
  debeCambiarClave: number | null;
  nombres: string | null;
  apellidos: string | null;
  email: string | null;
  nit: string | null;
  razonSocial: string | null;
}

/**
 * llx_integros_usuario_proveedor con su contacto (socpeople) y su proveedor
 * (societe): scopes `habilitados` y `habilitadosPorCorreo` de UsuarioProveedor
 * (apipos). Habilitado = acceso activo, contacto activo y tercero proveedor activo.
 */
@Injectable()
export class AccesosProveedorRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  habilitados(filtro: { correo?: string; idProveedor?: number }): Promise<AccesoProveedor[]> {
    const condiciones: SQL[] = [
      eq(accesosProveedor.estado, 1),
      eq(contactos.statut, 1),
      eq(terceros.status, 1),
      eq(terceros.fournisseur, 1),
    ];
    if (filtro.correo !== undefined) condiciones.push(eq(contactos.email, filtro.correo));
    if (filtro.idProveedor !== undefined) {
      condiciones.push(eq(accesosProveedor.fkSoc, filtro.idProveedor));
    }
    return this.db
      .select({
        id: accesosProveedor.rowid,
        idContacto: accesosProveedor.fkSocpeople,
        idProveedor: accesosProveedor.fkSoc,
        passCrypted: accesosProveedor.passCrypted,
        apiKey: accesosProveedor.apiKey,
        debeCambiarClave: accesosProveedor.debeCambiarClave,
        nombres: contactos.firstname,
        apellidos: contactos.lastname,
        email: contactos.email,
        nit: terceros.siren,
        razonSocial: terceros.nom,
      })
      .from(accesosProveedor)
      .innerJoin(contactos, eq(contactos.rowid, accesosProveedor.fkSocpeople))
      .innerJoin(terceros, eq(terceros.rowid, accesosProveedor.fkSoc))
      .where(and(...condiciones))
      .orderBy(asc(accesosProveedor.rowid));
  }
}
