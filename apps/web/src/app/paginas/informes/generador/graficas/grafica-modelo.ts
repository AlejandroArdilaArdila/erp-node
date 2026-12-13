/**
 * Gráficas de una consulta (payload.charts, como se guardaban antes): título, tipo, la columna de
 * categorías (eje X) y las series (eje Y). Las filas con la misma categoría se suman.
 */

export type TipoGrafica =
  | 'column'
  | 'column3d'
  | 'bar'
  | 'bar3d'
  | 'line'
  | 'spline'
  | 'area'
  | 'area3d'
  | 'areaspline'
  | 'pie'
  | 'pie3d'
  | 'pie-donut'
  | 'pie-donut3d'
  | 'scatter'
  | 'scatter3d';

export interface Grafica {
  titulo: string;
  tipo: TipoGrafica;
  /** Columna de las categorías; '' = una barra por fila. */
  categoria: string;
  series: string[];
  mostrarValores: boolean;
  mostrarEnInforme: boolean;
}

export const TIPOS_GRAFICA: Array<{ valor: TipoGrafica; texto: string }> = [
  { valor: 'column', texto: 'Columnas' },
  { valor: 'column3d', texto: 'Columnas 3D' },
  { valor: 'bar', texto: 'Barras' },
  { valor: 'bar3d', texto: 'Barras 3D' },
  { valor: 'line', texto: 'Líneas' },
  { valor: 'spline', texto: 'Curvas' },
  { valor: 'area', texto: 'Área' },
  { valor: 'area3d', texto: 'Área 3D' },
  { valor: 'areaspline', texto: 'Área curva' },
  { valor: 'pie', texto: 'Torta' },
  { valor: 'pie3d', texto: 'Torta 3D' },
  { valor: 'pie-donut', texto: 'Dona' },
  { valor: 'pie-donut3d', texto: 'Dona 3D' },
  { valor: 'scatter', texto: 'Dispersión' },
  { valor: 'scatter3d', texto: 'Dispersión 3D' },
];

/** Cómo se dibuja: plano, 3D (columnas/barras) o circular (torta/dona, plana o 3D). */
export interface ClaseGrafica {
  circular: boolean;
  dona: boolean;
  /** Solo columnas, barras, torta y dona tienen versión 3D; área y dispersión 3D salen planas. */
  tresD: boolean;
  /** Tipo de serie plana de Syncfusion. */
  serie: 'Column' | 'Bar' | 'Line' | 'Spline' | 'Area' | 'SplineArea' | 'Scatter';
  dispersion: boolean;
}

export function claseGrafica(tipo: TipoGrafica): ClaseGrafica {
  const tresD = tipo.endsWith('3d');
  const base = tipo.replace(/3d$/, '');
  const circular = base === 'pie' || base === 'pie-donut';
  const serie: ClaseGrafica['serie'] =
    base === 'bar'
      ? 'Bar'
      : base === 'line'
        ? 'Line'
        : base === 'spline'
          ? 'Spline'
          : base === 'area'
            ? 'Area'
            : base === 'areaspline'
              ? 'SplineArea'
              : base === 'scatter'
                ? 'Scatter'
                : 'Column';
  return {
    circular,
    dona: base === 'pie-donut',
    tresD: tresD && (circular || base === 'column' || base === 'bar'),
    serie,
    dispersion: base === 'scatter',
  };
}

const TIPOS = new Set(TIPOS_GRAFICA.map((t) => t.valor));

/** Las gráficas guardadas, con sus valores por defecto. */
export function normalizarGraficas(x: unknown): Grafica[] {
  if (!Array.isArray(x)) return [];
  return x
    .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object')
    .slice(0, 30)
    .map((g, i) => ({
      titulo: typeof g['titulo'] === 'string' ? g['titulo'].slice(0, 100) : `Gráfica ${i + 1}`,
      tipo: TIPOS.has(g['tipo'] as TipoGrafica) ? (g['tipo'] as TipoGrafica) : 'column',
      categoria: typeof g['categoria'] === 'string' ? g['categoria'] : '',
      series: Array.isArray(g['series'])
        ? (g['series'] as unknown[]).filter((s): s is string => typeof s === 'string')
        : [],
      mostrarValores: g['mostrarValores'] === true,
      mostrarEnInforme: g['mostrarEnInforme'] === true,
    }));
}

/**
 * Número de un valor con formato local: "1.234,56", "1,234.56", "1234,5", "$ 1.000"; null si no
 * es número.
 */
export function aNumero(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (s === '' || s === '-') return null;
  s = s.replace(/[\s$€£¥₡₽¢]/g, '');
  const coma = s.includes(',');
  const punto = s.includes('.');
  if (coma && punto) {
    s =
      s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
  } else if (coma) {
    const partes = s.split(',');
    s = partes.length > 2 || partes[1].length === 3 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (punto && s.split('.').length > 2) {
    s = s.replace(/\./g, '');
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Columnas con números en al menos el 80 % de sus valores no vacíos. */
export function columnasNumericas(
  columnas: string[],
  filas: Array<Record<string, unknown>>,
): string[] {
  return columnas.filter((c) => {
    let total = 0;
    let numeros = 0;
    for (const f of filas) {
      const v = f[c];
      if (v === null || v === undefined || v === '') continue;
      total++;
      if (aNumero(v) !== null) numeros++;
    }
    return total > 0 && numeros / total >= 0.8;
  });
}

export interface PuntoGrafica {
  x: string | number;
  y: number | null;
}

export interface DatosGrafica {
  series: Array<{ nombre: string; puntos: PuntoGrafica[] }>;
}

/**
 * Los puntos de la gráfica: con categoría, se agrupa y se suman las series (sin categorías
 * repetidas); sin categoría, un punto por fila; en dispersión, cada fila es un par X/Y.
 * `filas` usa los nombres de las columnas como claves.
 */
export function datosGrafica(g: Grafica, filas: Array<Record<string, unknown>>): DatosGrafica {
  const c = claseGrafica(g.tipo);
  const series = c.circular ? g.series.slice(0, 1) : g.series;
  if (c.dispersion) {
    return {
      series: series.map((s) => ({
        nombre: s,
        puntos: filas
          .map((f, i) => ({
            x: (g.categoria ? aNumero(f[g.categoria]) : null) ?? i,
            y: aNumero(f[s]),
          }))
          .filter((p) => p.y !== null),
      })),
    };
  }
  if (!g.categoria) {
    return {
      series: series.map((s) => ({
        nombre: s,
        puntos: filas.map((f, i) => ({
          x: c.circular ? `${s} #${i + 1}` : String(i + 1),
          y: c.circular ? (aNumero(f[s]) ?? 0) : aNumero(f[s]),
        })),
      })),
    };
  }
  const orden: string[] = [];
  const sumas = new Map<string, Record<string, number>>();
  for (const f of filas) {
    const v = f[g.categoria];
    const cat = v === null || v === undefined || v === '' ? '(vacío)' : String(v);
    let acc = sumas.get(cat);
    if (!acc) {
      acc = {};
      sumas.set(cat, acc);
      orden.push(cat);
    }
    for (const s of series) {
      const n = aNumero(f[s]);
      if (n !== null) acc[s] = (acc[s] ?? 0) + n;
    }
  }
  return {
    series: series.map((s) => ({
      nombre: s,
      puntos: orden.map((cat) => ({ x: cat, y: sumas.get(cat)![s] ?? 0 })),
    })),
  };
}

/** Una gráfica nueva: la primera columna de texto como categoría y la primera numérica como serie. */
export function graficaNueva(
  n: number,
  columnas: string[],
  filas: Array<Record<string, unknown>>,
): Grafica {
  const numericas = columnasNumericas(columnas, filas);
  const texto = columnas.filter((c) => !numericas.includes(c));
  return {
    titulo: `Gráfica ${n}`,
    tipo: 'column',
    categoria: texto[0] ?? columnas[0] ?? '',
    series: numericas.slice(0, 1),
    mostrarValores: false,
    mostrarEnInforme: false,
  };
}
