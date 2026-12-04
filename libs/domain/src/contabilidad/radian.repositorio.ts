import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

/** Documento del listado de la DIAN ya leído y validado. */
export interface RegistroRadian {
  cufe: string;
  tipo: string;
  prefijo: string;
  folio: string;
  divisa: string;
  fecha: string;
  /** Hora local 'YYYY-MM-DD HH:MM:SS' o null. */
  recepcion: string | null;
  nit: string;
  nombre: string;
  iva: string;
  total: string;
  estado: string;
}

/**
 * Listado de documentos recibidos que entrega la DIAN (llx_integros_radian_documento), que se
 * compara con las compras en la revisión del cierre. La lectura para la comparación está en
 * RevisionCierreRepositorio.
 */
/** Documento del listado de la DIAN (para mostrarlo junto a la compra). */
export interface DocumentoListado {
  id: number;
  cufe: string;
  tipo: string;
  prefijo: string;
  folio: string;
  fecha: string;
  nit: string;
  emisor: string;
  total: string;
  estadoDian: string;
  revisado: boolean;
  motivoRevision: string | null;
}

@Injectable()
export class RadianRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** CUFE de la lista que ya están cargados (con `tx`, con la fila bloqueada). */
  async existentes(tx: LegacyEjecutor, entidad: number, cufes: string[]): Promise<Set<string>> {
    if (cufes.length === 0) return new Set();
    const [r] = await tx.execute(sql`
      SELECT cufe FROM ${t('integros_radian_documento')}
       WHERE entity = ${entidad} AND cufe IN (${sql.join(
         cufes.map((c) => sql`${c}`),
         sql`, `,
       )})
       ORDER BY cufe FOR UPDATE`);
    return new Set((r as unknown as Fila[]).map((o) => s(o.cufe).toLowerCase()));
  }

  /** Inserta o actualiza un documento; conserva la marca de revisado. */
  async guardar(
    tx: LegacyEjecutor,
    entidad: number,
    r: RegistroRadian,
    existe: boolean,
    archivo: string,
    idUsuario: number,
  ): Promise<void> {
    const valores = sql`tipo_documento = ${r.tipo}, prefijo = ${r.prefijo}, folio = ${r.folio},
      divisa = ${r.divisa}, fecha_emision = ${r.fecha}, fecha_recepcion = ${r.recepcion},
      nit_emisor = ${r.nit}, nombre_emisor = ${r.nombre}, iva = ${r.iva}, total = ${r.total},
      estado_dian = ${r.estado}, nombre_archivo = ${archivo}, fk_user_carga = ${idUsuario},
      date_carga = NOW()`;
    await tx.execute(
      existe
        ? sql`UPDATE ${t('integros_radian_documento')} SET ${valores}
               WHERE entity = ${entidad} AND cufe = ${r.cufe}`
        : sql`INSERT INTO ${t('integros_radian_documento')}
                 SET entity = ${entidad}, cufe = ${r.cufe}, ${valores}`,
    );
  }

  /** Datos del documento para la bitácora; null si no existe en la entidad. */
  async documento(
    id: number,
    entidad: number,
  ): Promise<{ prefijo: string; folio: string; emisor: string } | null> {
    const [r] = await this.db.execute(sql`
      SELECT prefijo, folio, nombre_emisor FROM ${t('integros_radian_documento')}
       WHERE rowid = ${id} AND entity = ${entidad}`);
    const o = (r as unknown as Fila[])[0];
    return o ? { prefijo: s(o.prefijo), folio: s(o.folio), emisor: s(o.nombre_emisor) } : null;
  }

  /** Documentos del listado que pueden ser una compra: mismo CUFE o mismo NIT del emisor. */
  async candidatosCompra(entidad: number, cufe: string, nit: string): Promise<DocumentoListado[]> {
    if (!cufe && !nit) return [];
    const [r] = await this.db.execute(sql`
      SELECT rowid, cufe, tipo_documento, prefijo, folio, DATE_FORMAT(fecha_emision, '%Y-%m-%d') AS fecha,
             nit_emisor, nombre_emisor, CAST(total AS DECIMAL(24,2)) AS total, estado_dian, revisado,
             motivo_revision
        FROM ${t('integros_radian_documento')}
       WHERE entity = ${entidad}
         AND (${cufe ? sql`LOWER(TRIM(cufe)) = ${cufe}` : sql`0`} OR ${nit ? sql`nit_emisor = ${nit}` : sql`0`})
       ORDER BY rowid`);
    return (r as unknown as Fila[]).map((o) => ({
      id: Number(o.rowid),
      cufe: s(o.cufe),
      tipo: s(o.tipo_documento),
      prefijo: s(o.prefijo),
      folio: s(o.folio),
      fecha: s(o.fecha),
      nit: s(o.nit_emisor),
      emisor: s(o.nombre_emisor),
      total: s(o.total),
      estadoDian: s(o.estado_dian),
      revisado: Number(o.revisado) === 1,
      motivoRevision: s(o.motivo_revision) || null,
    }));
  }

  /** Marca (con motivo y usuario) o desmarca un documento como revisado: no se causa. */
  async marcar(
    tx: LegacyEjecutor,
    id: number,
    marca: { motivo: string; idUsuario: number } | null,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_radian_documento')}
         SET revisado = ${marca ? 1 : 0}, motivo_revision = ${marca?.motivo ?? null},
             fk_user_revision = ${marca?.idUsuario ?? null},
             date_revision = ${marca ? sql`NOW()` : null}
       WHERE rowid = ${id}`);
  }
}
