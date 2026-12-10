/**
 * Comparador del comprobante de egreso LIBRE (tipo 3, compras etapa 4c): integros
 * (php/egreso-libre-copia.php: guardarPago tipo 3 y luego validarPago; anularPago_interno como el
 * botón Anular) contra erp-node (EgresosLibresService), cada uno en su COPIA de mercaboy, con los
 * mismos escenarios en el mismo orden. erp-node corre con el usuario MySQL limitado.
 *
 * Compara el encabezado, las líneas, los medios, el asiento fila por fila, el dinero por cuenta
 * bancaria, el estado de las facturas cruzadas y la foto final de la auditoría. Diferencias
 * ESPERADAS (docs/egresos-proveedor.md, egreso libre):
 *  - integros deja una línea de banco por medio y "cuadra" con UPDATE o líneas sueltas; erp-node
 *    una por cuenta bancaria: se comparan los totales por cuenta;
 *  - el enlace de la línea de banco: integros a la lista de nómina, erp-node al egreso (y al
 *    tercero);
 *  - el cruce con una factura: integros crea su pago de Dolibarr;
 *  - el descuadre de $1: integros lo absorbe, erp-node 409. Los casos de error van al final porque
 *    integros deja el egreso en borrador (consume un rowid).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-egresos-libres.mts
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
const { MotorEgresosService } =
  await import('../../libs/domain/src/compras/motor-egresos.service.js');
const { EgresosLibresRepositorio } =
  await import('../../libs/domain/src/compras/egresos-libres.repositorio.js');
const { EgresosLibresService } =
  await import('../../libs/domain/src/compras/egresos-libres.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { formatearFechaHora, Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_egresos_libres_php';
const COPIA_ERP = 'mercaboy_prueba_egresos_libres_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-egresos-libres-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-egresos-libres-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `egresos-libres-cmp-${process.pid}.sql`);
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

const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-05_facturas-proveedor-validar.sql',
  'sql/2026-12-05_egresos-proveedor.sql',
  'sql/2026-12-05_egresos-proveedor-anular.sql',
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
const libres = new EgresosLibresService(
  new EgresosLibresRepositorio(dbErp),
  new EgresosProveedorRepositorio(dbErp),
  servicio,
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
const HOY_ = HOY;
interface Linea {
  cuenta: string;
  detalle: string;
  descripcion: string;
  debito?: string;
  credito?: string;
  base?: string;
  idCuentaBancaria?: number;
  idFactura?: number;
}
interface Escenario {
  nombre: string;
  tipo: 'proveedor' | 'cliente' | 'empleado';
  tercero: number;
  medios: Array<{ idCuenta: number; valor: string }>;
  lineas: Linea[];
  observacion: string;
  /** Error en los dos (mismo mensaje) o solo en erp-node (diferencia esperada). */
  falla?: 'ambos' | 'erp';
}
const totalF43 = String(
  (await q(dbPhp, 'SELECT ROUND(total_ttc, 2) t FROM llx_facture_fourn WHERE rowid = 43'))[0]?.t,
);
const refF43 = String(
  (await q(dbPhp, 'SELECT ref FROM llx_facture_fourn WHERE rowid = 43'))[0]?.ref,
);
const escenarios: Escenario[] = [
  {
    nombre: 'proveedor, un medio, gasto',
    tipo: 'proveedor',
    tercero: 139,
    medios: [{ idCuenta: 1, valor: '120000.00' }],
    lineas: [
      {
        cuenta: '51953001',
        detalle: 'Papelería',
        descripcion: 'Resmas y carpetas',
        debito: '120000.00',
      },
    ],
    observacion: 'Papelería de diciembre',
  },
  {
    nombre: 'dos medios, gasto con base y retenciones',
    tipo: 'proveedor',
    tercero: 139,
    medios: [
      { idCuenta: 1, valor: '500000.00' },
      { idCuenta: 5, valor: '460000.00' },
    ],
    lineas: [
      {
        cuenta: '51353501',
        detalle: 'Teléfono',
        descripcion: 'Servicio diciembre',
        debito: '1000000.00',
        base: '1000000.00',
      },
      {
        cuenta: '23652502',
        detalle: 'Retefuente servicios',
        descripcion: 'Retención 4%',
        credito: '40000.00',
        base: '1000000.00',
      },
    ],
    observacion: 'Teléfono',
  },
  {
    nombre: 'empleado como nómina (Efectivo, 25050101)',
    tipo: 'empleado',
    tercero: 107,
    medios: [{ idCuenta: 3, valor: '4193571.00' }],
    lineas: [
      {
        cuenta: '25050101',
        detalle: 'Salarios por Pagar',
        descripcion: 'Pago de salario',
        debito: '4193571.00',
      },
    ],
    observacion: 'Pago de salario',
  },
  {
    nombre: 'cliente (subcuenta en el banco)',
    tipo: 'cliente',
    tercero: 2,
    medios: [{ idCuenta: 1, valor: '50000.00' }],
    lineas: [
      {
        cuenta: '51953001',
        detalle: 'Devolución',
        descripcion: 'Devolución en efectivo',
        debito: '50000.00',
      },
    ],
    observacion: 'Devolución a cliente',
  },
  {
    nombre: 'traslado a Nequi (entrada por la línea)',
    tipo: 'proveedor',
    tercero: 139,
    medios: [{ idCuenta: 5, valor: '300000.00' }],
    lineas: [
      {
        cuenta: '11201014',
        detalle: 'Traslado',
        descripcion: 'Tarjeta débito a Nequi',
        debito: '300000.00',
      },
    ],
    observacion: 'Traslado',
  },
  {
    nombre: 'línea en cuenta compartida con su banco (CREDIBANCO)',
    tipo: 'proveedor',
    tercero: 139,
    medios: [{ idCuenta: 1, valor: '200000.00' }],
    lineas: [
      {
        cuenta: '11050501',
        detalle: 'Consignación',
        descripcion: 'A CREDIBANCO',
        debito: '200000.00',
        idCuentaBancaria: 12,
      },
    ],
    observacion: 'Consignación',
  },
  {
    nombre: 'detalle con cantidad "(3)"',
    tipo: 'proveedor',
    tercero: 139,
    medios: [{ idCuenta: 1, valor: '30000.00' }],
    lineas: [
      { cuenta: '51953001', detalle: 'Resmas (3)', descripcion: 'Tres resmas', debito: '30000.00' },
    ],
    observacion: '',
  },
  {
    nombre: 'cruce con una factura de proveedor',
    tipo: 'proveedor',
    tercero: 137,
    medios: [{ idCuenta: 5, valor: totalF43 }],
    lineas: [
      {
        cuenta: '22050101',
        detalle: refF43,
        descripcion: 'Pago por egreso libre',
        debito: totalF43,
        idFactura: 43,
      },
    ],
    observacion: 'Cruce con factura',
  },
];
const errores: Escenario[] = [
  {
    nombre: 'línea en cuenta compartida sin elegir banco',
    tipo: 'proveedor',
    tercero: 139,
    medios: [{ idCuenta: 1, valor: '1000.00' }],
    lineas: [{ cuenta: '11050501', detalle: 'Caja', descripcion: 'A caja', debito: '1000.00' }],
    observacion: 'Sin banco',
    falla: 'ambos',
  },
  {
    nombre: 'descuadre de $1',
    tipo: 'proveedor',
    tercero: 139,
    medios: [{ idCuenta: 1, valor: '999.00' }],
    lineas: [{ cuenta: '51953001', detalle: 'Papelería', descripcion: 'x', debito: '1000.00' }],
    observacion: 'Descuadre',
    falla: 'erp',
  },
];
const TIPO_SOC = { cliente: 1, proveedor: 2, empleado: 3 } as const;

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
const TABLAS = [
  'integros_comprobantes_egresos',
  'integros_comprobantes_egresos_movimientos',
  'integros_comprobantes_egresos_metodos_pago',
  'integros_accounting_bookkeeping',
  'bank',
  'bank_url',
  'actioncomm',
  'integros_auditoria_cambios',
  'paiementfourn',
];
const llave = (t: string) => (t === 'actioncomm' ? 'id' : 'rowid');
const marcas = async (db: Pool) => {
  const m = new Map<string, number>();
  for (const t of TABLAS)
    m.set(t, Number((await q(db, `SELECT MAX(${llave(t)}) m FROM llx_${t}`))[0]?.m ?? 0));
  return m;
};
const nuevas = (db: Pool, desde: Map<string, number>, t: string) =>
  q(db, `SELECT * FROM llx_${t} WHERE ${llave(t)} > ? ORDER BY 1`, [desde.get(t) ?? 0]);
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada = false) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) return console.log(`  igual     ${nombre}`);
  if (esperada) esperadas++;
  else diferencias++;
  console.log(`  ${esperada ? 'ESPERADA ' : 'DIFERENCIA'} ${nombre}\n    PHP ${ja}\n    ERP ${jb}`);
};
const fotoFinal = (filas: Filas) => {
  const foto = new Map<string, string>();
  for (const f of filas)
    for (const c of JSON.parse(String(f.cambios)) as Array<{ campo: string; despues: string }>) {
      if (/^pago_/.test(c.campo)) continue;
      if (c.despues === '') foto.delete(c.campo);
      else foto.set(c.campo, c.despues);
    }
  return [...foto.entries()].sort(([a], [b]) => a.localeCompare(b));
};
const porCuenta = (filas: Filas) => {
  const m = new Map<string, number>();
  for (const f of filas)
    m.set(String(f.fk_account), (m.get(String(f.fk_account)) ?? 0) + Number(f.amount));
  return [...m.entries()].sort().map(([c, v]) => [c, v.toFixed(2)]);
};
const php = (entrada: Record<string, unknown>) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/egreso-libre-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
    },
  });
  const linea = r.stdout.toString().trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(linea) as { ok: boolean; id?: number; r?: { msg?: string; error?: string } };
  } catch {
    return { ok: false, r: { msg: `${linea} ${r.stderr.toString().slice(0, 500)}` } };
  }
};
const erp = async <T,>(f: () => Promise<T>) => {
  try {
    return await f();
  } catch (e) {
    return {
      error:
        ((e as { getResponse?: () => { error?: string } }).getResponse?.() ?? {}).error ??
        String(e),
    };
  }
};
const quitarHtml = (s?: string) =>
  (s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const creados = new Map<string, { php: number; erp: number }>();
for (const esc of [...escenarios, ...errores]) {
  const antesPhp = await marcas(dbPhp);
  const antesErp = await marcas(dbErpPool);
  const valor = esc.medios.reduce((s, m) => s + Number(m.valor), 0).toFixed(2);
  const rp = php({
    socid: esc.tercero,
    tipo_fk_soc: TIPO_SOC[esc.tipo],
    valor,
    metodos: esc.medios.map((m) => ({ metodoId: m.idCuenta, valor: m.valor })),
    lineas: esc.lineas.map((l) => ({
      cuentaContable: l.cuenta,
      detalle: l.detalle,
      descripcion: l.descripcion,
      debito: l.debito ?? '0',
      credito: l.credito ?? '0',
      baseGravable: l.base ?? '',
      fk_doc: l.idFactura ?? '',
      tipo_detalle: l.idFactura ? 'supplier_invoice' : '',
      fk_bank_account: l.idCuentaBancaria ?? '',
    })),
    fecha: HOY_,
    observacion: esc.observacion,
  });
  const re = await erp(() =>
    libres.registrar(
      admin,
      {
        tipoTercero: esc.tipo,
        idTercero: esc.tercero,
        fecha: HOY_,
        observacion: esc.observacion,
        medios: esc.medios,
        lineas: esc.lineas,
      },
      todo,
    ),
  );
  console.log(
    `\n=== ${esc.nombre}\n  PHP: ${JSON.stringify(rp).slice(0, 400)}\n  ERP: ${JSON.stringify(re)}`,
  );
  if (esc.falla) {
    const msgErp = (re as { error?: string }).error;
    if (esc.falla === 'ambos') {
      comparar('error', quitarHtml(rp.r?.msg || rp.r?.error), msgErp);
    } else {
      comparar('integros pasa, erp-node 409', rp.ok, msgErp ? false : true, true);
    }
    continue;
  }
  creados.set(esc.nombre, { php: rp.id ?? 0, erp: (re as { idEgreso?: number }).idEgreso ?? 0 });
  const t = async (tabla: string) => [
    await nuevas(dbPhp, antesPhp, tabla),
    await nuevas(dbErpPool, antesErp, tabla),
  ];
  for (const tabla of [
    'integros_comprobantes_egresos',
    'integros_comprobantes_egresos_movimientos',
    'integros_comprobantes_egresos_metodos_pago',
  ]) {
    const [a, b] = await t(tabla);
    comparar(tabla, sinReloj(a, ['rowid']), sinReloj(b, ['rowid']));
  }
  const [la, lb] = await t('integros_accounting_bookkeeping');
  // integros lee los bancos sin ORDER BY: el orden de sus filas no está definido.
  const ordenadas = (f: Filas) =>
    sinReloj(f, ['rowid'])
      .map((x) => JSON.stringify(x))
      .sort();
  comparar('asiento (filas, sin orden)', ordenadas(la), ordenadas(lb));
  const [ba, bb] = await t('bank');
  comparar('banco (total por cuenta)', porCuenta(ba), porCuenta(bb));
  const lineasBanco = (f: Filas) => sinReloj(f, ['rowid', 'label', 'fk_type']);
  comparar('banco (líneas)', lineasBanco(ba), lineasBanco(bb), true);
  const [ua, ub] = await t('bank_url');
  comparar(
    'bank_url',
    sinReloj(ua, ['rowid', 'fk_bank']),
    sinReloj(ub, ['rowid', 'fk_bank']),
    true,
  );
  const [pa, pb] = await t('paiementfourn');
  comparar('pagos de Dolibarr', pa.length, pb.length, pa.length > 0 && pb.length === 0);
  const [aa, ab] = await t('integros_auditoria_cambios');
  const egr = (f: Filas) => fotoFinal(f.filter((x) => x.modulo === 'egresos'));
  comparar('auditoría del egreso (foto final)', egr(aa), egr(ab));
  const ids = esc.lineas.flatMap((l) => (l.idFactura ? [l.idFactura] : []));
  if (ids.length > 0) {
    const estado =
      'SELECT rowid, paye, fk_statut, close_code FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid';
    comparar('facturas (estado)', await q(dbPhp, estado, [ids]), await q(dbErpPool, estado, [ids]));
  }
}

// ---------------------------------------------------------------- anular
const bancoTotal = async (db: Pool) =>
  q(
    db,
    'SELECT fk_account, CAST(SUM(amount) AS DECIMAL(24,2)) AS total FROM llx_bank GROUP BY fk_account ORDER BY fk_account',
  );
const ANULAR = [
  { nombre: 'anular el gasto', ...creados.get('proveedor, un medio, gasto')! },
  { nombre: 'anular el traslado', ...creados.get('traslado a Nequi (entrada por la línea)')! },
  { nombre: 'anular el cruce con factura', ...creados.get('cruce con una factura de proveedor')! },
  // Hecho por la nómina: los dos lo rechazan con el mismo mensaje.
  { nombre: 'anular un egreso de nómina (bloqueado)', php: 50, erp: 50 },
];
for (const an of ANULAR) {
  const bancoAntes = [await bancoTotal(dbPhp), await bancoTotal(dbErpPool)];
  const rp = php({ anular: an.php });
  const re = await erp(() => libres.anular(admin, an.erp, todo));
  console.log(
    `\n=== ${an.nombre} (PHP ${an.php}, ERP ${an.erp})\n  PHP: ${JSON.stringify(rp)}\n  ERP: ${JSON.stringify(re)}`,
  );
  comparar(
    'mensaje',
    quitarHtml(rp.r?.msg),
    (re as { mensaje?: string }).mensaje ?? (re as { error?: string }).error,
  );
  const cab = 'SELECT ref, estado, amount FROM llx_integros_comprobantes_egresos WHERE rowid = ?';
  comparar('egreso (estado)', await q(dbPhp, cab, [an.php]), await q(dbErpPool, cab, [an.erp]));
  const asiento =
    "SELECT COUNT(*) n FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'certificado_egreso' AND piece_num = ?";
  comparar(
    'asiento que queda',
    await q(dbPhp, asiento, [an.php]),
    await q(dbErpPool, asiento, [an.erp]),
  );
  // Lo que mueve la anulación en cada cuenta (el descuadre que integros sí registró no cuenta).
  const cambio = (antes: Filas, despues: Filas) =>
    despues
      .map((d) => [
        d.fk_account,
        (
          Number(d.total) - Number(antes.find((a) => a.fk_account === d.fk_account)?.total ?? 0)
        ).toFixed(2),
      ])
      .filter(([, v]) => v !== '0.00');
  comparar(
    'banco (lo que mueve la anulación por cuenta)',
    cambio(bancoAntes[0] ?? [], await bancoTotal(dbPhp)),
    cambio(bancoAntes[1] ?? [], await bancoTotal(dbErpPool)),
  );
  const estado = 'SELECT rowid, paye, fk_statut FROM llx_facture_fourn WHERE rowid = 43';
  comparar('factura 43', await q(dbPhp, estado), await q(dbErpPool, estado));
}

await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(
  `\n${diferencias === 0 ? 'CERO diferencias' : `${diferencias} diferencias`} (${esperadas} esperadas)`,
);
process.exit(diferencias === 0 ? 0 : 1);
