import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null => (v === null || v === undefined ? null : texto(v));
const fechaHora = (v: unknown): string | null => {
  const s = texto(v).slice(0, 19);
  return s === '' || s.startsWith('0000') ? null : s;
};
const lista = (ids: number[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

/** Apertura de caja como sale de la tabla (montos como texto). */
export interface AperturaWeb {
  id: number;
  idUsuario: number;
  refLocal: string;
  idAlmacen: number | null;
  turno: string | null;
  base: string;
  fechaApertura: string;
  fechaCierre: string | null;
  dispositivoApertura: string;
  dispositivoCierre: string;
  estado: number;
  contadoCajero: string | null;
  efectivoEntregado: string | null;
  observacion: string | null;
  /** cuadre_estado = 1: el cuadre está cerrado. */
  cuadreCerrado: boolean;
}

/**
 * Lecturas de la lista de aperturas y cierres (getCierres de CierresApi en integrospos):
 * integrospos_terminal_aperturacierre, sus entradas/salidas y los errores de sincronización.
 */
@Injectable()
export class AperturasWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [f] = await this.db.execute(consulta);
    return f as unknown as Fila[];
  }

  /** Aperturas con fecha de apertura entre `desde` y `hasta` (días, inclusive). */
  async aperturas(desde: string, hasta: string): Promise<AperturaWeb[]> {
    // Corrige integros: comparaba fechas armadas en el SQL con el texto recibido (inyección).
    const f = await this.filas(sql`
      SELECT ita.rowid, ita.fk_user, ita.ref_local, ita.fk_warehouse, tur.nombre AS turno,
             ita.base, ita.fecha_apertura, ita.fecha_cierre, ita.device_ape, ita.device_cierre,
             ita.estado, ita.monto_contado_cajero, ita.efectivo_entregado,
             CAST(ita.observacion AS CHAR) AS observacion, ita.cuadre_estado
        FROM ${t('integrospos_terminal_aperturacierre')} ita
        LEFT JOIN ${t('integrospos_turnos')} tur ON tur.rowid = ita.fk_turno
       WHERE ita.fecha_apertura >= ${`${desde} 00:00:00`}
         AND ita.fecha_apertura < DATE_ADD(${hasta}, INTERVAL 1 DAY)
       ORDER BY ita.fecha_apertura DESC, ita.rowid DESC`);
    return f.map((o) => ({
      id: Number(o.rowid),
      idUsuario: Number(o.fk_user ?? 0),
      refLocal: texto(o.ref_local),
      idAlmacen:
        o.fk_warehouse === null || Number(o.fk_warehouse) <= 0 ? null : Number(o.fk_warehouse),
      turno: nulo(o.turno),
      base: texto(o.base ?? '0') || '0',
      fechaApertura: fechaHora(o.fecha_apertura) ?? '',
      fechaCierre: fechaHora(o.fecha_cierre),
      dispositivoApertura: texto(o.device_ape),
      dispositivoCierre: texto(o.device_cierre),
      estado: Number(o.estado ?? 0),
      contadoCajero: nulo(o.monto_contado_cajero),
      efectivoEntregado: nulo(o.efectivo_entregado),
      observacion: nulo(o.observacion),
      cuadreCerrado: Number(o.cuadre_estado ?? 0) === 1,
    }));
  }

  /**
   * Sesiones de un cajero abiertas en un día, por rowid (PDF del día). Corrige integros: filtraba
   * con DATE(fecha_apertura) = 'día' armado en el SQL (sin índice y con el texto recibido).
   */
  async sesionesDelDia(idUsuario: number, dia: string): Promise<number[]> {
    const f = await this.filas(sql`
      SELECT rowid FROM ${t('integrospos_terminal_aperturacierre')}
       WHERE fk_user = ${idUsuario}
         AND fecha_apertura >= ${`${dia} 00:00:00`}
         AND fecha_apertura < DATE_ADD(${dia}, INTERVAL 1 DAY)
       ORDER BY rowid ASC`);
    return f.map((o) => Number(o.rowid));
  }

  /**
   * Sesiones abiertas entre dos días (inclusive), de la más reciente a la más antigua por rowid
   * (informe de cierres del rango). `ids`: solo esas (las que muestra la lista filtrada).
   * Corrige integros: armaba el BETWEEN con el texto recibido.
   */
  async sesionesDelRango(desde: string, hasta: string, ids: number[] | null): Promise<number[]> {
    if (ids !== null && ids.length === 0) return [];
    const f = await this.filas(sql`
      SELECT rowid FROM ${t('integrospos_terminal_aperturacierre')}
       WHERE fecha_apertura >= ${`${desde} 00:00:00`}
         AND fecha_apertura < DATE_ADD(${hasta}, INTERVAL 1 DAY)
         ${ids === null ? sql`` : sql`AND rowid IN (${lista(ids)})`}
       ORDER BY rowid DESC`);
    return f.map((o) => Number(o.rowid));
  }

  /** Suma de entradas (tipo 1) y salidas (tipo 2) de cada apertura. */
  async movimientos(
    ids: number[],
  ): Promise<Array<{ idApertura: number; tipo: number; total: string }>> {
    if (ids.length === 0) return [];
    const f = await this.filas(sql`
      SELECT fk_apertura, tipo, CAST(SUM(monto) AS DECIMAL(24,8)) AS total
        FROM ${t('pos_entrada_salidas')}
       WHERE fk_apertura IN (${lista(ids)}) AND tipo IN (1, 2)
       GROUP BY fk_apertura, tipo`);
    return f.map((o) => ({
      idApertura: Number(o.fk_apertura),
      tipo: Number(o.tipo),
      total: texto(o.total ?? '0'),
    }));
  }

  /** Errores de sincronización pendientes (estado 1) por usuario y día, en el rango. */
  async erroresSincronizacion(
    desde: string,
    hasta: string,
  ): Promise<Array<{ idUsuario: number; fecha: string; cantidad: number }>> {
    const f = await this.filas(sql`
      SELECT user_id, DATE_FORMAT(fecha, '%Y-%m-%d') AS dia, COUNT(*) AS cnt
        FROM ${t('integrospos_terminal_error')}
       WHERE estado = 1 AND fecha >= ${`${desde} 00:00:00`}
         AND fecha < DATE_ADD(${hasta}, INTERVAL 1 DAY)
       GROUP BY user_id, dia`);
    return f.map((o) => ({
      idUsuario: Number(o.user_id),
      fecha: texto(o.dia),
      cantidad: Number(o.cnt),
    }));
  }
}
