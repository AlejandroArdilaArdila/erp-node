/**
 * Comparador de la factura desde el pedido de venta (Pedidos PD3): integros
 * (php/pedidos-facturar-copia.php, las llamadas de card.php validarCrearFactura y de
 * confirmProducts.php confirmFactura con la foto de auditoría del pedido) contra erp-node
 * (FacturaDesdePedidoService con PedidosEdicionService, con los permisos de producción). Dolibarr
 * crea los pedidos de partida (php/pedidos-copia.php y un pedido a facturar con productos
 * repetidos, una línea libre, descuento de integros y contacto «Cliente») en una copia del banco de
 * capturas; esa copia se clona para erp-node y cada facturación corre en las dos. Compara la
 * respuesta, la factura (cabecera, campos adicionales, líneas y sus campos, contactos), los
 * vínculos, las líneas del pedido marcadas, los eventos y la auditoría de los dos documentos. Las
 * diferencias que son correcciones se marcan ESPERADA. Al terminar borra las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pedidos-facturar.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdirSync, rmSync } = await import('node:fs');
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
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { PedidoDesdePresupuestoRepositorio } =
  await import('../../libs/domain/src/pedidos/pedido-desde-presupuesto.repositorio.js');
const { PedidosEdicionRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-edicion.repositorio.js');
const { PedidosEdicionService } =
  await import('../../libs/domain/src/pedidos/pedidos-edicion.service.js');
const { PedidosWebRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-web.repositorio.js');
const { FacturaDesdePresupuestoRepositorio } =
  await import('../../libs/domain/src/facturacion/factura-desde-presupuesto.repositorio.js');
const { FacturaDesdePedidoService } =
  await import('../../libs/domain/src/facturacion/factura-desde-pedido.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = 'mercaboy_prueba_capturas';
const COPIA_PHP = 'mercaboy_prueba_pedfac_php';
const COPIA_ERP = 'mercaboy_prueba_pedfac_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-pedfac-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-pedfac-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
let limitado: { usuario: string; clave: string } | null = null;
// Las copias ocupan espacio en el disco: se borran siempre al salir.
process.on('exit', () => {
  for (const copia of [COPIA_PHP, COPIA_ERP]) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
      env: mysqlEnv,
    });
  }
  if (limitado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  for (const d of [DOCS_PHP, DOCS_ERP]) rmSync(d, { recursive: true, force: true });
});

const clonar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `pedfac-${process.pid}.sql`);
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${origen} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${destino}; CREATE DATABASE ${destino} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${destino} < ${volcado}`], {
    env: mysqlEnv,
  });
  rmSync(volcado);
};

// ---------------------------------------------------------------- pedidos de partida (Dolibarr)
clonar(ORIGEN, COPIA_PHP);
const semilla = spawnSync(
  'php83',
  ['-d', 'error_reporting=0', 'sql/diagnostico/php/pedidos-copia.php'],
  {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1 }),
    },
    encoding: 'utf8',
  },
);
if (semilla.status !== 0) {
  console.error('El PHP de partida falló:', semilla.stderr || semilla.stdout);
  process.exit(1);
}
const partida = JSON.parse(semilla.stdout.slice(semilla.stdout.indexOf('{'))) as {
  cliente: number;
  pedidos: Record<string, { id: number; ref: string }>;
};
const P = Object.fromEntries(Object.entries(partida.pedidos).map(([k, v]) => [k, v.id]));
const cliente = partida.cliente;
let L: number[] = [];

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
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const phpFacturar = (entrada: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/pedidos-facturar-copia.php',
    ],
    {
      env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS: DOCS_PHP, ENTRADA: JSON.stringify(entrada) },
      encoding: 'utf8',
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr}`);
  return JSON.parse(r.stdout.slice(r.stdout.lastIndexOf('{"ok"'))) as {
    ok: boolean;
    error?: string;
    id?: number;
    lineas?: number[];
  };
};

// El pedido a facturar (Dolibarr) con la condición y el modo de pago que haya.
{
  const db = pool(COPIA_PHP);
  const condicion = Number(
    (await q(db, 'SELECT MIN(rowid) AS id FROM llx_c_payment_term WHERE active = 1'))[0]!.id,
  );
  const modo = Number(
    (await q(db, 'SELECT MIN(id) AS id FROM llx_c_paiement WHERE active = 1'))[0]!.id,
  );
  const s = phpFacturar({ op: 'sembrar', usuario: 1, cliente, condicion, modo });
  if (!s.ok) {
    console.error('No se sembró el pedido a facturar:', s.error);
    process.exit(1);
  }
  P.facturar = s.id!;
  L = s.lineas!;
  // El pedido que salió del presupuesto queda sin condición ni modo (ni en el cliente).
  await q(
    db,
    'UPDATE llx_commande SET fk_cond_reglement = NULL, fk_mode_reglement = NULL WHERE rowid = ?',
    [P.presupuesto],
  );
  await q(
    db,
    'UPDATE llx_societe SET cond_reglement = NULL, mode_reglement = NULL WHERE rowid = ?',
    [cliente],
  );
  await db.end();
}
clonar(COPIA_PHP, COPIA_ERP);

const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, ['sql/2026-12-10_pedidos-factura.sql']);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const pedidos = new PedidosEdicionService(
  new PedidosEdicionRepositorio(),
  new PedidoDesdePresupuestoRepositorio(),
  new PedidosWebRepositorio(dbErp),
  transacciones,
  constantes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const factura = new FacturaDesdePedidoService(
  new FacturaDesdePresupuestoRepositorio(),
  transacciones,
  constantes,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const hoy = new Date();
const dd = (x: number) => String(x).padStart(2, '0');
const fechaPhp = `${dd(hoy.getDate())}/${dd(hoy.getMonth() + 1)}/${hoy.getFullYear()}`;
const fechaErp = `${hoy.getFullYear()}-${dd(hoy.getMonth() + 1)}-${dd(hoy.getDate())}`;

interface Op {
  nombre: string;
  pedido: string;
  lineas: () => number[];
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'facturar parte: producto repetido y línea libre',
    pedido: 'facturar',
    lineas: () => [L[0]!, L[1]!, L[2]!, L[3]!],
    esperada:
      'Corrige integros: confirmProducts.php no pasaba el tipo de la línea y el servicio libre quedaba como producto (product_type 0); erp-node conserva el tipo, la etiqueta, la unidad y el precio de compra',
  },
  {
    nombre: 'facturar el resto (descuento de integros)',
    pedido: 'facturar',
    lineas: () => [L[4]!],
  },
  { nombre: 'facturar todo el pedido validado', pedido: 'validado', lineas: () => [] },
  { nombre: 'pedido sin condición ni modo de pago', pedido: 'presupuesto', lineas: () => [] },
  {
    nombre: 'facturar otra vez una línea ya facturada',
    pedido: 'facturar',
    lineas: () => [L[0]!],
    esperada:
      'Corrige integros: confirmProducts.php volvía a facturar la línea; erp-node responde 409',
  },
];

const errores: string[] = [];
const lineasDe = async (db: ReturnType<typeof pool>, id: number) =>
  (await q(db, 'SELECT rowid FROM llx_commandedet WHERE fk_commande = ? ORDER BY rowid', [id])).map(
    (f) => Number(f.rowid),
  );
const php = async (o: Op) => {
  const ids = o.lineas();
  const s = phpFacturar({
    usuario: 1,
    id: P[o.pedido],
    lineas: ids.length ? ids : await lineasDe(dbPhp, P[o.pedido]!),
    fecha: fechaPhp,
  });
  if (!s.ok) errores.push(`PHP ${o.nombre}: ${s.error}`);
  return s.ok ? 'aceptada' : 'rechazada';
};
const erp = async (o: Op) => {
  const ids = o.lineas();
  try {
    await factura.crear(
      admin,
      P[o.pedido]!,
      { fecha: fechaErp, ...(ids.length ? { lineas: ids } : {}) },
      todo,
      pedidos,
    );
    return 'aceptada';
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (!r) throw e;
    errores.push(`ERP ${o.nombre}: ${r.error}`);
    return 'rechazada';
  }
};

const FECHAS = ['tms', 'datec', 'fechas', 'fecha_creacion', 'datecreate', 'date_creation'];
const sinReloj = (f: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(f).map(([k, v]) => [k, FECHAS.includes(k) && v !== null ? 'fecha' : v]),
  );
const ultimo = async (db: ReturnType<typeof pool>) => ({
  factura: Number((await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_facture'))[0]!.m),
  evento: Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m),
  auditoria: Number(
    (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
  ),
});
const estado = async (
  db: ReturnType<typeof pool>,
  id: number,
  desde: { factura: number; evento: number; auditoria: number },
) => {
  const rel = (v: unknown) => (v === null ? null : `+${Number(v) - desde.evento}`);
  return {
    factura: (
      await q(db, 'SELECT * FROM llx_facture WHERE rowid > ? ORDER BY rowid', [desde.factura])
    ).map(sinReloj),
    extras: (
      await q(db, 'SELECT * FROM llx_facture_extrafields WHERE fk_object > ? ORDER BY fk_object', [
        desde.factura,
      ])
    ).map(({ rowid: _r, ...x }) => sinReloj(x)),
    lineas: (
      await q(db, 'SELECT * FROM llx_facturedet WHERE fk_facture > ? ORDER BY fk_facture, rang', [
        desde.factura,
      ])
    ).map(({ rowid: _r, ...x }) => sinReloj(x)),
    extrasLineas: (
      await q(
        db,
        `SELECT l.rang, e.* FROM llx_facturedet_extrafields e JOIN llx_facturedet l ON l.rowid = e.fk_object
         WHERE l.fk_facture > ? ORDER BY l.fk_facture, l.rang`,
        [desde.factura],
      )
    ).map(({ rowid: _r, fk_object: _o, ...x }) => sinReloj(x)),
    contactos: await q(
      db,
      `SELECT ec.element_id, ec.statut, tc.element, tc.code, ec.fk_socpeople FROM llx_element_contact ec
         JOIN llx_c_type_contact tc ON tc.rowid = ec.fk_c_type_contact
         WHERE tc.element = 'facture' AND ec.element_id > ? ORDER BY ec.rowid`,
      [desde.factura],
    ),
    vinculos: (
      await q(
        db,
        `SELECT * FROM llx_element_element
         WHERE (sourcetype = 'commande' AND fk_source = ?) OR (targettype = 'commande' AND fk_target = ?)
         ORDER BY rowid`,
        [id, id],
      )
    ).map(({ rowid: _r, ...x }) => x),
    lineasPedido: await q(
      db,
      `SELECT d.rowid, e.status, e.fk_facture, e.tipo_descuento, e.monto_descuento, e.import_key
         FROM llx_commandedet d LEFT JOIN llx_commandedet_extrafields e ON e.fk_object = d.rowid
         WHERE d.fk_commande = ? ORDER BY d.rowid`,
      [id],
    ),
    pedido: await q(db, 'SELECT fk_statut, facture FROM llx_commande WHERE rowid = ?', [id]),
    eventos: (
      await q(
        db,
        `SELECT id, ref, code, fk_action, label, note, fk_soc, fk_user_author, fk_user_action,
                elementtype, fk_element, percent, fk_contact
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [desde.evento],
      )
    ).map((e) => ({ ...e, id: rel(e.id), ref: rel(e.ref) })),
    recursos: (
      await q(
        db,
        `SELECT fk_actioncomm, element_type, fk_element, answer_status, mandatory, transparency
         FROM llx_actioncomm_resources WHERE fk_actioncomm > ? ORDER BY fk_actioncomm, element_type`,
        [desde.evento],
      )
    ).map((r) => ({ ...r, fk_actioncomm: rel(r.fk_actioncomm) })),
    auditoria: (
      await q(
        db,
        `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
        [desde.auditoria],
      )
    ).map((a) => ({ ...a, fk_actioncomm: rel(a.fk_actioncomm) })),
  };
};

let diferencias = 0;
let iguales = 0;
for (const o of OPS) {
  const id = P[o.pedido]!;
  const [dp, de] = [await ultimo(dbPhp), await ultimo(dbErpPool)];
  const p = await php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, id, dp);
  const se = await estado(dbErpPool, id, de);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (p === e && distintos.length === 0) {
    iguales++;
    console.log(`  igual      ${o.nombre}: ${e}`);
    continue;
  }
  if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
  }
  for (const k of distintos)
    console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
}
console.log(`\nRechazos:\n  ${errores.join('\n  ')}`);
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
console.log(
  `\n${iguales} iguales, ${diferencias} diferencias, ${OPS.length - iguales - diferencias} esperadas.`,
);
process.exit(diferencias === 0 ? 0 : 1);
