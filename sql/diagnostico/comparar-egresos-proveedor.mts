/**
 * Comparador del pago de facturas de proveedor con comprobante de egreso (compras etapa 4a):
 * integros (php/egreso-proveedor-copia.php: egresos_form.php action=save y luego validarPago)
 * contra erp-node (EgresosProveedorService), cada uno en su COPIA de mercaboy, con los mismos
 * escenarios en el mismo orden y la fecha de hoy (integros numera con la fecha de hoy).
 *
 * Compara el egreso (encabezado, detalle y medios), el asiento certificado_egreso, la salida de
 * dinero del banco, el estado de las facturas, los eventos y la auditoría. Diferencias ESPERADAS
 * (decisión 2026-12-04 y correcciones, docs/egresos-proveedor.md):
 *  - integros crea pagos de Dolibarr (paiementfourn, paiementfourn_facturefourn) y su relación
 *    (integros_paiement_rel); erp-node no;
 *  - la línea de banco de integros se enlaza al pago (payment_supplier); la de erp-node al egreso
 *    (payment_egreso_libre);
 *  - con dos medios de pago integros saca todo de la primera cuenta y luego "cuadra": se comparan
 *    los totales por cuenta, no las líneas;
 *  - integros audita el egreso en dos pasos (guardar y validar) y la factura con su pago de
 *    Dolibarr: se compara la foto final del egreso y la de la factura sin las líneas pago_*.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-egresos-proveedor.mts
 *
 * Deja las copias mercaboy_prueba_egresos_php y mercaboy_prueba_egresos_erp para revisarlas.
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
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosProveedorService } =
  await import('../../libs/domain/src/compras/egresos-proveedor.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { formatearFechaHora, Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_egresos_php';
const COPIA_ERP = 'mercaboy_prueba_egresos_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-egresos-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-egresos-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `egresos-cmp-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const c of [COPIA_PHP, COPIA_ERP]) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${c}; CREATE DATABASE ${c} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${c} < ${volcado}`], { env: mysqlEnv });
}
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
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// La factura 46 sin asiento en ambas copias: su cuenta por pagar sale de la plantilla.
for (const db of [dbPhp, dbErpPool]) {
  await q(
    db,
    "DELETE FROM llx_integros_accounting_bookkeeping WHERE fk_doc = 46 AND doc_type = 'supplier_invoice'",
  );
}

const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-05_facturas-proveedor-validar.sql',
  'sql/2026-12-05_egresos-proveedor.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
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
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const edicion = new FacturasProveedorEdicionService(
  new FacturasProveedorEdicionRepositorio(),
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const servicio = new EgresosProveedorService(
  new EgresosProveedorRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  periodos,
  reloj,
);
const [usuario] = await q(dbPhp, 'SELECT login FROM llx_user WHERE rowid = 1');
const admin = { id: 1, login: String(usuario?.login), nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const HOY = formatearFechaHora(reloj.ahora()).slice(0, 10);

// ---------------------------------------------------------------- escenarios
const totales = new Map<number, string>();
for (const f of await q(
  dbPhp,
  'SELECT rowid, total_ttc FROM llx_facture_fourn WHERE fk_statut = 1',
))
  totales.set(Number(f.rowid), String(f.total_ttc));
const total = (id: number) => Number(totales.get(id)).toFixed(2);
const mitad = (id: number) => (Math.round(Number(totales.get(id)) * 50) / 100).toFixed(2);
const resto = (id: number) => (Number(total(id)) - Number(mitad(id))).toFixed(2);

interface Escenario {
  nombre: string;
  proveedor: number;
  facturas: Array<{ id: number; valor: string }>;
  medios: Array<{ idCuenta: number; valor: string }>;
  observacion: string;
  /** Con varios medios: banco por totales de cuenta. */
  bancoPorCuenta?: boolean;
}
const escenarios: Escenario[] = [
  {
    nombre: 'una factura, pago total',
    proveedor: 139,
    facturas: [{ id: 45, valor: total(45) }],
    medios: [{ idCuenta: 5, valor: total(45) }],
    observacion: 'Pago total',
  },
  {
    nombre: 'pago parcial',
    proveedor: 139,
    facturas: [{ id: 59, valor: mitad(59) }],
    medios: [{ idCuenta: 3, valor: mitad(59) }],
    observacion: 'Abono parcial',
  },
  {
    nombre: 'resto del parcial',
    proveedor: 139,
    facturas: [{ id: 59, valor: resto(59) }],
    medios: [{ idCuenta: 7, valor: resto(59) }],
    observacion: '',
  },
  {
    nombre: 'dos facturas en un egreso',
    proveedor: 139,
    facturas: [
      { id: 66, valor: total(66) },
      { id: 73, valor: '1000000.50' },
    ],
    medios: [{ idCuenta: 5, valor: (Number(total(66)) + 1000000.5).toFixed(2) }],
    observacion: 'Pago de varias facturas',
  },
  {
    nombre: 'dos medios de pago',
    proveedor: 139,
    facturas: [{ id: 80, valor: total(80) }],
    medios: [
      { idCuenta: 5, valor: '3000000.00' },
      { idCuenta: 3, valor: (Number(total(80)) - 3000000).toFixed(2) },
    ],
    observacion: 'Transferencia y efectivo',
    bancoPorCuenta: true,
  },
  {
    nombre: 'factura sin asiento (cuenta de la plantilla)',
    proveedor: 140,
    facturas: [{ id: 46, valor: total(46) }],
    medios: [{ idCuenta: 5, valor: total(46) }],
    observacion: 'Sin asiento',
  },
];

const RELOJ = new Set([
  'tms',
  'datec',
  'date_creation',
  'date_modif',
  'date_lim_reglement',
  'date_closing',
  'datep',
  'datep2',
  'date_c',
]);
const sinReloj = (filas: Filas, quitar: string[] = []) =>
  filas.map((f) => {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(f)) if (!RELOJ.has(k) && !quitar.includes(k)) r[k] = v;
    return r;
  });
const maximo = async (db: Pool, tabla: string, col = 'rowid') =>
  Number((await q(db, `SELECT MAX(${col}) m FROM llx_${tabla}`))[0]?.m ?? 0);
const TABLAS = [
  'integros_comprobantes_egresos',
  'integros_comprobantes_egresos_detail',
  'integros_comprobantes_egresos_metodos_pago',
  'integros_accounting_bookkeeping',
  'bank',
  'bank_url',
  'actioncomm',
  'integros_auditoria_cambios',
  'paiementfourn',
  'integros_paiement_rel',
];
const marcas = async (db: Pool) => {
  const m = new Map<string, number>();
  for (const t of TABLAS) m.set(t, await maximo(db, t, t === 'actioncomm' ? 'id' : 'rowid'));
  return m;
};
const nuevas = async (db: Pool, desde: Map<string, number>, t: string) =>
  q(db, `SELECT * FROM llx_${t} WHERE ${t === 'actioncomm' ? 'id' : 'rowid'} > ? ORDER BY 1`, [
    desde.get(t) ?? 0,
  ]);

let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada = false) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    console.log(`  igual     ${nombre}`);
    return;
  }
  if (esperada) esperadas++;
  else diferencias++;
  console.log(`  ${esperada ? 'ESPERADA ' : 'DIFERENCIA'} ${nombre}\n    PHP ${ja}\n    ERP ${jb}`);
};
/** Foto final de una auditoría (aplica los cambios de cada fila en orden). */
const fotoFinal = (filas: Filas, sinPagos = false) => {
  const foto = new Map<string, string>();
  for (const f of filas) {
    for (const c of JSON.parse(String(f.cambios)) as Array<{ campo: string; despues: string }>) {
      if (sinPagos && /^pago_/.test(c.campo)) continue;
      if (c.despues === '') foto.delete(c.campo);
      else foto.set(c.campo, c.despues);
    }
  }
  return [...foto.entries()].sort(([a], [b]) => a.localeCompare(b));
};

for (const esc of escenarios) {
  const antesPhp = await marcas(dbPhp);
  const antesErp = await marcas(dbErpPool);
  const r = spawnSync('php83', ['sql/diagnostico/php/egreso-proveedor-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({
        usuario: 1,
        socid: esc.proveedor,
        facturas: Object.fromEntries(esc.facturas.map((f) => [f.id, f.valor])),
        metodos: esc.medios.map((m) => ({ metodoId: m.idCuenta, valor: m.valor })),
        fecha: HOY,
        observacion: esc.observacion,
      }),
    },
  });
  const salidaPhp = r.stdout.toString().trim().split('\n').pop() ?? r.stderr.toString();
  let salidaErp: unknown;
  try {
    salidaErp = await servicio.registrar(
      admin,
      {
        idProveedor: esc.proveedor,
        facturas: esc.facturas,
        medios: esc.medios,
        fecha: HOY,
        observacion: esc.observacion,
      },
      todo,
    );
  } catch (e) {
    salidaErp = { error: (e as { getResponse?: () => unknown }).getResponse?.() ?? String(e) };
  }
  console.log(`\n=== ${esc.nombre}\n  PHP: ${salidaPhp}\n  ERP: ${JSON.stringify(salidaErp)}`);

  const t = async (tabla: string) => [
    await nuevas(dbPhp, antesPhp, tabla),
    await nuevas(dbErpPool, antesErp, tabla),
  ];
  for (const tabla of [
    'integros_comprobantes_egresos',
    'integros_comprobantes_egresos_detail',
    'integros_comprobantes_egresos_metodos_pago',
  ]) {
    const [a, b] = await t(tabla);
    comparar(tabla, sinReloj(a, ['rowid']), sinReloj(b, ['rowid']));
  }
  const [la, lb] = await t('integros_accounting_bookkeeping');
  comparar('asiento', sinReloj(la, ['rowid']), sinReloj(lb, ['rowid']));

  // Banco: integros deja una línea por factura (un pago de Dolibarr por factura) y con varios
  // medios "cuadra" la segunda cuenta; erp-node, una por medio de pago. Iguales por cuenta.
  const [ba, bb] = await t('bank');
  const porCuenta = (filas: Filas) => {
    const m = new Map<string, number>();
    for (const f of filas)
      m.set(String(f.fk_account), (m.get(String(f.fk_account)) ?? 0) + Number(f.amount));
    return [...m.entries()].sort().map(([c, v]) => [c, v.toFixed(2)]);
  };
  comparar('banco (total por cuenta)', porCuenta(ba), porCuenta(bb));
  comparar(
    'banco (líneas)',
    sinReloj(ba, ['rowid']),
    sinReloj(bb, ['rowid']),
    ba.length !== bb.length || Boolean(esc.bancoPorCuenta),
  );
  const [ua, ub] = await t('bank_url');
  const urls = (filas: Filas, tipo: string) =>
    sinReloj(
      filas.filter((f) => (f.type === 'company') === (tipo === 'company')),
      ['rowid', 'fk_bank'],
    );
  comparar(
    'bank_url (proveedor)',
    urls(ua, 'company'),
    urls(ub, 'company'),
    ba.length !== bb.length || Boolean(esc.bancoPorCuenta),
  );
  comparar('bank_url (enlace del pago)', urls(ua, 'pago'), urls(ub, 'pago'), true);

  const [pa, pb] = await t('paiementfourn');
  comparar('paiementfourn', pa.length, pb.length, true);
  const [ra, rb] = await t('integros_paiement_rel');
  comparar('integros_paiement_rel', ra.length, rb.length, true);

  const [ea, eb] = await t('actioncomm');
  const evento = (filas: Filas) =>
    filas.map((f) => ({
      code: f.code,
      label: f.label,
      note: f.note,
      fk_soc: f.fk_soc,
      fk_element: f.fk_element,
      elementtype: f.elementtype,
    }));
  // El pago de Dolibarr cambia la foto de la factura de integros: "pago registrado".
  const pagoDolibarr = (f: Record<string, unknown>) =>
    f.code === 'AC_BILL_SUPPLIER_MODIFY' && /pago registrado/.test(String(f.label));
  comparar('eventos', evento(ea.filter((f) => !pagoDolibarr(f))), evento(eb));
  if (ea.some(pagoDolibarr))
    comparar('eventos (pago de Dolibarr)', evento(ea.filter(pagoDolibarr)), [], true);

  const [aa, ab] = await t('integros_auditoria_cambios');
  const de = (filas: Filas, modulo: string, id?: number) =>
    filas.filter((f) => f.modulo === modulo && (id === undefined || Number(f.fk_element) === id));
  comparar(
    'auditoría del egreso (foto final)',
    fotoFinal(de(aa, 'egresos'), true),
    fotoFinal(de(ab, 'egresos')),
  );
  for (const f of esc.facturas) {
    comparar(
      `auditoría de la factura ${f.id} (sin pagos de Dolibarr)`,
      fotoFinal(de(aa, 'facturas_proveedor', f.id), true),
      fotoFinal(de(ab, 'facturas_proveedor', f.id)),
    );
  }

  const estado =
    'SELECT rowid, paye, fk_statut, close_code, fk_user_closing FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid';
  const ids = esc.facturas.map((f) => f.id);
  comparar('facturas (estado)', await q(dbPhp, estado, [ids]), await q(dbErpPool, estado, [ids]));
}

// ---------------------------------------------------------------- correcciones (solo erp-node)
console.log('\n=== correcciones de erp-node');
const pendienteDe = async (id: number) =>
  Number(
    (
      await q(
        dbErpPool,
        `SELECT f.total_ttc - COALESCE((SELECT SUM(d.amount) FROM llx_integros_comprobantes_egresos_detail d
           JOIN llx_integros_comprobantes_egresos e ON e.rowid = d.fk_egreso
          WHERE d.fk_facture = f.rowid AND e.estado = 10), 0) AS p FROM llx_facture_fourn f WHERE f.rowid = ?`,
        [id],
      )
    )[0]?.p,
  ).toFixed(2);
const pago = (id: number, valor: string, proveedor = 137) =>
  servicio.registrar(
    admin,
    {
      idProveedor: proveedor,
      facturas: [{ id, valor }],
      medios: [{ idCuenta: 5, valor }],
      fecha: HOY,
      observacion: 'Corrección',
    },
    todo,
  );
const estadoDe = (e: unknown) =>
  (e as { getStatus?: () => number; getResponse?: () => { error?: string } }).getStatus?.() ??
  String(e);
// Sobrepago: integros lo dejaba pasar y cerraba la factura.
const sobre = await pago(43, (Number(await pendienteDe(43)) + 1).toFixed(2))
  .then(() => 'pasó')
  .catch(estadoDe);
console.log(`  sobrepago → ${sobre} ${sobre === 409 ? 'OK' : 'MAL'}`);
if (sobre !== 409) diferencias++;
// Dos pagos a la vez de todo lo pendiente: solo uno.
const todoPend = await pendienteDe(50);
const dos = await Promise.allSettled([pago(50, todoPend), pago(50, todoPend)]);
const pasaron = dos.filter((x) => x.status === 'fulfilled').length;
console.log(`  dos pagos a la vez → pasaron ${pasaron} ${pasaron === 1 ? 'OK' : 'MAL'}`);
if (pasaron !== 1) diferencias++;
// Cuenta bancaria sin cuenta contable (Transferencia débito, 138025 no está en el PUC o sí).
const sinPuc = await q(
  dbErpPool,
  `SELECT ba.rowid FROM llx_bank_account ba LEFT JOIN llx_cuentas_contables cc
     ON cc.codigo COLLATE utf8mb4_general_ci = ba.account_number COLLATE utf8mb4_general_ci
    WHERE cc.codigo IS NULL AND ba.clos = 0 LIMIT 1`,
);
if (sinPuc[0]) {
  const v = '1000.00';
  const r = await servicio
    .registrar(
      admin,
      {
        idProveedor: 137,
        facturas: [{ id: 57, valor: v }],
        medios: [{ idCuenta: Number(sinPuc[0].rowid), valor: v }],
        fecha: HOY,
      },
      todo,
    )
    .then(() => 'pasó')
    .catch(estadoDe);
  console.log(`  banco sin cuenta contable → ${r} ${r === 409 ? 'OK' : 'MAL'}`);
  if (r !== 409) diferencias++;
} else {
  console.log('  (todas las cuentas bancarias tienen cuenta contable: caso omitido)');
}

await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(
  `\n${diferencias === 0 ? 'CERO diferencias' : `${diferencias} diferencias`} (${esperadas} esperadas)`,
);
process.exit(diferencias === 0 ? 0 : 1);
