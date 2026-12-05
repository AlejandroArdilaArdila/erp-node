/**
 * Comparador de facturas de proveedor etapas 3a y 3b (validar con el asiento contable): integros
 * (php/validar-factura-proveedor-copia.php, las llamadas de confirm_valid de
 * custom/integros/fourn/card.php con createAsientosContables2) contra erp-node
 * (FacturasProveedorValidacionService con AsientoCompraService), cada uno en su COPIA de mercaboy con las
 * mismas facturas en borrador, creadas con php/facturas-proveedor-copia.php:
 *   F1  proveedor 136: A (10, con ICUI), A de obsequio (2, 100 % de descuento) y C (300, con todo
 *       el flete de la cabecera repartido en su línea).
 *   F2  proveedor 136: A otra vez al mismo costo (integros no deja propuesta de precio).
 *   F3  flete de la cabecera sin repartir (rechazada).
 *   F4  proveedor sin identificación (rechazada).
 * Tras cada validación compara facturas, líneas, extrafields, precios de proveedor (y su historial
 * y extrafields), costo e impuestos de los productos, propuestas de precio, ingreso a EWM, activos
 * fijos, eventos y el asiento en llx_integros_accounting_bookkeeping (sin label_operation: corrección). Sin reloj (tms, datec, fecha_ingreso, date_valid). Las correcciones
 * (docs/pendientes-equipo.md, facturas de proveedor etapa 3a) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-validar-factura-proveedor.mts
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorValidacionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-validacion.repositorio.js');
const { FacturasProveedorValidacionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-validacion.service.js');
const { EfectosValidacionCompraService } =
  await import('../../libs/domain/src/compras/efectos-validacion-compra.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { AsientoCompraRepositorio } =
  await import('../../libs/domain/src/compras/asiento-compra.repositorio.js');
const { AsientoCompraService } =
  await import('../../libs/domain/src/compras/asiento-compra.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_validar_php';
const COPIA_ERP = 'mercaboy_prueba_validar_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-validar-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-validar-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const mysql = (copia: string, sentencia: string) =>
  execFileSync('mysql', [...mysqlArgs, copia, '-N', '-e', sentencia], { env: mysqlEnv })
    .toString()
    .trim();
const volcado = join(tmpdir(), `validar-ffourn-${process.pid}.sql`);
const volcar = (origen: string) =>
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${origen} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
const cargar = (copia: string) => {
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
};
const phpJson = (script: string, entrada: Record<string, unknown>) => {
  const r = spawnSync('php83', [`sql/diagnostico/php/${script}`], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP ${script}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    id?: number;
    ref?: string;
    error?: string;
  };
};

// ------------------------------------------------- las facturas en borrador, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const PROVEEDOR = 136;
const SIN_IDENTIFICACION = 139;
// Mismo escenario de retenciones que el comparador de la etapa 2b.
mysql(
  COPIA_PHP,
  `UPDATE llx_societe_extrafields SET clasificacion_tributaria = 2, retefuente = 1, reteica = 1, reteiva = 1,
     fk_reteiva = 3 WHERE fk_object = ${PROVEEDOR};
   UPDATE llx_societe SET ape = '1011' WHERE rowid = ${PROVEEDOR};
   UPDATE llx_societe_ciiu SET codigo = '1011' WHERE fk_soc = ${PROVEEDOR};
   UPDATE llx_c_actividad_economica_ica SET base_imponible = 0
   WHERE agrupacion = (SELECT agrupacion FROM llx_c_codigos_ciiu WHERE codigo = '1011');
   UPDATE llx_societe_extrafields SET clasificacion_tributaria = 2 WHERE fk_object = ${SIN_IDENTIFICACION}`,
);
const productoDe = (extra: string) =>
  Number(
    mysql(
      COPIA_PHP,
      `SELECT pfp.fk_product FROM llx_product_fournisseur_price pfp JOIN llx_product p ON p.rowid = pfp.fk_product
       WHERE pfp.fk_soc = ${PROVEEDOR} AND p.tobuy = 1 AND p.fk_product_type = 0 ${extra} ORDER BY pfp.rowid LIMIT 1`,
    ),
  );
const productoA = productoDe('AND pfp.quantity BETWEEN 2 AND 100');
const productoC = productoDe(`AND p.rowid <> ${productoA}`);
const ivaDe = (p: number) =>
  String(Number(mysql(COPIA_PHP, `SELECT tva_tx FROM llx_product WHERE rowid = ${p}`)));
const ivaA = ivaDe(productoA);
const ivaC = ivaDe(productoC);
const activo = Number(
  mysql(COPIA_PHP, 'SELECT COALESCE(MIN(rowid), 0) FROM llx_integros_activosfijos') || 0,
);

const crear = (proveedor: number, refProveedor: string) => {
  const r = phpJson('facturas-proveedor-copia.php', {
    op: 'crear',
    proveedor,
    refProveedor,
    etiqueta: '',
    fecha: '2026-11-20',
    notaPublica: '',
    notaPrivada: '',
    condicionPago: '',
    modoPago: '',
    cuenta: 0,
  });
  if (!r.ok) throw new Error(`Crear ${refProveedor}: ${r.error ?? ''}`);
  return r.id!;
};
const linea = (id: number, datos: Record<string, unknown>) => {
  const r = phpJson('facturas-proveedor-copia.php', { op: 'linea', id, ...datos });
  if (!r.ok) throw new Error(`Línea de ${id}: ${r.error ?? ''}`);
};
const lineaN = (id: number, n: number) =>
  Number(
    mysql(
      COPIA_PHP,
      `SELECT rowid FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${id} ORDER BY rang, rowid LIMIT 1 OFFSET ${n}`,
    ),
  );

const f1 = crear(PROVEEDOR, 'VAL-1');
linea(f1, { producto: productoA, cantidad: '10', precio: '5256', iva: ivaA });
linea(f1, { producto: productoA, cantidad: '2', precio: '5256', iva: ivaA, descuento: '100' });
linea(f1, { producto: productoC, cantidad: '300', precio: '8403.36', iva: ivaC });
mysql(
  COPIA_PHP,
  // El ICUI entra al total con IVA de la línea, como lo deja integros al cargarla.
  `UPDATE llx_facture_fourn_det_extrafields SET icui = 1200 WHERE fk_object = ${lineaN(f1, 0)};
   UPDATE llx_facture_fourn_det SET total_ttc = total_ttc + 1200,
     multicurrency_total_ttc = multicurrency_total_ttc + 1200 WHERE rowid = ${lineaN(f1, 0)};
   UPDATE llx_facture_fourn_det_extrafields SET flete_linea = 30000
     ${activo ? `, fk_activo_fijo = ${activo}` : ''} WHERE fk_object = ${lineaN(f1, 2)};
   UPDATE llx_facture_fourn_extrafields SET flete = 30000 WHERE fk_object = ${f1}`,
);
const f2 = crear(PROVEEDOR, 'VAL-2');
linea(f2, { producto: productoA, cantidad: '5', precio: '5256', iva: ivaA });
const f3 = crear(PROVEEDOR, 'VAL-3');
linea(f3, { producto: productoC, cantidad: '1', precio: '8403.36', iva: ivaC });
mysql(COPIA_PHP, `UPDATE llx_facture_fourn_extrafields SET flete = 5000 WHERE fk_object = ${f3}`);
const f4 = crear(SIN_IDENTIFICACION, 'VAL-4');
// F5: obsequio con IVA cobrado (100 % de descuento, marcado como regalo y con su IVA).
const f5 = crear(PROVEEDOR, 'VAL-5');
linea(f5, { producto: productoA, cantidad: '3', precio: '5256', iva: ivaA, descuento: '100' });
mysql(
  COPIA_PHP,
  `UPDATE llx_facture_fourn_det_extrafields SET es_regalo = 1 WHERE fk_object = ${lineaN(f5, 0)};
   UPDATE llx_facture_fourn_det SET tva = 2995.92, total_ttc = 2995.92, multicurrency_total_tva = 2995.92,
     multicurrency_total_ttc = 2995.92 WHERE rowid = ${lineaN(f5, 0)}`,
);
// F6: línea libre (sin producto ni plantilla contable).
const f6 = crear(PROVEEDOR, 'VAL-6');
linea(f6, {
  descripcion: 'Servicio de transporte',
  tipo: 1,
  cantidad: '1',
  precio: '50000',
  iva: '0',
});
// F7 y F8: noviembre cerrado, primero en modo rechazar y luego en modo mover.
const f7 = crear(PROVEEDOR, 'VAL-7');
linea(f7, { producto: productoA, cantidad: '1', precio: '5256', iva: ivaA });
const f8 = crear(PROVEEDOR, 'VAL-8');
linea(f8, { producto: productoA, cantidad: '2', precio: '5256', iva: ivaA });
mysql(
  COPIA_PHP,
  `UPDATE llx_societe SET siren = '', siret = '-1' WHERE rowid = ${SIN_IDENTIFICACION}`,
);

// La copia ERP parte de la misma base, con los mismos borradores.
volcar(COPIA_PHP);
cargar(COPIA_ERP);
rmSync(volcado);

const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
  'sql/2026-12-05_facturas-proveedor-borrador.sql',
  'sql/2026-12-05_facturas-proveedor-lineas.sql',
  'sql/2026-12-05_facturas-proveedor-validar.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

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
const repoValidacion = new FacturasProveedorValidacionRepositorio();
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const servicio = new FacturasProveedorValidacionService(
  repoValidacion,
  new FacturasProveedorEdicionRepositorio(),
  new FacturasProveedorRepositorio(dbErp),
  new EfectosValidacionCompraService(repoValidacion),
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new AsientoCompraService(new AsientoCompraRepositorio(), periodos),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  periodos,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

// ---------------------------------------------------------------------------------- estado
const RELOJ = [
  'tms',
  'datec',
  'date_valid',
  'fecha_ingreso',
  'date_modification',
  'date_creation',
  'date_lim_reglement',
];
const PROV = /PROV\d+/g;
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f))
    r[k] =
      RELOJ.includes(k) && v !== null
        ? 'fecha'
        : typeof v === 'string'
          ? v.replace(PROV, 'PROVn')
          : v;
  return r;
};
const facturas = [f1, f2, f3, f4, f5, f6, f7, f8];
/**
 * Corrección de la etapa 2b (docs/pendientes-equipo.md): erp-node guarda reteICA y reteIVA de la
 * cabecera a 2 decimales, y así el total neto; se comparan ambos lados a 2 decimales.
 */
const A_2_DECIMALES = ['reteica', 'reteiva', 'retefuente', 'total_ttc', 'multicurrency_total_ttc'];
const redondear2 = (f: Record<string, unknown>) => {
  for (const c of A_2_DECIMALES)
    if (f[c] !== null && f[c] !== undefined)
      f[c] = (Math.round(Number(f[c]) * 100) / 100).toFixed(2);
  return f;
};
const productos = [productoA, productoC];
const maximos = async (db: Pool) => {
  const m = async (tabla: string, col = 'rowid') =>
    Number((await q(db, `SELECT COALESCE(MAX(${col}), 0) AS m FROM ${tabla}`))[0]!.m);
  return {
    ev: await m('llx_actioncomm', 'id'),
    log: await m('llx_product_fournisseur_price_log'),
    prop: await m('llx_integros_productos_precios'),
    ewm: await m('llx_ewm_bodega_inicial'),
  };
};
type Desde = Awaited<ReturnType<typeof maximos>>;
const estado = async (db: Pool, d: Desde) => {
  const indice = (v: unknown) => facturas.indexOf(Number(v));
  const sinId = (filas: Filas, ...quitar: string[]) =>
    filas.map((f) => {
      const r = { ...f };
      for (const k of quitar) delete r[k];
      return sinReloj(r);
    });
  return {
    facturas: (
      await q(db, 'SELECT * FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid', [facturas])
    ).map(({ rowid: r, ...resto }) => redondear2({ factura: indice(r), ...sinReloj(resto) })),
    extras: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_extrafields WHERE fk_object IN (?) ORDER BY fk_object',
        [facturas],
      )
    ).map(({ rowid: _r, fk_object: f, ...resto }) =>
      redondear2({ factura: indice(f), ...sinReloj(resto) }),
    ),
    lineas: sinId(
      await q(
        db,
        `SELECT d.*, e.* FROM llx_facture_fourn_det d
         LEFT JOIN llx_facture_fourn_det_extrafields e ON e.fk_object = d.rowid
         WHERE d.fk_facture_fourn IN (?) ORDER BY d.fk_facture_fourn, d.rang, d.rowid`,
        [facturas],
      ),
      'rowid',
      'fk_object',
    ),
    preciosProveedor: sinId(
      await q(
        db,
        `SELECT p.*, e.* FROM llx_product_fournisseur_price p
         LEFT JOIN llx_product_fournisseur_price_extrafields e ON e.fk_object = p.rowid
         WHERE p.fk_product IN (?) ORDER BY p.fk_product, p.fk_soc, p.ref_fourn, p.quantity`,
        [productos],
      ),
      'rowid',
      'fk_object',
    ),
    historialPrecios: sinId(
      await q(
        db,
        `SELECT p.fk_product, p.ref_fourn, l.* FROM llx_product_fournisseur_price_log l
         JOIN llx_product_fournisseur_price p ON p.rowid = l.fk_product_fournisseur
         WHERE l.rowid > ? ORDER BY l.rowid`,
        [d.log],
      ),
      'rowid',
      'fk_product_fournisseur',
    ),
    productos: sinId(
      await q(
        db,
        `SELECT p.rowid AS producto, p.cost_price, p.pmp, p.price_ttc, e.* FROM llx_product p
         LEFT JOIN llx_product_extrafields e ON e.fk_object = p.rowid WHERE p.rowid IN (?) ORDER BY p.rowid`,
        [productos],
      ),
      'rowid',
    ),
    propuestas: sinId(
      await q(
        db,
        `SELECT * FROM llx_integros_productos_precios
         WHERE rowid > ? OR (id_producto IN (?) AND estado = 4) ORDER BY rowid`,
        [d.prop, productos],
      ),
      'rowid',
    ).map((f) => ({ ...f, fk_facture_fourn: indice(f.fk_facture_fourn) })),
    ewm: sinId(
      await q(db, 'SELECT * FROM llx_ewm_bodega_inicial WHERE rowid > ? ORDER BY rowid', [d.ewm]),
      'rowid',
    ).map((f) => ({ ...f, factura_id: indice(f.factura_id) })),
    activos: activo
      ? await q(db, 'SELECT rowid, estado FROM llx_integros_activosfijos WHERE rowid = ?', [activo])
      : [],
    asientos: sinId(
      await q(
        db,
        `SELECT * FROM llx_integros_accounting_bookkeeping
         WHERE doc_type = 'supplier_invoice' AND piece_num IN (?)
         ORDER BY piece_num, numero_compte, sens, fk_centro_costos, debit, credit`,
        [facturas],
      ),
      'rowid',
      // Corrige integros: la ficha le pasa el modo de pago como descripción (queda vacía o con el id).
      'label_operation',
    ).map((f) => ({ ...f, piece_num: indice(f.piece_num), fk_doc: indice(f.fk_doc) })),
    eventos: (
      await q(
        db,
        `SELECT code, label, note, fk_soc, fk_user_author, fk_user_action, elementtype, fk_element, percent
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [d.ev],
      )
    ).map(({ fk_element: f, ...resto }) => ({ factura: indice(f), ...sinReloj(resto) })),
  };
};

interface Op {
  nombre: string;
  factura: number;
  /** Escenario aplicado a las dos copias antes de validar. */
  sql?: string;
  esperada?: string;
}
const CERRAR_NOVIEMBRE = `INSERT INTO llx_integros_periodo_bloqueo (entity, modo, fecha_desde, fecha_hasta, alcance,
    estado, motivo, fk_user_bloqueo, date_bloqueo)
  VALUES (1, 'mes', '2026-11-01', '2026-11-30', 'todo', 1, 'Prueba', 1, NOW());
  INSERT INTO llx_integros_periodo_bloqueo_rango (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
  VALUES (1, LAST_INSERT_ID(), '2026-11-01', '2026-11-30', NULL)`;
const OPS: Op[] = [
  { nombre: 'F1: A + obsequio de A + C con flete, ICUI y retenciones', factura: 0 },
  { nombre: 'F1 otra vez (ya validada)', factura: 0 },
  { nombre: 'F2: A al mismo costo (sin propuesta de integros)', factura: 1 },
  { nombre: 'F3: flete de la cabecera sin repartir', factura: 2 },
  { nombre: 'F4: proveedor sin identificación', factura: 3 },
  { nombre: 'F5: obsequio con IVA cobrado', factura: 4 },
  { nombre: 'F6: línea libre sin plantilla contable', factura: 5 },
  { nombre: 'F7: noviembre cerrado (modo rechazar)', factura: 6, sql: CERRAR_NOVIEMBRE },
  {
    nombre: 'F8: noviembre cerrado (modo mover: asiento el 1 de diciembre)',
    factura: 7,
    sql: `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
      ('INTEGROS_BLOQUEO_SIN_CONTABILIZAR', 1, 'mover', 'chaine', 0)`,
  },
];

console.log(
  `Proveedor ${PROVEEDOR} · productos A ${productoA} (IVA ${ivaA}) y C ${productoC} (IVA ${ivaC}) · activo fijo ${activo || 'ninguno'} · facturas ${facturas.join(', ')}`,
);
let diferencias = 0;
const desdeInicial = { php: await maximos(dbPhp), erp: await maximos(dbErpPool) };
for (const o of OPS) {
  const id = facturas[o.factura]!;
  if (o.sql) {
    mysql(COPIA_PHP, o.sql);
    mysql(COPIA_ERP, o.sql);
  }
  const p = phpJson('validar-factura-proveedor-copia.php', { id });
  const rp = p.ok ? `aceptada ${p.ref ?? ''}` : `rechazada: ${p.error ?? ''}`;
  let re: string;
  try {
    const r = await servicio.validar(admin, id, todo);
    re = `aceptada ${r.ref}`;
  } catch (e) {
    re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
  const sp = await estado(dbPhp, desdeInicial.php);
  const se = await estado(dbErpPool, desdeInicial.erp);
  const respuesta =
    rp.startsWith('aceptada') === re.startsWith('aceptada') &&
    (!rp.startsWith('aceptada') || rp === re);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) {
    console.log(`  igual      ${o.nombre}: ${re}${rp === re ? '' : ` (PHP ${rp})`}`);
  } else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${rp} · ERP ${re} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${rp} · ERP ${re}`);
    }
    for (const k of distintos) {
      const a = sp[k] as unknown[];
      const b = se[k] as unknown[];
      console.log(`    ${k}`);
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const fa = (a[i] ?? {}) as Record<string, unknown>;
        const fb = (b[i] ?? {}) as Record<string, unknown>;
        const campos = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(
          (c) => JSON.stringify(fa[c]) !== JSON.stringify(fb[c]),
        );
        if (campos.length === 0) continue;
        console.log(
          `      [${i}] ${campos.map((c) => `${c}: PHP ${JSON.stringify(fa[c])} · ERP ${JSON.stringify(fb[c])}`).join(' | ')}`,
        );
      }
    }
  }
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
