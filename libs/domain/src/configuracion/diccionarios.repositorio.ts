import { Inject, Injectable } from '@nestjs/common';
import {
  ciudadesFe,
  clasificacionesTributarias,
  codigosCiiu,
  exclusionesGrupoCuenta,
  LEGACY_DB,
  type LegacyDb,
  mediosPago,
  terminosPago,
} from '@erp/database';
import { and, asc, eq, inArray } from 'drizzle-orm';

/** Ciudad del diccionario DIAN (llx_c_ciudades_fe). */
export interface CiudadDian {
  id: number;
  zip: string;
  depto: string;
  code: string | null;
  codeDepto: string | null;
  ciudad: string;
}

/** Diccionarios de Dolibarr (llx_c_*) y reglas de retención. Solo lectura. */
@Injectable()
export class DiccionariosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ciudadesPorCodigos(codigos: string[]): Promise<CiudadDian[]> {
    if (codigos.length === 0) return Promise.resolve([]);
    return this.db
      .select({
        id: ciudadesFe.rowid,
        zip: ciudadesFe.zip,
        depto: ciudadesFe.depto,
        code: ciudadesFe.code,
        codeDepto: ciudadesFe.codeDepto,
        ciudad: ciudadesFe.ciudad,
      })
      .from(ciudadesFe)
      .where(inArray(ciudadesFe.code, codigos))
      .orderBy(asc(ciudadesFe.rowid));
  }

  ciiuPorCodigos(codigos: string[]) {
    if (codigos.length === 0) return Promise.resolve([]);
    return this.db
      .select({ codigo: codigosCiiu.codigo, agrupacion: codigosCiiu.agrupacion })
      .from(codigosCiiu)
      .where(inArray(codigosCiiu.codigo, codigos))
      .orderBy(asc(codigosCiiu.rowid));
  }

  mediosPagoPorIds(ids: number[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db
      .select({ id: mediosPago.id, nombre: mediosPago.libelle })
      .from(mediosPago)
      .where(inArray(mediosPago.id, ids));
  }

  terminosPagoPorIds(ids: number[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db
      .select({ id: terminosPago.rowid, nombre: terminosPago.libelle })
      .from(terminosPago)
      .where(inArray(terminosPago.rowid, ids));
  }

  clasificacionesTributarias() {
    return this.db
      .select({ id: clasificacionesTributarias.rowid, nombre: clasificacionesTributarias.label })
      .from(clasificacionesTributarias);
  }

  /** Exclusiones activas de retención en ventas para clasificaciones de tercero. */
  exclusionesVentaTercero() {
    return this.db
      .select({
        clasificacion: exclusionesGrupoCuenta.fkClasificacionTributaria,
        grupo: exclusionesGrupoCuenta.fkGrupoCuenta,
      })
      .from(exclusionesGrupoCuenta)
      .where(
        and(
          eq(exclusionesGrupoCuenta.active, 1),
          eq(exclusionesGrupoCuenta.aplicaVenta, 1),
          eq(exclusionesGrupoCuenta.ambito, 'tercero'),
        ),
      );
  }
}
