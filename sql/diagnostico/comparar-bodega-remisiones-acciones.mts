/**
 * Comparador de Bodega (EWM) · acciones de la remisión: «Validar» y «Eliminar» de la ficha real
 * (class/remision.class.php y remision_fourn.class.php, por php/bodega-copia.php) contra erp-node
 * (RemisionesAccionesService con los permisos de producción), cada lado en su copia.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-remisiones-acciones.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { RemisionesRepositorio } =
  await import('../../libs/domain/src/bodega/remisiones.repositorio.js');
const { RemisionesAccionesService } =
  await import('../../libs/domain/src/bodega/remisiones-acciones.service.js');
const { TercerosRepositorio } =
  await import('../../libs/domain/src/terceros/terceros.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_ra_php';
const E = 'mercaboy_prueba_ra_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `rem-acciones-${process.pid}.sql`);
const copiar = (de: string, a: string) => {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${de} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${a}; CREATE DATABASE ${a} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${a} < ${volcado}`], { env: mysqlEnv });
  rmSync(volcado);
};
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}; DROP DATABASE IF EXISTS ${E}`],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
copiar(ORIGEN, P);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];

// ── Siembra: máscaras, un prospecto y remisiones en borrador ──
const db0 = pool(P);
const uno = async (s: string) => Number((await q(db0, s))[0]?.rowid ?? 0);
const CLIENTE = await uno('SELECT rowid FROM llx_societe ORDER BY rowid LIMIT 1');
const PROSPECTO = await uno('SELECT rowid FROM llx_societe ORDER BY rowid DESC LIMIT 1');
await db0.query('UPDATE llx_societe SET client = 2 WHERE rowid = ?', [PROSPECTO]);
await db0.query('UPDATE llx_societe SET client = 0 WHERE rowid = ?', [CLIENTE]);
const PROVEEDOR = await uno(
  `SELECT rowid FROM llx_societe WHERE rowid NOT IN (${CLIENTE}, ${PROSPECTO}) ORDER BY rowid LIMIT 1`,
);
await db0.query('UPDATE llx_societe SET client = 0, fournisseur = 1 WHERE rowid = ?', [PROVEEDOR]);
const P1 = await uno(
  'SELECT rowid FROM llx_product WHERE fk_product_type = 0 ORDER BY rowid LIMIT 1',
);
await db0.query(
  `DELETE FROM llx_const WHERE name IN ('INTEGROSEWM_REMISIONES_SALIDA_MASCARA', 'INTEGROSEWM_REMISIONES_ENTRADA_MASCARA')`,
);
await db0.query(
  `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
   ('INTEGROSEWM_REMISIONES_SALIDA_MASCARA', 1, 'RM{yy}{mm}-{0000}', 'chaine', 0),
   ('INTEGROSEWM_REMISIONES_ENTRADA_MASCARA', 1, 'RME{yy}{mm}-{0000}', 'chaine', 0)`,
);
for (const t of [
  'integros_remisiondet',
  'integros_remision',
  'integros_remision_fourn_det',
  'integros_remision_fourn',
]) {
  await db0.query(`DELETE FROM llx_${t}`);
}
const mes =
  new Date().toISOString().slice(2, 4) + String(new Date().getMonth() + 1).padStart(2, '0');
await db0.query(
  `INSERT INTO llx_integros_remision (rowid, ref, entity, fk_soc, datef, datec, fk_statut, total_ttc, estado) VALUES
   (9101, '(PROV9101)', 1, ?, CURDATE(), NOW(), 0, 10, 0),
   (9102, '(PROV9102)', 1, ?, CURDATE(), NOW(), 0, 10, 0),
   (9103, '(PROV9103)', 1, ?, CURDATE(), NOW(), 0, 0, 0),
   (9104, ?, 1, ?, CURDATE(), NOW(), 1, 10, 0),
   (9105, '(PROV9105)', 1, ?, CURDATE(), NOW(), 0, 10, 0)`,
  [CLIENTE, PROSPECTO, CLIENTE, `RM${mes}-0007`, CLIENTE, CLIENTE],
);
await db0.query(
  `INSERT INTO llx_integros_remisiondet (fk_remision, fk_product, qty, subprice, total_ht, total_ttc, product_type, rang) VALUES
   (9101, ?, 1, 10, 10, 10, 0, 1), (9102, ?, 1, 10, 10, 10, 0, 1), (9104, ?, 1, 10, 10, 10, 0, 1),
   (9105, ?, 2, 5, 10, 10, 0, 1)`,
  [P1, P1, P1, P1],
);
await db0.query(
  `INSERT INTO llx_integros_remision_fourn (rowid, ref, entity, fk_soc, datef, datec, fk_statut, total_ttc) VALUES
   (9201, '(PROV9201)', 1, ?, CURDATE(), NOW(), 0, 10)`,
  [PROVEEDOR],
);
await db0.query(
  `INSERT INTO llx_integros_remision_fourn_det (fk_remision_fourn, fk_product, qty, subprice, total_ht, total_ttc, product_type, rang)
   VALUES (9201, ?, 1, 10, 10, 10, 0, 1)`,
  [P1],
);
// Una remisión con el mismo número (rowid) que una factura bloqueada por un usuario.
const FAC = await uno('SELECT rowid FROM llx_facture ORDER BY rowid DESC LIMIT 1');
await db0.query('DELETE FROM llx_facture_extrafields WHERE fk_object = ?', [FAC]);
await db0.query('INSERT INTO llx_facture_extrafields (fk_object, bloqueo_usuario) VALUES (?, 1)', [
  FAC,
]);
await db0.query(
  `INSERT INTO llx_integros_remision (rowid, ref, entity, fk_soc, datef, datec, fk_statut, total_ttc, estado)
   VALUES (?, ?, 1, ?, CURDATE(), NOW(), 0, 10, 0)`,
  [FAC, `(PROV${FAC})`, CLIENTE],
);
await db0.query(
  `INSERT INTO llx_integros_remisiondet (fk_remision, fk_product, qty, subprice, total_ht, total_ttc, product_type, rang)
   VALUES (?, ?, 1, 10, 10, 10, 0, 1)`,
  [FAC, P1],
);
await db0.end();
copiar(P, E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, ['sql/2026-12-10_bodega-remisiones.sql']);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const terceros = new TercerosRepositorio(dbErp);
const servicio = new RemisionesAccionesService(
  new RemisionesRepositorio(dbErp),
  {
    marcarComoCliente: (tx: never, id: number, c: boolean) => terceros.marcarCliente(tx, id, c),
  } as never,
  {
    valores: async (nombres: string[]) =>
      new Map(
        (
          await q(
            dbE,
            'SELECT name, value FROM llx_const WHERE name IN (?) AND entity IN (0, 1) ORDER BY entity',
            [nombres],
          )
        ).map((f) => [String(f.name), String(f.value)]),
      ),
  } as never,
  new TransaccionesLegado(dbErp, dbServicios as never),
  new Reloj(),
);
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (funcion: string, tipo: string, id: number) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/bodega-copia.php',
    ],
    {
      env: { ...env, COPIA: P, PETICION: JSON.stringify({ funcion, datos: { tipo, id } }) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()} ${r.stdout.toString()}`);
  const s = (
    JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
      salida: { resultado: number };
    }
  ).salida;
  return s.resultado > 0;
};
const erp = <T,>(p: Promise<T>) =>
  p.then(
    () => true,
    (e: { getResponse?: () => { error: string } }) => ({
      error: e.getResponse?.().error ?? String(e),
    }),
  );

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 2500)}\n      ERP ${jb.slice(0, 2500)}`);
  }
};
const remision = async (d: Pool, tabla: string, id: number) =>
  (
    await q(
      d,
      `SELECT ref, fk_statut, fk_user_valid, DATE_FORMAT(date_valid, '%Y-%m-%d') AS valida
         FROM llx_${tabla} WHERE rowid = ?`,
      [id],
    )
  ).map((f) => Object.values(f));
const lineas = async (d: Pool, id: number) =>
  Number(
    (
      await q(d, 'SELECT COUNT(*) AS n FROM llx_integros_remisiondet WHERE fk_remision = ?', [id])
    )[0]?.n,
  );
const cliente = async (d: Pool, id: number) =>
  Number((await q(d, 'SELECT client FROM llx_societe WHERE rowid = ?', [id]))[0]?.client);
const ok = (r: unknown) => r === true;

console.log(`Cliente ${CLIENTE} (client=0), prospecto ${PROSPECTO} (client=2)`);
console.log('\n1. Validar remisiones de salida');
for (const [id, tercero] of [
  [9101, CLIENTE],
  [9102, PROSPECTO],
] as const) {
  const a = php('clase:validar', 'salida', id);
  const b = await erp(servicio.validar(admin, todo, 'salida', id));
  comparar(`${id}: respuesta`, a, ok(b) ? true : b);
  comparar(
    `${id}: número, estado, validador y fecha`,
    await remision(dbP, 'integros_remision', id),
    await remision(dbE, 'integros_remision', id),
  );
  comparar(
    `${id}: el tercero queda cliente`,
    await cliente(dbP, tercero),
    await cliente(dbE, tercero),
    tercero === PROSPECTO
      ? 'el ERP clásico corre sobre la remisión la rutina de validación de facturas de integros, que deja al prospecto solo como cliente (1); erp-node aplica Societe::setAsCustomer: cliente y prospecto (3)'
      : undefined,
  );
}

const bloqueo = async (d: Pool) =>
  Number(
    (
      await q(d, 'SELECT bloqueo_usuario FROM llx_facture_extrafields WHERE fk_object = ?', [FAC])
    )[0]?.bloqueo_usuario,
  );
const aFac = php('clase:validar', 'salida', FAC);
const b0 = await erp(servicio.validar(admin, todo, 'salida', FAC));
comparar(`${FAC}: respuesta`, aFac, ok(b0));
comparar(
  `la factura ${FAC} (mismo número) conserva su bloqueo de usuario`,
  await bloqueo(dbP),
  await bloqueo(dbE),
  'el ERP clásico corre la rutina de validación de facturas con el número de la remisión y le quita el bloqueo a la factura con ese número',
);

console.log('\n2. Validaciones');
let a = php('clase:validar', 'salida', 9103);
let b = await erp(servicio.validar(admin, todo, 'salida', 9103));
comparar(
  'sin líneas: rechazada',
  a,
  ok(b),
  'el ERP clásico valida una remisión sin líneas (la ficha solo esconde el botón)',
);
comparar(
  'sin líneas: estado',
  await remision(dbP, 'integros_remision', 9103),
  await remision(dbE, 'integros_remision', 9103),
  'consecuencia de la anterior',
);
a = php('clase:validar', 'salida', 9104);
b = await erp(servicio.validar(admin, todo, 'salida', 9104));
comparar(
  'ya validada: rechazada',
  a,
  ok(b),
  'el ERP clásico la vuelve a validar (cambia validador y fecha)',
);

console.log('\n3. Validar la remisión de entrada');
a = php('clase:validar', 'entrada', 9201);
b = await erp(servicio.validar(admin, todo, 'entrada', 9201));
comparar('respuesta', a, ok(b));
comparar(
  'número, estado, validador y fecha',
  await remision(dbP, 'integros_remision_fourn', 9201),
  await remision(dbE, 'integros_remision_fourn', 9201),
);
comparar(
  'el proveedor no se marca como cliente',
  await cliente(dbP, PROVEEDOR),
  await cliente(dbE, PROVEEDOR),
  'el ERP clásico marca como cliente al proveedor de la remisión de entrada',
);

console.log('\n4. Eliminar');
a = php('clase:eliminar', 'salida', 9105);
b = await erp(servicio.eliminar(admin, todo, 'salida', 9105));
comparar('borrador: respuesta', a, ok(b) ? true : b);
comparar(
  'borrador: cabecera y líneas',
  [await remision(dbP, 'integros_remision', 9105), await lineas(dbP, 9105)],
  [await remision(dbE, 'integros_remision', 9105), await lineas(dbE, 9105)],
);
a = php('clase:eliminar', 'salida', 9104);
b = await erp(servicio.eliminar(admin, todo, 'salida', 9104));
comparar('validada: rechazada', a, ok(b));

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
