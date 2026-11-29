import { Inject, Injectable } from '@nestjs/common';
import {
  ciudadesFe,
  clasificacionesTributarias,
  codigosCiiu,
  departamentos,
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

  /** Ciudad con ese código: la primera por rowid (como `->first()` de apipos). */
  async ciudadPorCodigo(codigo: string): Promise<CiudadDian | null> {
    const [fila] = await this.db
      .select({
        id: ciudadesFe.rowid,
        zip: ciudadesFe.zip,
        depto: ciudadesFe.depto,
        code: ciudadesFe.code,
        codeDepto: ciudadesFe.codeDepto,
        ciudad: ciudadesFe.ciudad,
      })
      .from(ciudadesFe)
      .where(eq(ciudadesFe.code, codigo))
      .orderBy(asc(ciudadesFe.rowid))
      .limit(1);
    return fila ?? null;
  }

  /** rowid del departamento con ese código (el primero, como `->first()`). */
  async departamentoPorCodigo(codigo: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: departamentos.rowid })
      .from(departamentos)
      .where(eq(departamentos.departamentoCode, codigo))
      .orderBy(asc(departamentos.rowid))
      .limit(1);
    return fila?.id ?? null;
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

  /** Días (nbjour) de todas las condiciones de pago. */
  diasTerminosPago() {
    return this.db.select({ id: terminosPago.rowid, dias: terminosPago.nbjour }).from(terminosPago);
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
