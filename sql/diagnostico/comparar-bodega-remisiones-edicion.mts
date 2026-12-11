/**
 * Comparador de Bodega (EWM) · crear y editar remisiones: la creación de la ficha real
 * (Remision::create / RemisionFourn::create con lo que asigna card.php), saveNewLine de la API
 * (api_remision / api_remisionFourn) y confirm_deleteline (deleteLine + line_order), por
 * php/bodega-copia.php, contra erp-node (RemisionesEdicionService con los permisos de producción),
 * cada lado en su copia.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-remisiones-edicion.mts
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
const { RemisionesEdicionService } =
  await import('../../libs/domain/src/bodega/remisiones-edicion.service.js');
const { TercerosRepositorio } =
  await import('../../libs/domain/src/terceros/terceros.repositorio.js');
const { ConsultaStockRepositorio } =
  await import('../../libs/domain/src/inventario/consulta-stock.repositorio.js');
const { ConsultaStockService } =
  await import('../../libs/domain/src/inventario/consulta-stock.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_re_php';
const E = 'mercaboy_prueba_re_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `rem-edicion-${process.pid}.sql`);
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

// ── Siembra: un cliente, un proveedor, un producto y un servicio; sin remisiones ──
const db0 = pool(P);
const uno = async (s: string) => Number((await q(db0, s))[0]?.rowid ?? 0);
const CLIENTE = await uno('SELECT rowid FROM llx_societe ORDER BY rowid LIMIT 1');
await db0.query('UPDATE llx_societe SET client = 1, status = 1 WHERE rowid = ?', [CLIENTE]);
const PROVEEDOR = await uno(
  `SELECT rowid FROM llx_societe WHERE rowid <> ${CLIENTE} ORDER BY rowid LIMIT 1`,
);
await db0.query('UPDATE llx_societe SET client = 0, fournisseur = 1, status = 1 WHERE rowid = ?', [
  PROVEEDOR,
]);
const P1 = await uno(
  'SELECT rowid FROM llx_product WHERE fk_product_type = 0 ORDER BY rowid LIMIT 1',
);
const S1 = await uno(`SELECT rowid FROM llx_product WHERE rowid <> ${P1} ORDER BY rowid LIMIT 1`);
await db0.query('UPDATE llx_product SET fk_product_type = 1, tobatch = 0 WHERE rowid = ?', [S1]);
await db0.query('UPDATE llx_product SET tobatch = 0 WHERE rowid = ?', [P1]);
for (const t of [
  'integros_remisiondet',
  'integros_remision',
  'integros_remision_fourn_det',
  'integros_remision_fourn',
]) {
  await db0.query(`DELETE FROM llx_${t}`);
}
await db0.query(
  `INSERT INTO llx_integros_remision_fourn (rowid, ref, entity, fk_soc, datef, datec, fk_statut, total_ht, total_tva, total_ttc)
   VALUES (9301, '(PROV9301)', 1, ?, CURDATE(), NOW(), 0, 0, 0, 0)`,
  [PROVEEDOR],
);
const COND = 3; // 30 días fin de mes
const MODO = Number(
  (await q(db0, "SELECT value FROM llx_const WHERE name = 'PREDEFINED_PAYMENT_MODE'"))[0]?.value ??
    4,
);
await db0.end();
copiar(P, E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, [
  'sql/2026-12-10_bodega-remisiones.sql',
  'sql/2026-12-11_bodega-remisiones-edicion.sql',
]);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const terceros = new TercerosRepositorio(dbErp);
const servicio = new RemisionesEdicionService(
  new RemisionesRepositorio(dbErp),
  {
    paraDocumento: async (id: number, tipo: 'cliente' | 'proveedor', entity: number, tx?: never) =>
      (await terceros.paraDocumento({ id }, tipo, entity, tx))[0] ?? null,
  } as never,
  new ConsultaStockService(new ConsultaStockRepositorio(dbErp)),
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

const php = (peticion: Record<string, unknown>) => {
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
      env: { ...env, COPIA: P, PETICION: JSON.stringify(peticion) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()} ${r.stdout.toString()}`);
  return (JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as { salida: unknown })
    .salida;
};
/** saveNewLine: el formulario serializado de la ficha (#addproduct). */
const linea = (
  tipo: 'salida' | 'entrada',
  accion: 'create' | 'edit',
  id: number,
  f: Record<string, string>,
  rowid?: number,
) => {
  const campos = new URLSearchParams({
    [tipo === 'salida' ? 'idRemision' : 'idRemisionFourn']: String(id),
    remise_type: '0',
    remise: '',
    dp_desc: '',
    detalle_lotes: '',
    ...f,
  });
  return php({
    funcion: tipo === 'salida' ? 'remision:postSaveProducto' : 'remisionFourn:postSaveProducto',
    post: { action: accion, formulario: campos.toString(), ...(rowid ? { rowid } : {}) },
  }) as { status: number; msg: string };
};
const erp = <T,>(p: Promise<T>) =>
  p.then(
    (v) => v,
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
const T = {
  salida: {
    cab: 'integros_remision',
    det: 'integros_remisiondet',
    fk: 'fk_remision',
    ref: 'ref_client',
  },
  entrada: {
    cab: 'integros_remision_fourn',
    det: 'integros_remision_fourn_det',
    fk: 'fk_remision_fourn',
    ref: 'ref_supplier',
  },
} as const;
const cabecera = async (d: Pool, tipo: 'salida' | 'entrada', id: number) =>
  (
    await q(
      d,
      `SELECT ref, entity, type, fk_soc, DATE_FORMAT(datef, '%Y-%m-%d') AS fecha, ${T[tipo].ref} AS ref_tercero,
              note_public, note_private, fk_cond_reglement, fk_mode_reglement,
              DATE_FORMAT(date_lim_reglement, '%Y-%m-%d') AS vence, fk_user_author, fk_statut,
              multicurrency_code, CAST(multicurrency_tx AS DECIMAL(24,8)) AS tx
         FROM llx_${T[tipo].cab} WHERE rowid = ?`,
      [id],
    )
  )[0] ?? null;
const totales = async (d: Pool, tipo: 'salida' | 'entrada', id: number) =>
  (
    await q(
      d,
      `SELECT CAST(total_ht AS DECIMAL(24,2)) AS ht, CAST(total_tva AS DECIMAL(24,2)) AS tva,
              CAST(total_ttc AS DECIMAL(24,2)) AS ttc
         FROM llx_${T[tipo].cab} WHERE rowid = ?`,
      [id],
    )
  )[0] ?? null;
const lineas = async (d: Pool, tipo: 'salida' | 'entrada', id: number) =>
  q(
    d,
    `SELECT fk_product, ref_ext, description, CAST(tva_tx AS DECIMAL(10,4)) AS iva,
            CAST(qty AS DECIMAL(24,8)) AS qty, CAST(remise_percent AS DECIMAL(24,8)) AS descuento,
            CAST(subprice AS DECIMAL(24,8)) AS precio, CAST(total_ht AS DECIMAL(24,8)) AS ht,
            CAST(total_tva AS DECIMAL(24,8)) AS tva, CAST(total_ttc AS DECIMAL(24,8)) AS ttc,
            product_type, fk_user_author, multicurrency_code, detalle_lotes
       FROM llx_${T[tipo].det} WHERE ${T[tipo].fk} = ? ORDER BY rowid`,
    [id],
  );
const idsLinea = async (d: Pool, tipo: 'salida' | 'entrada', id: number) =>
  (
    await q(d, `SELECT rowid FROM llx_${T[tipo].det} WHERE ${T[tipo].fk} = ? ORDER BY rowid`, [id])
  ).map((f) => Number(f.rowid));
const ultima = async (d: Pool, tipo: 'salida' | 'entrada') =>
  Number((await q(d, `SELECT MAX(rowid) AS id FROM llx_${T[tipo].cab}`))[0]?.id ?? 0);
const hoy = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

console.log(`Cliente ${CLIENTE}, proveedor ${PROVEEDOR}, producto ${P1}, servicio ${S1}`);
console.log('\n1. Crear la remisión de salida');
let a: unknown = php({
  funcion: 'clase:crear',
  datos: {
    tipo: 'salida',
    socid: CLIENTE,
    fecha: hoy,
    ref: 'OC-1',
    cond: COND,
    notaPublica: 'Entregar en portería',
    notaPrivada: 'Cliente nuevo',
  },
});
let b: unknown = await erp(
  servicio.crear(admin, todo, 'salida', {
    idTercero: CLIENTE,
    fecha: hoy,
    refTercero: 'OC-1',
    idCondicion: COND,
    notaPublica: 'Entregar en portería',
    notaPrivada: 'Cliente nuevo',
  }),
);
const RS = await ultima(dbP, 'salida');
comparar('respuesta: el id', RS, (b as { id: number }).id);
comparar(
  'cabecera: (PROVn), tercero, fecha, ref., notas, condición, modo predeterminado, vencimiento, autor, moneda',
  await cabecera(dbP, 'salida', RS),
  await cabecera(dbE, 'salida', RS),
);

console.log('\n2. Líneas de la salida');
a = linea('salida', 'create', RS, {
  idprod: String(P1),
  qty: '3',
  price_ht: '1000.55',
  tva_tx: '19',
  remise: '10',
  dp_desc: 'Bulto azul',
});
b = await erp(
  servicio.agregarLinea(admin, todo, 'salida', RS, {
    idProducto: P1,
    cantidad: '3',
    precio: '1000.55',
    iva: '19',
    descuento: '10',
    descripcion: 'Bulto azul',
  }),
);
comparar(
  'descuento en %: respuesta',
  (a as { status: number }).status,
  'idLinea' in (b as object) ? 1 : b,
);
a = linea('salida', 'create', RS, {
  idprod: String(P1),
  qty: '2',
  price_ttc: '1190',
  tva_tx: '19',
  remise_type: '1',
  remise: '100',
});
b = await erp(
  servicio.agregarLinea(admin, todo, 'salida', RS, {
    idProducto: P1,
    cantidad: '2',
    precio: '1190',
    precioIncluyeIva: true,
    iva: '19',
    descuento: '100',
    descuentoEnPesos: true,
  }),
);
comparar(
  'precio con IVA y descuento en pesos: respuesta',
  (a as { status: number }).status,
  'idLinea' in (b as object) ? 1 : b,
);
comparar('líneas de producto', await lineas(dbP, 'salida', RS), await lineas(dbE, 'salida', RS));
comparar(
  'totales de la cabecera',
  await totales(dbP, 'salida', RS),
  await totales(dbE, 'salida', RS),
);

a = linea('salida', 'create', RS, { idprod: String(S1), qty: '1', price_ht: '5000', tva_tx: '0' });
b = await erp(
  servicio.agregarLinea(admin, todo, 'salida', RS, {
    idProducto: S1,
    cantidad: '1',
    precio: '5000',
    iva: '0',
  }),
);
const tipos = async (d: Pool) =>
  (await lineas(d, 'salida', RS)).map((l) => [l.fk_product, l.product_type]);
comparar(
  'servicio: tipo de la línea',
  await tipos(dbP),
  await tipos(dbE),
  'el ERP clásico guarda toda línea como producto (product_type 0), también los servicios',
);

const [l1P] = await idsLinea(dbP, 'salida', RS);
const [l1E] = await idsLinea(dbE, 'salida', RS);
a = linea(
  'salida',
  'edit',
  RS,
  { idprod: String(P1), qty: '5', price_ht: '1000.55', tva_tx: '19', remise: '10' },
  l1P,
);
b = await erp(
  servicio.cambiarLinea(admin, todo, 'salida', RS, l1E, {
    cantidad: '5',
    precio: '1000.55',
    iva: '19',
    descuento: '10',
  }),
);
comparar(
  'cambiar la línea: la línea',
  (await lineas(dbP, 'salida', RS))[0],
  (await lineas(dbE, 'salida', RS))[0],
);
comparar(
  'cambiar la línea: totales de la cabecera',
  await totales(dbP, 'salida', RS),
  await totales(dbE, 'salida', RS),
  'al editar, el ERP clásico resta un campo que no existe (tva) y el IVA de la cabecera queda de más; erp-node suma las líneas',
);

const [, l2P] = await idsLinea(dbP, 'salida', RS);
const [, l2E] = await idsLinea(dbE, 'salida', RS);
a = php({ funcion: 'clase:eliminarLinea', datos: { tipo: 'salida', id: RS, linea: l2P } });
b = await erp(servicio.eliminarLinea(admin, todo, 'salida', RS, l2E));
comparar(
  'quitar una línea: las que quedan',
  (await lineas(dbP, 'salida', RS)).map((l) => [l.fk_product, l.qty]),
  (await lineas(dbE, 'salida', RS)).map((l) => [l.fk_product, l.qty]),
);
const sumaLineas = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT CAST(SUM(total_ht) AS DECIMAL(24,2)) AS ht, CAST(SUM(total_tva) AS DECIMAL(24,2)) AS tva,
              CAST(SUM(total_ttc) AS DECIMAL(24,2)) AS ttc FROM llx_integros_remisiondet WHERE fk_remision = ?`,
      [RS],
    )
  )[0];
comparar(
  'erp-node: los totales de la cabecera = suma de las líneas',
  await sumaLineas(dbE),
  await totales(dbE, 'salida', RS),
);

console.log('\n3. Crear la remisión de entrada y sus líneas');
a = php({
  funcion: 'clase:crear',
  datos: { tipo: 'entrada', socid: PROVEEDOR, fecha: hoy, ref: 'F-9' },
});
b = await erp(
  servicio.crear(admin, todo, 'entrada', {
    idTercero: PROVEEDOR,
    fecha: hoy,
    refTercero: 'F-9',
    idModo: MODO,
  }),
);
const creadaP = (a as { resultado: number; error: string }).resultado > 0;
const creadaE = 'id' in (b as object);
comparar(
  'crear la remisión de entrada',
  creadaP ? 'creada' : `falla: ${(a as { error: string }).error}`,
  creadaE ? 'creada' : b,
  'el ERP clásico no puede crear remisiones de entrada: al crearla recalcula los totales escribiendo la columna «tva», que la tabla no tiene, y deshace todo (FailedToUpdatePrice)',
);
const idE = (b as { id: number }).id;
comparar(
  'erp-node: la entrada nueva queda con el proveedor, la ref., el modo de pago y en borrador',
  { fk_soc: PROVEEDOR, ref_tercero: 'F-9', fk_mode_reglement: MODO, fk_statut: 0 },
  (({ fk_soc, ref_tercero, fk_mode_reglement, fk_statut }) => ({
    fk_soc,
    ref_tercero,
    fk_mode_reglement,
    fk_statut,
  }))((await cabecera(dbE, 'entrada', idE)) ?? {}),
);
// Las líneas se comparan sobre la entrada en borrador sembrada igual en las dos copias.
const RE = 9301;
a = linea('entrada', 'create', RE, {
  idprod: String(P1),
  qty: '4',
  price_ht: '800',
  tva_tx: '19',
  fourn_ref: 'P-77',
});
b = await erp(
  servicio.agregarLinea(admin, todo, 'entrada', RE, {
    idProducto: P1,
    cantidad: '4',
    precio: '800',
    iva: '19',
    refProveedor: 'P-77',
  }),
);
comparar(
  'línea con la ref. del proveedor',
  await lineas(dbP, 'entrada', RE),
  await lineas(dbE, 'entrada', RE),
);
comparar(
  'totales de la cabecera',
  await totales(dbP, 'entrada', RE),
  await totales(dbE, 'entrada', RE),
);
const [le1P] = await idsLinea(dbP, 'entrada', RE);
const [le1E] = await idsLinea(dbE, 'entrada', RE);
php({ funcion: 'clase:eliminarLinea', datos: { tipo: 'entrada', id: RE, linea: le1P } });
await erp(servicio.eliminarLinea(admin, todo, 'entrada', RE, le1E));
comparar(
  'quitar la línea: totales de la cabecera',
  await totales(dbP, 'entrada', RE),
  await totales(dbE, 'entrada', RE),
);

console.log('\n4. Remisión validada');
await dbP.query(`UPDATE llx_integros_remision SET fk_statut = 1 WHERE rowid = ?`, [RS]);
await dbE.query(`UPDATE llx_integros_remision SET fk_statut = 1 WHERE rowid = ?`, [RS]);
a = linea('salida', 'create', RS, { idprod: String(P1), qty: '1', price_ht: '10', tva_tx: '0' });
b = await erp(
  servicio.agregarLinea(admin, todo, 'salida', RS, {
    idProducto: P1,
    cantidad: '1',
    precio: '10',
    iva: '0',
  }),
);
comparar(
  'agregar a una validada',
  (a as { status: number }).status === 1 ? 'agregada' : 'rechazada',
  'idLinea' in (b as object) ? 'agregada' : 'rechazada',
  'saveNewLine del ERP clásico no revisa el estado y agrega líneas a remisiones validadas',
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
