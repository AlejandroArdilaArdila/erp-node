import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';
import type { CentroCosto, FilaASeparar } from './separar-centro-costo.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

async function filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

/** Lecturas y escrituras de separar una liquidación por centro de costo. */
@Injectable()
export class SepararCentroCostoRepositorio {
  /** El encabezado (bloqueado al separar). */
  async liquidacion(
    ej: LegacyEjecutor,
    id: number,
    bloquear: boolean,
  ): Promise<{
    id: number;
    ref: string;
    status: number;
    idCentroCosto: number;
    inicio: string | null;
    fin: string | null;
  } | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid, ref, status, fk_centro_costo, CAST(fechainicio AS CHAR) AS fechainicio,
            CAST(fechafin AS CHAR) AS fechafin
          FROM ${t('liquidaciones_totales')} WHERE rowid = ${id} ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      ref: texto(f.ref) ?? '',
      status: entero(f.status),
      idCentroCosto: entero(f.fk_centro_costo),
      inicio: texto(f.fechainicio),
      fin: texto(f.fechafin),
    };
  }

  async centros(ej: LegacyEjecutor): Promise<CentroCosto[]> {
    return (
      await filas(ej, sql`SELECT rowid, fk_padre, titulo FROM ${t('integros_centros_costos')}`)
    ).map((f) => ({
      id: entero(f.rowid),
      idPadre: entero(f.fk_padre),
      titulo: texto(f.titulo) ?? '',
    }));
  }

  /** Filas en borrador o activas, con el centro de costo del perfil del empleado. */
  async filas(ej: LegacyEjecutor, id: number): Promise<FilaASeparar[]> {
    return (
      await filas(
        ej,
        sql`SELECT nl.rowid, nl.fk_user, nl.total_neto, ue.fk_centro_costo,
              CONCAT(u.firstname, ' ', u.lastname) AS nombre
            FROM ${t('nomina_liquidador')} nl
            LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
            LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = nl.fk_user
            WHERE nl.fk_liquidaciones_totales = ${id} AND nl.status IN (0, 1)
            ORDER BY nl.rowid`,
      )
    ).map((f) => ({
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      nombre: texto(f.nombre) ?? '',
      idCentroCosto: entero(f.fk_centro_costo),
      neto: Decimal.desdeValorPhp(f.total_neto ?? 0),
    }));
  }

  /** Liquidación del mismo período que ya tiene ese centro de costo. */
  async existente(
    ej: LegacyEjecutor,
    id: number,
    inicio: string | null,
    fin: string | null,
    cc: number,
  ): Promise<{ ref: string; status: number } | null> {
    const [f] = await filas(
      ej,
      sql`SELECT ref, status FROM ${t('liquidaciones_totales')}
          WHERE fechainicio <=> ${inicio} AND fechafin <=> ${fin} AND fk_centro_costo = ${cc}
            AND rowid <> ${id}
          ORDER BY rowid LIMIT 1`,
    );
    return f ? { ref: texto(f.ref) ?? '', status: entero(f.status) } : null;
  }

  /**
   * Copia del encabezado (todas sus columnas) con otra ref y centro de costo, como el PHP: las
   * columnas se leen de la tabla para no perder ninguna.
   */
  async copiarEncabezado(
    ej: LegacyEjecutor,
    id: number,
    c: { ref: string; idCentroCosto: number; idUsuario: number; ahora: string },
  ): Promise<number> {
    const columnas = (
      await filas(
        ej,
        sql`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${PREFIJO_LEGADO}liquidaciones_totales`}
            ORDER BY ORDINAL_POSITION`,
      )
    )
      .map((f) => texto(f.c) ?? '')
      .filter((c) => c && !['rowid', 'tms', 'ref', 'fk_centro_costo', 'fk_user_creat'].includes(c));
    const lista = sql.raw(columnas.map((x) => `\`${x}\``).join(', '));
    const [r] = await ej.execute(sql`
      INSERT INTO ${t('liquidaciones_totales')} (${lista}, tms, ref, fk_centro_costo, fk_user_creat)
      SELECT ${lista}, ${c.ahora}, ${c.ref}, ${c.idCentroCosto}, ${c.idUsuario}
      FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  async moverFilas(
    ej: LegacyEjecutor,
    destino: number,
    idsFilas: readonly number[],
  ): Promise<void> {
    await ej.execute(sql`UPDATE ${t('nomina_liquidador')} SET fk_liquidaciones_totales = ${destino}
      WHERE rowid IN (${sql.join(
        idsFilas.map((i) => sql`${i}`),
        sql`, `,
      )})`);
  }

  async borrarEncabezado(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`);
  }
}
