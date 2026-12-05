/**
 * Comparador de la etapa 2 de promociones (lanzar, suspender, eliminar): integros (PHP,
 * php/promociones-estado-copia.php) contra erp-node (PromocionesEstadoService), cada uno sobre su
 * propia COPIA de mercaboy con los mismos escenarios sembrados y la misma secuencia de operaciones.
 *
 * Compara la respuesta de cada operación (aceptada o rechazada y el mensaje), el estado final y la
 * última entrada del historial, y los productos que recibiría el POS. Las correcciones a propósito
 * (docs/promociones.md) se marcan como ESPERADA y no cuentan como diferencia.
 *
 * Sin avisos reales: el PHP corre sin api_key y erp-node con un AvisosPosService falso.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-promociones-estado.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { PromocionesWebRepositorio } =
  await import('../../libs/domain/src/productos/promociones-web.repositorio.js');
const { PromocionesEstadoRepositorio } =
  await import('../../libs/domain/src/productos/promociones-estado.repositorio.js');
const { PromocionesEstadoService, productosParaPos } =
  await import('../../libs/domain/src/productos/promociones-estado.service.js');
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/facturacion/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/facturacion/ventas-productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { PromocionesAuditoriaRepositorio } =
  await import('../../libs/domain/src/productos/promociones-auditoria.repositorio.js');
const { PromocionesAuditoriaService } =
  await import('../../libs/domain/src/productos/promociones-auditoria.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_promoestado_php';
const COPIA_ERP = 'mercaboy_prueba_promoestado_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-promoestado');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (q: string) => execFileSync('mysql', [...mysqlArgs, '-e', q], { env: mysqlEnv });

rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `promoestado-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  mysql(
    `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${copia} < ${volcado}`], {
    env: mysqlEnv,
  });
}
rmSync(volcado);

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

// ---------------------------------------------------------------- escenarios (iguales en las dos)
const VIGENTE = { date_start: '2026-11-01 00:00:00', date_end: '2027-06-30 23:59:00' };
async function sembrar(db: ReturnType<typeof pool>): Promise<Record<string, number>> {
  const q = async (s: string, p: unknown[] = []) =>
    ((await db.query(s, p)) as unknown as [Filas])[0];
  // Productos con precio y costo, que no estén en ninguna promoción (mercaboy tiene una).
  const productos = (
    await q(`SELECT p.rowid AS id FROM llx_product p
             WHERE p.price > 1000 AND (p.cost_price > 0 OR p.pmp > 0)
               AND p.rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products)
               AND p.rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products_descuento)
             ORDER BY p.rowid LIMIT 20`)
  ).map((r) => Number(r.id));
  if (productos.length < 12) throw new Error('Faltan productos con precio y costo en la copia');
  const cliente = Number(
    (await q('SELECT rowid AS id FROM llx_societe ORDER BY rowid LIMIT 1'))[0]!.id,
  );
  const nueva = async (codigo: string, datos: Record<string, unknown>) => {
    const campos = {
      code: codigo,
      description: codigo,
      entity: 1,
      status: 1,
      priority: '1',
      applies_to: 1,
      selected_suppliers: 1,
      applies_to_almacenes: 1,
      product_number: 0,
      selected_customers: 0,
      purchasing_customers: 0,
      product_count: 0,
      applied_discounts: 0,
      discount_with_tax: 1,
      ...VIGENTE,
      ...datos,
    };
    const c = Object.keys(campos);
    const r = (await db.query(
      `INSERT INTO llx_integros_promociones (${c.join(', ')}) VALUES (${c.map(() => '?').join(', ')})`,
      Object.values(campos),
    )) as unknown as [{ insertId: number }];
    return r[0].insertId;
  };
  const producto = async (prom: number, prod: number, extra: Record<string, unknown> = {}) => {
    const c = ['fk_prom', 'fk_product', ...Object.keys(extra)];
    const r = (await db.query(
      `INSERT INTO llx_integros_promociones_products (${c.join(', ')}) VALUES (${c.map(() => '?').join(', ')})`,
      [prom, prod, ...Object.values(extra)],
    )) as unknown as [{ insertId: number }];
    return r[0].insertId;
  };
  const ids: Record<string, number> = {};
  // Lista para lanzar: 10 % a todos.
  ids.ok = await nueva('E2-OK', { discount_type: 1, discount_type_promotion: 1, discount: 10 });
  await producto(ids.ok, productos[0]!);
  await producto(ids.ok, productos[1]!);
  // Vencida.
  ids.vencida = await nueva('E2-VENCIDA', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 10,
    date_start: '2026-10-01 00:00:00',
    date_end: '2026-11-01 00:00:00',
  });
  await producto(ids.vencida, productos[2]!);
  const bodega = Number(
    (await q('SELECT rowid AS id FROM llx_entrepot ORDER BY rowid LIMIT 1'))[0]!.id,
  );
  await db.query(
    'INSERT INTO llx_integros_promociones_almacenes (fk_prom, fk_entrepot) VALUES (?, ?)',
    [ids.vencida, bodega],
  );
  // Clientes elegidos sin ningún cliente.
  ids.sinClientes = await nueva('E2-SINCLI', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 10,
    applies_to: 3,
  });
  await producto(ids.sinClientes, productos[3]!);
  // Sin productos.
  ids.sinProductos = await nueva('E2-SINPROD', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 5,
  });
  // Activa que comparte producto con la siguiente (cruce de fechas).
  ids.activa = await nueva('E2-ACTIVA', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 5,
    status: 2,
  });
  await producto(ids.activa, productos[4]!);
  ids.cruce = await nueva('E2-CRUCE', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 15,
    date_start: '2026-12-15 08:00:00',
  });
  await producto(ids.cruce, productos[4]!);
  // Monto variable con un producto sin descuento.
  ids.montoVariable = await nueva('E2-VARIABLE', {
    discount_type: 1,
    discount_type_promotion: 4,
    discount: 0,
  });
  await producto(ids.montoVariable, productos[5]!, { descuento: 0 });
  // Cantidad sin cantidad mínima.
  ids.cantidad = await nueva('E2-CANTIDAD', {
    discount_type: 2,
    discount_type_promotion: 1,
    discount: 50,
    buy_quantity: 0,
  });
  await producto(ids.cantidad, productos[6]!);
  // Compra X lleva Y sin regalo.
  ids.sinRegalo = await nueva('E2-SINREGALO', { discount_type: 3 });
  await producto(ids.sinRegalo, productos[7]!, { cantidad_compra: 2, cantidad_regalo: 1 });
  // Compra X lleva Y con descuento sin productos del paso 5.
  ids.especial = await nueva('E2-ESPECIAL', {
    discount_type: 4,
    min_purchase_value: 50000,
    only_promotion: 0,
  });
  // Bajo el costo con "Validar costo" (integros solo lo revisaba en el navegador).
  ids.bajoCosto = await nueva('E2-BAJOCOSTO', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 99,
    validate_cost: 1,
  });
  await producto(ids.bajoCosto, productos[8]!);
  // Medio por ciento (integros lo truncaba a 0).
  ids.medio = await nueva('E2-MEDIO', {
    discount_type: 1,
    discount_type_promotion: 1,
    discount: 0.5,
  });
  await producto(ids.medio, productos[9]!);
  // Monto fijo sin IVA (para comparar los productos que recibe el POS).
  ids.montoFijo = await nueva('E2-MONTOFIJO', {
    discount_type: 1,
    discount_type_promotion: 3,
    discount: 1000,
    discount_with_tax: 0,
  });
  await producto(ids.montoFijo, productos[10]!);
  await producto(ids.montoFijo, productos[11]!);
  void cliente;
  return ids;
}

const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const ids = await sembrar(dbPhp);
const idsErp = await sembrar(dbErpPool);
if (JSON.stringify(ids) !== JSON.stringify(idsErp))
  throw new Error('Las copias quedaron con ids distintos');

type Op = { op: 'lanzar' | 'suspender' | 'eliminar' | 'productos'; id: number; esperada?: string };
const OPERACIONES: Op[] = [
  { op: 'lanzar', id: ids.ok! },
  { op: 'productos', id: ids.ok! },
  { op: 'productos', id: ids.montoFijo! },
  { op: 'suspender', id: ids.ok! },
  { op: 'lanzar', id: ids.ok! },
  { op: 'lanzar', id: ids.vencida! },
  { op: 'lanzar', id: ids.sinClientes! },
  { op: 'lanzar', id: ids.sinProductos! },
  { op: 'lanzar', id: ids.cruce! },
  { op: 'lanzar', id: ids.montoVariable! },
  { op: 'lanzar', id: ids.cantidad! },
  { op: 'lanzar', id: ids.sinRegalo! },
  { op: 'lanzar', id: ids.especial! },
  {
    op: 'lanzar',
    id: ids.bajoCosto!,
    esperada: 'integros solo revisaba el costo en el navegador; la API lo aceptaba',
  },
  { op: 'lanzar', id: ids.medio!, esperada: 'integros truncaba el 0,5 % a 0 y lo rechazaba' },
  {
    op: 'suspender',
    id: ids.sinProductos!,
    esperada: 'integros suspendía promociones que no estaban activas',
  },
  {
    op: 'eliminar',
    id: ids.vencida!,
    esperada:
      'integros no borra los almacenes: la llave foránea impide borrar la promoción y, sin transacción, ya le había borrado productos y clientes',
  },
  {
    op: 'eliminar',
    id: ids.ok!,
    esperada: 'integros eliminaba promociones activas (solo la pantalla escondía el botón)',
  },
];

// ---------------------------------------------------------------- integros
const r = spawnSync('php83', ['sql/diagnostico/php/promociones-estado-copia.php'], {
  env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACIONES: JSON.stringify(OPERACIONES) },
  maxBuffer: 64 * 1024 * 1024,
});
if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
const php = JSON.parse(r.stdout.toString()) as {
  operaciones: Array<{ op: string; id: number; status: number; msg: string }>;
  productosPos: Record<string, { productos: Filas }>;
};

// ---------------------------------------------------------------- erp-node
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const repoEstado = new PromocionesEstadoRepositorio(dbErp);
const avisos: unknown[] = [];
const servicio = new PromocionesEstadoService(
  repoEstado,
  new PromocionesWebRepositorio(dbErp),
  new VentasProductosService(new VentasProductosRepositorio(dbErp)),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  { avisar: (a: unknown) => avisos.push(a) } as never,
  new Reloj(),
  new PromocionesAuditoriaService(
    new PromocionesAuditoriaRepositorio(),
    new ConstantesService(new ConstantesRepositorio(dbErp)),
  ),
);
const admin = { id: 1, login: 'admin', nombre: 'SuperAdmin', admin: true, entity: 1 };
const erp: Array<{ ok: boolean; msg: string }> = [];
const productosErp: Record<number, unknown[]> = {};
for (const o of OPERACIONES) {
  if (o.op === 'productos') {
    const p = await repoEstado.promocion(dbErp, o.id);
    productosErp[o.id] = productosParaPos(
      p!,
      (await repoEstado.productosParaPos(o.id, 300)).productos,
    );
    continue;
  }
  try {
    if (o.op === 'lanzar') await servicio.lanzar(admin, o.id);
    else if (o.op === 'suspender') await servicio.suspender(admin, o.id);
    else await servicio.eliminar(admin, o.id);
    erp.push({ ok: true, msg: '' });
  } catch (e) {
    const cuerpo = (e as { response?: { error?: string } }).response;
    erp.push({ ok: false, msg: cuerpo?.error ?? String(e) });
  }
}

// ---------------------------------------------------------------- comparación
let diferencias = 0;
let esperadas = 0;
/** Mensaje sin el detalle HTML del cruce (integros lo arma en HTML; aquí va en texto). */
const base = (m: string) =>
  m
    .replace(/&mdash;/g, '—')
    .replace(/<div[\s\S]*$/, '')
    .replace(/ Esta promoción \([\s\S]*$/, '')
    .trim();
const ops = OPERACIONES.filter((o) => o.op !== 'productos');
ops.forEach((o, i) => {
  const p = php.operaciones[i]!;
  const e = erp[i]!;
  const iguales = (p.status === 1) === e.ok && (p.status === 1 || base(p.msg) === base(e.msg));
  const etiqueta = `${o.op} ${Object.entries(ids).find(([, v]) => v === o.id)?.[0]}`;
  if (iguales) {
    console.log(
      `  igual     ${etiqueta}: ${e.ok ? 'aceptada' : `rechazada: ${e.msg.slice(0, 90)}`}`,
    );
  } else if (o.esperada) {
    esperadas++;
    console.log(
      `  ESPERADA  ${etiqueta}: PHP ${p.status === 1 ? 'acepta' : `rechaza (${p.msg})`} · ERP ${e.ok ? 'acepta' : `rechaza (${e.msg.slice(0, 120)})`} — ${o.esperada}`,
    );
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${etiqueta}: PHP ${JSON.stringify(p)} ERP ${JSON.stringify(e)}`);
  }
});

// Estado final e historial (la última acción) de cada promoción.
const estado = async (db: ReturnType<typeof pool>) => {
  const [filas] = (await db.query(
    'SELECT rowid, status, auditoria FROM llx_integros_promociones WHERE code LIKE ? ORDER BY rowid',
    ['E2-%'],
  )) as unknown as [Filas];
  return filas.map((f) => {
    const h = JSON.parse(String(f.auditoria ?? '[]') || '[]') as Array<{
      accion: string;
      fk_user: number;
    }>;
    const u = h[h.length - 1];
    return {
      id: Number(f.rowid),
      status: Number(f.status),
      entradas: h.length,
      ultima: u ? `${u.accion}/${u.fk_user}` : '',
    };
  });
};
const finalPhp = await estado(dbPhp);
const finalErp = await estado(dbErpPool);
const porId = new Map(finalErp.map((f) => [f.id, f]));
const conEsperada = new Set(ops.filter((o) => o.esperada).map((o) => o.id));
for (const f of finalPhp) {
  const g = porId.get(f.id);
  const nombre = Object.entries(ids).find(([, v]) => v === f.id)?.[0];
  if (JSON.stringify(f) === JSON.stringify(g)) continue;
  if (conEsperada.has(f.id)) {
    console.log(
      `  ESPERADA  final ${nombre}: PHP ${JSON.stringify(f)} ERP ${JSON.stringify(g ?? 'eliminada')}`,
    );
    continue;
  }
  diferencias++;
  console.log(
    `  DIFERENCIA final ${nombre}: PHP ${JSON.stringify(f)} ERP ${JSON.stringify(g ?? 'eliminada')}`,
  );
}
for (const g of finalErp)
  if (!finalPhp.some((f) => f.id === g.id)) {
    const nombre = Object.entries(ids).find(([, v]) => v === g.id)?.[0];
    if (conEsperada.has(g.id)) {
      console.log(`  ESPERADA  final ${nombre}: PHP la eliminó · ERP la conserva`);
      continue;
    }
    diferencias++;
    console.log(`  DIFERENCIA final: ERP conserva ${nombre} y PHP no`);
  }

// Huérfanos de la promoción eliminada (integros dejaba almacenes y regalos).
const huerfanos = async (db: ReturnType<typeof pool>, id: number) => {
  const [[a]] = (await db.query(
    'SELECT (SELECT COUNT(*) FROM llx_integros_promociones_almacenes WHERE fk_prom = ?) AS almacenes',
    [id],
  )) as unknown as [Filas];
  return Number(a!.almacenes);
};
const [[restos]] = (await dbPhp.query(
  `SELECT (SELECT COUNT(*) FROM llx_integros_promociones_products WHERE fk_prom = ?) AS productos,
          (SELECT COUNT(*) FROM llx_integros_promociones WHERE rowid = ?) AS promocion`,
  [ids.vencida, ids.vencida],
)) as unknown as [Filas];
console.log(
  `  ESPERADA  integros tras fallar al eliminar: promoción ${Number(restos!.promocion) ? 'sigue' : 'borrada'} con ${Number(restos!.productos)} productos (antes 1)`,
);
console.log(
  `  ESPERADA  almacenes que quedan de la promoción eliminada: PHP ${await huerfanos(dbPhp, ids.vencida!)} · ERP ${await huerfanos(dbErpPool, ids.vencida!)} (integros los dejaba huérfanos)`,
);

// Productos que recibiría el POS.
for (const id of [ids.ok!, ids.montoFijo!]) {
  const x = JSON.stringify(php.productosPos[id]?.productos ?? []);
  const y = JSON.stringify(productosErp[id] ?? []);
  if (x === y)
    console.log(`  igual     productos para el POS (${id}): ${(productosErp[id] ?? []).length}`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA productos para el POS (${id}):\n    PHP ${x}\n    ERP ${y}`);
  }
}
console.log(`  avisos de erp-node registrados: ${avisos.length}`);

console.log(`\n${diferencias} diferencias, ${esperadas} correcciones esperadas.`);
await dbPhp.end();
await dbErpPool.end();
for (const copia of [COPIA_PHP, COPIA_ERP]) mysql(`DROP DATABASE IF EXISTS ${copia}`);
rmSync(DOCUMENTOS, { recursive: true, force: true });
process.exit(diferencias > 0 ? 1 : 0);
