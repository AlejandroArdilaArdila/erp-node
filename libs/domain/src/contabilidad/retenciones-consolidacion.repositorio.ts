import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { claveLinea } from './retenciones-consolidacion.reglas.js';
import { TIPO_NOTA_CONSOLIDACION, type TipoRetencion } from './retenciones-recibidas.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
/** DOUBLE → DECIMAL exacto en la consulta (sin ruido de coma flotante). */
const dec = (expr: SQL) => sql`CAST(ROUND(${expr}, 2) AS DECIMAL(24,2))`;

export interface Consolidacion {
  id: number;
  tipo: TipoRetencion;
  periodo: string;
  idCiudad: number;
  fecha: string;
  total: string;
  cuentaDestino: string;
  terceroDestino: string;
  numeroDeclaracion: string | null;
  idNota: number | null;
  refNota: string | null;
  estado: 'activa' | 'anulada';
  nota: string | null;
  usuario: string;
  creada: string | null;
  lineas: number;
}

export interface LineaConsolidada {
  idTercero: number;
  tercero: string;
  nit: string;
  cuenta: string;
  idCiudad: number;
  periodoOrigen: string;
  valor: string;
  soporte: string;
}

export interface NuevaConsolidacion {
  entidad: number;
  tipo: TipoRetencion;
  periodo: string;
  idCiudad: number;
  fecha: string;
  total: string;
  cuentaDestino: string;
  terceroDestino: number;
  numeroDeclaracion: string | null;
  idNota: number;
  nota: string | null;
  idUsuario: number;
  ahora: string;
  lineas: ReadonlyArray<{
    idTercero: number;
    cuenta: string;
    idCiudad: number;
    periodoOrigen: string;
    valor: string;
    soporte: string;
  }>;
}

/** Consolidaciones de retenciones (llx_integros_ret_consolidacion y su detalle). */
@Injectable()
export class RetencionesConsolidacionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [f] = await ej.execute(consulta);
    return f as unknown as Fila[];
  }

  /** Lo consolidado (activo) por agente|cuenta|municipio|periodo de origen. */
  async consolidadoPorLinea(
    entidad: number,
    tipo: TipoRetencion,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Map<string, string>> {
    const f = await this.filas(
      sql`SELECT d.fk_soc, d.numero_compte, d.fk_ciudad, d.periodo_origen,
                 ${dec(sql`SUM(CAST(d.valor AS DECIMAL(24,8)))`)} AS v
            FROM ${t('integros_ret_consolidacion_det')} d
            INNER JOIN ${t('integros_ret_consolidacion')} c ON c.rowid = d.fk_consolidacion
           WHERE c.entity = ${entidad} AND c.estado = 'activa' AND c.tipo = ${tipo}
           GROUP BY d.fk_soc, d.numero_compte, d.fk_ciudad, d.periodo_origen`,
      ej,
    );
    return new Map(
      f.map((o) => [
        claveLinea(n(o.fk_soc), texto(o.numero_compte), n(o.fk_ciudad), texto(o.periodo_origen)),
        texto(o.v) || '0',
      ]),
    );
  }

  /** Consolidaciones cuyo periodo de declaración es del año (getConsolidaciones). */
  async listar(
    entidad: number,
    anio: number,
    tipo: TipoRetencion | null,
  ): Promise<Consolidacion[]> {
    const f = await this.filas(sql`
      SELECT c.rowid, c.tipo, c.periodo, c.fk_ciudad, DATE_FORMAT(c.fecha, '%Y-%m-%d') AS fecha,
             ${dec(sql`CAST(c.total AS DECIMAL(24,8))`)} AS total, c.cuenta_destino, c.numero_declaracion,
             c.estado, c.nota, c.fk_nota_contable, n.ref AS ref_nota, s.nom AS tercero_destino,
             u.login AS usuario, DATE_FORMAT(c.datec, '%Y-%m-%d %H:%i:%s') AS datec,
             (SELECT COUNT(*) FROM ${t('integros_ret_consolidacion_det')} d WHERE d.fk_consolidacion = c.rowid) AS lineas
        FROM ${t('integros_ret_consolidacion')} c
        LEFT JOIN ${t('integros_notas_contables')} n ON n.rowid = c.fk_nota_contable
        LEFT JOIN ${t('societe')} s ON s.rowid = c.fk_soc_destino
        LEFT JOIN ${t('user')} u ON u.rowid = c.fk_user_creat
       WHERE c.entity = ${entidad} AND c.periodo LIKE ${`${anio}%`}
         ${tipo ? sql`AND c.tipo = ${tipo}` : sql``}
       ORDER BY c.periodo DESC, c.rowid DESC`);
    return f.map((o) => ({
      id: n(o.rowid),
      tipo: texto(o.tipo) as TipoRetencion,
      periodo: texto(o.periodo),
      idCiudad: n(o.fk_ciudad),
      fecha: texto(o.fecha),
      total: texto(o.total) || '0.00',
      cuentaDestino: texto(o.cuenta_destino),
      terceroDestino: texto(o.tercero_destino),
      numeroDeclaracion: nulo(o.numero_declaracion),
      idNota: n(o.fk_nota_contable) || null,
      refNota: nulo(o.ref_nota),
      estado: texto(o.estado) === 'activa' ? 'activa' : 'anulada',
      nota: nulo(o.nota),
      usuario: texto(o.usuario),
      creada: nulo(o.datec),
      lineas: n(o.lineas),
    }));
  }

  /** Detalle de una consolidación de la entidad (vacío si no es suya). */
  async detalle(entidad: number, id: number): Promise<LineaConsolidada[]> {
    const f = await this.filas(sql`
      SELECT d.fk_soc, s.nom, s.siren, d.numero_compte, d.fk_ciudad, d.periodo_origen,
             ${dec(sql`CAST(d.valor AS DECIMAL(24,8))`)} AS valor, d.soporte
        FROM ${t('integros_ret_consolidacion_det')} d
        INNER JOIN ${t('integros_ret_consolidacion')} c ON c.rowid = d.fk_consolidacion
        LEFT JOIN ${t('societe')} s ON s.rowid = d.fk_soc
       WHERE d.fk_consolidacion = ${id} AND c.entity = ${entidad}
       ORDER BY s.nom, d.periodo_origen, d.rowid`);
    return f.map((o) => ({
      idTercero: n(o.fk_soc),
      tercero: texto(o.nom),
      nit: texto(o.siren),
      cuenta: texto(o.numero_compte),
      idCiudad: n(o.fk_ciudad),
      periodoOrigen: texto(o.periodo_origen),
      valor: texto(o.valor) || '0.00',
      soporte: texto(o.soporte),
    }));
  }

  /** Cabecera bloqueada para anular. */
  async cabecera(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<{ estado: string; idNota: number | null } | null> {
    const [o] = await this.filas(
      sql`SELECT estado, fk_nota_contable FROM ${t('integros_ret_consolidacion')}
           WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
      tx,
    );
    return o ? { estado: texto(o.estado), idNota: n(o.fk_nota_contable) || null } : null;
  }

  async insertar(tx: LegacyEjecutor, c: NuevaConsolidacion): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('integros_ret_consolidacion')}
        (entity, tipo, periodo, fk_ciudad, fecha, total, cuenta_destino, fk_soc_destino,
         numero_declaracion, fk_nota_contable, estado, nota, datec, fk_user_creat)
      VALUES (${c.entidad}, ${c.tipo}, ${c.periodo}, ${c.idCiudad}, ${c.fecha}, ${c.total},
              ${c.cuentaDestino}, ${c.terceroDestino}, ${c.numeroDeclaracion}, ${c.idNota},
              'activa', ${c.nota}, ${c.ahora}, ${c.idUsuario})`);
    const id = Number((r as unknown as { insertId: number }).insertId);
    for (const l of c.lineas) {
      await tx.execute(sql`
        INSERT INTO ${t('integros_ret_consolidacion_det')}
          (fk_consolidacion, fk_soc, numero_compte, fk_ciudad, periodo_origen, valor, soporte)
        VALUES (${id}, ${l.idTercero}, ${l.cuenta}, ${l.idCiudad}, ${l.periodoOrigen}, ${l.valor}, ${l.soporte})`);
    }
    return id;
  }

  async anular(tx: LegacyEjecutor, id: number, idUsuario: number, ahora: string): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_ret_consolidacion')}
         SET estado = 'anulada', date_anulacion = ${ahora}, fk_user_anulacion = ${idUsuario}
       WHERE rowid = ${id}`);
  }

  /** tipo_nota antes del asiento: así el asiento nace excluido de lo «registrado». */
  async marcarNota(tx: LegacyEjecutor, idNota: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_notas_contables')} SET tipo_nota = ${TIPO_NOTA_CONSOLIDACION}
           WHERE rowid = ${idNota}`,
    );
  }
}
