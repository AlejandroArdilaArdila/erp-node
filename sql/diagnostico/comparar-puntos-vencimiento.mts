/**
 * Compara el vencimiento de puntos en TypeScript (PuntosService.vencerTodos y
 * PuntosRepositorio.actualizar con VENTA_POS_NATIVA) con sp_pos_actualizar_puntos_fidelizacion:
 * cada uno en su copia (COPIA_SP / COPIA_TS, idénticas), con la misma fecha de sesión. Siembra
 * en las dos copias los mismos lotes (vencidos, futuros, del mismo día, estados 1 a 4, resumen
 * sin lotes, lotes sin resumen, dos resúmenes del mismo cliente) y compara las tablas después de
 * cada rama: 0 (lote), un cliente y todos (-1). ESCRIBE: solo copias.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_esp COPIA_TS=mercaboy_prueba_ets \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-puntos-vencimiento.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { PuntosRepositorio } = await import('../../libs/domain/src/terceros/puntos.repositorio.js');
const { PuntosService } = await import('../../libs/domain/src/terceros/puntos.service.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { actualizarPuntosCliente } =
  await import('../../libs/domain/src/facturacion/venta-pos-pasos.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error('COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba").');
}
// Una sola conexión por lado: SET timestamp vale para todo lo que corre después.
const pool = (database: string) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    connectionLimit: 1,
    charset: 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
const poolSp = pool(copiaSp);
const poolTs = pool(copiaTs);
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];

const db = drizzle({ client: poolTs, schema: esquema, mode: 'default' }) as never;
const config = { ventaPosNativa: true } as never;
const repo = new PuntosRepositorio(db, config);
const servicio = new PuntosService(
  repo,
  new TransaccionesLegado(db, poolTs as never),
  { ahora: () => new Date() },
  config,
);

const T = 1_796_040_000; // 2026-11-30 en Bogotá
async function sembrar() {
  for (const p of [poolSp, poolTs]) {
    await q(p, 'SET timestamp = ?', [T]);
    await q(p, 'DELETE FROM llx_pos_puntos_fidelizacion_detalle');
    await q(p, 'DELETE FROM llx_pos_puntos_fidelizacion');
    // Resúmenes: 1 a 6; el 6 con dos filas; el 7 solo con lotes; el 8 con fecha pasada y sin lotes.
    await q(
      p,
      `INSERT INTO llx_pos_puntos_fidelizacion (fk_client, historico_puntos, puntos_acomulados, puntos_vencidos, proximos_vencer, fecha_vencimiento) VALUES
      (1, 100, 99, 0, 0, '2026-11-01 00:00:00'), (2, 50, 50, 0, 0, '2026-12-31 00:00:00'), (3, 10, 10, 0, 0, NULL),
      (4, 0, 7, 7, 7, '2026-12-05 10:00:00'), (5, 30, 30, 0, 0, '2026-11-29 23:59:59'),
      (6, 20, 20, 0, 0, '2026-11-01 00:00:00'), (6, 20, 1, 0, 0, NULL), (8, 0, 5, 0, 5, '2026-10-01 00:00:00'),
      (9, 40, 40, 0, 0, '2027-01-15 00:00:00')`,
    );
    await q(
      p,
      `INSERT INTO llx_pos_puntos_fidelizacion_detalle (fk_facture, fk_client, fecha, fecha_vencimiento, cantidad_puntos,
       puntos_restante, total_compra, estado, puntos_redimidos, puntos_vencido) VALUES
      (1, 1, '2026-01-01', '2026-11-29 23:59:59', 40, 40, 4000, 1, 0, 0),
      (2, 1, '2026-02-01', '2026-11-30 00:00:00', 30, 25, 3000, 4, 5, 0),
      (3, 1, '2026-03-01', '2026-12-31 10:00:00', 20, 20, 2000, 1, 0, 0),
      (4, 1, '2026-03-02', '2026-12-31 18:00:00', 10, 10, 1000, 4, 0, 0),
      (5, 1, '2026-03-03', '2027-01-01 00:00:00', 9, 9, 900, 1, 0, 0),
      (6, 2, '2026-01-01', '2026-10-01 00:00:00', 50, 0, 5000, 3, 50, 0),
      (7, 2, '2026-01-02', '2026-12-31 00:00:00', 50, 50, 5000, 1, 0, 0),
      (8, 3, '2026-01-01', NULL, 10, 10, 1000, 1, 0, 0),
      (9, 4, '2026-01-01', '2026-11-15 00:00:00', 7, 7, 700, 2, 0, 3),
      (10, 5, '2026-01-01', '2026-11-29 08:00:00', 30, 30, 3000, 4, 0, 0),
      (11, 6, '2026-01-01', '2026-11-20 00:00:00', 20, 20, 2000, 1, 0, 0),
      (12, 7, '2026-01-01', '2026-11-20 00:00:00', 15, 15, 1500, 1, 0, 0),
      (13, 9, '2026-01-01', '2027-01-15 00:00:00', 40, 40, 4000, 1, 0, 0),
      (14, 9, '2026-01-02', '2027-01-15 12:00:00', 5, 5, 500, 5, 0, 0)`,
    );
  }
}
await sembrar();

const tablas: Array<[string, string]> = [
  ['llx_pos_puntos_fidelizacion', 'id'],
  ['llx_pos_puntos_fidelizacion_detalle', 'id'],
];
const comparar = async (paso: string) => {
  const distintas: string[] = [];
  let filas = 0;
  for (const [tabla, orden] of tablas) {
    const a = await q(poolSp, `SELECT * FROM ${tabla} ORDER BY ${orden}`);
    const b = await q(poolTs, `SELECT * FROM ${tabla} ORDER BY ${orden}`);
    filas += a.length;
    if (a.length !== b.length)
      distintas.push(`${tabla}: ${a.length} filas en SP, ${b.length} en TS`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      for (const k of Object.keys(a[i] ?? {})) {
        if (JSON.stringify(a[i]?.[k]) !== JSON.stringify(b[i]?.[k])) {
          distintas.push(
            `${tabla} #${String(a[i]?.[orden])} ${k}: SP=${JSON.stringify(a[i]?.[k])} TS=${JSON.stringify(b[i]?.[k])}`,
          );
        }
      }
    }
  }
  for (const d of distintas) console.log(`DISTINTO (${paso}) ${d}`);
  console.log(`${paso}: ${filas} filas, ${distintas.length} diferencias.`);
  return distintas.length;
};

let total = 0;
// Rama 0 (lote de la búsqueda de clientes).
await q(poolSp, 'CALL sp_pos_actualizar_puntos_fidelizacion(0)');
await servicio.vencerTodos();
total += await comparar('lote (0)');
// Un cliente, después de mover la fecha (más lotes vencen) y en uno sin resumen.
for (const p of [poolSp, poolTs]) await q(p, 'SET timestamp = ?', [T + 40 * 86400]);
for (const id of [1, 7, 9, 3]) {
  await q(poolSp, 'CALL sp_pos_actualizar_puntos_fidelizacion(?)', [id]);
  await repo.actualizarFueraDeTransaccion(id);
}
total += await comparar('un cliente (1, 7, 9, 3) 40 días después');
// Todos (-1): el procedimiento recalcula a todos los que tienen resumen.
await q(poolSp, 'CALL sp_pos_actualizar_puntos_fidelizacion(-1)');
const hoy = await repo.hoy();
await repo.recalcular(db, await repo.clientesPorActualizar(-1, hoy), hoy);
total += await comparar('todos (-1)');
// La venta (facturacion/venta-pos-pasos.ts) con p_socid 0 y NULL, sobre datos sembrados de nuevo.
await sembrar();
const venta = (socid: unknown) =>
  new ConsultasPdoLegado(poolTs as never).sesion((s) => actualizarPuntosCliente(s, socid));
await q(poolSp, 'CALL sp_pos_actualizar_puntos_fidelizacion(0)');
await venta(0);
total += await comparar('venta con p_socid 0');
for (const p of [poolSp, poolTs]) await q(p, 'SET timestamp = ?', [T + 40 * 86400]);
await q(poolSp, 'CALL sp_pos_actualizar_puntos_fidelizacion(NULL)');
await venta(null);
total += await comparar('venta con p_socid NULL, 40 días después');
console.log(total === 0 ? 'IGUALES en todas las ramas.' : `${total} diferencias.`);
await poolSp.end();
await poolTs.end();
