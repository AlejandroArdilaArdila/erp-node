/**
 * B49: comprueba en una copia que DocumentosCajaRepositorio.reciboPorRefLocal reconoce los recibos
 * de caja ya creados (por el procedimiento y por el port, anticipo y abono) y no confunde una
 * entrada de caja común ni un recibo de otro tercero. ESCRIBE: solo la copia.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA=mercaboy_prueba_ets npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-recibo-repetido.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { DocumentosCajaRepositorio } =
  await import('../../libs/domain/src/pos/documentos-caja.repositorio.js');
const { crearReciboCaja } = await import('../../libs/domain/src/pos/recibo-caja-nativo.js');
const { crearEntradaSalida } = await import('../../libs/domain/src/pos/entradas-salidas-nativa.js');

type Fila = Record<string, unknown>;
const env = process.env;
const copia = env.COPIA ?? '';
if (!copia.includes('prueba')) throw new Error('COPIA debe ser una copia (con "prueba").');
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: copia,
  connectionLimit: 2,
  charset: 'utf8mb4',
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const q = async (sql: string, v: unknown[] = []) =>
  ((await pool.query(sql, v)) as unknown as [Fila[]])[0];
const repo = new DocumentosCajaRepositorio(
  drizzle({ client: pool, schema: esquema, mode: 'default' }) as never,
);
const nativo = (fn: (s: never) => Promise<unknown>) =>
  new ConsultasPdoLegado(pool as never).sesion(fn as never) as Promise<Fila>;
const rc = (o: Record<string, unknown>) =>
  JSON.stringify({
    fk_soc: 2,
    tipo_fk_soc: 2,
    tipo: 2,
    amount: 1000,
    observacion: 'B49',
    metodos_pago: [{ metodoId: 2, valor: 1000 }],
    fk_user: 1,
    fk_caja_local: '',
    fk_client: 2,
    ...o,
  });

// Una factura a crédito pendiente del tercero 2 para el abono.
const [fac] = await q(
  'SELECT rowid FROM llx_facture WHERE fk_soc = 2 AND fk_statut = 2 ORDER BY rowid DESC LIMIT 1',
);
await q('UPDATE llx_facture SET fk_statut = 1, paye = 0, total_ttc = 5000 WHERE rowid = ?', [
  fac?.rowid,
]);
await q('DELETE FROM llx_paiement_facture WHERE fk_facture = ?', [fac?.rowid]);

const [sp] = (await pool.query('CALL sp_pos_recibo_caja_crear(CAST(? AS JSON))', [
  rc({ refLocal: 'B49-SP' }),
])) as unknown as [Fila[][]];
const creados: Record<string, Fila> = {
  'anticipo por el procedimiento': sp[0]?.[0] ?? {},
  'anticipo por el port': await nativo((s) => crearReciboCaja(s, rc({ refLocal: 'B49-TS' }))),
  'abono por el port': await nativo((s) =>
    crearReciboCaja(
      s,
      rc({ refLocal: 'B49-ABONO', tipo: 1, facturas: [{ idFactura: fac?.rowid, monto: 1000 }] }),
    ),
  ),
};
await nativo((s) =>
  crearEntradaSalida(
    s,
    JSON.stringify({ monto: 10, tipo: 1, fk_usuario: 1, refLocal: 'B49-ENTRADA' }),
  ),
);

let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle: unknown) => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${JSON.stringify(detalle)}`);
};
for (const [nombre, refLocal] of [
  ['anticipo por el procedimiento', 'B49-SP'],
  ['anticipo por el port', 'B49-TS'],
  ['abono por el port', 'B49-ABONO'],
] as const) {
  const c = creados[nombre] ?? {};
  const encontrado = await repo.reciboPorRefLocal(refLocal, 2);
  revisar(
    `${nombre} (status ${String(c.status)})`,
    Number(c.status) === 1 &&
      encontrado?.idRecibo === Number(c.idRecibo) &&
      encontrado.ref === c.ref &&
      encontrado.idEntradaCaja === Number(c.idEntradaCaja) &&
      encontrado.refEntradaCaja === c.refEntradaCaja,
    encontrado,
  );
}
revisar('otro tercero', (await repo.reciboPorRefLocal('B49-TS', 3)) === null, null);
revisar('entrada de caja común', (await repo.reciboPorRefLocal('B49-ENTRADA', 2)) === null, null);
revisar('refLocal inexistente', (await repo.reciboPorRefLocal('NO-EXISTE', 2)) === null, null);
console.log(fallas === 0 ? 'B49: todo bien.' : `B49: ${fallas} fallas.`);
await pool.end();
