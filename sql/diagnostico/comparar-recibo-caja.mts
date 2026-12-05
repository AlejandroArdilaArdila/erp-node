/**
 * Compara el recibo de caja en TypeScript (crearReciboCaja, etapa 15) con sp_pos_recibo_caja_crear
 * (con sp_pos_recibo_caja_registrar_pago_factura y la entrada de caja): cada uno en su copia
 * (COPIA_SP / COPIA_TS, idénticas), con la misma hora de sesión. Arma en las dos copias el mismo
 * escenario (facturas a crédito reabiertas del tercero 2, cupo) y corre la misma lista de recibos
 * (anticipo, abono a varias facturas con varios métodos, libre, y todos los errores). Compara las
 * respuestas y las tablas que tocan. ESCRIBE: solo copias.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_esp COPIA_TS=mercaboy_prueba_ets \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-recibo-caja.mts
 *
 * USUARIO_TS/CLAVE_TS: el lado TS con un usuario de permisos mínimos. VERBOSO=1: cada respuesta.
 *
 * Referencia: el port corrige B52 (el abono fallaba siempre por ONLY_FULL_GROUP_BY) con ANY_VALUE,
 * que da lo mismo que MySQL sin ese modo. Por eso la copia SP lleva el procedimiento recreado sin
 * ONLY_FULL_GROUP_BY (solo en la copia), y el lado TS corre con el sql_mode de producción:
 *   sql/diagnostico/recibo-caja-sin-full-group-by.sh mercaboy_prueba_esp
 * Las correcciones B51/B52 que cambian la respuesta corren al final y se verifican aparte.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { crearReciboCaja } = await import('../../libs/domain/src/pos/recibo-caja-nativo.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error('COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba").');
}
const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: usuario,
    password: clave,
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
const poolNativa = env.USUARIO_TS ? pool(copiaTs, env.USUARIO_TS, env.CLAVE_TS) : poolTs;
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];
const [modo] = await q(
  poolSp,
  "SELECT sql_mode FROM information_schema.routines WHERE routine_schema = DATABASE() AND routine_name = 'sp_pos_recibo_caja_crear'",
);
if (String(modo?.sql_mode).includes('ONLY_FULL_GROUP_BY')) {
  throw new Error(
    `Recrear antes el procedimiento: sql/diagnostico/recibo-caja-sin-full-group-by.sh ${copiaSp}`,
  );
}

// ---- Escenario (igual en las dos copias) ----
const facturas = (
  await q(
    poolSp,
    'SELECT rowid FROM llx_facture WHERE fk_soc = 2 AND fk_statut = 2 ORDER BY rowid DESC LIMIT 6',
  )
).map((f) => Number(f.rowid));
const [fa, fb, fc, fd, fe, ff] = facturas as [number, number, number, number, number, number];
const preparar = [
  `UPDATE llx_facture SET fk_statut = 1, paye = 0, fk_user_closing = NULL, date_closing = NULL WHERE rowid IN (${facturas.join(',')})`,
  `DELETE FROM llx_paiement_facture WHERE fk_facture IN (${facturas.join(',')})`,
  `UPDATE llx_facture SET total_ttc = 10000, datef = '2026-10-01' WHERE rowid = ${fa}`,
  `UPDATE llx_facture SET total_ttc = 25000, datef = '2026-09-15' WHERE rowid = ${fb}`,
  `UPDATE llx_facture SET total_ttc = 40000, datef = '2026-11-01' WHERE rowid = ${fc}`,
  `UPDATE llx_facture SET total_ttc = 12345.6789 WHERE rowid = ${fd}`,
  `UPDATE llx_facture SET fk_soc = 3 WHERE rowid = ${fe}`,
  `UPDATE llx_facture SET paye = 1 WHERE rowid = ${ff}`,
  `UPDATE llx_societe_extrafields SET cupo_actual = 100000, cupo_base = 500000 WHERE fk_object = 2`,
];
for (const p of [poolSp, poolTs]) for (const sql of preparar) await q(p, sql);

const rc = (o: Record<string, unknown>) =>
  JSON.stringify({
    fk_soc: 2,
    tipo_fk_soc: 2,
    tipo: 2,
    amount: 50000,
    observacion: 'Prueba',
    metodos_pago: [{ metodoId: 2, valor: 50000 }],
    lineas_libres: null,
    facturas: null,
    fk_user: 1,
    refLocal: '',
    fk_caja_local: '',
    fk_client: 0,
    ...o,
  });
const casos: Array<[string, string]> = [
  ['anticipo', rc({ refLocal: 'RC-1', fk_caja_local: '1-28112026062920-0002', fk_client: 2 })],
  [
    'anticipo dos métodos con decimales',
    rc({
      amount: 2000,
      metodos_pago: [
        { metodoId: 6, valor: 1000.5 },
        { metodoId: 12, valor: 999.5 },
      ],
    }),
  ],
  [
    'abono a dos facturas con dos métodos',
    rc({
      tipo: 1,
      amount: 20000,
      facturas: [
        { idFactura: fa, monto: 8000 },
        { idFactura: fb, monto: 12000 },
      ],
      metodos_pago: [
        { metodoId: 2, valor: 15000 },
        { metodoId: 6, valor: 5000 },
      ],
    }),
  ],
  [
    'abono que salda la factura',
    rc({
      tipo: 1,
      amount: 13000,
      facturas: [{ idFactura: fb, monto: 13000 }],
      metodos_pago: [{ metodoId: 12, valor: 13000 }],
    }),
  ],
  [
    'abono a factura con saldo de 4 decimales',
    rc({
      tipo: 1,
      amount: 100,
      facturas: [{ idFactura: fd, monto: 100 }],
      metodos_pago: [{ metodoId: 2, valor: 100 }],
    }),
  ],
  [
    'abono a factura de otro tercero',
    rc({ tipo: 1, amount: 100, facturas: [{ idFactura: fe, monto: 100 }] }),
  ],
  [
    'abono a factura pagada',
    rc({ tipo: 1, amount: 100, facturas: [{ idFactura: ff, monto: 100 }] }),
  ],
  [
    'abono a factura inexistente',
    rc({ tipo: 1, amount: 100, facturas: [{ idFactura: 99999999, monto: 100 }] }),
  ],
  [
    'abono: segunda factura inexistente (conserva la anterior)',
    rc({
      tipo: 1,
      amount: 200,
      facturas: [
        { idFactura: fc, monto: 100 },
        { idFactura: 99999999, monto: 100 },
      ],
      metodos_pago: [{ metodoId: 2, valor: 200 }],
    }),
  ],
  [
    'abono mayor al saldo',
    rc({
      tipo: 1,
      amount: 50000,
      facturas: [{ idFactura: fc, monto: 50000 }],
      metodos_pago: [{ metodoId: 2, valor: 50000 }],
    }),
  ],
  [
    'amount mayor a las facturas',
    rc({
      tipo: 1,
      amount: 5000,
      facturas: [{ idFactura: fc, monto: 100 }],
      metodos_pago: [{ metodoId: 2, valor: 5000 }],
    }),
  ],
  ['abono sin facturas', rc({ tipo: 1, facturas: [] })],
  [
    'libre',
    rc({
      tipo: 3,
      amount: 7000,
      metodos_pago: [{ metodoId: 2, valor: 7000 }],
      lineas_libres: [
        {
          detalle: 'Servicio (3)',
          tipo_detalle: '',
          descripcion: 'Desc',
          baseGravable: 6000,
          cuentaContable: '1105',
          debito: 0,
          credito: 6000,
        },
        {
          detalle: 'Ajuste',
          tipo_detalle: 'customer_invoice',
          descripcion: '',
          baseGravable: 0,
          cuentaContable: '110505',
          fk_doc: fc,
          debito: 0,
          credito: 1000,
          fk_centro_costos: 0,
        },
        { detalle: 'Cero', cuentaContable: '1105', debito: 0, credito: 0 },
      ],
    }),
  ],
  [
    'libre con línea sin cuenta',
    rc({
      tipo: 3,
      amount: 100,
      metodos_pago: [{ metodoId: 2, valor: 100 }],
      lineas_libres: [{ detalle: 'X', cuentaContable: '999999', credito: 100 }],
    }),
  ],
  [
    'libre con detalle vacío',
    rc({
      tipo: 3,
      amount: 100,
      metodos_pago: [{ metodoId: 2, valor: 100 }],
      lineas_libres: [{ detalle: '', cuentaContable: '1105', credito: 100 }],
    }),
  ],
  [
    'libre descuadrado',
    rc({
      tipo: 3,
      amount: 100,
      metodos_pago: [{ metodoId: 2, valor: 100 }],
      lineas_libres: [{ detalle: 'X', cuentaContable: '1105', credito: 50 }],
    }),
  ],
  ['libre sin líneas', rc({ tipo: 3 })],
  [
    'refLocal repetido (la entrada ya existe)',
    rc({ refLocal: 'RC-1', amount: 100, metodos_pago: [{ metodoId: 2, valor: 100 }] }),
  ],
  [
    'tercero 3 (cupo 0)',
    rc({ fk_soc: 3, amount: 100, metodos_pago: [{ metodoId: 2, valor: 100 }] }),
  ],
  ['método inexistente', rc({ metodos_pago: [{ metodoId: 99, valor: 50000 }] })],
  [
    'método inexistente después de uno válido',
    rc({
      amount: 200,
      metodos_pago: [
        { metodoId: 2, valor: 100 },
        { metodoId: 99, valor: 100 },
      ],
    }),
  ],
  [
    'método sin cuenta',
    rc({
      metodos_pago: [
        { metodoId: 1, valor: 25000 },
        { metodoId: 3, valor: 25000 },
      ],
    }),
  ],
  ['método 0 o sin id', rc({ amount: 100, metodos_pago: [{ metodoId: 0, valor: 100 }] })],
  ['suma de métodos distinta', rc({ metodos_pago: [{ metodoId: 2, valor: 100 }] })],
  ['métodos vacío', rc({ metodos_pago: [] })],
  ['métodos no es arreglo', rc({ metodos_pago: { metodoId: 2, valor: 50000 } })],
  [
    'amount con 3 decimales',
    rc({ amount: 100.555, metodos_pago: [{ metodoId: 2, valor: 100.555 }] }),
  ],
  ['amount 0', rc({ amount: 0 })],
  ['sin fk_soc', rc({ fk_soc: 0 })],
  ['tercero inexistente', rc({ fk_soc: 99999999 })],
  ['tipo 5', rc({ tipo: 5 })],
  ['observación de 300', rc({ observacion: 'x'.repeat(300) })],
  [
    'sin tipo_fk_soc',
    rc({ tipo_fk_soc: undefined, amount: 100, metodos_pago: [{ metodoId: 2, valor: 100 }] }),
  ],
  ['JSON inválido', '{fk_soc'],
];

/**
 * Correcciones a propósito (B51, B52): el procedimiento falla y el port no. Corren AL FINAL,
 * después de comparar las tablas (crean recibos que el procedimiento no, y correrían los ids).
 * [nombre, JSON, qué debe responder el port]
 */
const corregidos: Array<[string, string, (r: Fila) => boolean]> = [
  [
    'B51: tipo_fk_soc null',
    rc({ tipo_fk_soc: null, amount: 300, metodos_pago: [{ metodoId: 12, valor: 300 }] }),
    (r) => Number(r.status) === 1,
  ],
  [
    'B51: línea libre con fk_doc y fk_centro_costos null',
    rc({
      tipo: 3,
      amount: 500,
      metodos_pago: [{ metodoId: 2, valor: 500 }],
      lineas_libres: [
        {
          detalle: 'Varios',
          cuentaContable: '1105',
          credito: 500,
          fk_doc: null,
          fk_centro_costos: null,
        },
      ],
    }),
    (r) => Number(r.status) === 1,
  ],
  [
    'B52: abono con monto menor a las facturas',
    rc({
      tipo: 1,
      amount: 1000,
      facturas: [{ idFactura: fc, monto: 3000 }],
      metodos_pago: [{ metodoId: 2, valor: 1000 }],
    }),
    (r) =>
      Number(r.status) === 2 &&
      Number(r.idRecibo) === 0 &&
      String(r.message).includes('es menor que el monto de las facturas'),
  ],
];

const claves = [
  'idRecibo',
  'ref',
  'status',
  'message',
  'idEntradaCaja',
  'refEntradaCaja',
  'docContableStatus',
  'docContableMessage',
  'docContableId',
  'tipoDocContable',
];
// El nombre de la copia aparece en algunos mensajes de MySQL.
const norm = (o: Fila) =>
  JSON.stringify(
    claves.map((k) =>
      o[k] === null || o[k] === undefined
        ? null
        : String(o[k]).replaceAll(copiaSp, 'BASE').replaceAll(copiaTs, 'BASE'),
    ),
  );
const respuestas: string[] = [];
let t = 1_796_040_000; // 2026-11-30 en Bogotá
async function correr(json: string): Promise<{ sp: string; ts: string; fila: Fila }> {
  t += 11;
  let sp: string;
  let fila: Fila = {};
  const c = await poolSp.getConnection();
  try {
    await c.query('SET timestamp = ?', [t]);
    const [res] = (await c.query('CALL sp_pos_recibo_caja_crear(CAST(? AS JSON))', [
      json,
    ])) as unknown as [Fila[][]];
    sp = norm(res[0]?.[0] ?? {});
  } catch (e) {
    sp = `ERROR ${(e as Error).message}`;
  } finally {
    await c.query('SET timestamp = DEFAULT');
    c.release();
  }
  let ts: string;
  try {
    // El lado TS corre con el sql_mode de producción (con ONLY_FULL_GROUP_BY).
    fila = (await new ConsultasPdoLegado(poolNativa as never).sesion(async (s) => {
      await s.ejecutar('SET timestamp = ?', [t]);
      try {
        return (await crearReciboCaja(s, json)) as unknown as Fila;
      } finally {
        await s.ejecutar('SET timestamp = DEFAULT');
      }
    })) as Fila;
    ts = norm(fila);
  } catch (e) {
    ts = `ERROR ${(e as Error).message}`;
  }
  return { sp, ts, fila };
}
for (const [nombre, json] of casos) {
  const { sp, ts } = await correr(json);
  if (sp !== ts) respuestas.push(`${nombre}:\n   SP: ${sp}\n   TS: ${ts}`);
  else if (env.VERBOSO) console.log(`${nombre}: ${sp}`);
}

const tablas: Array<[string, string, string]> = [
  ['llx_integros_recibo_caja', 'rowid', ''],
  ['llx_integros_recibo_caja_metodos_pago', 'rowid', ''],
  ['llx_integros_recibo_caja_movimientos', 'rowid', ''],
  ['llx_integros_recibo_caja_detail', 'rowid', ''],
  ['llx_integros_accounting_bookkeeping', 'rowid', "WHERE doc_type = 'recibo_caja'"],
  ['llx_pos_entrada_salidas', 'id', ''],
  ['llx_paiement', 'rowid', ''],
  ['llx_paiement_facture', 'rowid', ''],
  ['llx_bank', 'rowid', ''],
  ['llx_integros_paiement_rel', 'rowid', ''],
  ['llx_facture', 'rowid', `WHERE rowid IN (${facturas.join(',')})`],
  ['llx_societe_extrafields', 'rowid', 'WHERE fk_object IN (2, 3)'],
];
const distintas: string[] = [];
let filas = 0;
for (const [tabla, orden, donde] of tablas) {
  const a = await q(poolSp, `SELECT * FROM ${tabla} ${donde} ORDER BY ${orden}`);
  const b = await q(poolTs, `SELECT * FROM ${tabla} ${donde} ORDER BY ${orden}`);
  filas += a.length;
  if (a.length !== b.length) distintas.push(`${tabla}: ${a.length} filas en SP, ${b.length} en TS`);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    for (const k of Object.keys(a[i] ?? {})) {
      if (k === 'tms') continue;
      if (JSON.stringify(a[i]?.[k]) !== JSON.stringify(b[i]?.[k])) {
        distintas.push(
          `${tabla} #${String(a[i]?.[orden])} ${k}: SP=${JSON.stringify(a[i]?.[k]).slice(0, 120)} TS=${JSON.stringify(b[i]?.[k]).slice(0, 120)}`,
        );
      }
    }
  }
}
for (const r of respuestas) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 30)) console.log(`DISTINTO ${d}`);
console.log(
  `${casos.length} recibos: ${casos.length - respuestas.length} respuestas iguales; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
let fallidas = 0;
for (const [nombre, json, esperado] of corregidos) {
  const { sp, ts, fila } = await correr(json);
  const ok = esperado(fila);
  if (!ok) fallidas++;
  console.log(`${ok ? 'CORREGIDO' : 'CORRECCIÓN FALLIDA'} ${nombre}:\n   SP: ${sp}\n   TS: ${ts}`);
}
console.log(
  `${corregidos.length} correcciones: ${corregidos.length - fallidas} con la respuesta esperada.`,
);
await poolSp.end();
await poolTs.end();
if (poolNativa !== poolTs) await poolNativa.end();
