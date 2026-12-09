import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

/**
 * Columnas del informe. Son las de la subconsulta agrupada `t` (año y mes), así que los filtros
 * y el orden se aplican sobre los totales, como en Dolibarr.
 */
export const CAMPOS_RESUMEN_VENTAS = {
  anio: { sql: 't.anio', tipo: 'numero' },
  mes: { sql: 't.mes', tipo: 'numero' },
  cantidadFacturas: { sql: 't.cantidad_facturas', tipo: 'numero' },
  totalFacturado: { sql: 't.total_facturado', tipo: 'numero' },
  promedioFactura: { sql: 't.promedio_factura', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoResumenVentas = keyof typeof CAMPOS_RESUMEN_VENTAS;

export interface ResumenVentasFila {
  anio: number;
  /** 1 a 12. */
  mes: number;
  mesNombre: string;
  cantidadFacturas: number;
  /** Textos decimales exactos (2 decimales). */
  totalFacturado: string;
  promedioFactura: string;
}

/**
 * Ventas por año y mes. Igual que custom/informes ResumenVentasApi::_getResumenVentasData:
 * facturas validadas o pagadas (fk_statut 1, 2) con fecha, sin las notas crédito de facturas
 * abandonadas (informesNoNCAbandonadas). Las notas crédito restan (su total es negativo).
 * Corrige el original: `entity = 1` fijo → la entidad del usuario; montos con DOUBLE → DECIMAL;
 * seleccionaba LPAD(MONTH()) y un CASE del mes agrupando por MONTH(), que MySQL rechaza con
 * ONLY_FULL_GROUP_BY (error 1055): aquí se agrupa por lo mismo que se selecciona y el nombre del
 * mes se arma en TypeScript (docs/pendientes-equipo.md).
 */
function agrupada(entity: number): SQL {
  return sql`SELECT YEAR(f.datef) AS anio, MONTH(f.datef) AS mes,
        COUNT(f.rowid) AS cantidad_facturas,
        CAST(SUM(f.total_ttc) AS DECIMAL(24,2)) AS total_facturado,
        CAST(SUM(f.total_ttc) / COUNT(f.rowid) AS DECIMAL(24,2)) AS promedio_factura
      FROM ${sql.raw(`${P}facture`)} f
      WHERE f.entity = ${entity}
        AND f.datef IS NOT NULL
        AND f.fk_statut IN (1, 2)
        AND NOT (f.type = 2 AND COALESCE(f.fk_facture_source, 0) IN (
          SELECT nc_ab.rowid FROM ${sql.raw(`${P}facture`)} nc_ab WHERE nc_ab.fk_statut = 3))
      GROUP BY YEAR(f.datef), MONTH(f.datef)`;
}

function aFila(f: Fila): ResumenVentasFila {
  const mes = n(f.mes);
  return {
    anio: n(f.anio),
    mes,
    mesNombre: MESES[mes - 1] ?? 'Desconocido',
    cantidadFacturas: n(f.cantidad_facturas),
    totalFacturado: texto(f.total_facturado) ?? '0.00',
    promedioFactura: texto(f.promedio_factura) ?? '0.00',
  };
}

/** Informe "Resumen de ventas" (solo lectura). */
@Injectable()
export class ResumenVentasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoResumenVentas>,
    entity: number,
  ): Promise<{ filas: ResumenVentasFila[]; total: number }> {
    const desde = sql`(${agrupada(entity)}) t`;
    const where = condicionesGrilla(CAMPOS_RESUMEN_VENTAS, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(sql`SELECT COUNT(*) AS total FROM ${desde} WHERE ${where}`),
      this.filas(
        sql`SELECT t.* FROM ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_RESUMEN_VENTAS, c.orden, sql`t.anio ASC, t.mes ASC`, 't.anio ASC, t.mes ASC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { total: n(conteo[0]?.total), filas: filas.map(aFila) };
  }
}
