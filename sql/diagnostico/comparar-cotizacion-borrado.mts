/**
 * Compara el borrado de cotizaciones en TypeScript (eliminarItemCotizacion, eliminarCotizacion)
 * con sp_pos_cotizacion_eliminar_item / sp_pos_cotizacion_eliminar_factura: cada uno en su copia
 * (COPIA_SP / COPIA_TS, idénticas), con la misma hora de sesión. Sobre cada borrador provisional:
 * elimina un ítem y luego la cotización; más los casos de error. Compara las respuestas y las
 * tablas que tocan. ESCRIBE: solo copias.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_bsp COPIA_TS=mercaboy_prueba_bts \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-cotizacion-borrado.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { eliminarCotizacion, eliminarItemCotizacion } =
  await import('../../libs/domain/src/facturacion/venta-pos-cotizacion-borrado.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error('COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba").');
}
const pool = (database: string) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    connectionLimit: 2,
    charset: 'utf8mb4',
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
const poolSp = pool(copiaSp);
const poolTs = pool(copiaTs);
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];

const borradores = await q(
  poolSp,
  `SELECT f.rowid, e.ref_local, (SELECT fd.fk_product FROM llx_facturedet fd WHERE fd.fk_facture = f.rowid ORDER BY fd.rang LIMIT 1) AS prod
     FROM llx_facture f LEFT JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
    WHERE f.fk_statut = 0 ORDER BY f.rowid`,
);
const [validada] = await q(
  poolSp,
  'SELECT rowid FROM llx_facture WHERE fk_statut > 0 ORDER BY rowid LIMIT 1',
);
type Op = ['item', unknown, unknown, unknown, unknown] | ['factura', unknown];
const ops: Array<[string, Op]> = [];
for (const b of borradores) {
  ops.push([`ítem de ${String(b.rowid)}`, ['item', b.rowid, null, b.prod, 1]]);
  ops.push([`ítem por ref_local de ${String(b.rowid)}`, ['item', 0, b.ref_local, b.prod, 1]]);
  ops.push([`producto que no está en ${String(b.rowid)}`, ['item', b.rowid, null, 999999, 1]]);
  ops.push([`cotización ${String(b.rowid)}`, ['factura', b.rowid]]);
}
ops.push(['ítem de factura validada (error)', ['item', validada?.rowid, null, 1, 1]]);
ops.push(['ítem de factura inexistente (error)', ['item', 99999999, null, 1, 1]]);
ops.push(['ítem por ref_local inexistente', ['item', 0, 'NO-EXISTE', 1, 1]]);
ops.push(['ítem sin factura ni ref_local', ['item', null, null, 1, 1]]);
ops.push(['factura validada (error)', ['factura', validada?.rowid]]);
ops.push(['factura inexistente (error)', ['factura', 99999999]]);
ops.push(['factura sin id', ['factura', null]]);

const respuestas: string[] = [];
let t = 1_796_500_000;
for (const [nombre, op] of ops) {
  t += 5;
  const c = await poolSp.getConnection();
  await c.query('SET timestamp = ?', [t]);
  const [res] = (await (op[0] === 'item'
    ? c.query('CALL sp_pos_cotizacion_eliminar_item(?, ?, ?, ?)', op.slice(1))
    : c.query('CALL sp_pos_cotizacion_eliminar_factura(?)', [op[1]]))) as unknown as [Fila[][]];
  await c.query('SET timestamp = DEFAULT');
  c.release();
  const sp = res[0]?.[0] ?? {};
  const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
    await s.ejecutar('SET timestamp = ?', [t]);
    const r =
      op[0] === 'item'
        ? await eliminarItemCotizacion(s, op[1], op[2], op[3], op[4])
        : await eliminarCotizacion(s, op[1]);
    await s.ejecutar('SET timestamp = DEFAULT');
    return r as Fila;
  });
  const claves = op[0] === 'item' ? ['fk_facture', 'status', 'message'] : ['status', 'message'];
  const norm = (o: Fila) =>
    JSON.stringify(claves.map((k) => (o[k] === null || o[k] === undefined ? null : String(o[k]))));
  if (norm(sp) !== norm(ts)) respuestas.push(`${nombre}:\n   SP: ${norm(sp)}\n   TS: ${norm(ts)}`);
}

const tablas: Array<[string, string]> = [
  ['llx_facture', 'rowid'],
  ['llx_facture_extrafields', 'fk_object'],
  ['llx_facturedet', 'rowid'],
  ['llx_facturedet_extrafields', 'fk_object'],
  ['llx_societe_remise_except', 'rowid'],
  ['llx_element_element', 'rowid'],
  ['llx_commandedet_extrafields', 'fk_object'],
  ['llx_actioncomm', 'id'],
];
const distintas: string[] = [];
let filas = 0;
for (const [tabla, orden] of tablas) {
  const a = await q(poolSp, `SELECT * FROM ${tabla} ORDER BY ${orden}`);
  const b = await q(poolTs, `SELECT * FROM ${tabla} ORDER BY ${orden}`);
  filas += a.length;
  if (a.length !== b.length) distintas.push(`${tabla}: ${a.length} filas en SP, ${b.length} en TS`);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    for (const k of Object.keys(a[i] ?? {})) {
      if (k === 'tms') continue;
      if (String(a[i]?.[k]) !== String(b[i]?.[k])) {
        distintas.push(
          `${tabla} #${String(a[i]?.[orden])} ${k}: SP=${String(a[i]?.[k]).slice(0, 120)} TS=${String(b[i]?.[k]).slice(0, 120)}`,
        );
      }
    }
  }
}
for (const r of respuestas) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 30)) console.log(`DISTINTO ${d}`);
console.log(
  `${borradores.length} borradores, ${ops.length} operaciones: ${ops.length - respuestas.length} respuestas iguales; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
await poolSp.end();
await poolTs.end();
