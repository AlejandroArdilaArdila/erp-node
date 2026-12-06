import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Una resolución de documento soporte (o de nota de ajuste) de la DIAN. */
export interface ResolucionSoporte {
  id: number;
  prefijo: string;
  resolucion: string;
  desde: number;
  hasta: number;
  fechaDesde: string | null;
  fechaHasta: string | null;
}

/** Tabla de resoluciones: documento soporte o nota de ajuste (integros getNextRefCC). */
const tabla = (nota: boolean) =>
  t(nota ? 'facturacione_config_creditnote_cuenta_cobro' : 'facturacione_config_cuenta_cobro');

/** Documento soporte (cuenta de cobro) y su nota de ajuste: resoluciones y consecutivo. */
@Injectable()
export class DocumentoSoporteRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Las activas (estado 1) y vigentes hoy, de la más reciente a la más antigua. */
  async resolucionesVigentes(
    ejecutor: LegacyEjecutor | null,
    nota: boolean,
    hoy: string,
  ): Promise<ResolucionSoporte[]> {
    const [r] = await (ejecutor ?? this.db).execute(sql`
      SELECT rowid, prefijo, resolucion, de, a,
             DATE_FORMAT(fecha_desde, '%Y-%m-%d') AS fecha_desde,
             DATE_FORMAT(fecha_hasta, '%Y-%m-%d') AS fecha_hasta
      FROM ${tabla(nota)}
      WHERE estado = 1 AND fecha_desde <= ${hoy} AND fecha_hasta >= ${hoy}
      ORDER BY rowid DESC`);
    return (r as unknown as Fila[]).map((f) => ({
      id: Number(f.rowid),
      prefijo: texto(f.prefijo),
      resolucion: texto(f.resolucion),
      desde: Number(f.de ?? 0),
      hasta: Number(f.a ?? 0),
      fechaDesde: texto(f.fecha_desde) || null,
      fechaHasta: texto(f.fecha_hasta) || null,
    }));
  }

  /**
   * El número más alto ya usado con ese prefijo: refs que son exactamente prefijo + dígitos, de la
   * empresa (integros: LIKE 'prefijo%' sin escapar, de todas las empresas, y cruzaba prefijos como
   * DS y DSE).
   */
  async ultimoNumero(ejecutor: LegacyEjecutor, prefijo: string, entidad: number): Promise<number> {
    const [r] = await ejecutor.execute(sql`
      SELECT MAX(CAST(SUBSTRING(ref, ${prefijo.length + 1}) AS UNSIGNED)) AS numero
      FROM ${t('facture_fourn')}
      WHERE LEFT(ref, ${prefijo.length}) = ${prefijo}
        AND SUBSTRING(ref, ${prefijo.length + 1}) REGEXP '^[0-9]+$'
        AND entity = ${entidad}`);
    return Number((r as unknown as Fila[])[0]?.numero ?? 0);
  }
}
