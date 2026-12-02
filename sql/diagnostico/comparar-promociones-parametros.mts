/**
 * Comparador de la etapa 3 de promociones (crear y editar los parámetros) y de la auditoría global
 * por pasos (también de lanzar, suspender y eliminar): integros (PHP,
 * php/promociones-parametros-copia.php, una operación por proceso como una petición real) contra
 * erp-node (PromocionesParametrosService / PromocionesEstadoService), cada uno en su COPIA de
 * mercaboy con la misma secuencia de operaciones.
 *
 * Compara la respuesta de cada operación; al final, las columnas de cada promoción creada, su
 * historial (sin la hora), sus almacenes y el paso 5; y las filas nuevas de
 * llx_integros_auditoria_cambios (card, promoción, usuario y cambios). Las correcciones a propósito
 * (docs/promociones.md) se marcan como ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-promociones-parametros.mts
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
const { PromocionesParametrosRepositorio } =
  await import('../../libs/domain/src/productos/promociones-parametros.repositorio.js');
const { PromocionesParametrosService } =
  await import('../../libs/domain/src/productos/promociones-parametros.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/facturacion/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/facturacion/ventas-productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_promoparam_php';
const COPIA_ERP = 'mercaboy_prueba_promoparam_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-promoparam');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (q: string) => execFileSync('mysql', [...mysqlArgs, '-e', q], { env: mysqlEnv });

rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `promoparam-${process.pid}.sql`);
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

const [{ desde }] = (await q(
  dbPhp,
  'SELECT COALESCE(MAX(rowid), 0) AS desde FROM llx_integros_auditoria_cambios',
)) as [{ desde: string }];
const [{ primera }] = (await q(
  dbPhp,
  `SELECT AUTO_INCREMENT AS primera FROM information_schema.TABLES
   WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'llx_integros_promociones'`,
  [COPIA_PHP],
)) as [{ primera: string }];
const productos = (
  await q(
    dbPhp,
    `SELECT p.rowid AS id FROM llx_product p
     WHERE p.price > 1000 AND (p.cost_price > 0 OR p.pmp > 0)
       AND p.rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products)
       AND p.rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products_descuento)
     ORDER BY p.rowid LIMIT 5`,
  )
).map((r) => Number(r.id));

// ---------------------------------------------------------------- escenarios
const dia = (n: number, hora = '08:00') => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${hora}`;
};
interface Datos {
  descripcion: string;
  tipo: number;
  prioridad: number;
  inicio: string;
  fin: string;
  aplicaA: number;
  proveedores: number;
  tipoDescuento?: number | null;
  descuento?: string | null;
  cantidadCompra?: number | null;
  valorMinimoCompra?: string | null;
  cantidadMinimaProductos?: number | null;
  cantidadMaximaProductos?: number | null;
  soloPromocion?: boolean;
  descuentoNoSumaMinimo?: boolean;
  validarCosto?: boolean;
  descuentoConIva?: boolean;
  nivelesPrecio?: number[];
  mensajeTirilla?: string | null;
}
/** El formulario serializado del paso 1 de integros (stepOne.js). */
function formulario(d: Datos, idPromo = 0): string {
  const f = new URLSearchParams();
  f.set('idPromo', String(idPromo));
  f.set('descripcion', d.descripcion);
  f.set('tipo_descuento', String(d.tipo));
  f.set('prioridad', String(d.prioridad));
  f.set('fecha_inicio', d.inicio);
  f.set('fecha_final', d.fin);
  f.set('aplica_a', String(d.aplicaA));
  f.set('supplier', String(d.proveedores));
  if (d.tipo === 1) {
    f.set('tipo_aplicacion', String(d.tipoDescuento ?? 1));
    if ((d.tipoDescuento ?? 1) === 1) f.set('porcentaje', d.descuento ?? '');
    if (d.tipoDescuento === 3) f.set('montoFijo', d.descuento ?? '');
  }
  if (d.tipo === 2) f.set('cantidadCompra', String(d.cantidadCompra ?? ''));
  if (d.tipo === 4) {
    f.set('tipoDescTipo4', String(d.tipoDescuento ?? 1));
    // es-CO: miles con punto, decimales con coma.
    const v = d.valorMinimoCompra ?? '';
    const [e = '', dec] = v.split('.');
    f.set(
      'valorMinimoCompra',
      v ? `${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec ? `,${dec}` : ''}` : '',
    );
    f.set('cantidadMinimaProductos', String(d.cantidadMinimaProductos ?? ''));
    f.set('cantidadMaximaProductos', String(d.cantidadMaximaProductos ?? ''));
    if (d.soloPromocion) f.set('soloPromocion', '1');
    if (d.descuentoNoSumaMinimo) f.set('excluirDescMinimo', '1');
    f.set('mensajeTirilla', d.mensajeTirilla ?? '');
  }
  if (d.validarCosto ?? true) f.set('validarCosto', '1');
  if (d.descuentoConIva ?? true) f.set('descuentoConIva', '1');
  f.set('nivelesPrecio', (d.nivelesPrecio ?? [1]).join(','));
  return f.toString();
}

const P = Number(primera);
const c1: Datos = {
  descripcion: 'E3 comercial',
  tipo: 1,
  prioridad: 1,
  inicio: dia(1),
  fin: dia(30, '23:59'),
  aplicaA: 1,
  proveedores: 1,
  tipoDescuento: 1,
  descuento: '12.345',
  validarCosto: false,
  nivelesPrecio: [1, 2],
};
const c4: Datos = {
  descripcion: 'E3 especial',
  tipo: 4,
  prioridad: 2,
  inicio: dia(2),
  fin: dia(20, '22:00'),
  aplicaA: 1,
  proveedores: 1,
  tipoDescuento: 1,
  valorMinimoCompra: '30000.5',
  cantidadMaximaProductos: 5,
  soloPromocion: true,
  descuentoNoSumaMinimo: true,
  mensajeTirilla: '  Ahorraste  $_descuento en $_n_productos productos ',
  nivelesPrecio: [1, 2, 3],
};
type Op =
  | { op: 'guardar'; nombre: string; datos: Datos; id?: number; esperada?: string }
  | { op: 'lanzar' | 'suspender' | 'eliminar'; nombre: string; id: number; esperada?: string }
  | { op: 'sql'; nombre: string; sql: string; params: unknown[] };
const OPERACIONES: Op[] = [
  { op: 'guardar', nombre: 'crear comercial 12,345 %', datos: c1 },
  {
    op: 'guardar',
    nombre: 'crear siguiente unidad sin IVA',
    datos: {
      ...c1,
      descripcion: 'E3 siguiente',
      tipo: 2,
      tipoDescuento: null,
      descuento: null,
      cantidadCompra: 3,
      descuentoConIva: false,
      nivelesPrecio: [3],
    },
  },
  {
    op: 'guardar',
    nombre: 'crear compra X lleva Y',
    datos: { ...c1, descripcion: 'E3 regalo', tipo: 3, tipoDescuento: null, descuento: null },
  },
  { op: 'guardar', nombre: 'crear especial (tipo 4)', datos: c4 },
  {
    op: 'guardar',
    nombre: 'crear monto fijo',
    datos: { ...c1, descripcion: 'E3 monto', tipoDescuento: 3, descuento: '1500', prioridad: 5 },
  },
  {
    op: 'guardar',
    nombre: 'crear tipo 4 con las dos condiciones',
    datos: { ...c4, cantidadMinimaProductos: 2 },
  },
  {
    op: 'guardar',
    nombre: 'editar comercial',
    id: P,
    datos: {
      ...c1,
      prioridad: 3,
      descuento: '20',
      fin: dia(40, '20:00'),
      nivelesPrecio: [1, 2, 3],
    },
  },
  {
    op: 'guardar',
    nombre: 'editar comercial sin cambios',
    id: P,
    datos: {
      ...c1,
      prioridad: 3,
      descuento: '20',
      fin: dia(40, '20:00'),
      nivelesPrecio: [1, 2, 3],
    },
  },
  {
    op: 'guardar',
    nombre: 'editar con fecha de inicio pasada',
    id: P,
    datos: { ...c1, inicio: dia(-3), prioridad: 3, descuento: '20', fin: dia(40, '20:00') },
  },
  {
    op: 'sql',
    nombre: 'paso 5 del especial con descuentos',
    sql: `INSERT INTO llx_integros_promociones_products_descuento (fk_prom, fk_product, tipo_descuento, descuento, cantidad_maxima, aplica_pack)
          VALUES (?, ?, 1, 10, 4, 0), (?, ?, 1, NULL, NULL, 0)`,
    params: [P + 3, productos[0], P + 3, productos[1]],
  },
  {
    op: 'guardar',
    nombre: 'editar especial: porcentaje → monto y valor → cantidad mínima',
    id: P + 3,
    datos: { ...c4, tipoDescuento: 3, valorMinimoCompra: null, cantidadMinimaProductos: 4 },
  },
  {
    op: 'sql',
    nombre: 'producto para lanzar la comercial',
    sql: 'INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, ?)',
    params: [P, productos[2]],
  },
  { op: 'lanzar', nombre: 'lanzar comercial', id: P },
  {
    op: 'guardar',
    nombre: 'editar comercial activa',
    id: P,
    datos: { ...c1, prioridad: 4 },
  },
  { op: 'suspender', nombre: 'suspender comercial', id: P },
  {
    op: 'guardar',
    nombre: 'editar comercial: clientes por categoría',
    id: P,
    datos: {
      ...c1,
      prioridad: 3,
      descuento: '20',
      fin: dia(40, '20:00'),
      nivelesPrecio: [1, 2, 3],
      aplicaA: 2,
    },
  },
  { op: 'eliminar', nombre: 'eliminar compra X lleva Y', id: P + 2 },
  // Correcciones que crean en un lado y no en el otro: al final, para no desalinear los ids.
  {
    op: 'guardar',
    nombre: 'crear con comilla en la descripción',
    datos: { ...c1, descripcion: "E3 D'Onofrio" },
    esperada:
      'integros pega la descripción en el SQL: la comilla rompe el INSERT (y permite inyección)',
  },
  {
    op: 'guardar',
    nombre: 'crear con fecha de inicio pasada',
    datos: { ...c1, descripcion: 'E3 pasada', inicio: dia(-2) },
    esperada: 'integros solo validaba las fechas en el navegador al crear',
  },
];

// ---------------------------------------------------------------- integros
const php: Array<{ ok: boolean; msg: string; sinCambios: boolean }> = [];
for (const o of OPERACIONES) {
  if (o.op === 'sql') {
    await dbPhp.query(o.sql, o.params);
    continue;
  }
  const operacion =
    o.op === 'guardar'
      ? {
          op: 'guardar',
          action: o.id ? 'update' : 'create',
          formulario: formulario(o.datos, o.id ?? 0),
        }
      : { op: o.op, id: o.id };
  const r = spawnSync('php83', ['sql/diagnostico/php/promociones-parametros-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACION: JSON.stringify(operacion) },
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    status: number;
    msg: string;
    sinCambios: boolean;
  };
  php.push({ ok: s.status === 1, msg: s.msg, sinCambios: s.sinCambios });
}

// ---------------------------------------------------------------- erp-node
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp));
const transacciones = new TransaccionesLegado(dbErp, dbErpPool as never);
const auditoriaGlobal = new PromocionesAuditoriaService(
  new PromocionesAuditoriaRepositorio(),
  constantes,
);
const avisos: unknown[] = [];
const estadoSrv = new PromocionesEstadoService(
  new PromocionesEstadoRepositorio(dbErp),
  new PromocionesWebRepositorio(dbErp),
  new VentasProductosService(new VentasProductosRepositorio(dbErp)),
  transacciones,
  { avisar: (a: unknown) => avisos.push(a) } as never,
  new Reloj(),
  auditoriaGlobal,
);
const parametros = new PromocionesParametrosService(
  new PromocionesParametrosRepositorio(dbErp),
  transacciones,
  constantes,
  new AlmacenesService(new AlmacenesRepositorio(dbErp)),
  auditoriaGlobal,
  estadoSrv,
  new Reloj(),
);
const [u] = await q(dbErpPool, 'SELECT login, firstname, lastname FROM llx_user WHERE rowid = 1');
const nombre =
  [u!.firstname, u!.lastname].filter((x) => x && x !== '0').join(' ') || String(u!.login);
const admin = { id: 1, login: String(u!.login), nombre, admin: true, entity: 1 };
const erp: Array<{ ok: boolean; msg: string; sinCambios: boolean }> = [];
for (const o of OPERACIONES) {
  if (o.op === 'sql') {
    await dbErpPool.query(o.sql, o.params);
    continue;
  }
  try {
    let sinCambios = false;
    if (o.op === 'guardar') {
      const r = o.id
        ? await parametros.editar(admin, true, o.id, o.datos)
        : await parametros.crear(admin, true, o.datos);
      sinCambios = !!r.sinCambios;
    } else if (o.op === 'lanzar') await estadoSrv.lanzar(admin, o.id);
    else if (o.op === 'suspender') await estadoSrv.suspender(admin, o.id);
    else await estadoSrv.eliminar(admin, o.id);
    erp.push({ ok: true, msg: '', sinCambios });
  } catch (e) {
    const cuerpo = (e as { response?: { error?: string } }).response;
    erp.push({ ok: false, msg: cuerpo?.error ?? String(e), sinCambios: false });
  }
}

// ---------------------------------------------------------------- comparación
let diferencias = 0;
let esperadas = 0;
const sinPunto = (m: string) => m.replace(/\.$/, '');
const ops = OPERACIONES.filter((o) => o.op !== 'sql');
ops.forEach((o, i) => {
  const p = php[i]!;
  const e = erp[i]!;
  const iguales =
    p.ok === e.ok && p.sinCambios === e.sinCambios && (p.ok || sinPunto(p.msg) === sinPunto(e.msg));
  const txt = (x: typeof p) =>
    x.ok ? (x.sinCambios ? 'sin cambios' : 'aceptada') : `rechazada: ${x.msg.slice(0, 110)}`;
  if (iguales) console.log(`  igual      ${o.nombre}: ${txt(e)}`);
  else if (o.esperada) {
    esperadas++;
    console.log(`  ESPERADA   ${o.nombre}: PHP ${txt(p)} · ERP ${txt(e)} — ${o.esperada}`);
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${txt(p)} · ERP ${txt(e)}`);
  }
});

// Promociones creadas por la secuencia (sin las de los escenarios ESPERADA del final).
const COLUMNAS = `rowid, code, description, entity, status, discount_type, priority, date_start, date_end,
  product_number, applies_to, selected_suppliers, applies_to_almacenes, selected_customers,
  buy_quantity, discount_type_promotion, discount, min_purchase_value, min_product_qty,
  max_product_qty, only_promotion, all_price_levels, price_levels, discount_not_in_min,
  validate_cost, discount_with_tax, receipt_message, auditoria`;
const promos = async (db: ReturnType<typeof pool>) =>
  (
    await q(
      db,
      `SELECT ${COLUMNAS},
        (SELECT GROUP_CONCAT(CONCAT(fk_product, ':', COALESCE(tipo_descuento, '-'), ':', COALESCE(descuento, '-'), ':', COALESCE(cantidad_maxima, '-')) ORDER BY fk_product)
           FROM llx_integros_promociones_products_descuento d WHERE d.fk_prom = p.rowid) AS paso5,
        (SELECT GROUP_CONCAT(fk_entrepot ORDER BY fk_entrepot) FROM llx_integros_promociones_almacenes a WHERE a.fk_prom = p.rowid) AS almacenes
       FROM llx_integros_promociones p WHERE rowid >= ? AND description NOT IN ('E3 pasada', ?)
       ORDER BY rowid`,
      [P, "E3 D'Onofrio"],
    )
  ).map((f) => ({
    ...f,
    auditoria: (JSON.parse(String(f.auditoria ?? '[]')) as Array<Record<string, unknown>>).map(
      ({ fecha: _f, ...resto }) => resto,
    ),
  }));
const pPhp = await promos(dbPhp);
const pErp = await promos(dbErpPool);
console.log(`\n  promociones creadas: PHP ${pPhp.length} · ERP ${pErp.length}`);
pPhp.forEach((f, i) => {
  const g = pErp[i] ?? {};
  for (const [k, v] of Object.entries(f)) {
    const a = JSON.stringify(v);
    const b = JSON.stringify((g as Record<string, unknown>)[k]);
    if (a === b) continue;
    diferencias++;
    console.log(`  DIFERENCIA promo ${String(f.rowid)} ${k}:\n     PHP ${a}\n     ERP ${b}`);
  }
});
if (pPhp.length !== pErp.length) diferencias++;

// Auditoría global (filas nuevas): card, promoción, usuario y cambios.
const auditoria = async (db: ReturnType<typeof pool>) =>
  (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
       FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
      [desde],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown }));
const aPhp = await auditoria(dbPhp);
const aErp = await auditoria(dbErpPool);
// Las filas de los escenarios ESPERADA del final (la creación con fecha pasada en PHP, la de la
// comilla en erp-node) no se comparan.
const ultimaComun = Math.min(aPhp.length, aErp.length);
console.log(`  auditoría global: PHP ${aPhp.length} filas · ERP ${aErp.length} filas`);
for (let i = 0; i < Math.max(aPhp.length, aErp.length); i++) {
  const a = aPhp[i];
  const b = aErp[i];
  if (JSON.stringify(a) === JSON.stringify(b)) {
    console.log(
      `  igual      auditoría ${i + 1}: ${a!.card as string} promo ${String(a!.fk_element)} (${(a!.cambios as unknown[]).length} cambios)`,
    );
    continue;
  }
  if (i >= ultimaComun - 1 && i >= aPhp.length - 1 && i >= aErp.length - 1) {
    esperadas++;
    console.log(`  ESPERADA   auditoría ${i + 1}: de la última creación (solo en un lado)`);
    continue;
  }
  diferencias++;
  console.log(
    `  DIFERENCIA auditoría ${i + 1}:\n     PHP ${JSON.stringify(a)}\n     ERP ${JSON.stringify(b)}`,
  );
}

console.log(`\n${diferencias} diferencias, ${esperadas} correcciones esperadas.`);
await dbPhp.end();
await dbErpPool.end();
for (const copia of [COPIA_PHP, COPIA_ERP]) mysql(`DROP DATABASE IF EXISTS ${copia}`);
rmSync(DOCUMENTOS, { recursive: true, force: true });
process.exit(diferencias ? 1 : 0);
