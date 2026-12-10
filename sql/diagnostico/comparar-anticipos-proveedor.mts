/**
 * Comparador de los anticipos a proveedores (compras etapa 4c): crear el anticipo (egreso tipo 2:
 * php/egreso-libre-copia.php con "tipo": 2) y aplicarlo al pagar facturas
 * (php/egreso-proveedor-copia.php con "anticipos") en integros, contra EgresosLibresService y
 * EgresosProveedorService en erp-node, cada uno en su COPIA de mercaboy (con la cuenta 13300501 del
 * script sql/2026-12-05_anticipos-proveedor.sql). erp-node corre con el usuario MySQL limitado.
 *
 * Diferencias ESPERADAS (docs/egresos-proveedor.md, anticipos):
 *  - integros crea pagos de Dolibarr al aplicar (paiementfourn sin banco, CRUCE-ANTICIPO);
 *  - el enlace de la línea de banco y del tercero;
 *  - el saldo: integros lo cuenta con integros_paiement_rel (con dos anticipos en un egreso los
 *    consume dos veces); erp-node con la relación de cada anticipo (se revisa contra la cuenta);
 *  - sobre-aplicar y anular un anticipo aplicado: integros los deja, erp-node 409 (van al final,
 *    porque integros escribe y desalinea los consecutivos).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-anticipos-proveedor.mts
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
const { SALDO_ANTICIPO_PROVEEDOR } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { formatearFechaHora, Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_anticipos_php';
const COPIA_ERP = 'mercaboy_prueba_anticipos_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-anticipos-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-anticipos-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `anticipos-cmp-${process.pid}.sql`);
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

// Cuenta de anticipos (13300501) y su constante en las dos copias: el script que se corre en mercaboy.
const { readFileSync } = await import('node:fs');
const scriptAnticipos = readFileSync('sql/2026-12-05_anticipos-proveedor.sql', 'utf8')
  .replace(/--.*$/gm, '')
  .split(';')
  .map((x) => x.trim())
  .filter((x) => /^INSERT/i.test(x));
for (const db of [dbPhp, dbErpPool]) for (const x of scriptAnticipos) await q(db, x);

const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-05_facturas-proveedor-validar.sql',
  'sql/2026-12-05_egresos-proveedor.sql',
  'sql/2026-12-05_egresos-proveedor-anular.sql',
  'sql/2026-12-05_anticipos-proveedor.sql',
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
  'integros_comprobantes_egresos_anticipos',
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

const phpPago = (entrada: Record<string, unknown>) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/egreso-proveedor-copia.php'], {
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
/** Saldo de un anticipo según erp-node (SALDO_ANTICIPO_PROVEEDOR) en la copia de erp-node. */
const saldoErp = async (id: number) =>
  Number(
    (
      await q(
        dbErpPool,
        `SELECT ${SALDO_ANTICIPO_PROVEEDOR.replaceAll('a.', 'a.')} AS s FROM llx_integros_comprobantes_egresos a WHERE a.rowid = ?`,
        [id],
      )
    )[0]?.s,
  ).toFixed(2);

// ---------------------------------------------------------------- escenarios
const HOY_ = HOY;
const total = async (id: number) =>
  String(
    (await q(dbPhp, 'SELECT ROUND(total_ttc, 2) t FROM llx_facture_fourn WHERE rowid = ?', [id]))[0]
      ?.t,
  );
const T45 = await total(45);

interface Paso {
  nombre: string;
  /** Crear anticipo (medios) o pagar facturas (facturas + medios + anticipos por nombre de paso). */
  anticipo?: {
    proveedor: number;
    medios: Array<{ idCuenta: number; valor: string }>;
    observacion: string;
  };
  pago?: {
    proveedor: number;
    facturas: Array<{ id: number; valor: string }>;
    medios: Array<{ idCuenta: number; valor: string }>;
    anticipos: Array<{ de: string; valor: string }>;
  };
  /** Saldo que debe quedar en cada anticipo (por nombre del paso que lo creó), según la cuenta. */
  saldos?: Record<string, string>;
}
const pasos: Paso[] = [
  {
    nombre: 'anticipo con un medio',
    anticipo: {
      proveedor: 139,
      medios: [{ idCuenta: 1, valor: '500000.00' }],
      observacion: 'Anticipo pedido',
    },
    saldos: { 'anticipo con un medio': '500000.00' },
  },
  {
    nombre: 'anticipo con dos medios',
    anticipo: {
      proveedor: 139,
      medios: [
        { idCuenta: 1, valor: '300000.00' },
        { idCuenta: 5, valor: '200000.00' },
      ],
      observacion: '',
    },
  },
  {
    nombre: 'anticipo a otro proveedor (Efectivo)',
    anticipo: {
      proveedor: 137,
      medios: [{ idCuenta: 3, valor: '1000000.00' }],
      observacion: 'Anticipo Nueva EPS',
    },
  },
  {
    nombre: 'pago con anticipo y banco (salda la factura)',
    pago: {
      proveedor: 139,
      facturas: [{ id: 45, valor: T45 }],
      medios: [{ idCuenta: 5, valor: (Number(T45) - 400000).toFixed(2) }],
      anticipos: [{ de: 'anticipo con un medio', valor: '400000.00' }],
    },
    saldos: { 'anticipo con un medio': '100000.00', 'anticipo con dos medios': '500000.00' },
  },
  {
    nombre: 'pago solo con anticipos (dos anticipos, abono parcial)',
    pago: {
      proveedor: 139,
      facturas: [{ id: 59, valor: '600000.00' }],
      medios: [],
      anticipos: [
        { de: 'anticipo con un medio', valor: '100000.00' },
        { de: 'anticipo con dos medios', valor: '500000.00' },
      ],
    },
    saldos: { 'anticipo con un medio': '0.00', 'anticipo con dos medios': '0.00' },
  },
];

const creados = new Map<string, { php: number; erp: number }>();
for (const p of pasos) {
  const antesPhp = await marcas(dbPhp);
  const antesErp = await marcas(dbErpPool);
  let rp: ReturnType<typeof php>;
  let re: unknown;
  if (p.anticipo) {
    const a = p.anticipo;
    rp = php({
      tipo: 2,
      socid: a.proveedor,
      tipo_fk_soc: 2,
      valor: a.medios.reduce((s, m) => s + Number(m.valor), 0).toFixed(2),
      metodos: a.medios.map((m) => ({ metodoId: m.idCuenta, valor: m.valor })),
      lineas: [],
      fecha: HOY_,
      observacion: a.observacion,
    });
    re = await erp(() =>
      libres.registrarAnticipo(
        admin,
        { idProveedor: a.proveedor, fecha: HOY_, observacion: a.observacion, medios: a.medios },
        todo,
      ),
    );
  } else {
    const g = p.pago!;
    rp = phpPago({
      socid: g.proveedor,
      facturas: Object.fromEntries(g.facturas.map((f) => [f.id, f.valor])),
      metodos: g.medios.map((m) => ({ metodoId: m.idCuenta, valor: m.valor })),
      anticipos: Object.fromEntries(g.anticipos.map((x) => [creados.get(x.de)!.php, x.valor])),
      fecha: HOY_,
      observacion: p.nombre,
    });
    re = await erp(() =>
      servicio.registrar(
        admin,
        {
          idProveedor: g.proveedor,
          facturas: g.facturas,
          medios: g.medios,
          anticipos: g.anticipos.map((x) => ({ id: creados.get(x.de)!.erp, valor: x.valor })),
          fecha: HOY_,
          observacion: p.nombre,
        },
        todo,
      ),
    );
  }
  console.log(
    `\n=== ${p.nombre}\n  PHP: ${JSON.stringify(rp).slice(0, 400)}\n  ERP: ${JSON.stringify(re)}`,
  );
  creados.set(p.nombre, { php: rp.id ?? 0, erp: (re as { idEgreso?: number }).idEgreso ?? 0 });
  const t = async (tabla: string) => [
    await nuevas(dbPhp, antesPhp, tabla),
    await nuevas(dbErpPool, antesErp, tabla),
  ];
  for (const tabla of [
    'integros_comprobantes_egresos',
    'integros_comprobantes_egresos_metodos_pago',
  ]) {
    const [x, y] = await t(tabla);
    comparar(tabla, sinReloj(x, ['rowid']), sinReloj(y, ['rowid']));
  }
  const [ca, cb] = await t('integros_comprobantes_egresos_anticipos');
  comparar(
    'anticipos aplicados',
    sinReloj(ca, ['rowid', 'date_creation']),
    sinReloj(cb, ['rowid', 'date_creation']),
  );
  const [la, lb] = await t('integros_accounting_bookkeeping');
  const ordenadas = (f: Filas) =>
    sinReloj(f, ['rowid'])
      .map((x) => JSON.stringify(x))
      .sort();
  comparar('asiento (filas, sin orden)', ordenadas(la), ordenadas(lb));
  const [ba, bb] = await t('bank');
  comparar('banco (total por cuenta)', porCuenta(ba), porCuenta(bb));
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
  if (p.pago) {
    const ids = p.pago.facturas.map((f) => f.id);
    const estado =
      'SELECT rowid, paye, fk_statut, close_code FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid';
    comparar('facturas (estado)', await q(dbPhp, estado, [ids]), await q(dbErpPool, estado, [ids]));
  }
  // Saldo de erp-node = lo que queda en la cuenta de anticipos de cada uno (corrige integros).
  for (const [de, esperado] of Object.entries(p.saldos ?? {})) {
    comparar(`saldo de "${de}" (erp-node)`, esperado, await saldoErp(creados.get(de)!.erp));
  }
}

// ---------------------------------------------------------------- anular
const bancoTotal = async (db: Pool) =>
  q(
    db,
    'SELECT fk_account, CAST(SUM(amount) AS DECIMAL(24,2)) AS total FROM llx_bank GROUP BY fk_account ORDER BY fk_account',
  );
const anular = async (
  nombre: string,
  id: { php: number; erp: number },
  desde: 'libre' | 'pago',
) => {
  const bancoAntes = [await bancoTotal(dbPhp), await bancoTotal(dbErpPool)];
  const rp = desde === 'libre' ? php({ anular: id.php }) : phpPago({ anular: id.php });
  const re = await erp(() =>
    desde === 'libre' ? libres.anular(admin, id.erp, todo) : servicio.anular(admin, id.erp, todo),
  );
  console.log(
    `\n=== ${nombre} (PHP ${id.php}, ERP ${id.erp})\n  PHP: ${JSON.stringify(rp)}\n  ERP: ${JSON.stringify(re)}`,
  );
  return { rp, re, bancoAntes };
};
const cambio = (antes: Filas, despues: Filas) =>
  despues
    .map((d) => [
      d.fk_account,
      (
        Number(d.total) - Number(antes.find((a) => a.fk_account === d.fk_account)?.total ?? 0)
      ).toFixed(2),
    ])
    .filter(([, v]) => v !== '0.00');

{
  const id = creados.get('pago con anticipo y banco (salda la factura)')!;
  const { rp, re, bancoAntes } = await anular('anular el pago que aplicó un anticipo', id, 'pago');
  comparar(
    'mensaje',
    quitarHtml(rp.r?.msg),
    (re as { mensaje?: string }).mensaje ?? (re as { error?: string }).error,
  );
  comparar(
    'banco (lo que mueve la anulación)',
    cambio(bancoAntes[0] ?? [], await bancoTotal(dbPhp)),
    cambio(bancoAntes[1] ?? [], await bancoTotal(dbErpPool)),
  );
  const estado = 'SELECT rowid, paye, fk_statut FROM llx_facture_fourn WHERE rowid = 45';
  comparar('factura 45', await q(dbPhp, estado), await q(dbErpPool, estado));
  comparar(
    'saldo del anticipo vuelve (erp-node)',
    '400000.00',
    await saldoErp(creados.get('anticipo con un medio')!.erp),
  );
}
{
  const id = creados.get('anticipo a otro proveedor (Efectivo)')!;
  const { rp, re, bancoAntes } = await anular('anular un anticipo sin aplicar', id, 'libre');
  comparar(
    'mensaje',
    quitarHtml(rp.r?.msg),
    (re as { mensaje?: string }).mensaje ?? (re as { error?: string }).error,
  );
  const cab = 'SELECT ref, estado FROM llx_integros_comprobantes_egresos WHERE rowid = ?';
  comparar('anticipo (estado)', await q(dbPhp, cab, [id.php]), await q(dbErpPool, cab, [id.erp]));
  const asiento =
    "SELECT COUNT(*) n FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'certificado_egreso' AND piece_num = ?";
  comparar(
    'asiento que queda',
    await q(dbPhp, asiento, [id.php]),
    await q(dbErpPool, asiento, [id.erp]),
  );
  comparar(
    'banco (lo que mueve la anulación)',
    cambio(bancoAntes[0] ?? [], await bancoTotal(dbPhp)),
    cambio(bancoAntes[1] ?? [], await bancoTotal(dbErpPool)),
  );
}

// ---------------------------------------------------------------- correcciones (al final: integros escribe)
{
  const id = creados.get('anticipo con dos medios')!;
  const { rp, re } = await anular('anular un anticipo aplicado (erp-node lo bloquea)', id, 'libre');
  comparar('integros lo anula, erp-node 409', rp.ok, !(re as { error?: string }).error, true);
  comparar(
    'mensaje de erp-node',
    'aplicado',
    /está aplicado en el egreso/.test(String((re as { error?: string }).error))
      ? 'aplicado'
      : String((re as { error?: string }).error),
  );
}
{
  const a = await erp(() =>
    libres.registrarAnticipo(
      admin,
      { idProveedor: 137, fecha: HOY_, medios: [{ idCuenta: 1, valor: '1000.00' }] },
      todo,
    ),
  );
  const r = await erp(() =>
    servicio.registrar(
      admin,
      {
        idProveedor: 137,
        facturas: [{ id: 50, valor: '1000.01' }],
        medios: [],
        anticipos: [{ id: (a as { idEgreso: number }).idEgreso, valor: '1000.01' }],
        fecha: HOY_,
      },
      todo,
    ),
  );
  const msg = String((r as { error?: string }).error);
  console.log(`\n=== sobre-aplicar un anticipo (solo erp-node)\n  ERP: ${msg}`);
  comparar(
    'sobre-aplicar → 409',
    'saldo',
    /tiene un saldo de \$ 1\.000: no se puede aplicar \$ 1\.000,01/.test(msg) ? 'saldo' : msg,
  );
}

await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(
  `\n${diferencias === 0 ? 'CERO diferencias' : `${diferencias} diferencias`} (${esperadas} esperadas)`,
);
process.exit(diferencias === 0 ? 0 : 1);
