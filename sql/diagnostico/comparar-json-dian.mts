/**
 * Compara el JSON que manda al facturador el envío a la DIAN de Dolibarr
 * (integrosJsonDianParaEnvio, vía sql/diagnostico/php/json-dian-envio.php) con el de
 * erp-node (jsonDianParaEnvio), transacción por transacción. SOLO con una copia:
 * la función de Dolibarr guarda el JSON completado. Con PREPARAR=1 primero arma casos en
 * la copia (nota pública en texto y HTML, ref. cliente, proyecto, orden de compra, nota de
 * facturación, retenciones con varias tarifas, pesos, embalajes, texto libre y una nota con
 * variables, que erp-node debe marcar como no soportada).
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     LEGACY_DB_NAME=mercaboy_prueba_dian PREPARAR=1 \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-json-dian.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { descifrarDolibarr } = await import('../../libs/dolibarr/src/index.js');
const { EnvioDianRepositorio } =
  await import('../../libs/domain/src/facturacion/envio-dian.repositorio.js');
const { jsonDianParaEnvio } = await import('../../libs/domain/src/facturacion/envio-dian-json.js');
const { EnvioDianService } =
  await import('../../libs/domain/src/facturacion/envio-dian.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const BASE = env.LEGACY_DB_NAME ?? '';
if (!BASE.includes('prueba')) throw new Error('LEGACY_DB_NAME debe ser una copia de prueba.');
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: BASE,
  connectionLimit: 3,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
type Fila = Record<string, unknown>;
const q = async (sql: string, v: unknown[] = []) =>
  ((await pool.query(sql, v)) as unknown as [Fila[]])[0];
const repo = new EnvioDianRepositorio(new ConsultasPdoLegado(pool as never), null as never);
const servicio = new EnvioDianService(
  repo,
  null as never,
  new ConstantesService(
    new ConstantesRepositorio(drizzle({ client: pool, schema: esquema, mode: 'default' }) as never),
  ),
  { dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '' } as never,
  new Reloj(),
);

const transacciones = (
  await repo.transacciones(
    (
      await q(
        'SELECT fk_factura FROM llx_facturacione_config_factura_transaccion_dian UNION SELECT fk_factura FROM llx_facturacione_config_factura_pos_transaccion_dian',
      )
    ).map((f) => Number(f.fk_factura)),
  )
).filter((t) => !t.tabla.includes('cuenta_cobro'));
const facturas = [...new Set(transacciones.map((t) => t.fkFactura))];

if (env.PREPARAR === '1') {
  // Solo facturas cuyo json_dian es un documento ({"dataFactura": …}); la de muchas líneas para retenciones.
  const conDocumento = (
    await q(
      `SELECT t.fk_factura, (SELECT COUNT(*) FROM llx_facturedet d WHERE d.fk_facture = t.fk_factura) AS n
         FROM llx_facturacione_config_factura_transaccion_dian t
        WHERE JSON_CONTAINS_PATH(t.json_dian, 'one', '$.dataFactura') ORDER BY t.rowid`,
    )
  ).map((f) => ({ id: Number(f.fk_factura), n: Number(f.n) }));
  const c = [...conDocumento].sort((x, y) => y.n - x.n)[0].id;
  const [a, b, d] = conDocumento.map((f) => f.id).filter((id) => id !== c);
  await q(`INSERT IGNORE INTO llx_projet (rowid, ref, title, entity, fk_soc, datec, fk_statut, fk_user_creat, public)
           VALUES (9001, 'PJ-01', 'Obra norte', 1, NULL, NOW(), 1, 1, 0)`);
  await q(
    "UPDATE llx_facture SET note_public = 'Entregar en portería', ref_client = 'OC-123', fk_projet = 9001 WHERE rowid = ?",
    [a],
  );
  await q(
    "UPDATE llx_facture_extrafields SET orden_compra = '  OC 99  ', nota_facturacion = 'VISA ****1234 APROB 556677' WHERE fk_object = ?",
    [a],
  );
  await q(
    "UPDATE llx_facture SET note_public = '<p>Gracias por su compra&nbsp;&amp; vuelva pronto</p><p>Línea 2<br/>con salto, Juan&apos;s</p>\n<p></p>' WHERE rowid = ?",
    [b],
  );
  // Retenciones: dos tarifas de retefuente que cuadran con la factura; ReteICA que no cuadra (usa el total).
  const lineas = await q(
    'SELECT rowid, total_ht, total_tva FROM llx_facturedet WHERE fk_facture = ? ORDER BY rowid',
    [c],
  );
  let rf = 0;
  for (const [i, l] of lineas.entries()) {
    const ht = Number(l.total_ht);
    const r = Math.round(ht * (i % 2 === 0 ? 0.025 : 0.035) * 100) / 100;
    rf += r;
    await q(
      `INSERT INTO llx_facturedet_extrafields (fk_object, retefuente, ica, reteiva) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE retefuente = VALUES(retefuente), ica = VALUES(ica), reteiva = VALUES(reteiva)`,
      [
        l.rowid,
        r,
        i === 0 ? 10 : 0,
        i < 3 ? Math.round(Number(l.total_tva) * 0.15 * 100) / 100 : 0,
      ],
    );
  }
  await q(
    'UPDATE llx_facture_extrafields SET retefuente = ?, reteica = 4321, reteiva = 777 WHERE fk_object = ?',
    [Math.round(rf), c],
  );
  // Pesos y embalajes de los productos de esa factura.
  const prods = await q(
    'SELECT DISTINCT fk_product FROM llx_facturedet WHERE fk_facture = ? AND fk_product > 0',
    [c],
  );
  for (const [i, p] of prods.entries()) {
    await q(
      `INSERT INTO llx_product_extrafields (fk_object, unidad_peso, unidad_medida, unidad_embalaje) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE unidad_peso = VALUES(unidad_peso), unidad_medida = VALUES(unidad_medida), unidad_embalaje = VALUES(unidad_embalaje)`,
      [
        p.fk_product,
        i % 3 === 0 ? 'GRAMOS' : i % 3 === 1 ? 'UNIDAD' : null,
        i % 3 === 0 ? 1500.5 : 2,
        i % 2 === 0 ? ' CAJA X12 ' : '',
      ],
    );
  }
  await q(
    "UPDATE llx_facture SET note_public = 'Pago: __METODO_PAGO__ (ref __REF_CLIENTE__)' WHERE rowid = ?",
    [d],
  );
  // Variables de sustitución: un medio de pago por factura (con y sin traducción), condiciones
  // de pago, cuentas bancarias (con y sin banco), notas en texto y en HTML, variables comunes.
  const otras = conDocumento.map((f) => f.id).filter((id) => ![a, b, c, d].includes(id));
  const pagos = await q('SELECT id FROM llx_c_paiement WHERE active = 1 ORDER BY id');
  const terminos = await q('SELECT rowid FROM llx_c_payment_term WHERE active = 1 ORDER BY rowid');
  const cuentas = await q('SELECT rowid FROM llx_bank_account ORDER BY rowid');
  const notas = [
    'Pago: __METODO_PAGO__ · __CONDICION_PAGO__',
    '<p>Método: __METODO_PAGO__</p><p>Condición: __CONDICION_PAGO__</p><p>Cuenta: __CUENTA_BANCARIA__</p><p>Proyecto __PROYECTO__</p>',
    'Cuenta: __CUENTA_BANCARIA__\nOrigen: __ORIGEN__\nEntrega __FECHA_ENTREGA__\nFin',
  ];
  for (const [i, p] of pagos.entries()) {
    const id = otras[i];
    if (id === undefined) break;
    await q(
      'UPDATE llx_facture SET fk_mode_reglement = ?, fk_cond_reglement = ?, fk_account = ?, note_public = ? WHERE rowid = ?',
      [
        p.id,
        terminos[i % terminos.length]?.rowid ?? null,
        i % 4 === 3 ? null : (cuentas[(i * 5) % cuentas.length]?.rowid ?? null),
        notas[i % notas.length],
        id,
      ],
    );
  }
  const comunes = [
    'Factura __REF__ de __THIRDPARTY_NAME__ (NIT __THIRDPARTY_IDPROF1__ - __THIRDPARTY_IDPROF2__) total __AMOUNT_FORMATTED__ IVA __AMOUNT_VAT_FORMATTED__ base __AMOUNT_EXCL_TAX__ fecha __DATE_YMD__ vence __DATE_DUE_YMD__',
    '<p>__MYCOMPANY_NAME__ NIT __MYCOMPANY_PROFID1__ (__MYCOMPANY_COUNTRY_CODE__, __MYCOMPANY_CURRENCY_CODE__)</p><p>Ref. __REF_CLIENT__ / __REFCLIENT__ · __NOTE_PRIVATE__ · __[MAIN_INFO_SOCIETE_NOM]__</p>',
    '__THIRDPARTY_EMAIL_URLENCODED__ __THIRDPARTY_COUNTRY_ID__ [__THIRDPARTY_FAX__] __USER_ID__ [__USER_LOGIN__] __DATE_CREATION__ __DATE_VALIDATION__ __MULTICURRENCY_CODE__ __AMOUNT_MULTICURRENCY_FORMATED__ __TOTAL_TTC__ __AMOUNT_TAX2__ __NO_EXISTE__ __FROM_NAME__',
    'Hoy __DAY__ de __MONTH_TEXT__ (__MONTH_TEXT_SHORT__) de __YEAR__; antes __PREVIOUS_MONTH_TEXT__ __PREVIOUS_YEAR__, luego __NEXT_MONTH__/__NEXT_YEAR__ (__NOW_TMS_YMD__)',
  ];
  for (const [i, nota] of comunes.entries()) {
    const id = otras[pagos.length + i];
    if (id !== undefined)
      await q('UPDATE llx_facture SET note_public = ? WHERE rowid = ?', [nota, id]);
  }
  // Control: no soportada (montos en letras) y S23 (clave del facturador: Dolibarr la imprime).
  const noSoportada = otras[pagos.length + comunes.length];
  const s23 = otras[pagos.length + comunes.length + 1];
  await q("UPDATE llx_facture SET note_public = 'Son: __AMOUNT_TEXT__' WHERE rowid = ?", [
    noSoportada,
  ]);
  await q("UPDATE llx_const SET value = 'clave-de-prueba' WHERE name = 'FACTURACIONE_API_CLAVE'");
  await q(
    "UPDATE llx_facture SET note_public = 'Clave: __[FACTURACIONE_API_CLAVE]__' WHERE rowid = ?",
    [s23],
  );
  await q("DELETE FROM llx_const WHERE name = 'INVOICE_FREE_TEXT'");
  await q(
    "INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('INVOICE_FREE_TEXT', 1, '<p>Régimen común. __MYCOMPANY_NAME__ (__FROM_NAME__)</p><p>Consignar en Bancolombia Ahorros No. 123-456 · __REF__ por __AMOUNT_FORMATTED__ · __METODO_PAGO__</p>', 'chaine', 0)",
  );
  console.log(
    `Casos preparados en las facturas ${a}, ${b}, ${c} y ${d}; variables en ${pagos.length + comunes.length} más; control: no soportada ${noSoportada}, S23 ${s23}.`,
  );
}

// erp-node primero (no escribe); Dolibarr después (guarda el JSON completado).
const [c0] = await q(
  "SELECT value FROM llx_const WHERE name = 'INVOICE_FREE_TEXT' ORDER BY entity DESC LIMIT 1",
);
const textoLibre =
  descifrarDolibarr(
    typeof c0?.value === 'string' ? c0.value : '',
    env.DOLIBARR_INSTANCE_KEY ?? '',
  ) ?? '';
const ts = new Map<string, Awaited<ReturnType<typeof jsonDianParaEnvio>>>();
const cache = new Map<string, string | null>();
for (const t of transacciones) {
  const factura = await servicio.facturaParaEnvio(t.fkFactura, textoLibre);
  ts.set(
    `${t.tabla}:${t.rowid}`,
    await jsonDianParaEnvio(t.jsonDian, factura, async (ref) => {
      if (!cache.has(ref)) cache.set(ref, await repo.embalaje(ref));
      return cache.get(ref) ?? null;
    }),
  );
}
const salida = execFileSync(
  '/opt/remi/php83/root/usr/bin/php',
  [`${process.cwd()}/sql/diagnostico/php/json-dian-envio.php`],
  {
    cwd: '/var/www/erp-mercaboy/erp/htdocs',
    env: { ...process.env, COPIA: BASE, IDS: facturas.join(',') },
    maxBuffer: 256 * 1024 * 1024,
  },
).toString();
let iguales = 0;
const distintos: string[] = [];
const noSoportados: string[] = [];
for (const linea of salida.split('\n').filter((l) => l.startsWith('{'))) {
  const php = JSON.parse(linea) as {
    tabla: string;
    rowid: number;
    fk_factura: number;
    json: string;
  };
  const r = ts.get(`${php.tabla}:${php.rowid}`);
  if (!r) {
    distintos.push(`${php.tabla}:${php.rowid} sin resultado de erp-node`);
  } else if (!r.ok) {
    noSoportados.push(`factura ${php.fk_factura}: ${r.noSoportado}`);
  } else if (r.json === php.json) {
    iguales++;
  } else {
    let i = 0;
    while (i < r.json.length && r.json[i] === php.json[i]) i++;
    distintos.push(
      `factura ${php.fk_factura} (${php.tabla.replace('llx_facturacione_config_', '')}:${php.rowid}), desde el carácter ${i}:\n   PHP: ${php.json.slice(Math.max(0, i - 60), i + 140)}\n   TS:  ${r.json.slice(Math.max(0, i - 60), i + 140)}`,
    );
  }
}
for (const d of distintos) console.log(`DISTINTO ${d}`);
for (const n of noSoportados) console.log(`NO SOPORTADO ${n}`);
console.log(
  `${ts.size} transacciones: ${iguales} iguales, ${distintos.length} distintas, ${noSoportados.length} no soportadas.`,
);
await pool.end();
