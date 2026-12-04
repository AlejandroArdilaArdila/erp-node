/**
 * Comparador de crear, editar, validar, aprobar, rechazar, devolver a borrador y borrar órdenes de
 * compra: integros (php/ordenes-compra-copia.php, una operación por proceso, con las llamadas de su
 * ficha) contra erp-node (OrdenesCompraEdicionService), cada uno en su COPIA de mercaboy con la
 * misma secuencia. Tras cada operación compara la orden (sin reloj), sus líneas, extrafields,
 * eventos de agenda nuevos y vínculos. Las correcciones (docs/pendientes-equipo.md, órdenes de
 * compra etapa 2) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-ordenes-compra.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { readFileSync, rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { MovimientosStockRepositorio } =
  await import('../../libs/domain/src/inventario/movimientos-stock.repositorio.js');
const { MovimientosStockService } =
  await import('../../libs/domain/src/inventario/movimientos-stock.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { OrdenesCompraEdicionRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra-edicion.repositorio.js');
const { OrdenesCompraEdicionService } =
  await import('../../libs/domain/src/compras/ordenes-compra-edicion.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_ocompra_php';
const COPIA_ERP = 'mercaboy_prueba_ocompra_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-ocompra-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-ocompra-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const volcado = join(tmpdir(), `ocompra-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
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
}
rmSync(volcado);
// Columnas propias de la orden (línea y descuento global): la ficha de erp-node las lee. En las
// dos copias, para que la fila de la orden tenga las mismas columnas.
const scriptLinea = readFileSync('sql/2026-12-04_ordenes-compra-linea.sql', 'utf8')
  .split('\n')
  .filter((l) => !l.startsWith('GRANT'))
  .join('\n');
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync('mysql', [...mysqlArgs, copia, '-e', scriptLinea], { env: mysqlEnv });
}

const pool = (database: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
// Los servicios de erp-node corren con los permisos de producción (erp_node + scripts nuevos).
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
]);
const dbErpServicios = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA_ERP,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: 'local',
});
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const desdeEvento = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m,
);
// Proveedor con tarifas: una que aplica a 100 unidades y otra cuyo mínimo no se alcanza.
const [t1, t2] = await q(
  dbPhp,
  `SELECT pfp.fk_soc, pfp.fk_product, pfp.quantity FROM llx_product_fournisseur_price pfp
   JOIN llx_product p ON p.rowid = pfp.fk_product
   WHERE pfp.fk_soc = 136 AND p.tobuy = 1 AND pfp.quantity BETWEEN 2 AND 100 ORDER BY pfp.rowid LIMIT 2`,
);
const proveedor = Number(t1!.fk_soc);
const conTarifa = Number(t1!.fk_product);
const sinTarifaQueAlcance = Number(t2!.fk_product);
const otroProducto = Number(
  (
    await q(
      dbPhp,
      'SELECT MIN(rowid) AS id FROM llx_product WHERE tobuy = 1 AND fk_product_type = 0 AND rowid NOT IN (?, ?)',
      [conTarifa, sinTarifaQueAlcance],
    )
  )[0]!.id,
);

interface Op {
  nombre: string;
  op:
    | 'crear'
    | 'linea'
    | 'editar'
    | 'quitar'
    | 'validar'
    | 'aprobar'
    | 'rechazar'
    | 'borrador'
    | 'borrar';
  datos?: Record<string, unknown>;
  /** Índice de la línea (0, 1…) en el orden en que se agregaron. */
  linea?: number;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'crear borrador',
    op: 'crear',
    datos: { refProveedor: 'COT-881', entrega: '2026-12-20', notaPublica: 'Entregar en bodega' },
  },
  {
    nombre: 'línea con la tarifa del proveedor (100 unidades)',
    op: 'linea',
    datos: { producto: conTarifa, cantidad: '100' },
  },
  {
    nombre: 'línea con precio y descuento digitados',
    op: 'linea',
    datos: { producto: sinTarifaQueAlcance, cantidad: '1', precio: '12345.67', descuento: '10' },
  },
  {
    nombre: 'línea con precio con IVA',
    op: 'linea',
    datos: { producto: otroProducto, cantidad: '3', precio: '11900', conIva: true, iva: '19' },
  },
  {
    nombre: 'editar cantidad y precio de la segunda',
    op: 'editar',
    linea: 1,
    datos: { cantidad: '2.5', precio: '10000' },
  },
  { nombre: 'quitar la tercera', op: 'quitar', linea: 2 },
  { nombre: 'validar', op: 'validar' },
  { nombre: 'aprobar', op: 'aprobar' },
  { nombre: 'devolver a borrador', op: 'borrador', esperada: 'erp-node registra el evento' },
  { nombre: 'validar de nuevo (conserva la ref)', op: 'validar' },
  { nombre: 'rechazar', op: 'rechazar', datos: { motivo: 'Precio alto' } },
  {
    nombre: 'aprobar una rechazada',
    op: 'aprobar',
    esperada:
      'integros la vuelve a "aprobar" sin cambiar nada (devuelve éxito); erp-node la rechaza',
  },
  { nombre: 'borrar la rechazada', op: 'borrar' },
];

const ids: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const lineas: Record<'php' | 'erp', number[]> = { php: [], erp: [] };

const php = (o: Op) => {
  const entrada: Record<string, unknown> = {
    op: o.op,
    usuario: 1,
    id: ids.php,
    proveedor,
    ...o.datos,
  };
  if (o.linea !== undefined) entrada.linea = lineas.php[o.linea];
  const r = spawnSync('php83', ['sql/diagnostico/php/ordenes-compra-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS: DOCS_PHP, ENTRADA: JSON.stringify(entrada) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    error?: string;
    id?: number;
    idLinea?: number;
  };
  if (o.op === 'crear' && s.ok) ids.php = s.id ?? 0;
  if (o.op === 'linea' && s.ok) lineas.php.push(s.idLinea ?? 0);
  return s.ok ? 'aceptada' : `rechazada: ${s.error ?? ''}`;
};

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(dbErp));
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const servicio = new OrdenesCompraEdicionService(
  new OrdenesCompraEdicionRepositorio(),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  new MovimientosStockService(new MovimientosStockRepositorio()),
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const erp = async (o: Op) => {
  try {
    const d = o.datos ?? {};
    const linea = o.linea !== undefined ? lineas.erp[o.linea]! : 0;
    if (o.op === 'crear') {
      ids.erp = (await servicio.crear(admin, { idProveedor: proveedor, ...d }, todo)).id;
    } else if (o.op === 'linea') {
      const r = await servicio.agregarLinea(
        admin,
        ids.erp,
        {
          idProducto: d.producto,
          cantidad: d.cantidad,
          precio: d.precio,
          precioIncluyeIva: d.conIva,
          descuento: d.descuento,
          iva: d.iva,
        },
        todo,
      );
      lineas.erp.push(r.idLinea);
    } else if (o.op === 'editar') {
      await servicio.editarLinea(
        admin,
        ids.erp,
        linea,
        { cantidad: d.cantidad, precio: d.precio, precioIncluyeIva: d.conIva },
        todo,
      );
    } else if (o.op === 'quitar') await servicio.borrarLinea(admin, ids.erp, linea, todo);
    else if (o.op === 'validar') await servicio.validar(admin, ids.erp, {}, todo);
    else if (o.op === 'aprobar') await servicio.aprobar(admin, ids.erp, {}, todo);
    else if (o.op === 'rechazar') await servicio.rechazar(admin, ids.erp, d, todo);
    else if (o.op === 'borrador') await servicio.aBorrador(admin, ids.erp, todo);
    else await servicio.borrar(admin, ids.erp, todo);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
};

const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (
      ['tms', 'date_creation', 'date_valid', 'date_approve', 'date_approve2', 'datec'].includes(k)
    )
      r[k] = v === null ? null : 'fecha';
    else r[k] = v;
  }
  return r;
};
const ultimoEvento = async (db: ReturnType<typeof pool>) =>
  Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m);
/** Eventos que dejó la operación (desde el último visto en esa copia). */
const estado = async (db: ReturnType<typeof pool>, id: number, desde: number) => ({
  orden: (await q(db, 'SELECT * FROM llx_commande_fournisseur WHERE rowid = ?', [id])).map(
    ({ rowid: _a, fk_user_modif: _m, ...resto }) => sinReloj(resto),
  ),
  extras: (
    await q(db, 'SELECT * FROM llx_commande_fournisseur_extrafields WHERE fk_object = ?', [id])
  ).map(
    ({ rowid: _a, tms: _b, fk_object: _c, fk_centro_costos: _d, fk_sede_compra: _e, ...resto }) =>
      resto,
  ),
  lineas: (
    await q(db, 'SELECT * FROM llx_commande_fournisseurdet WHERE fk_commande = ? ORDER BY rang', [
      id,
    ])
  ).map(
    // multicurrency_subprice_ttc: Dolibarr lo deja en 0 al agregar la línea (CommandeFournisseurLigne::insert
    // no lo escribe) y lo llena al editarla; erp-node lo guarda desde el principio.
    ({ rowid: _a, fk_commande: _b, description: _c, multicurrency_subprice_ttc: _d, ...resto }) =>
      resto,
  ),
  eventos: await q(
    db,
    'SELECT code, label, fk_soc, fk_user_author, elementtype, percent FROM llx_actioncomm WHERE id > ? ORDER BY id',
    [Math.max(desde, desdeEvento)],
  ),
});

let diferencias = 0;
for (const o of OPS) {
  const [dp, de] = [await ultimoEvento(dbPhp), await ultimoEvento(dbErpPool)];
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, ids.php, dp);
  const se = await estado(dbErpPool, ids.erp, de);
  const respuesta = p.startsWith('aceptada') === e.startsWith('aceptada');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = respuesta && distintos.length === 0;
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    }
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  }
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
