/**
 * Comparador de los productos de una promoción (pasos 4 y 5 de integros): integros (PHP,
 * php/promociones-productos-copia.php, una operación por proceso como una petición real) contra
 * erp-node (PromocionesProductosService), cada uno en su COPIA de mercaboy con la misma secuencia.
 *
 * Compara la respuesta de cada operación y, al final, las filas del paso 4 (con sus regalos), del
 * paso 5, la auditoría de productos (sin la hora) y las filas nuevas de la auditoría global. Las
 * correcciones a propósito (docs/promociones.md) se marcan como ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-promociones-productos.mts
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
const { PromocionesEstadoService } =
  await import('../../libs/domain/src/productos/promociones-estado.service.js');
const { PromocionesAuditoriaRepositorio } =
  await import('../../libs/domain/src/productos/promociones-auditoria.repositorio.js');
const { PromocionesAuditoriaService } =
  await import('../../libs/domain/src/productos/promociones-auditoria.service.js');
const { PromocionesProductosRepositorio } =
  await import('../../libs/domain/src/productos/promociones-productos.repositorio.js');
const { PromocionesProductosService } =
  await import('../../libs/domain/src/productos/promociones-productos.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/facturacion/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/facturacion/ventas-productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_promoprod_php';
const COPIA_ERP = 'mercaboy_prueba_promoprod_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-promoprod');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (q: string) => execFileSync('mysql', [...mysqlArgs, '-e', q], { env: mysqlEnv });

rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `promoprod-${process.pid}.sql`);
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
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos iguales en las dos copias
const [{ desde }] = (await q(
  dbPhp,
  'SELECT COALESCE(MAX(rowid), 0) AS desde FROM llx_integros_auditoria_cambios',
)) as [{ desde: string }];
const [{ desdeAud }] = (await q(
  dbPhp,
  'SELECT COALESCE(MAX(rowid), 0) AS desdeAud FROM llx_integros_promociones_products_audit',
)) as [{ desdeAud: string }];
const productos = (
  await q(
    dbPhp,
    `SELECT p.rowid AS id, p.price FROM llx_product p
     WHERE p.price > 5000
       AND p.rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products)
       AND p.rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products_descuento)
     ORDER BY p.rowid LIMIT 8`,
  )
).map((r) => ({ id: Number(r.id), precio: Number(r.price) }));
if (productos.length < 8) throw new Error('Faltan productos con precio > 5000 en la copia.');
const [A, B, C, D, E, F, G, H] = productos.map((p) => p.id) as [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
// Un regalo de nombre largo: "REF - nombre" de más de 60 caracteres.
for (const db of [dbPhp, dbErpPool]) {
  await db.query(`UPDATE llx_product SET label = ? WHERE rowid = ?`, [
    'Regalo de prueba con un nombre bastante largo para el banco de comparación',
    H,
  ]);
}

const hoy = new Date();
const dia = (n: number) => {
  const d = new Date(hoy);
  d.setDate(d.getDate() + n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 08:00:00`;
};
const ids: Record<string, number> = {};
const crearPromo = async (
  clave: string,
  status: number,
  tipo: number,
  tipoDescuento: number | null,
) => {
  for (const db of [dbPhp, dbErpPool]) {
    const [r] = (await db.query(
      `INSERT INTO llx_integros_promociones (description, entity, status, code, discount_type,
         product_number, applies_to, selected_suppliers, selected_customers, purchasing_customers,
         product_count, applied_discounts, date_start, date_end, discount_type_promotion, discount, priority)
       VALUES (?, 1, ?, ?, ?, 0, 1, 1, 1, 0, 0, 0, ?, ?, ?, 0, 1)`,
      [
        `Banco productos ${clave}`,
        status,
        `PMBANCO-${clave}`,
        tipo,
        dia(-1),
        dia(30),
        tipoDescuento,
      ],
    )) as unknown as [{ insertId: number }];
    ids[clave] = r.insertId;
  }
};
await crearPromo('ACT', 2, 1, 1); // activa, para el cruce y para el 409
await crearPromo('T3', 1, 3, null); // compra X lleva Y (regalos)
await crearPromo('T1', 3, 1, 3); // comercial en monto, suspendida
await crearPromo('T4', 1, 4, 3); // especial en monto
await crearPromo('T4P', 1, 4, 1); // especial en porcentaje
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    'INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, ?)',
    [ids.ACT, G],
  );
}
const precio = (id: number) => productos.find((p) => p.id === id)!.precio;

// ---------------------------------------------------------------- escenarios
type Op =
  | { tipo: 'agregar' | 'quitar'; promo: string; ids: number[]; nombre: string; esperada?: string }
  | {
      tipo: 'campo';
      promo: string;
      producto: number;
      campo: 'cantidadCompra' | 'cantidadRegalo' | 'cantidadMaximaRegalo' | 'descuento';
      valor: string;
      nombre: string;
      esperada?: string;
    }
  | {
      tipo: 'regalo';
      promo: string;
      producto: number;
      accion: 'agregar' | 'quitar' | 'cantidad';
      regalo: number;
      cantidad?: number;
      nombre: string;
      esperada?: string;
    }
  | {
      tipo: 'paso5';
      promo: string;
      cuerpo: Record<string, unknown>;
      nombre: string;
      esperada?: string;
    };
const OPERACIONES: Op[] = [
  { tipo: 'agregar', promo: 'T3', ids: [A], nombre: 'agregar A a la compra X lleva Y' },
  { tipo: 'agregar', promo: 'T3', ids: [B], nombre: 'agregar B' },
  {
    tipo: 'agregar',
    promo: 'T1',
    ids: [G],
    nombre: 'agregar G (está en otra activa que se cruza)',
  },
  {
    tipo: 'campo',
    promo: 'T3',
    producto: A,
    campo: 'cantidadCompra',
    valor: '3',
    nombre: 'Qty a comprar',
  },
  {
    tipo: 'campo',
    promo: 'T3',
    producto: A,
    campo: 'cantidadRegalo',
    valor: '1',
    nombre: 'Qty de regalo',
  },
  {
    tipo: 'campo',
    promo: 'T3',
    producto: A,
    campo: 'cantidadMaximaRegalo',
    valor: '5',
    nombre: 'Qty máxima 5',
  },
  {
    tipo: 'campo',
    promo: 'T3',
    producto: A,
    campo: 'cantidadMaximaRegalo',
    valor: '0',
    nombre: 'Qty máxima 0 (sin límite)',
  },
  {
    tipo: 'campo',
    promo: 'T3',
    producto: A,
    campo: 'cantidadCompra',
    valor: '3',
    nombre: 'Qty sin cambio',
  },
  {
    tipo: 'regalo',
    promo: 'T3',
    producto: A,
    accion: 'agregar',
    regalo: C,
    cantidad: 2,
    nombre: 'regalo C x2',
  },
  {
    tipo: 'regalo',
    promo: 'T3',
    producto: A,
    accion: 'cantidad',
    regalo: C,
    cantidad: 4,
    nombre: 'regalo C x4',
  },
  {
    tipo: 'regalo',
    promo: 'T3',
    producto: A,
    accion: 'agregar',
    regalo: H,
    cantidad: 1,
    nombre: 'regalo H (nombre largo) x1',
  },
  {
    tipo: 'regalo',
    promo: 'T3',
    producto: A,
    accion: 'cantidad',
    regalo: H,
    cantidad: 2,
    nombre: 'cantidad de H (campo de más de 60)',
    esperada:
      'integros pierde la fila de auditoría (campo varchar(60) en modo estricto); erp-node la recorta',
  },
  {
    tipo: 'regalo',
    promo: 'T3',
    producto: A,
    accion: 'quitar',
    regalo: C,
    nombre: 'quitar regalo C',
  },
  { tipo: 'agregar', promo: 'T1', ids: [D], nombre: 'agregar D a la comercial en monto' },
  {
    tipo: 'campo',
    promo: 'T1',
    producto: D,
    campo: 'descuento',
    valor: String(precio(D) + 10),
    nombre: 'descuento mayor al precio',
  },
  {
    tipo: 'campo',
    promo: 'T1',
    producto: D,
    campo: 'descuento',
    valor: '1500',
    nombre: 'descuento 1500',
  },
  {
    tipo: 'campo',
    promo: 'T1',
    producto: D,
    campo: 'descuento',
    valor: '0',
    nombre: 'descuento 0 lo quita',
  },
  { tipo: 'quitar', promo: 'T1', ids: [D], nombre: 'quitar D' },
  // Paso 5 (tipo 4 en monto)
  { tipo: 'agregar', promo: 'T4', ids: [E], nombre: 'agregar E al paso 4 de la especial' },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'seleccionar', ids: [E, F, D] },
    nombre: 'seleccionar E (está en el paso 4), F y D',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: {
      accion: 'aplicar',
      ids: [F, D],
      descuento: '1.500',
      cantidadMaxima: '3',
      aplicaPack: '1',
    },
    nombre: 'aplicar $1.500, máx 3, pack',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'aplicar', ids: [F], cantidadMinima: '2', cantidadMaxima: '0' },
    nombre: 'mínimo 2, sin límite',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'aplicar', ids: [F], descuento: String(precio(F) + 1) },
    nombre: 'monto mayor al precio',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'aplicar', ids: [F] },
    nombre: 'aplicar sin nada',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'aplicar', ids: [F], descuento: '0' },
    nombre: 'descuento 0',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'limpiarDescuento', ids: [F, D] },
    nombre: 'limpiar',
  },
  {
    tipo: 'paso5',
    promo: 'T4',
    cuerpo: { accion: 'quitar', ids: [D] },
    nombre: 'quitar D del paso 5',
  },
  // Paso 5 en porcentaje
  {
    tipo: 'paso5',
    promo: 'T4P',
    cuerpo: { accion: 'aplicar', ids: [A], descuento: '12,5' },
    nombre: 'aplicar 12,5 % (agrega)',
  },
  {
    tipo: 'paso5',
    promo: 'T4P',
    cuerpo: { accion: 'aplicar', ids: [A], descuento: '101' },
    nombre: 'porcentaje 101',
  },
  {
    tipo: 'paso5',
    promo: 'T3',
    cuerpo: { accion: 'quitar', ids: [A] },
    nombre: 'paso 5 en tipo 3',
  },
  // Quitar con regalos: al final para no desalinear la auditoría global.
  {
    tipo: 'quitar',
    promo: 'T3',
    ids: [A],
    nombre: 'quitar A (con regalo H)',
    esperada: 'integros deja los regalos huérfanos; erp-node los borra',
  },
  {
    tipo: 'agregar',
    promo: 'ACT',
    ids: [B],
    nombre: 'agregar a una activa',
    esperada: 'integros dejaba cambiar los productos de una activa; erp-node pide suspenderla',
  },
];

// ---------------------------------------------------------------- integros
const fkPp = async (db: ReturnType<typeof pool>, promo: number, producto: number) => {
  const [f] = await q(
    db,
    'SELECT rowid FROM llx_integros_promociones_products WHERE fk_prom = ? AND fk_product = ? ORDER BY rowid LIMIT 1',
    [promo, producto],
  );
  return f ? Number(f.rowid) : 0;
};
interface Resp {
  ok: boolean;
  msg: string;
  avisos: string[];
}
const php: Resp[] = [];
for (const o of OPERACIONES) {
  const idPromo = ids[o.promo]!;
  const llamadas: Array<{ ruta: string; post?: Record<string, unknown>; cuerpo?: unknown }> = [];
  if (o.tipo === 'agregar' || o.tipo === 'quitar') {
    for (const idProducto of o.ids) {
      llamadas.push({
        ruta: 'procesarProductosPromo',
        post: { action: o.tipo === 'agregar' ? 'add' : 'remove', idPromo, idProducto },
      });
    }
  } else if (o.tipo === 'campo') {
    llamadas.push({
      ruta: 'actualizarProductosPromo',
      post: { idPromo, idProducto: o.producto, [o.campo]: o.valor },
    });
  } else if (o.tipo === 'regalo') {
    llamadas.push({
      ruta: 'procesarRegalosProducto',
      post: {
        action: { agregar: 'add', quitar: 'remove', cantidad: 'updateCantidad' }[o.accion],
        fk_pp: await fkPp(dbPhp, idPromo, o.producto),
        idProducto: o.regalo,
        cantidad: o.cantidad ?? 1,
      },
    });
  } else {
    llamadas.push({ ruta: 'guardarDescuentoProductosPromo', cuerpo: { idPromo, ...o.cuerpo } });
  }
  const resp: Resp = { ok: true, msg: '', avisos: [] };
  for (const l of llamadas) {
    const r = spawnSync('php83', ['sql/diagnostico/php/promociones-productos-copia.php'], {
      env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACION: JSON.stringify(l) },
      maxBuffer: 16 * 1024 * 1024,
    });
    if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
    const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
      status: number;
      msg: string;
      avisos: string[] | null;
    };
    if (s.status !== 1) {
      resp.ok = false;
      resp.msg = s.msg;
    }
    resp.avisos.push(...(s.avisos ?? []));
  }
  php.push(resp);
}

// ---------------------------------------------------------------- erp-node
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp));
const transacciones = new TransaccionesLegado(dbErp, dbErpPool as never);
const auditoriaGlobal = new PromocionesAuditoriaService(
  new PromocionesAuditoriaRepositorio(),
  constantes,
);
const avisosPos: unknown[] = [];
const estadoSrv = new PromocionesEstadoService(
  new PromocionesEstadoRepositorio(dbErp),
  new PromocionesWebRepositorio(dbErp),
  new VentasProductosService(new VentasProductosRepositorio(dbErp)),
  transacciones,
  { avisar: (a: unknown) => avisosPos.push(a) } as never,
  new Reloj(),
  auditoriaGlobal,
);
const servicio = new PromocionesProductosService(
  new PromocionesProductosRepositorio(dbErp),
  transacciones,
  auditoriaGlobal,
  estadoSrv,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp: Resp[] = [];
for (const o of OPERACIONES) {
  const idPromo = ids[o.promo]!;
  try {
    let r: { cambios: number; avisos: string[] };
    if (o.tipo === 'agregar') r = await servicio.agregar(admin, idPromo, { ids: o.ids });
    else if (o.tipo === 'quitar') r = await servicio.quitar(admin, idPromo, { ids: o.ids });
    else if (o.tipo === 'campo')
      r = await servicio.actualizar(admin, idPromo, o.producto, { campo: o.campo, valor: o.valor });
    else if (o.tipo === 'regalo')
      r = await servicio.regalo(admin, idPromo, o.producto, {
        accion: o.accion,
        idRegalo: o.regalo,
        cantidad: o.cantidad ?? 1,
      });
    else {
      const c = { ...o.cuerpo };
      if (c.aplicaPack !== undefined) c.aplicaPack = c.aplicaPack === '1';
      r = await servicio.paso5(admin, idPromo, c);
    }
    // En integros un agregado con cruce es un error (de a uno); aquí es un aviso.
    const cruce = r.avisos.find((a) => a.includes('activa con fechas que se cruzan'));
    erp.push(
      cruce
        ? { ok: false, msg: cruce, avisos: [] }
        : { ok: true, msg: '', avisos: r.avisos.filter((a) => !a.includes('paso 5)')) },
    );
  } catch (e) {
    const cuerpo = (e as { response?: { error?: string } }).response;
    erp.push({ ok: false, msg: cuerpo?.error ?? String(e), avisos: [] });
  }
}

// ---------------------------------------------------------------- comparación
let diferencias = 0;
let esperadas = 0;
const normal = (m: string) =>
  m.replace(/^.*?: ya está asignado/, 'El producto ya está asignado').replace(/\.?\s*$/, '');
OPERACIONES.forEach((o, i) => {
  const p = php[i]!;
  const e = erp[i]!;
  // "No hubo cambios." con avisos (status 0 en integros) = aceptada sin cambios y con los avisos.
  const pp = !p.ok && p.msg === 'No hubo cambios.' && p.avisos.length ? { ...p, ok: true } : p;
  const iguales =
    pp.ok === e.ok &&
    (p.ok || normal(p.msg).startsWith(normal(e.msg))) &&
    JSON.stringify(p.avisos) === JSON.stringify(e.avisos);
  const txt = (x: Resp) =>
    `${x.ok ? 'aceptada' : `rechazada: ${x.msg.slice(0, 100)}`}${x.avisos.length ? ` [${x.avisos.join(' | ')}]` : ''}`;
  if (iguales) console.log(`  igual      ${o.nombre}: ${txt(e)}`);
  else if (o.esperada) {
    esperadas++;
    console.log(`  ESPERADA   ${o.nombre}: PHP ${txt(p)} · ERP ${txt(e)} — ${o.esperada}`);
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${txt(p)} · ERP ${txt(e)}`);
  }
});

const promos = Object.values(ids).join(',');
const estado = async (db: ReturnType<typeof pool>) => ({
  paso4: await q(
    db,
    `SELECT pp.fk_prom, pp.fk_product, pp.cantidad_compra, pp.cantidad_regalo,
            pp.cantidad_maxima_regalo, pp.descuento,
            (SELECT GROUP_CONCAT(CONCAT(r.fk_product, 'x', r.cantidad_regalo) ORDER BY r.fk_product)
               FROM llx_integros_promociones_products_regalos r WHERE r.fk_pp = pp.rowid) AS regalos
     FROM llx_integros_promociones_products pp WHERE pp.fk_prom IN (${promos})
     ORDER BY pp.fk_prom, pp.fk_product`,
  ),
  paso5: await q(
    db,
    `SELECT fk_prom, fk_product, tipo_descuento, descuento, cantidad_maxima, cantidad_minima, aplica_pack
     FROM llx_integros_promociones_products_descuento WHERE fk_prom IN (${promos})
     ORDER BY fk_prom, fk_product`,
  ),
  auditoria: await q(
    db,
    `SELECT fk_prom, fk_product, accion, campo, valor_anterior, valor_nuevo, fk_user
     FROM llx_integros_promociones_products_audit WHERE rowid > ? ORDER BY rowid`,
    [desdeAud],
  ),
  global: (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
       FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
      [desde],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
});
const ePhp = await estado(dbPhp);
const eErp = await estado(dbErpPool);
const huerfanosPhp = (
  await q(
    dbPhp,
    `SELECT COUNT(*) AS n FROM llx_integros_promociones_products_regalos r
     LEFT JOIN llx_integros_promociones_products pp ON pp.rowid = r.fk_pp WHERE pp.rowid IS NULL`,
  )
)[0]!.n;
const huerfanosErp = (
  await q(
    dbErpPool,
    `SELECT COUNT(*) AS n FROM llx_integros_promociones_products_regalos r
     LEFT JOIN llx_integros_promociones_products pp ON pp.rowid = r.fk_pp WHERE pp.rowid IS NULL`,
  )
)[0]!.n;
console.log(`\n  regalos huérfanos: PHP ${String(huerfanosPhp)} · ERP ${String(huerfanosErp)}`);

const comparar = (
  nombre: string,
  a: unknown[],
  b: unknown[],
  esperada?: (x: unknown) => boolean,
) => {
  const sa = a.map((x) => JSON.stringify(x));
  const sb = b.map((x) => JSON.stringify(x));
  const soloA = sa.filter((x) => !sb.includes(x));
  const soloB = sb.filter((x) => !sa.includes(x));
  console.log(`  ${nombre}: PHP ${a.length} · ERP ${b.length}`);
  for (const x of soloA) {
    if (esperada?.(JSON.parse(x))) {
      esperadas++;
      console.log(`  ESPERADA   solo PHP ${x}`);
    } else {
      diferencias++;
      console.log(`  DIFERENCIA solo PHP ${x}`);
    }
  }
  for (const x of soloB) {
    if (esperada?.(JSON.parse(x))) {
      esperadas++;
      console.log(`  ESPERADA   solo ERP ${x}`);
    } else {
      diferencias++;
      console.log(`  DIFERENCIA solo ERP ${x}`);
    }
  }
};
type F = Record<string, unknown>;
comparar('paso 4', ePhp.paso4, eErp.paso4, (x) => (x as F).fk_prom === ids.ACT);
comparar('paso 5', ePhp.paso5, eErp.paso5);
comparar(
  'auditoría de productos',
  ePhp.auditoria,
  eErp.auditoria,
  (x) =>
    String((x as F).campo ?? '').startsWith('Cantidad regalo: ') ||
    (x as F).fk_prom === ids.ACT ||
    ((x as F).accion === 'Retirado' && (x as F).fk_prom === ids.T3),
);
comparar(
  'auditoría global',
  ePhp.global,
  eErp.global,
  (x) => Number((x as F).fk_element) === ids.ACT,
);
console.log(`  avisos a los POS (erp-node): ${avisosPos.length}`);

console.log(`\n${diferencias} diferencias, ${esperadas} correcciones esperadas.`);
await dbPhp.end();
await dbErpPool.end();
for (const copia of [COPIA_PHP, COPIA_ERP]) mysql(`DROP DATABASE IF EXISTS ${copia}`);
rmSync(DOCUMENTOS, { recursive: true, force: true });
process.exit(diferencias ? 1 : 0);
