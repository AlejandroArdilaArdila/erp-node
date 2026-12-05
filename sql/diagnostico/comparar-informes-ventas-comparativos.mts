/**
 * Prueba de SOLO LECTURA del Comparativo de ventas año vs año y de Ventas mensuales por cliente
 * de la aplicación web contra el informe REAL de Dolibarr (custom/informes) sobre la misma base:
 * mismas filas, orden, conteo y totales.
 *  - erp-node: los repositorios reales con una conexión en `SET SESSION TRANSACTION READ ONLY`
 *    (cualquier escritura falla) y las constantes simuladas en memoria.
 *  - Dolibarr: php/informe-dolibarr.php (también en solo lectura).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-informes-ventas-comparativos.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConfigInformesRepositorio } =
  await import('../../libs/domain/src/informes/costos/config-informes.repositorio.js');
const { ConfigInformesService } =
  await import('../../libs/domain/src/informes/costos/config-informes.service.js');
const { ComparativoVentasRepositorio } =
  await import('../../libs/domain/src/informes/ventas/comparativo-ventas.repositorio.js');
const { ComparativoVentasService } =
  await import('../../libs/domain/src/informes/ventas/comparativo-ventas.service.js');
const { VentasMensualesClienteRepositorio } =
  await import('../../libs/domain/src/informes/ventas/ventas-mensuales-cliente.repositorio.js');
const { VentasMensualesClienteService } =
  await import('../../libs/domain/src/informes/ventas/ventas-mensuales-cliente.service.js');

const env = process.env;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectionLimit: 2,
});
// Toda conexión del pool en solo lectura, antes de usarse.
pool.on('connection', (c) => {
  (c as unknown as { query: (s: string) => void }).query('SET SESSION TRANSACTION READ ONLY');
});
const [[ro]] = (await pool.query('SELECT @@SESSION.transaction_read_only AS ro')) as unknown as [
  Array<{ ro: number }>,
];
if (Number(ro?.ro) !== 1) throw new Error('La conexión no quedó en solo lectura');

const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const filas = async (s: string) => (await pool.query(s))[0] as Array<Record<string, unknown>>;

const constantes = new Map<string, string>();
const config = new ConfigInformesService(new ConfigInformesRepositorio(db), {
  valores: async (nombres: string[]) =>
    new Map(nombres.filter((x) => constantes.has(x)).map((x) => [x, constantes.get(x)!])),
} as never);
const comparativo = new ComparativoVentasService(new ComparativoVentasRepositorio(db));
const mensuales = new VentasMensualesClienteService(
  new VentasMensualesClienteRepositorio(db),
  config,
);

const PHP = new URL('./php/informe-dolibarr.php', import.meta.url).pathname;
function dolibarr(clase: string, metodo: string, cuerpo: unknown) {
  const salida = execFileSync('php83', [PHP, clase, metodo, JSON.stringify(cuerpo), '{}'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    // stderr aparte: los avisos de PHP (phpoffice ausente) no tapan el resultado.
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TEMPORALES: '0' },
  });
  const linea = salida.trim().split('\n').pop() ?? '{}';
  return JSON.parse(linea) as Record<string, unknown>;
}

let fallas = 0;
let casos = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  casos++;
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
/** Igualdad numérica con tolerancia (null = null). */
const igual = (a: unknown, b: unknown, tol = 0.005) =>
  a === null || a === undefined || a === ''
    ? b === null || b === undefined || b === ''
    : b !== null && b !== undefined && Math.abs(Number(a) - Number(b)) < tol;
const sumar = (xs: Array<Record<string, unknown>>, k: string) =>
  xs.reduce((s, x) => s + Number(x[k] ?? 0), 0);

// ── Datos para los casos ──────────────────────────────────────────────────────────────────
const [rango] = await filas(
  `SELECT DATE_FORMAT(MIN(datef), '%Y-%m-%d') AS desde, DATE_FORMAT(MAX(datef), '%Y-%m-%d') AS hasta
   FROM llx_facture WHERE fk_statut IN (1, 2)`,
);
const desde = String(rango?.desde ?? '2026-01-01');
const hasta = String(rango?.hasta ?? '2026-12-31');
const anio = Number(hasta.slice(0, 4));
const mesesConVentas = (
  await filas(
    `SELECT DISTINCT MONTH(datef) AS m FROM llx_facture WHERE fk_statut IN (1, 2) AND YEAR(datef) = ${anio} ORDER BY m`,
  )
).map((f) => Number(f.m));
const catProducto = (
  await filas(
    `SELECT cp.fk_categorie AS id, COUNT(*) n FROM llx_categorie_product cp
     JOIN llx_facturedet fd ON fd.fk_product = cp.fk_product GROUP BY cp.fk_categorie ORDER BY n DESC LIMIT 2`,
  )
).map((f) => Number(f.id));
const catCliente = (
  await filas(
    `SELECT cs.fk_categorie AS id, COUNT(*) n FROM llx_categorie_societe cs
     JOIN llx_facture f ON f.fk_soc = cs.fk_soc GROUP BY cs.fk_categorie ORDER BY n DESC LIMIT 2`,
  )
).map((f) => Number(f.id));
const [marcas] = await filas(
  `SELECT SUM(se.asociado = 1) AS asociados, SUM(se.accionista = 1) AS accionistas
   FROM llx_societe_extrafields se WHERE se.fk_object IN (SELECT fk_soc FROM llx_facture)`,
);
const [nc] = await filas(
  `SELECT COUNT(*) AS n FROM llx_facture WHERE type = 2 AND fk_statut IN (1, 2)`,
);
console.log(
  `Periodo ${desde} a ${hasta}; meses ${mesesConVentas.join(',')}; categorías producto ${catProducto.join(',') || '—'}; ` +
    `categorías cliente ${catCliente.join(',') || '—'}; asociados ${String(marcas?.asociados ?? 0)}, ` +
    `accionistas ${String(marcas?.accionistas ?? 0)}; notas crédito ${String(nc?.n ?? 0)}\n`,
);

// ── Comparativo de ventas año vs año ──────────────────────────────────────────────────────
const camposPhp = (k: string) =>
  k === 'id'
    ? 'fila_id'
    : k === 'nombre'
      ? 'nombre_fila'
      : k === 'variacion'
        ? 'variacion_porcentual'
        : k
            .replace(/^anio(\d{4})Mes(\d+)$/, 'acum_year_$1_month_$2')
            .replace(/^anio(\d{4})$/, 'acum_year_$1');
interface CasoComparativo {
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}
const casosComparativo: CasoComparativo[] = [];
const ultimoMes = mesesConVentas.at(-1) ?? 12;
for (const modo of ['cliente', 'producto']) {
  for (const metrica of ['monto', 'cantidad']) {
    casosComparativo.push({
      nombre: `${modo}, ${metrica}, ${anio} vs ${anio - 1}, meses ${mesesConVentas.join(',')}`,
      php: { modo, metrica, years: [anio, anio - 1], months: mesesConVentas, take: 500 },
      nuevo: {
        cantidad: 500,
        parametros: { modo, metrica, anios: [anio - 1, anio], meses: mesesConVentas },
      },
    });
  }
}
const baseC = { years: [anio, anio - 1], months: mesesConVentas };
const baseN = { anios: [anio, anio - 1], meses: mesesConVentas };
casosComparativo.push(
  {
    nombre: `un solo año y un mes (${ultimoMes}), sin variación`,
    php: { years: [anio], months: [ultimoMes], take: 500 },
    nuevo: { cantidad: 500, parametros: { anios: [anio], meses: [ultimoMes] } },
  },
  {
    nombre: 'tres años, año completo, producto',
    php: {
      modo: 'producto',
      years: [anio, anio - 1, anio - 2],
      months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      take: 500,
    },
    nuevo: {
      cantidad: 500,
      parametros: {
        modo: 'producto',
        anios: [anio, anio - 1, anio - 2],
        meses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      },
    },
  },
  {
    nombre: 'orden por nombre descendente, página 2 de 5 (producto)',
    php: {
      ...baseC,
      modo: 'producto',
      take: 5,
      skip: 5,
      sorted: [{ name: 'nombre_fila', direction: 'descending' }],
    },
    nuevo: {
      desde: 5,
      cantidad: 5,
      orden: { campo: 'nombre', descendente: true },
      parametros: { ...baseN, modo: 'producto' },
    },
  },
  {
    nombre: `orden por el acumulado de ${anio} descendente (producto)`,
    php: {
      ...baseC,
      modo: 'producto',
      take: 500,
      sorted: [{ name: `acum_year_${anio}`, direction: 'descending' }],
    },
    nuevo: {
      cantidad: 500,
      orden: { campo: `anio${anio}`, descendente: true },
      parametros: { ...baseN, modo: 'producto' },
    },
  },
  {
    nombre: 'orden por variación ascendente (los "Nuevo" al final)',
    php: {
      ...baseC,
      take: 500,
      sorted: [{ name: 'variacion_porcentual', direction: 'ascending' }],
    },
    nuevo: { cantidad: 500, orden: { campo: 'variacion', descendente: false }, parametros: baseN },
  },
  {
    // "x": sin variantes con tilde. Con "a" la base (utf8mb4_general_ci) también encuentra "á",
    // como todas las grillas web; el original compara en PHP y no (4 filas menos hoy).
    nombre: 'filtro nombre contiene "x" (producto)',
    php: {
      ...baseC,
      modo: 'producto',
      take: 500,
      where: [
        {
          isComplex: true,
          condition: 'and',
          predicates: [{ field: 'nombre_fila', operator: 'contains', value: 'x' }],
        },
      ],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'nombre', operador: 'contiene', valores: ['x'] }],
      parametros: { ...baseN, modo: 'producto' },
    },
  },
  {
    nombre: `filtro acumulado ${anio} > 100000 (cliente)`,
    php: {
      ...baseC,
      take: 500,
      where: [{ field: `acum_year_${anio}`, operator: 'greaterthan', value: 100000 }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: `anio${anio}`, operador: 'mayor', valores: [100000] }],
      parametros: baseN,
    },
  },
  {
    nombre: 'tipo de cliente asociado',
    php: { ...baseC, take: 500, tipo_cliente: 'asociado' },
    nuevo: { cantidad: 500, parametros: { ...baseN, tipoCliente: 'asociado' } },
  },
  {
    nombre: 'tipo de cliente asociado y accionista (producto)',
    php: { ...baseC, modo: 'producto', take: 500, tipo_cliente: 'asociado_accionista' },
    nuevo: {
      cantidad: 500,
      parametros: { ...baseN, modo: 'producto', tipoCliente: 'asociado_accionista' },
    },
  },
);
if (catCliente.length) {
  casosComparativo.push({
    nombre: `categorías de cliente ${catCliente.join(',')}`,
    php: { ...baseC, take: 500, categorias_ids: catCliente },
    nuevo: { cantidad: 500, parametros: { ...baseN, categorias: catCliente } },
  });
}
for (const caso of casosComparativo) {
  const real = dolibarr('comparativoVentasYvY', 'listVentasComparativo', caso.php);
  const nuevo = await comparativo.consultar(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
  const idsReal = filasReal.map((f) => Number(f.fila_id));
  const idsNuevo = nuevo.filas.map((f) => f.id);
  if (idsReal.join() !== idsNuevo.join()) {
    const i = idsReal.findIndex((x, j) => x !== idsNuevo[j]);
    diferencias.push({
      orden: { i, real: idsReal.slice(i, i + 4), nuevo: idsNuevo.slice(i, i + 4) },
    });
  }
  const porId = new Map(nuevo.filas.map((f) => [f.id, f as unknown as Record<string, unknown>]));
  for (const fr of filasReal) {
    const fn = porId.get(Number(fr.fila_id));
    if (!fn) continue;
    for (const k of Object.keys(fn)) {
      const kp = camposPhp(k);
      const ok =
        k === 'nombre'
          ? String(fr[kp] ?? '') === String(fn[k] ?? '')
          : k === 'id' || igual(fr[kp], fn[k], 0.051);
      if (!ok) diferencias.push({ fila: fr.fila_id, campo: k, real: fr[kp], nuevo: fn[k] });
    }
    if (diferencias.length > 5) break;
  }
  // Totales: con todas las filas en la página, la suma de las filas de Dolibarr.
  if (filasReal.length === Number(real.count)) {
    for (const [k, v] of Object.entries(nuevo.totales)) {
      if (k === 'variacion') continue;
      const s = sumar(filasReal, camposPhp(k));
      if (!igual(s, v, 0.011)) diferencias.push({ totales: k, real: s, nuevo: v });
    }
  }
  const meta = real.metadata as Record<string, unknown> | undefined;
  if (
    meta &&
    (String(meta.years) !== String(nuevo.anios) || String(meta.months) !== String(nuevo.meses))
  ) {
    diferencias.push({ metadata: [meta, { anios: nuevo.anios, meses: nuevo.meses }] });
  }
  revisar(
    `Comparativo: ${caso.nombre} (${nuevo.total} filas)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}
{
  const real = dolibarr('comparativoVentasYvY', 'getCategorias', {});
  const nuevo = await comparativo.categorias(1);
  const r = (real.categorias as Array<Record<string, unknown>>) ?? [];
  revisar(
    `Comparativo: categorías de cliente (${nuevo.length})`,
    r.map((c) => `${String(c.id)}:${String(c.label)}`).join() ===
      nuevo.map((c) => `${c.id}:${c.label}`).join(),
    { real: r.slice(0, 3), nuevo: nuevo.slice(0, 3) },
  );
}

// ── Ventas mensuales por cliente ──────────────────────────────────────────────────────────
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const PARES: Array<[string, string]> = [
  ...MESES.map((m): [string, string] => [m, `ventas_${m}`]),
  ['total', 'total_anual'],
  ['porcentajeParticipacion', 'porcentaje_participacion'],
  ['valorPonderado', 'valor_ponderado'],
  ['porcentajePonderado', 'porcentaje_ponderado'],
];
const php = (k: string) => PARES.find(([n]) => n === k)?.[1] ?? k;
interface CasoMensual {
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}
const casosMensuales: CasoMensual[] = [
  {
    nombre: `año ${anio}`,
    php: { year: anio, take: 500 },
    nuevo: { cantidad: 500, parametros: { anio } },
  },
  {
    nombre: `rango ${desde} a ${hasta}`,
    php: { mode: 'range', startDate: desde, endDate: hasta, take: 500 },
    nuevo: { cantidad: 500, parametros: { modo: 'rango', fechaDesde: desde, fechaHasta: hasta } },
  },
  {
    nombre: `rango de un día (${hasta}, el día final incluido)`,
    php: { mode: 'range', startDate: hasta, endDate: hasta, take: 500 },
    nuevo: { cantidad: 500, parametros: { modo: 'rango', fechaDesde: hasta, fechaHasta: hasta } },
  },
  {
    nombre: 'orden por cliente ascendente, página 2 de 3',
    php: { year: anio, take: 3, skip: 3, sorted: [{ name: 'cliente', direction: 'ascending' }] },
    nuevo: {
      desde: 3,
      cantidad: 3,
      orden: { campo: 'cliente', descendente: false },
      parametros: { anio },
    },
  },
  {
    nombre: `orden por ${MESES[ultimoMes - 1]} descendente`,
    php: {
      year: anio,
      take: 500,
      sorted: [{ name: `ventas_${MESES[ultimoMes - 1]}`, direction: 'descending' }],
    },
    nuevo: {
      cantidad: 500,
      orden: { campo: MESES[ultimoMes - 1], descendente: true },
      parametros: { anio },
    },
  },
  {
    nombre: 'orden por % ponderado ascendente (= por total)',
    php: {
      year: anio,
      take: 500,
      sorted: [{ name: 'porcentaje_ponderado', direction: 'ascending' }],
    },
    nuevo: {
      cantidad: 500,
      orden: { campo: 'porcentajePonderado', descendente: false },
      parametros: { anio },
    },
  },
  {
    nombre: 'filtro cliente contiene "a"',
    php: {
      year: anio,
      take: 500,
      where: [
        {
          isComplex: true,
          condition: 'and',
          predicates: [{ field: 'cliente', operator: 'contains', value: 'a' }],
        },
      ],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'cliente', operador: 'contiene', valores: ['a'] }],
      parametros: { anio },
    },
  },
  {
    nombre: 'filtro total > 100000 (HAVING: no cambia el total general)',
    php: {
      year: anio,
      take: 500,
      where: [{ field: 'total_anual', operator: 'greaterthan', value: 100000 }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'total', operador: 'mayor', valores: [100000] }],
      parametros: { anio },
    },
  },
  {
    nombre: 'filtro % participación > 1 (sobre las filas calculadas)',
    php: {
      year: anio,
      take: 500,
      where: [{ field: 'porcentaje_participacion', operator: 'greaterthan', value: 1 }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'porcentajeParticipacion', operador: 'mayor', valores: [1] }],
      parametros: { anio },
    },
  },
  {
    nombre: 'tipo de cliente accionista',
    php: { year: anio, take: 500, tipo_cliente: 'accionista' },
    nuevo: { cantidad: 500, parametros: { anio, tipoCliente: 'accionista' } },
  },
];
if (catProducto.length) {
  casosMensuales.push({
    nombre: `categorías de producto ${catProducto.join(',')}`,
    php: { year: anio, take: 500, categorias_ids: catProducto },
    nuevo: { cantidad: 500, parametros: { anio, categorias: catProducto } },
  });
}
for (const caso of casosMensuales) {
  const real = dolibarr('ventasgeneralesclientes', 'listVentasCliente', caso.php);
  const nuevo = await mensuales.consultar(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
  const idsReal = filasReal.map((f) => Number(f.cliente_id));
  const idsNuevo = nuevo.filas.map((f) => f.idTercero);
  if (idsReal.join() !== idsNuevo.join()) {
    const i = idsReal.findIndex((x, j) => x !== idsNuevo[j]);
    diferencias.push({
      orden: { i, real: idsReal.slice(i, i + 4), nuevo: idsNuevo.slice(i, i + 4) },
    });
  }
  const porId = new Map(
    nuevo.filas.map((f) => [f.idTercero, f as unknown as Record<string, unknown>]),
  );
  for (const fr of filasReal) {
    const fn = porId.get(Number(fr.cliente_id));
    if (!fn) continue;
    for (const k of ['nit', 'cliente']) {
      if (String(fr[k] ?? '') !== String(fn[k] ?? ''))
        diferencias.push({ fila: fr.cliente_id, campo: k });
    }
    for (const [k, kp] of PARES) {
      const tol = k.startsWith('porcentaje') ? 0.000002 : 0.005;
      if (!igual(fr[kp], fn[k], tol))
        diferencias.push({ fila: fr.cliente_id, campo: k, real: fr[kp], nuevo: fn[k] });
    }
    if (diferencias.length > 5) break;
  }
  if (filasReal.length === Number(real.count)) {
    for (const k of [...MESES, 'total', 'valorPonderado']) {
      const s = sumar(filasReal, php(k));
      const v = (nuevo.totales as Record<string, string>)[k];
      if (!igual(s, v, 0.011)) diferencias.push({ totales: k, real: s, nuevo: v });
    }
  }
  revisar(
    `Mensuales: ${caso.nombre} (${nuevo.total} filas)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}
{
  const real = dolibarr('ventasgeneralesclientes', 'getCategorias', {});
  const nuevo = await mensuales.categorias(1);
  const r = (real.categorias as Array<Record<string, unknown>>) ?? [];
  revisar(
    `Mensuales: categorías de producto (${nuevo.length})`,
    r.map((c) => `${String(c.id)}:${String(c.label)}`).join() ===
      nuevo.map((c) => `${c.id}:${c.label}`).join(),
    { real: r.slice(0, 3), nuevo: nuevo.slice(0, 3) },
  );
}

console.log(`\n${casos - fallas}/${casos} casos iguales.`);
await pool.end();
process.exit(fallas ? 1 : 0);
