import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  nominaValoresAnuales as va,
} from '@erp/database';
import { and, asc, eq, ne, sql } from 'drizzle-orm';

/** Valores de un año fiscal (enteros en pesos, como texto). */
export interface ValoresAnio {
  id: number;
  anio: number;
  salarioMinimo: string;
  auxilioTransporte: string;
  uvt: string | null;
  uvtRetencion: string | null;
  activo: boolean;
}

export interface DatosAnio {
  anio: number;
  salarioMinimo: string;
  auxilioTransporte: string;
  uvt: string;
  uvtRetencion: string;
}

const COLUMNAS = {
  rowid: va.rowid,
  anioFiscal: va.anioFiscal,
  salarioMinimo: va.salarioMinimo,
  auxilioTransporte: va.auxilioTransporte,
  uvt: va.uvt,
  uvtRetencion: va.uvtRetencion,
  active: va.active,
};
type Fila = {
  rowid: number;
  anioFiscal: number;
  salarioMinimo: number;
  auxilioTransporte: number;
  uvt: number | null;
  uvtRetencion: number | null;
  active: number | null;
};
const aValores = (f: Fila): ValoresAnio => ({
  id: f.rowid,
  anio: f.anioFiscal,
  salarioMinimo: String(f.salarioMinimo),
  auxilioTransporte: String(f.auxilioTransporte),
  uvt: f.uvt === null ? null : String(f.uvt),
  uvtRetencion: f.uvtRetencion === null ? null : String(f.uvtRetencion),
  activo: f.active === 1,
});

/**
 * Diccionario "Nomina Año Fiscal" (llx_c_nomina_configuracion). Los montos (columnas INT) viajan como
 * texto entero hasta MySQL.
 */
@Injectable()
export class NominaValoresAnualesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async listar(): Promise<ValoresAnio[]> {
    const f = await this.db.select(COLUMNAS).from(va).orderBy(asc(va.anioFiscal), asc(va.rowid));
    return (f as Fila[]).map(aValores);
  }

  /** La fila, bloqueada hasta el final de la transacción. */
  async paraActualizar(tx: LegacyEjecutor, id: number): Promise<ValoresAnio | null> {
    const [f] = await tx.select(COLUMNAS).from(va).where(eq(va.rowid, id)).for('update');
    return f ? aValores(f) : null;
  }

  /** ¿Otro registro (distinto de `excepto`) ya tiene ese año? */
  async anioOcupado(tx: LegacyEjecutor, anio: number, excepto = 0): Promise<boolean> {
    const [f] = await tx
      .select({ rowid: va.rowid })
      .from(va)
      .where(and(eq(va.anioFiscal, anio), ne(va.rowid, excepto)))
      .limit(1);
    return !!f;
  }

  async crear(tx: LegacyEjecutor, d: DatosAnio): Promise<number> {
    const [r] = await tx.insert(va).values({
      anioFiscal: d.anio,
      salarioMinimo: sql`${d.salarioMinimo}`,
      auxilioTransporte: sql`${d.auxilioTransporte}`,
      uvt: sql`${d.uvt}`,
      uvtRetencion: sql`${d.uvtRetencion}`,
      active: 1,
    });
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async modificar(tx: LegacyEjecutor, id: number, d: DatosAnio): Promise<void> {
    await tx
      .update(va)
      .set({
        anioFiscal: d.anio,
        salarioMinimo: sql`${d.salarioMinimo}`,
        auxilioTransporte: sql`${d.auxilioTransporte}`,
        uvt: sql`${d.uvt}`,
        uvtRetencion: sql`${d.uvtRetencion}`,
      })
      .where(eq(va.rowid, id));
  }

  async cambiarActivo(tx: LegacyEjecutor, id: number, activo: boolean): Promise<void> {
    await tx
      .update(va)
      .set({ active: activo ? 1 : 0 })
      .where(eq(va.rowid, id));
  }

  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.delete(va).where(eq(va.rowid, id));
  }
}
