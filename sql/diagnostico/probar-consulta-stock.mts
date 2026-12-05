/**
 * Prueba de SOLO LECTURA de Stock y almacenes de la aplicación web (ConsultaStockService) contra la
 * base de .env: bodegas, movimientos y existencias con filtros y orden, totales cruzados contra
 * SQL directo y tiempos de respuesta.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-consulta-stock.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultaStockRepositorio } =
  await import('../../libs/domain/src/inventario/consulta-stock.repositorio.js');
const { ConsultaStockService } =
  await import('../../libs/domain/src/inventario/consulta-stock.service.js');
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
});
const servicio = new ConsultaStockService(
  new ConsultaStockRepositorio(
    drizzle({ client: pool, schema: esquema, mode: 'default' }) as never,
  ),
);
const uno = async (s: string) => ((await pool.query(s))[0] as Array<Record<string, unknown>>)[0];
let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
const medir = async <T,>(f: () => Promise<T>): Promise<[T, number]> => {
  const t = Date.now();
  const r = await f();
  return [r, Date.now() - t];
};

const [res, msR] = await medir(() => servicio.resumen(1));
console.log('resumen', res, `${msR} ms`);

const [b, msB] = await medir(() => servicio.bodegas(1, { cantidad: 50 }));
const sumaB = await uno('SELECT COUNT(*) n FROM llx_entrepot');
revisar(`bodegas: ${b.total} (${msB} ms)`, b.total === Number(sumaB?.n), b.filas[0]);
console.log('  ', b.filas[0]);

const [m, msM] = await medir(() => servicio.movimientos(1, { cantidad: 50 }));
const nm = await uno('SELECT COUNT(*) n FROM llx_stock_mouvement');
revisar(
  `movimientos: ${m.total} de ${String(nm?.n)} (${msM} ms), más reciente primero`,
  m.total === Number(nm?.n) && m.filas[0]!.id >= m.filas[1]!.id,
);
console.log('  ', m.filas.find((f) => f.origen) ?? m.filas[0]);

const [mf, msMF] = await medir(() =>
  servicio.movimientos(1, {
    cantidad: 20,
    orden: { campo: 'fecha', descendente: true },
    filtros: [
      { campo: 'causa', operador: 'igual', valores: ['venta'] },
      { campo: 'contabilizado', operador: 'igual', valores: ['1'] },
      { campo: 'fecha', operador: 'mayorIgual', valores: ['2026-11-25'] },
    ],
  }),
);
const nv = await uno(
  "SELECT COUNT(*) n FROM llx_stock_mouvement WHERE origintype IN ('facture','commande') AND fk_origin > 0 AND datem >= '2026-11-25'",
);
revisar(
  `movimientos de venta contabilizados desde el 25: ${mf.total} (${msMF} ms)`,
  mf.total === Number(nv?.n),
  nv,
);
revisar(
  'origen con la referencia de la factura',
  mf.filas.every((f) => Boolean(f.origen)),
  mf.filas[0],
);

const [e, msE] = await medir(() =>
  servicio.existencias(1, {
    cantidad: 10,
    filtros: [{ campo: 'estado', operador: 'igual', valores: ['negativo'] }],
  }),
);
const neg = await uno('SELECT COUNT(*) n FROM llx_product_stock WHERE reel < 0');
revisar(`existencias negativas: ${e.total} (${msE} ms)`, e.total === Number(neg?.n), neg);
const [eo] = await medir(() =>
  servicio.existencias(1, { cantidad: 3, orden: { campo: 'valorCosto', descendente: true } }),
);
console.log('   mayor valor:', eo.filas[0]);
const errores: unknown[] = [];
try {
  await servicio.movimientos(1, { orden: { campo: 'origen', descendente: false } });
} catch (x) {
  errores.push(x);
}
revisar('ordenar por origen (subconsultas) se rechaza', errores.length === 1);
await pool.end();
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
