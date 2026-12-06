/**
 * Compara el JSON DIAN del documento soporte y de la nota de ajuste en TypeScript
 * (armarJsonDocumentoSoporte) con sp_pos_dian_armar_json_cuenta_cobro_interna y
 * sp_pos_dian_armar_json_nc_cuenta_cobro_interna (los que llama integros): cada uno en su copia de
 * mercaboy (idénticas), con la misma hora de sesión. erp-node corre con los permisos de producción
 * de erp_node más sql/2026-12-06_documento-soporte.sql.
 *
 * Mercaboy no tiene documentos soporte: en las dos copias se siembran resoluciones (DS y NAS) y se
 * marcan como cuenta de cobro sus facturas de proveedor validadas, con casos dirigidos (retenciones,
 * descuentos, otros impuestos, proveedor del exterior, cédula, plazo y banco, notas de ajuste con y
 * sin documento de origen, borrador, no marcada). Se arma regenerando el CUDS y después reusándolo,
 * y se comparan la respuesta y las tablas que escriben (transacción DIAN y consecutivo de la
 * resolución). El registro de depuración difiere a propósito (sin secretos). Borra las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-json-documento-soporte.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { armarJsonDocumentoSoporte } =
  await import('../../libs/domain/src/facturacion/documento-soporte-json.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

type Fila = Record<string, unknown>;
const env = process.env;
const COPIA_SP = 'mercaboy_prueba_dssp';
const COPIA_TS = 'mercaboy_prueba_dsts';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `dsjson-${process.pid}.sql`);
const opcionesPool = {
  socketPath: '/var/lib/mysql/mysql.sock',
  connectionLimit: 2,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
} as const;
let diferencias = 0;

const SIEMBRA = `
  INSERT INTO llx_facturacione_config_cuenta_cobro
    (prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, date_creation, estado) VALUES
    ('D', 18760000009, 1, 1, 100000, '2026-01-01', '2027-12-31', NOW(), 1),
    ('DS', 18760000001, 1, 1, 100000, '2026-01-01', '2027-12-31', NOW(), 1);
  INSERT INTO llx_facturacione_config_creditnote_cuenta_cobro
    (prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, date_creation, estado) VALUES
    ('NAS', 18760000010, 1, 1, 100000, '2026-01-01', '2027-12-31', NOW(), 1);
  INSERT INTO llx_facture_fourn_extrafields (fk_object)
    SELECT f.rowid FROM llx_facture_fourn f
     WHERE NOT EXISTS (SELECT 1 FROM llx_facture_fourn_extrafields e WHERE e.fk_object = f.rowid);
  UPDATE llx_facture_fourn_extrafields e JOIN llx_facture_fourn f ON f.rowid = e.fk_object
     SET e.cuenta_cobro = 1 WHERE f.fk_statut > 0;
  UPDATE llx_facture_fourn SET ref = CONCAT('DS-', rowid) WHERE fk_statut > 0;
  -- Casos dirigidos sobre las validadas, de la más reciente hacia atrás.
  CREATE TABLE v (n INT PRIMARY KEY AUTO_INCREMENT, id INT);
  INSERT INTO v (id) SELECT rowid FROM llx_facture_fourn WHERE fk_statut > 0 ORDER BY rowid DESC;
  UPDATE llx_facture_fourn_extrafields SET retefuente = 2500, reteiva = 150.5, reteica = 41.4
   WHERE fk_object = (SELECT id FROM v WHERE n = 1);
  UPDATE llx_facture_fourn SET fk_account = (SELECT rowid FROM llx_bank_account WHERE ref = 'CB'),
         fk_cond_reglement = 2, date_lim_reglement = DATE_ADD(datef, INTERVAL 30 DAY)
   WHERE rowid = (SELECT id FROM v WHERE n = 2);
  UPDATE llx_facture_fourn SET fk_account = (SELECT rowid FROM llx_bank_account WHERE ref = 'VIR'),
         fk_cond_reglement = 1 WHERE rowid = (SELECT id FROM v WHERE n = 3);
  UPDATE llx_facture_fourn SET fk_account = (SELECT rowid FROM llx_bank_account WHERE ref = 'LIQ')
   WHERE rowid = (SELECT id FROM v WHERE n = 4);
  UPDATE llx_societe SET siret = 'CC', siren = '1.023.456-7'
   WHERE rowid = (SELECT fk_soc FROM llx_facture_fourn WHERE rowid = (SELECT id FROM v WHERE n = 5));
  UPDATE llx_societe SET fk_pays = 11, fk_departement = 2
   WHERE rowid = (SELECT fk_soc FROM llx_facture_fourn WHERE rowid = (SELECT id FROM v WHERE n = 6));
  UPDATE llx_societe_extrafields SET ciudad_extranjera = 'Miami'
   WHERE fk_object = (SELECT fk_soc FROM llx_facture_fourn WHERE rowid = (SELECT id FROM v WHERE n = 6));
  UPDATE llx_facture_fourn_det SET remise_percent = 12.5
   WHERE fk_facture_fourn = (SELECT id FROM v WHERE n = 7) ORDER BY rowid LIMIT 1;
  INSERT INTO llx_facture_fourn_det_extrafields (fk_object)
    SELECT d.rowid FROM llx_facture_fourn_det d
     WHERE d.fk_facture_fourn IN (SELECT id FROM v WHERE n IN (8, 9))
       AND NOT EXISTS (SELECT 1 FROM llx_facture_fourn_det_extrafields x WHERE x.fk_object = d.rowid);
  UPDATE llx_facture_fourn_det_extrafields x JOIN llx_facture_fourn_det d ON d.rowid = x.fk_object
     SET x.tipo_descuento = '1', x.monto_descuento = 1234.567
   WHERE d.fk_facture_fourn = (SELECT id FROM v WHERE n = 8);
  UPDATE llx_facture_fourn_det_extrafields x JOIN llx_facture_fourn_det d ON d.rowid = x.fk_object
     SET x.ibua = 300, x.impuesto_consumo = 80.25, x.icui = 55, x.adv = 12, x.icl = 7, x.otros_impuestos = 3
   WHERE d.fk_facture_fourn = (SELECT id FROM v WHERE n = 9);
  UPDATE llx_facture_fourn_det SET label = NULL
   WHERE fk_facture_fourn = (SELECT id FROM v WHERE n = 10);
  -- Notas de ajuste: con documento de origen (que se arma antes) y sin él.
  UPDATE llx_facture_fourn SET type = 2, ref = CONCAT('NAS', rowid),
         fk_facture_source = (SELECT id FROM v WHERE n = 1)
   WHERE rowid = (SELECT id FROM v WHERE n = 11);
  UPDATE llx_facture_fourn SET type = 2, ref = CONCAT('NAS', rowid), fk_facture_source = NULL
   WHERE rowid = (SELECT id FROM v WHERE n = 12);
  -- Una con ref provisional y otra sin la marca.
  UPDATE llx_facture_fourn SET ref = CONCAT('(PROV', rowid, ')') WHERE rowid = (SELECT id FROM v WHERE n = 13);
  UPDATE llx_facture_fourn_extrafields SET cuenta_cobro = 0 WHERE fk_object = (SELECT id FROM v WHERE n = 14);
  DROP TABLE v;`;

const mysql = (copia: string, s: string) =>
  execFileSync('mysql', [...mysqlArgs, copia, '-N', '-e', s], { env: mysqlEnv })
    .toString()
    .trim();

let limitado: { usuario: string; clave: string } | null = null;
try {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  for (const copia of [COPIA_SP, COPIA_TS]) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
      ],
      { env: mysqlEnv },
    );
    execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${copia} < ${volcado}`], {
      env: mysqlEnv,
    });
    mysql(copia, SIEMBRA);
  }
  rmSync(volcado, { force: true });

  limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_TS, [
    'sql/2026-12-06_documento-soporte.sql',
  ]);
  const poolSp = createPool({
    ...opcionesPool,
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database: COPIA_SP,
  });
  const poolTs = createPool({
    ...opcionesPool,
    user: limitado.usuario,
    password: limitado.clave,
    database: COPIA_TS,
  });
  const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
    ((await p.query(sql, v)) as unknown as [Fila[]])[0];
  try {
    // Los documentos de la siembra: primero los soporte (type 0), después las notas.
    const docs = (
      await q(
        poolSp,
        `SELECT f.rowid, f.type FROM llx_facture_fourn f
           JOIN llx_facture_fourn_extrafields e ON e.fk_object = f.rowid
          WHERE f.fk_statut > 0 OR f.ref LIKE '(PROV%' ORDER BY f.type, f.rowid`,
      )
    ).map((f) => ({ id: Number(f.rowid), type: Number(f.type) }));
    const ahora = 1_796_050_000;
    const respuestas: string[] = [];
    for (const regenerar of [1, 0]) {
      for (const { id, type } of docs) {
        const sp =
          type === 2
            ? 'sp_pos_dian_armar_json_nc_cuenta_cobro_interna'
            : 'sp_pos_dian_armar_json_cuenta_cobro_interna';
        const c = await poolSp.getConnection();
        await c.query('SET timestamp = ?', [ahora + id]);
        await c.query(`CALL ${sp}(?, ?, @s, @m, @c, @q)`, [id, regenerar]);
        const [[r]] = (await c.query('SELECT @s AS s, @m AS m, @c AS c, @q AS q')) as unknown as [
          Fila[],
        ];
        c.release();
        const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
          await s.ejecutar('SET timestamp = ?', [ahora + id]);
          await s.iniciar();
          const x = await armarJsonDocumentoSoporte(s, id, { regenerar, nota: type === 2 });
          await s.confirmar();
          await s.ejecutar('SET timestamp = DEFAULT');
          return x;
        });
        const a = JSON.stringify([Number(r?.s), r?.m ?? null, r?.c ?? null, r?.q ?? null]);
        const b = JSON.stringify(ts);
        if (a !== b)
          respuestas.push(
            `doc ${id} (type ${type}, regenerar=${regenerar}):\n   SP: ${a}\n   TS: ${b}`,
          );
        else if (regenerar === 1)
          console.log(`  igual doc ${id} (type ${type}): ${String(r?.s)} ${String(r?.m)}`);
      }
    }

    const tablas: Array<[string, string]> = [
      ['llx_facturacione_config_cuenta_cobro_transaccion_dian', 'fk_factura'],
      ['llx_facturacione_resolucion_cuenta_cobro_dian', 'fk_facture'],
    ];
    const distintas: string[] = [];
    let filas = 0;
    for (const [t, orden] of tablas) {
      const a = await q(poolSp, `SELECT * FROM ${t} ORDER BY ${orden}`);
      const b = await q(poolTs, `SELECT * FROM ${t} ORDER BY ${orden}`);
      filas += a.length;
      if (a.length !== b.length) distintas.push(`${t}: ${a.length} filas en SP, ${b.length} en TS`);
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        for (const k of Object.keys(a[i] ?? {})) {
          if (k === 'tms' || k === 'date_creation' || k === 'rowid') continue;
          const x = a[i]?.[k];
          const y = b[i]?.[k];
          const norm = (v: unknown) => JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v);
          const igual = k === 'json_dian' ? norm(x) === norm(y) : String(x) === String(y);
          if (!igual) {
            distintas.push(
              `${t} #${String(a[i]?.[orden])} ${k}:\n   SP: ${String(typeof x === 'object' ? JSON.stringify(x) : x).slice(0, 400)}\n   TS: ${String(typeof y === 'object' ? JSON.stringify(y) : y).slice(0, 400)}`,
            );
          }
        }
      }
    }
    // Correcciones de erp-node (solo en la copia TS): hora de Bogotá, resolución elegida y
    // usuario del consecutivo, sobre un documento sin consecutivo todavía.
    const [doc] = await q(
      poolTs,
      `SELECT f.rowid FROM llx_facture_fourn f JOIN llx_facture_fourn_extrafields e ON e.fk_object = f.rowid
        WHERE f.type = 0 AND f.fk_statut > 0 AND f.ref LIKE 'DS-%' ORDER BY f.rowid LIMIT 1`,
    );
    const idDoc = Number(doc?.rowid);
    const [resD] = await q(
      poolTs,
      "SELECT rowid FROM llx_facturacione_config_cuenta_cobro WHERE prefijo = 'D'",
    );
    mysql(
      COPIA_TS,
      `DELETE FROM llx_facturacione_resolucion_cuenta_cobro_dian WHERE fk_facture = ${idDoc}`,
    );
    const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
      await s.iniciar();
      const x = await armarJsonDocumentoSoporte(s, idDoc, {
        regenerar: 1,
        nota: false,
        idResolucion: Number(resD?.rowid),
        idUsuario: 7,
        ahora: '2026-12-06 08:15:42',
      });
      await s.confirmar();
      return x;
    });
    const [tx] = await q(
      poolTs,
      `SELECT CAST(remission_d AS CHAR) AS d, remission_h AS h, id_dian,
              JSON_UNQUOTE(JSON_EXTRACT(json_dian, '$.dataFactura.config.prefix')) AS p
         FROM llx_facturacione_config_cuenta_cobro_transaccion_dian WHERE fk_factura = ?`,
      [idDoc],
    );
    const [vin] = await q(
      poolTs,
      'SELECT fk_user, fk_config_resolution FROM llx_facturacione_resolucion_cuenta_cobro_dian WHERE fk_facture = ?',
      [idDoc],
    );
    const correcciones =
      ts[0] === 1 &&
      tx?.d === '2026-12-06' &&
      tx?.h === '08:15:42-05:00' &&
      tx?.p === 'D' &&
      String(tx?.id_dian).startsWith('D') &&
      Number(vin?.fk_user) === 7 &&
      Number(vin?.fk_config_resolution) === Number(resD?.rowid);
    console.log(
      `Correcciones (doc ${idDoc}): ${correcciones ? 'bien' : 'MAL'} — ${JSON.stringify({ r: ts[1], ...tx, ...vin })}`,
    );
    if (!correcciones) diferencias++;
    // Los JSON armados tienen las secciones esperadas (no quedaron en NULL).
    const nulos = await q(
      poolTs,
      'SELECT COUNT(*) AS n FROM llx_facturacione_config_cuenta_cobro_transaccion_dian WHERE json_dian IS NULL',
    );
    for (const r of respuestas.slice(0, 20)) console.log(`RESPUESTA DISTINTA ${r}`);
    for (const d of distintas.slice(0, 30)) console.log(`DISTINTO ${d}`);
    diferencias += respuestas.length + distintas.length;
    console.log(
      `\n${docs.length} documentos × 2 (regenerar y reusar): ${docs.length * 2 - respuestas.length} respuestas iguales, ${respuestas.length} distintas; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias; ${String(nulos[0]?.n)} JSON en NULL.`,
    );
  } finally {
    await poolSp.end();
    await poolTs.end();
  }
} finally {
  rmSync(volcado, { force: true });
  if (limitado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  for (const copia of [COPIA_SP, COPIA_TS]) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
      env: mysqlEnv,
    });
  }
}
console.log(diferencias === 0 ? 'Cero diferencias.' : `${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
