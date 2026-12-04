/**
 * Comparador de la etapa 3 de órdenes de compra (pedir, recibir, deshacer una recepción,
 * clasificar recibido y facturada, reabrir y cancelar): integros/Dolibarr
 * (php/ordenes-compra-copia.php, una operación por proceso, con las llamadas de la ficha y de
 * dispatch.php del núcleo) contra erp-node (OrdenesCompraRecepcionService), cada uno en su COPIA
 * de mercaboy con la misma secuencia. Tras cada operación compara la orden (sin reloj), los
 * despachos, los movimientos de stock de la orden, existencias y PMP de los productos y los
 * códigos de los eventos nuevos (las etiquetas se imprimen para revisarlas). Las correcciones
 * (docs/pendientes-equipo.md, órdenes de compra etapa 3) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-ordenes-compra-recepcion.mts
 *   CON_STOCK=1 npx tsx ...   # además, STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER = 1 en las copias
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
const { OrdenesCompraRecepcionRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra-recepcion.repositorio.js');
const { OrdenesCompraRecepcionService } =
  await import('../../libs/domain/src/compras/ordenes-compra-recepcion.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_ocrec_php';
const COPIA_ERP = 'mercaboy_prueba_ocrec_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-ocrec-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-ocrec-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const volcado = join(tmpdir(), `ocrec-${process.pid}.sql`);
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

const CON_STOCK = env.CON_STOCK === '1';
if (CON_STOCK) {
  for (const copia of [COPIA_PHP, COPIA_ERP]) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        copia,
        '-e',
        `DELETE FROM llx_const WHERE name = 'STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER';
         INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER', 1, '1', 'chaine', 0)`,
      ],
      { env: mysqlEnv },
    );
  }
}

// ---------------------------------------------------------------- datos (iguales en las dos)
const desdeEvento = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m,
);
const desdeMovimiento = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_stock_mouvement'))[0]!.m,
);
const [t1, t2] = await q(
  dbPhp,
  `SELECT pfp.fk_soc, pfp.fk_product FROM llx_product_fournisseur_price pfp
   JOIN llx_product p ON p.rowid = pfp.fk_product
   WHERE pfp.fk_soc = 136 AND p.tobuy = 1 AND p.fk_product_type = 0 AND pfp.quantity BETWEEN 2 AND 100
   ORDER BY pfp.rowid LIMIT 2`,
);
const proveedor = Number(t1!.fk_soc);
const productoA = Number(t1!.fk_product);
const productoB = Number(t2!.fk_product);
const bodega = Number(
  (
    await q(
      dbPhp,
      `SELECT MIN(e.rowid) AS id FROM llx_entrepot e WHERE e.statut = 1 AND (e.fk_parent IS NULL OR e.fk_parent = 0)
         AND NOT EXISTS (SELECT 1 FROM llx_entrepot h WHERE h.fk_parent = e.rowid AND h.statut = 1)`,
    )
  )[0]!.id,
);

interface Op {
  nombre: string;
  op: string;
  datos?: Record<string, unknown>;
  /** Para recibir: índice de la línea en el orden en que se agregaron. */
  lineas?: Array<{ linea: number; cantidad: string }>;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'crear', op: 'crear', datos: { refProveedor: 'COT-R1' } },
  { nombre: 'línea A (100)', op: 'linea', datos: { producto: productoA, cantidad: '100' } },
  {
    nombre: 'línea B (2.5 con 10% de descuento)',
    op: 'linea',
    datos: { producto: productoB, cantidad: '2.5', precio: '12345.67', descuento: '10' },
  },
  { nombre: 'validar', op: 'validar' },
  { nombre: 'aprobar', op: 'aprobar' },
  {
    nombre: 'cancelar sin pedir',
    op: 'cancelar',
    datos: { motivo: 'Proveedor sin cupo' },
  },
  {
    nombre: 'reabrir la cancelada (vuelve a aprobada)',
    op: 'reabrir',
    esperada: 'erp-node deja el evento de la reapertura',
  },
  { nombre: 'pedir', op: 'pedir', datos: { fecha: '2026-12-03', metodo: 4 } },
  {
    nombre: 'recibir 40 de A (parcial)',
    op: 'recibir',
    lineas: [{ linea: 0, cantidad: '40' }],
    datos: { comentario: 'Remisión 15', cerrar: true },
  },
  {
    nombre: 'recibir el resto (60 de A y 2.5 de B): queda recibida',
    op: 'recibir',
    lineas: [
      { linea: 0, cantidad: '60' },
      { linea: 1, cantidad: '2.5' },
    ],
    datos: { cerrar: true },
  },
  {
    nombre: 'deshacer lo recibido de B',
    op: 'deshacer',
    datos: { producto: productoB },
    // Con stock, B ya no tiene existencias en la bodega: Dolibarr y erp-node lo rechazan.
    ...(CON_STOCK
      ? {}
      : {
          esperada:
            'Dolibarr la deja "Recibida" sin B; erp-node la pasa a parcial y deja el evento',
        }),
  },
  {
    nombre: 'deshacer los 60 de A',
    op: 'deshacer',
    datos: { producto: productoA },
    esperada: 'Dolibarr la deja "Recibida" sin los 60; erp-node la pasa a parcial y deja el evento',
  },
  {
    nombre: 'recibir otra vez los 60 de A, sin cerrar',
    op: 'recibir',
    lineas: [{ linea: 0, cantidad: '60' }],
    datos: { cerrar: false },
    esperada:
      'sigue del paso anterior: Dolibarr la tenía "Recibida" y ahí se queda; erp-node, parcial (sin cerrar, ambos la dejan parcial)',
  },
  { nombre: 'clasificar recibida (total)', op: 'clasificar', datos: { tipo: 'total' } },
  { nombre: 'clasificar facturada', op: 'facturada' },
  {
    nombre: 'reabrir (recibida → parcial)',
    op: 'reabrir',
    esperada: 'erp-node deja el evento de la reapertura',
  },
  {
    nombre: 'reabrir (parcial → pedida)',
    op: 'reabrir',
    esperada: 'erp-node deja el evento de la reapertura',
  },
  {
    nombre: 'clasificar "nunca llegó"',
    op: 'clasificar',
    datos: { tipo: 'nunca', comentario: 'Se cayó el pedido' },
  },
];

const ids: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const lineas: Record<'php' | 'erp', number[]> = { php: [], erp: [] };
/** Último despacho del producto en la orden. */
const ultimoDespacho = async (db: ReturnType<typeof pool>, id: number, producto: unknown) =>
  Number(
    (
      await q(
        db,
        'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_receptiondet_batch WHERE fk_element = ? AND fk_product = ?',
        [id, producto],
      )
    )[0]!.m,
  );

const php = async (o: Op) => {
  const entrada: Record<string, unknown> = {
    op: o.op,
    usuario: 1,
    id: ids.php,
    proveedor,
    ...o.datos,
  };
  if (o.lineas)
    entrada.lineas = o.lineas.map((l) => ({
      linea: lineas.php[l.linea],
      cantidad: l.cantidad,
      almacen: bodega,
    }));
  if (o.op === 'deshacer')
    entrada.despacho = await ultimoDespacho(dbPhp, ids.php, o.datos?.producto);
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
const alcances = new AlcanceComprasService(constantes, almacenes);
const movimientos = new MovimientosStockService(new MovimientosStockRepositorio());
const consulta = new OrdenesCompraRepositorio(dbErp);
const edicionRepo = new OrdenesCompraEdicionRepositorio();
const edicion = new OrdenesCompraEdicionService(
  edicionRepo,
  consulta,
  transacciones,
  constantes,
  alcances,
  almacenes,
  movimientos,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const recepcion = new OrdenesCompraRecepcionService(
  new OrdenesCompraRecepcionRepositorio(),
  edicionRepo,
  consulta,
  transacciones,
  constantes,
  alcances,
  almacenes,
  movimientos,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const erp = async (o: Op) => {
  try {
    const d = o.datos ?? {};
    if (o.op === 'crear') {
      ids.erp = (await edicion.crear(admin, { idProveedor: proveedor, ...d }, todo)).id;
    } else if (o.op === 'linea') {
      const r = await edicion.agregarLinea(
        admin,
        ids.erp,
        { idProducto: d.producto, cantidad: d.cantidad, precio: d.precio, descuento: d.descuento },
        todo,
      );
      lineas.erp.push(r.idLinea);
    } else if (o.op === 'validar') await edicion.validar(admin, ids.erp, {}, todo);
    else if (o.op === 'aprobar') await edicion.aprobar(admin, ids.erp, {}, todo);
    else if (o.op === 'pedir')
      await recepcion.pedir(admin, ids.erp, { fecha: d.fecha, idMetodo: d.metodo }, todo);
    else if (o.op === 'cancelar') await recepcion.cancelar(admin, ids.erp, d, todo);
    else if (o.op === 'reabrir') await recepcion.reabrir(admin, ids.erp, todo);
    else if (o.op === 'recibir')
      await recepcion.recibir(
        admin,
        ids.erp,
        {
          lineas: (o.lineas ?? []).map((l) => ({
            idLinea: lineas.erp[l.linea],
            cantidad: l.cantidad,
            idAlmacen: bodega,
          })),
          ...(d.comentario ? { comentario: d.comentario } : {}),
          cerrar: d.cerrar,
        },
        todo,
      );
    else if (o.op === 'deshacer')
      await recepcion.deshacerRecepcion(
        admin,
        ids.erp,
        await ultimoDespacho(dbErpPool, ids.erp, d.producto),
        todo,
      );
    else if (o.op === 'clasificar') await recepcion.clasificarRecibido(admin, ids.erp, d, todo);
    else if (o.op === 'facturada') await recepcion.clasificarFacturada(admin, ids.erp, todo);
    else throw new Error(`op ${o.op}`);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
};

const RELOJ = [
  'tms',
  'date_creation',
  'date_valid',
  'date_approve',
  'date_approve2',
  'datec',
  'datem',
];
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) r[k] = RELOJ.includes(k) && v !== null ? 'fecha' : v;
  return r;
};
const ultimoEvento = async (db: ReturnType<typeof pool>) =>
  Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m);
const estado = async (db: ReturnType<typeof pool>, lado: 'php' | 'erp', desde: number) => {
  const id = ids[lado];
  const indice = (l: unknown) => lineas[lado].indexOf(Number(l));
  return {
    orden: (await q(db, 'SELECT * FROM llx_commande_fournisseur WHERE rowid = ?', [id])).map(
      // date_reception: Dolibarr 24 no la escribe; erp-node sí (corrección documentada).
      ({ rowid: _a, fk_user_modif: _m, date_reception: _r, ...resto }) => sinReloj(resto),
    ),
    despachos: (
      await q(db, 'SELECT * FROM llx_receptiondet_batch WHERE fk_element = ? ORDER BY rowid', [id])
    ).map(({ rowid: _a, fk_element: _b, fk_elementdet: l, ...resto }) => ({
      linea: indice(l),
      ...sinReloj(resto),
    })),
    movimientos: (
      await q(
        db,
        `SELECT m.*, ef.tipo_causa FROM llx_stock_mouvement m
         LEFT JOIN llx_stock_mouvement_extrafields ef ON ef.fk_object = m.rowid
         WHERE m.rowid > ? AND m.fk_product IN (?, ?) ORDER BY m.rowid`,
        [desdeMovimiento, productoA, productoB],
      )
    ).map(({ rowid: _a, fk_origin: _b, inventorycode: c, ...resto }) => ({
      inventorycode: c ? 'código' : c,
      ...sinReloj(resto),
      // Devolución (tipo 2): Dolibarr la registra con precio 0 (el formulario no lo envía);
      // erp-node, al costo de la línea (corrección documentada).
      ...(Number(resto.type_mouvement) === 2 ? { price: 'costo' } : {}),
    })),
    existencias: await q(
      db,
      `SELECT p.rowid, CAST(p.pmp AS CHAR) AS pmp, CAST(p.stock AS CHAR) AS stock,
              (SELECT GROUP_CONCAT(CONCAT(ps.fk_entrepot, ':', ps.reel) ORDER BY ps.fk_entrepot) FROM llx_product_stock ps WHERE ps.fk_product = p.rowid) AS bodegas
       FROM llx_product p WHERE p.rowid IN (?, ?) ORDER BY p.rowid`,
      [productoA, productoB],
    ),
    eventos: await q(
      db,
      'SELECT code, fk_soc, fk_user_author, elementtype, percent FROM llx_actioncomm WHERE id > ? ORDER BY id',
      [Math.max(desde, desdeEvento)],
    ),
  };
};
const etiquetas = async (db: ReturnType<typeof pool>, desde: number) =>
  (
    await q(db, 'SELECT label, note FROM llx_actioncomm WHERE id > ? ORDER BY id', [
      Math.max(desde, desdeEvento),
    ])
  ).map((e) => `${String(e.label)} | ${String(e.note).replace(/\n/g, '⏎')}`);

console.log(`Stock al recibir: ${CON_STOCK ? 'sí' : 'no (como mercaboy)'} · bodega ${bodega}`);
let diferencias = 0;
for (const o of OPS) {
  const [dp, de] = [await ultimoEvento(dbPhp), await ultimoEvento(dbErpPool)];
  const p = await php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, 'php', dp);
  const se = await estado(dbErpPool, 'erp', de);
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
  const [ep, ee] = [await etiquetas(dbPhp, dp), await etiquetas(dbErpPool, de)];
  for (const x of ep) console.log(`      evento PHP: ${x}`);
  for (const x of ee) console.log(`      evento ERP: ${x}`);
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
