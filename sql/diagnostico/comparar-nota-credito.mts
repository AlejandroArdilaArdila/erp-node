/**
 * Pruebas de referencia de la nota crédito (etapa 12): la misma secuencia de notas en dos copias
 * idénticas, una con sp_pos_nota_credito_crear (COPIA_SP) y otra con crearNotaCredito en
 * TypeScript (COPIA_TS), con la misma hora de sesión, y comparación de las respuestas y de las
 * tablas que tocan. ESCRIBE: solo copias (nombre con "prueba").
 *
 * Diferencia esperada (H1): la tabla del contador llx_erp_consecutivos solo la usa TypeScript;
 * como las copias no tienen notas emitidas, los números salen iguales.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_csp COPIA_TS=mercaboy_prueba_cts \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nota-credito.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { crearNotaCredito, PARAMETROS_NOTA_CREDITO } =
  await import('../../libs/domain/src/facturacion/venta-pos-nota-credito.js');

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
// USUARIO_TS / CLAVE_TS: el lado TypeScript con un usuario de permisos mínimos (los de los scripts sql/).
const poolTs =
  env.USUARIO_TS !== undefined
    ? createPool({
        host: env.LEGACY_DB_HOST,
        port: Number(env.LEGACY_DB_PORT ?? 3306),
        user: env.USUARIO_TS,
        password: env.CLAVE_TS,
        database: copiaTs,
        connectionLimit: 2,
        charset: 'utf8mb4',
        dateStrings: true,
        decimalNumbers: false,
        supportBigNumbers: true,
        bigNumberStrings: true,
      })
    : pool(copiaTs);
// Las lecturas para comparar y la preparación van con el usuario completo.
const poolTsAdmin = pool(copiaTs);
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];

// ── Preparación (igual en las dos copias) ─────────────────────────────────
for (const p of [poolSp, poolTsAdmin]) {
  await q(p, 'UPDATE llx_facturacione_config_creditnote SET a = 99999 WHERE estado = 1');
  await q(p, "DELETE FROM llx_const WHERE name = 'PRECIOS_REDONDEO_TTC_MARGEN'");
  await q(
    p,
    "INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('PRECIOS_REDONDEO_TTC_MARGEN', 1, '0.5', 'chaine', 0)",
  );
  // Asientos que contabilizan (para que el reembolso registre pagos): cuentas y cartera de notas.
  await q(
    p,
    "UPDATE llx_bank_account SET account_number = '11050501' WHERE IFNULL(account_number, '') = ''",
  );
  await q(
    p,
    'UPDATE llx_societe_extrafields SET clasificacion_tributaria = 3 WHERE fk_object IN (2, 3)',
  );
  await q(
    p,
    `INSERT INTO llx_integros_plantillas_contables_cuentas (fk_plantilla, tipo_doc, tipo_contribuyente, forma_pago, cuenta, naturaleza)
     SELECT DISTINCT pc.fk_plantilla, 4, 3, 0, '130505', 'C' FROM llx_integros_plantillas_contables_cuentas pc
      WHERE pc.tipo_doc = 4 AND pc.tipo_contribuyente = 3 AND NOT EXISTS (
        SELECT 1 FROM (SELECT pc2.fk_plantilla FROM llx_integros_plantillas_contables_cuentas pc2
                         JOIN llx_cuentas_contables cc2 ON cc2.codigo = pc2.cuenta
                        WHERE pc2.tipo_doc = 4 AND pc2.tipo_contribuyente = 3 AND cc2.fk_grupo_cuenta = 12) x
         WHERE x.fk_plantilla = pc.fk_plantilla)`,
  );
}
const [ap] = await q(
  poolSp,
  'SELECT ref_local, fk_user FROM llx_integrospos_terminal_aperturacierre WHERE estado = 1 ORDER BY rowid DESC LIMIT 1',
);
const usuario = Number(ap?.fk_user);
const apertura = String(ap?.ref_local);
const facturas = (
  await q(
    poolSp,
    `SELECT f.rowid, f.ref, f.fk_soc,
            (SELECT fd.fk_product FROM llx_facturedet fd WHERE fd.fk_facture = f.rowid AND fd.fk_product > 0 ORDER BY fd.rowid LIMIT 1) AS prod,
            (SELECT fd.qty FROM llx_facturedet fd WHERE fd.fk_facture = f.rowid AND fd.fk_product > 0 ORDER BY fd.rowid LIMIT 1) AS qty
       FROM llx_facture f JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
      WHERE f.type = 0 AND f.fk_statut IN (1, 2) AND e.tipo_fac = '1' ORDER BY f.rowid DESC`,
  )
).map((f) => ({
  id: Number(f.rowid),
  ref: String(f.ref),
  soc: Number(f.fk_soc),
  prod: Number(f.prod),
  qty: Number(f.qty),
}));
const conPuntos = (
  await q(
    poolSp,
    `SELECT f.rowid FROM llx_facture f JOIN llx_pos_puntos_fidelizacion_detalle d ON d.fk_facture = f.rowid
      WHERE f.type = 0 AND f.fk_statut IN (1, 2) ORDER BY f.rowid DESC LIMIT 1`,
  )
).map((f) => Number(f.rowid))[0];
const [prod] = await q(
  poolSp,
  'SELECT rowid FROM llx_product WHERE tosell = 1 ORDER BY rowid LIMIT 1',
);
const P = Number(prod?.rowid);
const [f0, f1, f2, f3, f4, f5, f6] = facturas;

type Caso = [string, Record<string, unknown>];
const nc = (o: Record<string, unknown>): Record<string, unknown> => ({
  fk_soc: null,
  id_factura_origen: null,
  ref_factura_origen: null,
  lineas: null,
  tipo_fac: null,
  ref_local: null,
  ref_local_apertura: apertura,
  metodos_pago: null,
  fk_bank_terminal: 0,
  idwarehouse: 0,
  nota_privada: null,
  fk_user: usuario,
  numeracion_local: 0,
  num_nc_local: null,
  consecutivo_local: null,
  cufe_local: null,
  qr_local: null,
  resolucion_local: null,
  resolucion_numero_local: null,
  software_id_local: null,
  fecha_nc_local: null,
  ...o,
});
const linea = (prod: number, cant: number, extra: Record<string, unknown> = {}) => ({
  idProduct: prod,
  cant,
  ...extra,
});
const estaticaLinea = (prod: number, cant: number) =>
  linea(prod, cant, {
    tva_tx: 19,
    precioUnitario: 1000,
    precioUnitarioConIva: 1190,
    totalSinIva: 1000 * cant,
    totalIva: 190 * cant,
    totalConIva: 1190 * cant,
    retefuente: 25,
    fk_plantilla: 0,
    observaciones: 'devuelto',
    note: 'nota línea',
    lote: 'L1',
  });
const casos: Caso[] = [
  ['con origen total', nc({ id_factura_origen: f0?.id, ref_local: 'NCR-1' })],
  ['ref_local repetida (idempotencia)', nc({ id_factura_origen: f0?.id, ref_local: 'NCR-1' })],
  [
    'con origen parcial (1 unidad)',
    nc({
      id_factura_origen: f1?.id,
      lineas: JSON.stringify([linea(f1!.prod, 1)]),
      ref_local: 'NCR-2',
    }),
  ],
  [
    'con origen parcial: excede lo disponible (error)',
    nc({
      id_factura_origen: f1?.id,
      lineas: JSON.stringify([linea(f1!.prod, 999)]),
      ref_local: 'NCR-3',
    }),
  ],
  [
    'con origen: producto que no está en la factura (error)',
    nc({
      id_factura_origen: f2?.id,
      lineas: JSON.stringify([linea(999999, 1)]),
      ref_local: 'NCR-4',
    }),
  ],
  [
    'con origen estática (totales del POS, retención)',
    nc({
      id_factura_origen: f2?.id,
      lineas: JSON.stringify([estaticaLinea(f2!.prod, 1)]),
      ref_local: 'NCR-5',
    }),
  ],
  [
    'con origen por referencia, con reembolso en dos métodos',
    nc({
      ref_factura_origen: f3?.ref,
      ref_local: 'NCR-6',
      metodos_pago: JSON.stringify([
        { idMetodo: 3, valor: 1000 },
        { idMetodo: 12, valor: 500 },
      ]),
      fk_bank_terminal: 3,
    }),
  ],
  ['con origen y puntos de fidelización', nc({ id_factura_origen: conPuntos, ref_local: 'NCR-7' })],
  [
    'con origen, bodega indicada',
    nc({ id_factura_origen: f4?.id, idwarehouse: 1, ref_local: 'NCR-8' }),
  ],
  ['factura origen inexistente (error)', nc({ id_factura_origen: 99999999, ref_local: 'NCR-9' })],
  [
    'sin origen dinámica: precio sin IVA',
    nc({
      fk_soc: 2,
      tipo_fac: '1',
      lineas: JSON.stringify([linea(P, 2, { precio: 840.33, tva_tx: 19 })]),
      ref_local: 'NCR-10',
      nota_privada: 'privada',
    }),
  ],
  [
    'sin origen dinámica: niveles con y sin IVA (margen)',
    nc({
      fk_soc: 2,
      tipo_fac: '1',
      lineas: JSON.stringify([
        linea(P, 3, { nivelPrecioConIva: 1189.8, nivelPrecioSinIva: 1000, ibua: 50 }),
      ]),
      ref_local: 'NCR-11',
    }),
  ],
  [
    'sin origen estática',
    nc({
      fk_soc: 2,
      tipo_fac: '1',
      lineas: JSON.stringify([estaticaLinea(P, 2)]),
      ref_local: 'NCR-12',
    }),
  ],
  [
    'sin origen: sin tercero (error)',
    nc({
      tipo_fac: '1',
      lineas: JSON.stringify([linea(P, 1, { precio: 1 })]),
      ref_local: 'NCR-13',
    }),
  ],
  [
    'sin origen: sin líneas (error)',
    nc({ fk_soc: 2, tipo_fac: '1', lineas: '[]', ref_local: 'NCR-14' }),
  ],
  [
    'sin origen: tipo inválido (error)',
    nc({
      fk_soc: 2,
      tipo_fac: '5',
      lineas: JSON.stringify([linea(P, 1, { precio: 1 })]),
      ref_local: 'NCR-15',
    }),
  ],
  [
    'sin origen: producto inexistente (error)',
    nc({
      fk_soc: 2,
      tipo_fac: '1',
      lineas: JSON.stringify([linea(999999, 1, { precio: 1 })]),
      ref_local: 'NCR-16',
    }),
  ],
  [
    'sin origen: sin apertura (error)',
    nc({
      fk_soc: 2,
      tipo_fac: '1',
      lineas: JSON.stringify([linea(P, 1, { precio: 1 })]),
      ref_local: 'NCR-17',
      ref_local_apertura: 'NO-EXISTE',
    }),
  ],
  [
    'sin origen borrador (tipo 3)',
    nc({
      fk_soc: 2,
      tipo_fac: '3',
      lineas: JSON.stringify([linea(P, 1, { precio: 500 })]),
      ref_local: 'NCR-18',
    }),
  ],
  [
    'con origen total por segunda vez (no se valida)',
    nc({ id_factura_origen: f6?.id, ref_local: 'NCR-20' }),
  ],
  [
    'con origen total por segunda vez (no se valida) 2',
    nc({ id_factura_origen: f6?.id, ref_local: 'NCR-21' }),
  ],
  // Al final: el procedimiento rellena huecos después del número local y el contador (H1) no.
  [
    'con origen y numeración local (CUDE sembrado)',
    nc({
      id_factura_origen: f5?.id,
      ref_local: 'NCR-19',
      numeracion_local: 1,
      num_nc_local: 'NCBOY10700',
      consecutivo_local: 10700,
      cufe_local: 'cude-local',
      qr_local: 'qr-local',
      fecha_nc_local: '2026-11-30T09:00:00.000',
    }),
  ],
];

const respuestas: string[] = [];
let t = 1_796_400_000;
for (const [nombre, c] of casos) {
  t += 10;
  const args = PARAMETROS_NOTA_CREDITO.map((k) => c[k] ?? null);
  const cn = await poolSp.getConnection();
  await cn.query('SET timestamp = ?', [t]);
  const [res] = (await cn.query(
    `CALL sp_pos_nota_credito_crear(${args.map(() => '?').join(', ')})`,
    args,
  )) as unknown as [Fila[][]];
  await cn.query('SET timestamp = DEFAULT');
  cn.release();
  const sp = res[0]?.[0] ?? {};
  const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
    await s.ejecutar('SET timestamp = ?', [t]);
    const r = await crearNotaCredito(s, c as never);
    await s.ejecutar('SET timestamp = DEFAULT');
    return r;
  });
  const norm = (o: Record<string, unknown>) =>
    JSON.stringify(
      [
        'idFactura',
        'ref',
        'status',
        'message',
        'statusAsientos',
        'messageAsientos',
        'statusDian',
        'messageDian',
        'cudeDian',
        'qrDian',
      ].map((k) => (o[k] === null || o[k] === undefined ? null : String(o[k]))),
    );
  const a = norm(sp);
  const b = norm(ts as unknown as Record<string, unknown>);
  console.log(
    `${a === b ? 'IGUAL   ' : 'DISTINTO'} ${nombre}: ${String(sp.status)} ${String(sp.message ?? '').slice(0, 70)}`,
  );
  if (a !== b) respuestas.push(`${nombre}:\n   SP: ${a}\n   TS: ${b}`);
}

const tablas: Array<[string, string]> = [
  ['llx_facture', 'rowid'],
  ['llx_facture_extrafields', 'fk_object'],
  ['llx_facturedet', 'rowid'],
  ['llx_facturedet_extrafields', 'fk_object'],
  ['llx_product_stock', 'rowid'],
  ['llx_stock_mouvement', 'rowid'],
  ['llx_paiement', 'rowid'],
  ['llx_paiement_facture', 'rowid'],
  ['llx_integros_accounting_bookkeeping', 'rowid'],
  ['llx_facturacione_config_factura_transaccion_dian', 'rowid'],
  ['llx_facturacione_resolucion_factura_dian', 'rowid'],
  ['llx_facturacione_dian_debug_log', 'rowid'],
  ['llx_actioncomm', 'id'],
  ['llx_pos_puntos_fidelizacion', 'id'],
  ['llx_pos_puntos_fidelizacion_detalle', 'id'],
  ['llx_societe_remise_except', 'rowid'],
  ['llx_domicilios', 'rowid'],
];
const distintas: string[] = [];
let filas = 0;
for (const [tabla, orden] of tablas) {
  const a = await q(poolSp, `SELECT * FROM ${tabla} ORDER BY ${orden}`);
  const b = await q(poolTsAdmin, `SELECT * FROM ${tabla} ORDER BY ${orden}`);
  filas += a.length;
  if (a.length !== b.length) distintas.push(`${tabla}: ${a.length} filas en SP, ${b.length} en TS`);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    for (const k of Object.keys(a[i] ?? {})) {
      if (k === 'tms') continue;
      const x = a[i]?.[k];
      const y = b[i]?.[k];
      const igual =
        k === 'json_dian' && x !== null && y !== null
          ? JSON.stringify(typeof x === 'string' ? JSON.parse(x) : x) ===
            JSON.stringify(typeof y === 'string' ? JSON.parse(y) : y)
          : String(x) === String(y);
      if (!igual)
        distintas.push(
          `${tabla} #${String(a[i]?.[orden])} ${k}: SP=${String(x).slice(0, 150)} TS=${String(y).slice(0, 150)}`,
        );
    }
  }
}
for (const r of respuestas) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 40)) console.log(`DISTINTO ${d}`);
console.log(
  `${casos.length} casos: ${casos.length - respuestas.length} respuestas iguales; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
await poolSp.end();
await poolTs.end();
await poolTsAdmin.end();
