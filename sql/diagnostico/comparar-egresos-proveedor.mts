/**
 * Comparador del pago de facturas de proveedor con comprobante de egreso (compras etapas 4a, 4b y 4c):
 * integros (php/egreso-proveedor-copia.php: egresos_form.php action=save y luego validarPago)
 * contra erp-node (EgresosProveedorService), cada uno en su COPIA de mercaboy, con los mismos
 * escenarios en el mismo orden y la fecha de hoy (integros numera con la fecha de hoy).
 *
 * Compara el egreso (encabezado, detalle y medios), el asiento certificado_egreso, la salida de
 * dinero del banco, el estado de las facturas, los eventos y la auditoría. Diferencias ESPERADAS
 * (decisión 2026-12-04 y correcciones, docs/egresos-proveedor.md):
 *  - los pagos de Dolibarr (paiementfourn, paiementfourn_facturefourn e integros_paiement_rel):
 *    desde el 2026-12-08 erp-node también los crea (convivencia); se compara lo pagado por factura,
 *    el formato de la ref y la relación; el fk_bank difiere (integros lo enlaza a su línea de banco,
 *    erp-node deja 0 porque el dinero sale con las líneas del egreso);
 *  - la línea de banco de integros se enlaza al pago (payment_supplier); la de erp-node al egreso
 *    (payment_egreso_libre);
 *  - con dos medios de pago integros saca todo de la primera cuenta y luego "cuadra": se comparan
 *    los totales por cuenta, no las líneas;
 *  - integros audita el egreso en dos pasos (guardar y validar); las líneas pago_* (pagos de
 *    Dolibarr) llevan el id del pago, distinto en cada copia: se compara la foto final del egreso
 *    y la de la factura sin ellas (lo pagado se compara con los pagos);
 *  - pronto pago: integros parte el pago en dos (el valor, naturaleza normal, y el ajuste del
 *    descuento, cruce_mixto); erp-node deja uno con los dos (normal). Lo pagado por factura es igual.
 *
 * Pronto pago (4c): integros arma las líneas con integrosMovimientosDescuentoPago y la de la cuenta
 * por pagar se le pasa amarrada a la factura (la corrección de erp-node); la cuenta 42104001 se crea
 * en las dos copias con el script de mercaboy.
 *
 * Después anula (4b, api_contabilidad anularPago contra EgresosProveedorService.anular) tres de esos
 * egresos, el 148 que hizo integros y uno de noviembre con noviembre cerrado (reversa). Esperadas:
 * erp-node limpia el cierre de la factura reabierta y la audita; el enlace de la línea contraria
 * apunta al egreso (integros: a la nómina).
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
const { EgresosLibresRepositorio } =
  await import('../../libs/domain/src/compras/egresos-libres.repositorio.js');
const { MotorEgresosService } =
  await import('../../libs/domain/src/compras/motor-egresos.service.js');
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

// Cuenta del descuento por pronto pago (4c) en las dos copias: el script que se corre en mercaboy.
const { readFileSync } = await import('node:fs');
const scriptDescuento = readFileSync('sql/2026-12-05_descuento-pronto-pago-proveedor.sql', 'utf8')
  .replace(/--.*$/gm, '')
  .split(';')
  .map((x) => x.trim())
  .filter((x) => /^INSERT/i.test(x));
for (const db of [dbPhp, dbErpPool]) for (const x of scriptDescuento) await q(db, x);

const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-05_facturas-proveedor-validar.sql',
  'sql/2026-12-05_egresos-proveedor.sql',
  'sql/2026-12-05_egresos-proveedor-anular.sql',
  'sql/2026-12-08_egresos-pagos-dolibarr.sql',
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
const motor = new MotorEgresosService(
  new EgresosLibresRepositorio(dbErp),
  new EgresosProveedorRepositorio(dbErp),
  constantes,
  periodos,
  reloj,
);
const servicio = new EgresosProveedorService(
  new EgresosProveedorRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  periodos,
  reloj,
  motor,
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
  facturas: Array<{ id: number; valor: string; descuento?: string }>;
  medios: Array<{ idCuenta: number; valor: string }>;
  observacion: string;
  /** Con varios medios: banco por totales de cuenta. */
  bancoPorCuenta?: boolean;
  /** Fecha del egreso (hoy si no se da). */
  fecha?: string;
}
const conDescuento71 = await servicio.calcularDescuento(admin, 71, '100000', todo);
const conDescuento78 = await servicio.calcularDescuento(admin, 78, '250000.50', todo);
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
  // Descuento por pronto pago (4c): el valor es lo que salda la factura con el descuento.
  {
    nombre: 'pronto pago (IVA en dos cuentas y retefuente)',
    proveedor: 137,
    facturas: [{ id: 71, valor: conDescuento71.valor, descuento: '100000' }],
    medios: [{ idCuenta: 5, valor: conDescuento71.valor }],
    observacion: 'Pronto pago',
  },
  {
    nombre: 'pronto pago con dos medios y centavos',
    proveedor: 137,
    facturas: [{ id: 78, valor: conDescuento78.valor, descuento: '250000.50' }],
    medios: [
      { idCuenta: 5, valor: '10000000.00' },
      { idCuenta: 3, valor: (Number(conDescuento78.valor) - 10000000).toFixed(2) },
    ],
    observacion: 'Pronto pago en dos cuentas',
    bancoPorCuenta: true,
  },
  {
    // Para anularlo con noviembre cerrado (asiento contrario).
    nombre: 'pago con fecha de noviembre',
    proveedor: 137,
    facturas: [{ id: 64, valor: total(64) }],
    medios: [{ idCuenta: 5, valor: total(64) }],
    observacion: 'Pago de noviembre',
    fecha: '2026-11-20',
  },
];
/** Egreso que dejó cada lado por escenario (ids iguales si las copias van a la par). */
const creados = new Map<string, { php: number; erp: number }>();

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
  'integros_comprobantes_egresos_movimientos',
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
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/egreso-proveedor-copia.php'],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({
          usuario: 1,
          socid: esc.proveedor,
          facturas: Object.fromEntries(esc.facturas.map((f) => [f.id, f.valor])),
          descuentos: Object.fromEntries(
            esc.facturas.filter((f) => f.descuento).map((f) => [f.id, f.descuento]),
          ),
          metodos: esc.medios.map((m) => ({ metodoId: m.idCuenta, valor: m.valor })),
          fecha: esc.fecha ?? HOY,
          observacion: esc.observacion,
        }),
      },
    },
  );
  const salidaPhp = r.stdout.toString().trim().split('\n').pop() ?? r.stderr.toString();
  let salidaErp: unknown;
  try {
    salidaErp = await servicio.registrar(
      admin,
      {
        idProveedor: esc.proveedor,
        facturas: esc.facturas,
        medios: esc.medios,
        fecha: esc.fecha ?? HOY,
        observacion: esc.observacion,
      },
      todo,
    );
  } catch (e) {
    salidaErp = { error: (e as { getResponse?: () => unknown }).getResponse?.() ?? String(e) };
  }
  console.log(`\n=== ${esc.nombre}\n  PHP: ${salidaPhp}\n  ERP: ${JSON.stringify(salidaErp)}`);
  creados.set(esc.nombre, {
    php: Number((JSON.parse(salidaPhp) as { id?: number }).id ?? 0),
    erp: (salidaErp as { idEgreso?: number }).idEgreso ?? 0,
  });

  const t = async (tabla: string) => [
    await nuevas(dbPhp, antesPhp, tabla),
    await nuevas(dbErpPool, antesErp, tabla),
  ];
  for (const tabla of [
    'integros_comprobantes_egresos',
    'integros_comprobantes_egresos_detail',
    'integros_comprobantes_egresos_metodos_pago',
    'integros_comprobantes_egresos_movimientos',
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
  const pagadoPorFactura = async (db: Pool, pagos: Filas) => {
    const idsPago = pagos.map((x) => Number(x.rowid));
    if (idsPago.length === 0) return [];
    const filas = await q(
      db,
      `SELECT fk_facturefourn AS f, ROUND(SUM(amount), 2) AS v FROM llx_paiementfourn_facturefourn
        WHERE fk_paiementfourn IN (?) GROUP BY fk_facturefourn ORDER BY fk_facturefourn`,
      [idsPago],
    );
    return filas.map((x) => [Number(x.f), Number(x.v).toFixed(2)]);
  };
  comparar(
    'pagos de Dolibarr (lo pagado por factura)',
    await pagadoPorFactura(dbPhp, pa),
    await pagadoPorFactura(dbErpPool, pb),
  );
  const pago = (filas: Filas) =>
    filas.map((x) => ({
      ref: /^SPAY\d{4}-\d{4,}$/.test(String(x.ref)) ? 'SPAYaamm-nnnn' : x.ref,
      datep: String(x.datep).slice(0, 10),
      num_paiement: x.num_paiement,
      fk_paiement: x.fk_paiement,
    }));
  const prontoPago = esc.facturas.some((f) => 'descuento' in f && Boolean(f.descuento));
  comparar('pagos de Dolibarr (encabezado)', pago(pa), pago(pb), prontoPago);
  const [ra, rb] = await t('integros_paiement_rel');
  const rel = (filas: Filas) =>
    filas
      .map((x) => [
        x.tipo_documento,
        x.tipo_paiement,
        Number(x.fk_factura),
        x.tipo_factura,
        Number(x.monto).toFixed(2),
        x.naturaleza,
      ])
      .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  comparar('integros_paiement_rel', rel(ra), rel(rb), prontoPago);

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
    fotoFinal(de(ab, 'egresos'), true),
  );
  for (const f of esc.facturas) {
    comparar(
      `auditoría de la factura ${f.id} (sin pagos de Dolibarr)`,
      fotoFinal(de(aa, 'facturas_proveedor', f.id), true),
      fotoFinal(de(ab, 'facturas_proveedor', f.id), true),
    );
  }

  const estado =
    'SELECT rowid, paye, fk_statut, close_code, fk_user_closing FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid';
  const ids = esc.facturas.map((f) => f.id);
  comparar('facturas (estado)', await q(dbPhp, estado, [ids]), await q(dbErpPool, estado, [ids]));
}

// ---------------------------------------------------------------- anular (etapa 4b)
const anularPhp = (id: number) => {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/egreso-proveedor-copia.php'],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({ usuario: 1, anular: id }),
      },
    },
  );
  return r.stdout.toString().trim().split('\n').pop() ?? r.stderr.toString();
};
const anularErp = async (id: number) => {
  try {
    return await servicio.anular(admin, id, todo);
  } catch (e) {
    return { error: (e as { getResponse?: () => unknown }).getResponse?.() ?? String(e) };
  }
};
/** Dinero de cada cuenta en toda la tabla: anular deja el banco como estaba antes del pago. */
const bancoTotal = async (db: Pool) =>
  q(
    db,
    'SELECT fk_account, CAST(SUM(amount) AS DECIMAL(24,2)) AS total FROM llx_bank GROUP BY fk_account ORDER BY fk_account',
  );
const ANULACIONES: Array<{ nombre: string; php: number; erp: number; estricta?: boolean }> = [
  { nombre: 'anular el pago total', ...creados.get('una factura, pago total')! },
  { nombre: 'anular el resto del parcial', ...creados.get('resto del parcial')! },
  { nombre: 'anular un egreso de dos facturas', ...creados.get('dos facturas en un egreso')! },
  {
    nombre: 'anular un pronto pago',
    ...creados.get('pronto pago (IVA en dos cuentas y retefuente)')!,
  },
  // Hecho por integros (con pago de Dolibarr), igual en las dos copias.
  { nombre: 'anular el egreso 148 de integros', php: 148, erp: 148, estricta: true },
  {
    nombre: 'anular con noviembre cerrado (reversa)',
    ...creados.get('pago con fecha de noviembre')!,
  },
];
for (const an of ANULACIONES) {
  if (an.nombre.includes('noviembre')) {
    for (const db of [dbPhp, dbErpPool]) {
      await q(
        db,
        `INSERT INTO llx_integros_periodo_bloqueo (entity, modo, fecha_desde, fecha_hasta, alcance,
           estado, motivo, fk_user_bloqueo, date_bloqueo)
         VALUES (1, 'mes', '2026-11-01', '2026-11-30', 'todo', 1, 'Prueba', 1, NOW())`,
      );
      await q(
        db,
        `INSERT INTO llx_integros_periodo_bloqueo_rango (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
         VALUES (1, LAST_INSERT_ID(), '2026-11-01', '2026-11-30', NULL)`,
      );
    }
  }
  const antesPhp = await marcas(dbPhp);
  const antesErp = await marcas(dbErpPool);
  const facturas = (
    await q(
      dbPhp,
      'SELECT DISTINCT fk_facture AS id FROM llx_integros_comprobantes_egresos_detail WHERE fk_egreso = ?',
      [an.php],
    )
  ).map((f) => Number(f.id));
  const pagosDe = async (db: Pool, id: number) =>
    (
      await q(
        db,
        'SELECT fk_paiement FROM llx_integros_paiement_rel WHERE fk_documento = ? AND tipo_documento = 1',
        [id],
      )
    ).map((f) => Number(f.fk_paiement));
  const pagosPhp = await pagosDe(dbPhp, an.php);
  const pagosErp = await pagosDe(dbErpPool, an.erp);
  const salidaPhp = anularPhp(an.php);
  const salidaErp = await anularErp(an.erp);
  console.log(
    `\n=== ${an.nombre} (PHP ${an.php}, ERP ${an.erp})\n  PHP: ${salidaPhp}\n  ERP: ${JSON.stringify(salidaErp)}`,
  );
  const msgPhp = (JSON.parse(salidaPhp) as { r?: { msg?: string } }).r?.msg;
  comparar('mensaje', msgPhp, (salidaErp as { mensaje?: string }).mensaje);

  const cabecera =
    'SELECT ref, estado, fk_user_modif, amount FROM llx_integros_comprobantes_egresos WHERE rowid = ?';
  comparar(
    'egreso (estado)',
    await q(dbPhp, cabecera, [an.php]),
    await q(dbErpPool, cabecera, [an.erp]),
  );
  const asiento = `SELECT doc_date, doc_ref, numero_compte, subledger_account, label_operation, debit, credit,
      sens, montant, fk_centro_costos, fecha_documento, code_journal
    FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'certificado_egreso' AND piece_num = ? ORDER BY rowid`;
  comparar(
    'asiento que queda',
    await q(dbPhp, asiento, [an.php]),
    await q(dbErpPool, asiento, [an.erp]),
  );
  comparar(
    'banco (total por cuenta, toda la tabla)',
    await bancoTotal(dbPhp),
    await bancoTotal(dbErpPool),
  );
  const [ba, bb] = [
    await nuevas(dbPhp, antesPhp, 'bank'),
    await nuevas(dbErpPool, antesErp, 'bank'),
  ];
  comparar(
    'banco (líneas contrarias)',
    sinReloj(ba, ['rowid']),
    sinReloj(bb, ['rowid']),
    !an.estricta && ba.length !== bb.length,
  );
  const [ua, ub] = [
    await nuevas(dbPhp, antesPhp, 'bank_url'),
    await nuevas(dbErpPool, antesErp, 'bank_url'),
  ];
  // Corrige integros: el enlace de la línea contraria apunta al egreso, no a la nómina.
  comparar(
    'bank_url (enlace de la contraria)',
    sinReloj(ua, ['rowid', 'fk_bank']),
    sinReloj(ub, ['rowid', 'fk_bank']),
    ua.length > 0,
  );
  const quedan =
    'SELECT COUNT(*) n FROM llx_integros_paiement_rel WHERE fk_documento = ? AND tipo_documento = 1';
  comparar(
    'integros_paiement_rel que queda',
    await q(dbPhp, quedan, [an.php]),
    await q(dbErpPool, quedan, [an.erp]),
  );
  const quedanPagos = async (db: Pool, ids: number[]) =>
    ids.length === 0
      ? 0
      : Number(
          (await q(db, 'SELECT COUNT(*) n FROM llx_paiementfourn WHERE rowid IN (?)', [ids]))[0]?.n,
        );
  comparar(
    'pagos de Dolibarr del egreso que quedan',
    await quedanPagos(dbPhp, pagosPhp),
    await quedanPagos(dbErpPool, pagosErp),
  );

  const [aa, ab] = [
    await nuevas(dbPhp, antesPhp, 'integros_auditoria_cambios'),
    await nuevas(dbErpPool, antesErp, 'integros_auditoria_cambios'),
  ];
  const cambiosEgreso = (filas: Filas, sinPagos: boolean) =>
    filas
      .filter((f) => f.modulo === 'egresos')
      .flatMap((f) => JSON.parse(String(f.cambios)) as Array<{ campo: string }>)
      .filter((c) => !sinPagos || !/^pago_/.test(c.campo));
  comparar(
    'auditoría del egreso',
    cambiosEgreso(aa, !an.estricta),
    cambiosEgreso(ab, !an.estricta),
  );
  const deFactura = (filas: Filas) => filas.filter((f) => f.modulo === 'facturas_proveedor').length;
  // Corrige integros: la factura que vuelve a pendiente deja su auditoría (integros no).
  comparar('auditoría de las facturas (filas)', deFactura(aa), deFactura(ab), deFactura(ab) > 0);
  const [ea, eb] = [
    await nuevas(dbPhp, antesPhp, 'actioncomm'),
    await nuevas(dbErpPool, antesErp, 'actioncomm'),
  ];
  comparar(
    'eventos',
    ea.map((f) => f.label),
    eb.map((f) => f.label),
    eb.length > 0 && ea.length === 0,
  );
  const estado = `SELECT rowid, paye, fk_statut, close_code FROM llx_facture_fourn
    WHERE rowid IN (?) ORDER BY rowid`;
  comparar(
    'facturas (estado)',
    await q(dbPhp, estado, [facturas]),
    await q(dbErpPool, estado, [facturas]),
  );
  // Corrige integros: la factura que vuelve a pendiente no conserva quién la cerró como pagada.
  const cierre =
    'SELECT rowid, fk_user_closing, date_closing IS NULL AS sin_fecha FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid';
  const [ca, cb] = [await q(dbPhp, cierre, [facturas]), await q(dbErpPool, cierre, [facturas])];
  comparar(
    'facturas (cierre)',
    ca,
    cb,
    cb.every((f) => f.fk_user_closing === null),
  );
  const log = `SELECT accion, doc_type, fk_doc, doc_ref FROM llx_integros_periodo_bloqueo_log
    WHERE accion = 'anulado_por_reversa' ORDER BY rowid`;
  comparar('bitácora de periodos (reversa)', await q(dbPhp, log), await q(dbErpPool, log));
}
const otraVez = await anularErp(creados.get('una factura, pago total')!.erp);
comparar(
  'anular otra vez',
  'Este documento ya está anulado.',
  (otraVez as { error?: { error?: string } }).error?.error,
);

// Noviembre vuelve a abrirse para las correcciones.
for (const db of [dbPhp, dbErpPool]) {
  await q(db, "DELETE FROM llx_integros_periodo_bloqueo_rango WHERE fecha_desde = '2026-11-01'");
  await q(
    db,
    "UPDATE llx_integros_periodo_bloqueo SET estado = 0 WHERE fecha_desde = '2026-11-01'",
  );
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
