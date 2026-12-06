/**
 * Comparador de notas crédito de proveedor, etapa 2 (validar con el asiento credit_note_supplier):
 * integros (php/validar-factura-proveedor-copia.php, las llamadas de confirm_valid de
 * custom/integros/fourn/card.php) contra erp-node (FacturasProveedorValidacionService), cada uno en
 * su COPIA de mercaboy con las mismas notas en borrador, creadas con php/facturas-proveedor-copia.php
 * (op notacredito, como "Crear nota crédito" de integros):
 *   N1  de la factura validada con retefuente que más líneas tenga, con todas sus líneas.
 *   N2  sin factura de origen, con un producto de esa factura.
 *   N3  otra de la misma factura con todas sus líneas (integros la deja pasar; erp-node no).
 *   N4  sin origen y sin líneas.
 *   N5  sin origen con una línea libre (sin plantilla contable).
 * Tras cada validación compara las notas, sus líneas y extrafields, el asiento
 * (llx_integros_accounting_bookkeeping, doc_type credit_note_supplier; sin label_operation, como el
 * comparador de facturas), los precios de proveedor y productos, las propuestas de precio, el
 * ingreso a EWM y los eventos. Las correcciones se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-validar-nota-credito-proveedor.mts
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
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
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
const COPIA_PHP = 'mercaboy_prueba_valnc_php';
const COPIA_ERP = 'mercaboy_prueba_valnc_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-valnc-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-valnc-erp');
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
const volcado = join(tmpdir(), `valnc-${process.pid}.sql`);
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

// ------------------------------------------------- las notas en borrador, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const [origen, proveedor] = mysql(
  COPIA_PHP,
  `SELECT f.rowid, f.fk_soc FROM llx_facture_fourn f JOIN llx_facture_fourn_extrafields fe ON fe.fk_object = f.rowid
   WHERE f.type = 0 AND f.fk_statut = 1 AND COALESCE(fe.cuenta_cobro, 0) = 0 AND fe.retefuente > 0
   ORDER BY (SELECT COUNT(*) FROM llx_facture_fourn_det d WHERE d.fk_facture_fourn = f.rowid) DESC, f.rowid
   LIMIT 1`,
)
  .split('\t')
  .map(Number);
const [producto, ivaProducto] = mysql(
  COPIA_PHP,
  `SELECT fk_product, tva_tx FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${origen}
   AND fk_product IS NOT NULL ORDER BY rang LIMIT 1`,
).split('\t');
const nota = (refProveedor: string, conOrigen: boolean) => {
  const r = phpJson('facturas-proveedor-copia.php', {
    op: 'notacredito',
    proveedor,
    refProveedor,
    etiqueta: '',
    fecha: '2026-12-05',
    notaPublica: '',
    notaPrivada: '',
    condicionPago: '',
    modoPago: '',
    cuenta: 0,
    ...(conOrigen ? { origen, conLineas: true } : {}),
  });
  if (!r.ok) throw new Error(`Nota ${refProveedor}: ${r.error ?? ''}`);
  return r.id!;
};
const linea = (id: number, datos: Record<string, unknown>) => {
  const r = phpJson('facturas-proveedor-copia.php', { op: 'linea', id, ...datos });
  if (!r.ok) throw new Error(`Línea de ${id}: ${r.error ?? ''}`);
};
const n1 = nota('NC-V1', true);
const n2 = nota('NC-V2', false);
linea(n2, {
  producto: Number(producto),
  cantidad: '3',
  precio: '1000.37',
  iva: String(Number(ivaProducto)),
});
const n3 = nota('NC-V3', true);
const n4 = nota('NC-V4', false);
const n5 = nota('NC-V5', false);
linea(n5, { descripcion: 'Ajuste de precio', tipo: 1, cantidad: '1', precio: '5000', iva: '0' });

// La copia ERP parte de la misma base, con las mismas notas.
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
    if (k.startsWith('multicurrency_')) continue;
    else
      r[k] =
        RELOJ.includes(k) && v !== null
          ? 'fecha'
          : typeof v === 'string'
            ? v.replace(PROV, 'PROVn')
            : v;
  return r;
};
const notas = [n1, n2, n3, n4, n5];
const productos = mysql(
  COPIA_PHP,
  `SELECT DISTINCT fk_product FROM llx_facture_fourn_det WHERE fk_facture_fourn IN (${notas.join(',')}) AND fk_product IS NOT NULL`,
)
  .split('\n')
  .map(Number);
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
  const indice = (v: unknown) => notas.indexOf(Number(v));
  const sinId = (filas: Filas, ...quitar: string[]) =>
    filas.map((f) => {
      const r = { ...f };
      for (const k of quitar) delete r[k];
      return sinReloj(r);
    });
  return {
    notas: (
      await q(db, 'SELECT * FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid', [notas])
    ).map(({ rowid: r, ...resto }) => ({ nota: indice(r), ...sinReloj(resto) })),
    extras: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_extrafields WHERE fk_object IN (?) ORDER BY fk_object',
        [notas],
      )
    ).map(({ rowid: _r, fk_object: f, ...resto }) => ({ nota: indice(f), ...sinReloj(resto) })),
    lineas: sinId(
      await q(
        db,
        `SELECT d.*, e.* FROM llx_facture_fourn_det d
         LEFT JOIN llx_facture_fourn_det_extrafields e ON e.fk_object = d.rowid
         WHERE d.fk_facture_fourn IN (?) ORDER BY d.fk_facture_fourn, d.rang, d.rowid`,
        [notas],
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
        'SELECT * FROM llx_product_fournisseur_price_log WHERE rowid > ? ORDER BY rowid',
        [d.log],
      ),
      'rowid',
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
      await q(db, 'SELECT * FROM llx_integros_productos_precios WHERE rowid > ? ORDER BY rowid', [
        d.prop,
      ]),
      'rowid',
    ).map((f) => ({ ...f, fk_facture_fourn: indice(f.fk_facture_fourn) })),
    asientos: sinId(
      await q(
        db,
        `SELECT * FROM llx_integros_accounting_bookkeeping
         WHERE doc_type = 'credit_note_supplier' AND piece_num IN (?)
         ORDER BY piece_num, numero_compte, sens, fk_centro_costos, debit, credit`,
        [notas],
      ),
      'rowid',
      'label_operation',
    ).map((f) => ({ ...f, piece_num: indice(f.piece_num), fk_doc: indice(f.fk_doc) })),
    eventos: (
      await q(
        db,
        `SELECT code, label, note, fk_soc, fk_user_author, fk_user_action, elementtype, fk_element, percent
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [d.ev],
      )
    ).map(({ fk_element: f, ...resto }) => ({ nota: indice(f), ...sinReloj(resto) })),
  };
};

interface Op {
  nombre: string;
  nota: number;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: `N1: de la factura ${origen} con todas sus líneas`, nota: 0 },
  { nombre: 'N2: sin origen, con un producto', nota: 1 },
  { nombre: 'N4: sin líneas', nota: 3 },
  { nombre: 'N5: una línea libre sin plantilla contable', nota: 4 },
  {
    nombre: 'N3: otra de la misma factura con todas sus líneas',
    nota: 2,
    esperada:
      'integros la valida aunque la factura ya esté acreditada (y suma el asiento); erp-node 409',
  },
];
/** Filas nuevas en la bodega inicial de EWM (integros registra las notas; erp-node no). */
const ewm = async (db: Pool, desde: number) =>
  Number(
    (await q(db, 'SELECT COUNT(*) AS n FROM llx_ewm_bodega_inicial WHERE rowid > ?', [desde]))[0]!
      .n,
  );

console.log(
  `Factura de origen ${origen} · proveedor ${proveedor} · notas ${notas.join(', ')} · productos ${productos.join(', ')}`,
);
let diferencias = 0;
const desdeInicial = { php: await maximos(dbPhp), erp: await maximos(dbErpPool) };
for (const o of OPS) {
  const id = notas[o.nota]!;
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
const ewmPhp = await ewm(dbPhp, desdeInicial.php.ewm);
const ewmErp = await ewm(dbErpPool, desdeInicial.erp.ewm);
if (ewmErp === 0) {
  console.log(
    `  ESPERADA   EWM: integros registró ${ewmPhp} filas de las notas en la bodega inicial; erp-node ninguna (la nota no es un ingreso de mercancía)`,
  );
} else {
  diferencias++;
  console.log(`  DIFERENCIA EWM: erp-node registró ${ewmErp} filas de notas en la bodega inicial`);
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
