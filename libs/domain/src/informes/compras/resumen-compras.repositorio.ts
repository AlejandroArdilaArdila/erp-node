import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  literalLike,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  MESES,
  n,
  noNcAbandonadasCompra,
  type ParametrosResumenCompras,
  texto,
  totalConSigno,
} from './filtros-compras.js';

const P = PREFIJO_LEGADO;
type Fila = Record<string, unknown>;

/**
 * Columnas del informe: las de la subconsulta agrupada `t` (año y mes), así que los filtros y el
 * orden se aplican sobre los totales, como en Dolibarr (que ordenaba la tabla temporal `saldo`).
 */
export const CAMPOS_RESUMEN_COMPRAS = {
  anio: { sql: 't.anio', tipo: 'numero' },
  mes: { sql: 't.mes', tipo: 'numero' },
  cantidadFacturas: { sql: 't.cantidad_facturas', tipo: 'numero' },
  total: { sql: 't.total', tipo: 'numero' },
  promedio: { sql: 't.promedio', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoResumenCompras = keyof typeof CAMPOS_RESUMEN_COMPRAS;

export interface ResumenComprasFila {
  anio: number;
  /** 1 a 12. */
  mes: number;
  mesNombre: string;
  cantidadFacturas: number;
  /** Textos decimales exactos (2 decimales). */
  total: string;
  promedio: string;
}

export interface TotalesResumenCompras {
  cantidadFacturas: number;
  total: string;
}

/**
 * Compras por año y mes. Igual que custom/informes ResumencomprasApi::_getResumenComprasData:
 * facturas de proveedor validadas o pagadas (fk_statut 1, 2) del periodo y, opcional, de un
 * proveedor, sin las notas crédito de facturas abandonadas.
 *
 * Corrige Dolibarr: el agregado ya no pasa por una tabla TEMPORARY llenada fila por fila con PHP
 * (float); montos en DECIMAL; las notas crédito restan siempre (el original sumaba total_ttc tal
 * como estaba guardado, y hay notas crédito guardadas en positivo: mismo criterio que Compras
 * mensuales por proveedor).
 */
function agrupada(entity: number, p: ParametrosResumenCompras): SQL {
  return sql`SELECT YEAR(f.datef) AS anio, MONTH(f.datef) AS mes,
        COUNT(f.rowid) AS cantidad_facturas,
        CAST(SUM(${sql.raw(totalConSigno('f'))}) AS DECIMAL(24,2)) AS total,
        CAST(SUM(${sql.raw(totalConSigno('f'))}) / COUNT(f.rowid) AS DECIMAL(24,2)) AS promedio
      FROM ${sql.raw(`${P}facture_fourn`)} f
      WHERE f.entity = ${entity}
        AND f.fk_statut IN (1, 2)
        AND ${noNcAbandonadasCompra('f')}
        AND f.datef >= CAST(${p.fechaDesde} AS DATE)
        AND f.datef < DATE_ADD(CAST(${p.fechaHasta} AS DATE), INTERVAL 1 DAY)
        ${p.tercero ? sql`AND f.fk_soc = ${p.tercero}` : sql``}
      GROUP BY YEAR(f.datef), MONTH(f.datef)`;
}

function aFila(f: Fila): ResumenComprasFila {
  const mes = n(f.mes);
  return {
    anio: n(f.anio),
    mes,
    mesNombre: MESES[mes - 1] ?? 'Desconocido',
    cantidadFacturas: n(f.cantidad_facturas),
    total: texto(f.total) ?? '0.00',
    promedio: texto(f.promedio) ?? '0.00',
  };
}

/** Informe "Resumen de compras" (solo lectura). */
@Injectable()
export class ResumenComprasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoResumenCompras>,
    entity: number,
    p: ParametrosResumenCompras,
  ): Promise<{ filas: ResumenComprasFila[]; total: number; totales: TotalesResumenCompras }> {
    const desde = sql`FROM (${agrupada(entity, p)}) t WHERE ${condicionesGrilla(CAMPOS_RESUMEN_COMPRAS, c.filtros)}`;
    const [resumen, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS cnt, COALESCE(SUM(t.cantidad_facturas), 0) AS facturas,
              CAST(COALESCE(SUM(t.total), 0) AS DECIMAL(24,2)) AS suma ${desde}`,
      ),
      this.filas(
        sql`SELECT t.* ${desde}
            ORDER BY ${ordenGrilla(CAMPOS_RESUMEN_COMPRAS, c.orden, sql`t.anio ASC, t.mes ASC`, 't.anio ASC, t.mes ASC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    const r = resumen[0] ?? {};
    return {
      total: n(r.cnt),
      filas: filas.map(aFila),
      totales: { cantidadFacturas: n(r.facturas), total: texto(r.suma) ?? '0.00' },
    };
  }

  /**
   * Proveedores con facturas de compra para el selector (getTerceros), por nombre, máximo 50.
   * Corrige Dolibarr: Compras por proveedor no filtraba por entidad; `%` y `_` del texto son
   * literales.
   */
  async proveedores(entity: number, q: string): Promise<Array<{ id: number; nombre: string }>> {
    const busqueda = q.trim();
    const filas = await this.filas(
      sql`SELECT s.rowid AS id, s.nom AS nombre FROM ${sql.raw(`${P}societe`)} s
          WHERE s.fournisseur = 1 AND s.entity = ${entity}
            AND EXISTS (SELECT 1 FROM ${sql.raw(`${P}facture_fourn`)} ff WHERE ff.fk_soc = s.rowid)
            ${busqueda ? sql`AND s.nom LIKE ${`%${literalLike(busqueda)}%`}` : sql``}
          ORDER BY s.nom ASC, s.rowid ASC
          LIMIT 50`,
    );
    return filas.map((f) => ({ id: n(f.id), nombre: texto(f.nombre) ?? '' }));
  }
}
