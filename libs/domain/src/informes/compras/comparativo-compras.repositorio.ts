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
import {
  condicionCategoriasProducto,
  condicionProductosCompras,
  condicionTipoProveedor,
  n,
  noNcAbandonadasCompra,
  type OpcionesCompras,
  type ParametrosComparativoCompras,
  texto,
} from './filtros-compras.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;

/** Años (del más reciente al más antiguo) y meses (ascendentes) sin repetir, como el original. */
export function periodosComparativo(p: ParametrosComparativoCompras): {
  anios: number[];
  meses: number[];
} {
  return {
    anios: [...new Set(p.anios)].sort((a, b) => b - a),
    meses: [...new Set(p.meses)].sort((a, b) => a - b),
  };
}

const VARIACION_ORDEN = (act: string, ant: string) =>
  `(CASE WHEN ${ant} <> 0 THEN (${act} - ${ant}) / ${ant} * 100 WHEN ${act} > 0 THEN 1e300 ELSE 0 END)`;

/**
 * Columnas de la grilla, que dependen de los años y meses pedidos (enteros ya validados): `nombre`,
 * `anio2026` (acumulado del año), `anio2026mes3` (un mes) y, con dos años o más, `variacion` (%
 * del año más reciente contra el anterior; "Nuevo" ordena y filtra como el mayor valor).
 */
export function camposComparativo(p: ParametrosComparativoCompras): Record<string, CampoGrilla> {
  const { anios, meses } = periodosComparativo(p);
  const campos: Record<string, CampoGrilla> = { nombre: { sql: 'c.nombre', tipo: 'texto' } };
  for (const a of anios) {
    campos[`anio${a}`] = { sql: `c.a${a}`, tipo: 'numero' };
    for (const m of meses) campos[`anio${a}mes${m}`] = { sql: `c.a${a}m${m}`, tipo: 'numero' };
  }
  if (anios.length >= 2) {
    campos.variacion = { sql: VARIACION_ORDEN(`c.a${anios[0]}`, `c.a${anios[1]}`), tipo: 'numero' };
  }
  return campos;
}

export interface ComparativoComprasFila {
  /** Producto o proveedor, según el modo. */
  id: number;
  /** "ref - etiqueta" del producto o nombre del proveedor. */
  nombre: string | null;
  /** Acumulado de cada año (clave: el año). Textos decimales con 2 decimales. */
  anios: Record<string, string>;
  /** Valor de cada año y mes (clave: 'año-mes', p. ej. '2026-3'). */
  meses: Record<string, string>;
  /**
   * Solo con dos años o más: % del año más reciente contra el anterior (1 decimal); null = "Nuevo"
   * (sin compras el año anterior).
   */
  variacionPorcentual?: string | null;
}

export interface TotalesComparativoCompras {
  anios: Record<string, string>;
  meses: Record<string, string>;
  variacionPorcentual?: string | null;
}

/**
 * Informe "Comparativo de compras año vs año" (solo lectura): por producto o por proveedor, la
 * cantidad comprada o el monto (total con IVA de la línea) de cada año y mes elegidos, con la
 * variación del año más reciente contra el anterior. Igual que custom/informes
 * ComparativoComprasYvYApi::listComprasComparativo.
 *
 * Corrige Dolibarr: entidad 1 fija (ahora la del usuario); las notas crédito sumaban su cantidad o
 * su monto como una compra (ahora restan); el orden y la paginación en SQL (el original traía todas
 * las filas a PHP).
 */
@Injectable()
export class ComparativoComprasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<string>,
    entity: number,
    p: ParametrosComparativoCompras,
    o: OpcionesCompras,
  ): Promise<{
    filas: ComparativoComprasFila[];
    total: number;
    totales: TotalesComparativoCompras;
  }> {
    const { anios, meses } = periodosComparativo(p);
    const campos = camposComparativo(p);
    const campo = p.metrica === 'monto' ? 'fd.total_ttc' : 'fd.qty';
    const valor = `IF(f.type = 2, -ABS(${campo}), ${campo})`;
    const columnas: string[] = [];
    for (const a of anios) {
      columnas.push(
        `COALESCE(ROUND(SUM(CASE WHEN YEAR(f.datef) = ${a} THEN ${valor} ELSE 0 END), 2), 0) AS a${a}`,
      );
      for (const m of meses) {
        columnas.push(
          `COALESCE(ROUND(SUM(CASE WHEN YEAR(f.datef) = ${a} AND MONTH(f.datef) = ${m} THEN ${valor} ELSE 0 END), 2), 0) AS a${a}m${m}`,
        );
      }
    }
    const base =
      p.modo === 'proveedor'
        ? {
            fila: sql`s.rowid AS id, s.nom AS nombre`,
            desde: sql`${t('societe')} s
              JOIN ${t('facture_fourn')} f ON f.fk_soc = s.rowid
              JOIN ${t('facture_fourn_det')} fd ON fd.fk_facture_fourn = f.rowid
              LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid`,
            donde: sql`s.entity = ${entity} AND s.fournisseur = 1`,
            grupo: sql`s.rowid, s.nom`,
          }
        : {
            fila: sql`p.rowid AS id, CONCAT(p.ref, ' - ', p.label) AS nombre`,
            desde: sql`${t('product')} p
              JOIN ${t('facture_fourn_det')} fd ON fd.fk_product = p.rowid
              JOIN ${t('facture_fourn')} f ON f.rowid = fd.fk_facture_fourn
              LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
              LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid`,
            donde: sql`p.entity = ${entity}`,
            grupo: sql`p.rowid, p.ref, p.label`,
          };
    const lista = (v: number[]) => sql.raw(v.join(', '));
    const agrupada = sql`SELECT ${base.fila}, ${sql.raw(columnas.join(',\n          '))}
        FROM ${base.desde}
        WHERE ${base.donde}
          AND f.fk_statut IN (1, 2) AND ${noNcAbandonadasCompra('f')} AND f.entity = ${entity}
          AND f.datef >= CAST(${`${Math.min(...anios)}-01-01`} AS DATE)
          AND f.datef < CAST(${`${Math.max(...anios) + 1}-01-01`} AS DATE)
          AND YEAR(f.datef) IN (${lista(anios)}) AND MONTH(f.datef) IN (${lista(meses)})
          ${condicionCategoriasProducto(p.categorias, 'fd.fk_product')}
          ${condicionTipoProveedor(p.tipoProveedor)}
          ${condicionProductosCompras('fd.fk_product', o)}
        GROUP BY ${base.grupo}
        HAVING ${sql.raw(anios.map((a) => `a${a} <> 0`).join(' OR '))}`;
    const desde = sql`FROM (${agrupada}) c WHERE ${condicionesGrilla(campos, c.filtros)}`;

    const claves = [
      ...anios.map((a) => `a${a}`),
      ...anios.flatMap((a) => meses.map((m) => `a${a}m${m}`)),
    ];
    const sumas = (sobre: string) =>
      sql.raw(
        claves
          .map((k) => `CAST(COALESCE(SUM(c.${k})${sobre}, 0) AS DECIMAL(24,2)) AS sum_${k}`)
          .join(', '),
      );
    const pagina = await this.filas(
      sql`SELECT c.id, c.nombre,
            ${sql.raw(claves.map((k) => `CAST(c.${k} AS DECIMAL(24,2)) AS ${k}`).join(', '))},
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(campos, c.orden, sql`c.nombre ASC, c.id ASC`, 'c.nombre ASC, c.id ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};

    const cero = (v: unknown) => texto(v) ?? '0.00';
    const valores = (f: Fila, prefijo: string) => ({
      anios: Object.fromEntries(anios.map((a) => [String(a), cero(f[`${prefijo}a${a}`])])),
      meses: Object.fromEntries(
        anios.flatMap((a) => meses.map((m) => [`${a}-${m}`, cero(f[`${prefijo}a${a}m${m}`])])),
      ),
    });
    const conVariacion = <T extends { anios: Record<string, string> }>(
      v: T,
    ): T & { variacionPorcentual?: string | null } =>
      anios.length >= 2
        ? {
            ...v,
            variacionPorcentual: variacion(v.anios[String(anios[0])], v.anios[String(anios[1])]),
          }
        : v;
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) =>
        conVariacion({ id: n(f.id), nombre: texto(f.nombre), ...valores(f, '') }),
      ),
      totales: conVariacion(valores(resumen, 'sum_')),
    };
  }
}

/**
 * Variación % del año reciente contra el anterior, 1 decimal (en centésimas enteras para no usar
 * float con el dinero): anterior ≠ 0 → (actual − anterior) / anterior × 100; anterior 0 y actual
 * positivo → null ("Nuevo"); si no, 0.
 */
export function variacion(actual = '0', anterior = '0'): string | null {
  const ac = centesimas(actual);
  const an = centesimas(anterior);
  if (an === 0n) return ac > 0n ? null : '0.0';
  // Décimas de %: (ac − an) × 1000 / an, redondeado al entero más cercano (mitad lejos de cero).
  const num = (ac - an) * 1000n;
  const den = an < 0n ? -an : an;
  const signo = num < 0n !== an < 0n ? -1n : 1n;
  const abs = num < 0n ? -num : num;
  const decimas = ((abs * 2n + den) / (den * 2n)) * signo;
  const absD = decimas < 0n ? -decimas : decimas;
  return `${decimas < 0n ? '-' : ''}${absD / 10n}.${absD % 10n}`;
}

/** '1234.56' → 123456n (los valores ya vienen con 2 decimales). */
function centesimas(v: string): bigint {
  const neg = v.startsWith('-');
  const [ent = '0', dec = ''] = (neg ? v.slice(1) : v).split('.');
  const r = BigInt(ent || '0') * 100n + BigInt((dec + '00').slice(0, 2));
  return neg ? -r : r;
}
