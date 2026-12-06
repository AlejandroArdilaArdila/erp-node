/**
 * Comparador de abandonar y reabrir una factura de proveedor (integros:
 * php/facturas-proveedor-copia.php op abandonar/reabrir, integrosAbandonarFacturaFourn e
 * integrosReabrirFacturaFourn) contra erp-node (AbandonoFacturaProveedorService y
 * FacturasProveedorValidacionService.reabrir), cada uno en su COPIA de mercaboy con noviembre cerrado
 * y una nota crédito validada de SI2611-0002:
 *   B1  abandonar SI2610-0020 (sin pagos ni notas)        B2  abandonar SI2611-0002 (tiene nota)
 *   B3  abandonar una de noviembre (mes cerrado)          B4  abandonar la nota crédito
 *   B5  reabrir SI2610-0020 (se valida de nuevo)          B6  reabrir SI2610-0020 otra vez (ya no)
 * Compara las facturas (estado, motivo, nota privada sin la hora), su asiento (sin label_operation:
 * integros le pasa el modo de pago como descripción, corrección de la etapa 3b), los eventos y la
 * auditoría de cada paso, y las filas nuevas de EWM y propuestas de precio.
 *
 * (Encabezado tomado de comparar-anular-nota-credito-proveedor.mts: etapa 5 (anular la nota): integros
 * (php/facturas-proveedor-copia.php op anularnota, las llamadas de confirm_canceled de
 * custom/integros/fourn/card.php con una nota crédito) contra erp-node
 * (AnulacionNotaCreditoService), cada uno en su COPIA de mercaboy con las mismas notas validadas del
 * proveedor 137 (creadas y validadas con los bancos PHP antes de copiar):
 *   N1  sin egresos: se anula (asiento contrario de hoy, nota privada, abandonada).
 *   N2  aplicada en un egreso activo: rechazada, el intento queda en la nota privada; anulado el
 *       egreso, se anula.
 *   N3  de noviembre, con noviembre cerrado: rechazada.
 *   N1 otra vez: integros la vuelve a anular (y duplica el asiento contrario); erp-node no.
 * Compara las notas (estado, motivo, comentario, pagada, nota privada sin la hora), su asiento
 * (supplier_invoice y credit_note_supplier, sin reloj), los eventos y la auditoría nuevos.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-anular-nota-credito-proveedor.mts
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
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosProveedorService } =
  await import('../../libs/domain/src/compras/egresos-proveedor.service.js');
const { AbandonoFacturaProveedorService } =
  await import('../../libs/domain/src/compras/abandono-factura-proveedor.service.js');
const { FacturasProveedorValidacionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-validacion.repositorio.js');
const { FacturasProveedorValidacionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-validacion.service.js');
const { EfectosValidacionCompraService } =
  await import('../../libs/domain/src/compras/efectos-validacion-compra.service.js');
const { AsientoCompraRepositorio } =
  await import('../../libs/domain/src/compras/asiento-compra.repositorio.js');
const { AsientoCompraService } =
  await import('../../libs/domain/src/compras/asiento-compra.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_abandono_php';
const COPIA_ERP = 'mercaboy_prueba_abandono_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-abandono-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-abandono-erp');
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
const volcado = join(tmpdir(), `abandono-${process.pid}.sql`);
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
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', `sql/diagnostico/php/${script}`],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
      },
    },
  );
  if (r.status !== 0) throw new Error(`PHP ${script}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    id?: number;
    ref?: string;
    error?: string;
    r?: unknown;
  };
};

// ------------------------------------------------------------- escenario, en la copia PHP
volcar('mercaboy');
cargar(COPIA_PHP);
const PROVEEDOR = 137;
const idDe = (ref: string) =>
  Number(mysql(COPIA_PHP, `SELECT rowid FROM llx_facture_fourn WHERE ref = '${ref}'`));
const F1 = idDe('SI2610-0020');
const F2 = idDe('SI2611-0002');
const F3 = idDe('SI2611-0032');
const nc = phpJson('facturas-proveedor-copia.php', {
  op: 'notacredito',
  proveedor: PROVEEDOR,
  origen: F2,
  conLineas: true,
  refProveedor: 'NC-AB',
  etiqueta: '',
  fecha: '2026-12-04',
  notaPublica: '',
  notaPrivada: '',
  condicionPago: '',
  modoPago: '',
  cuenta: 0,
});
if (!nc.ok) throw new Error(`Nota: ${nc.error ?? ''}`);
const NC = nc.id!;
const vn = phpJson('validar-factura-proveedor-copia.php', { id: NC });
if (!vn.ok) throw new Error(`Validar la nota: ${vn.error ?? ''}`);
mysql(
  COPIA_PHP,
  `INSERT INTO llx_integros_periodo_bloqueo (entity, modo, fecha_desde, fecha_hasta, alcance, estado, motivo,
     fk_user_bloqueo, date_bloqueo)
   VALUES (1, 'mes', '2026-11-01', '2026-11-30', 'todo', 1, 'Prueba', 1, NOW());
   INSERT INTO llx_integros_periodo_bloqueo_rango (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
   VALUES (1, LAST_INSERT_ID(), '2026-11-01', '2026-11-30', NULL)`,
);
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
  'sql/2026-12-05_egresos-proveedor.sql',
  'sql/2026-12-05_egresos-proveedor-anular.sql',
  'sql/2026-12-05_anticipos-proveedor.sql',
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
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const repoEdicion = new FacturasProveedorEdicionRepositorio();
const alcances = new AlcanceComprasService(constantes, almacenes);
const documentos = new DocumentosService(
  new DocumentosRepositorio(dbErp),
  transacciones,
  constantes,
  config,
  reloj,
);
const edicion = new FacturasProveedorEdicionService(
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  alcances,
  almacenes,
  documentos,
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const egresos = new EgresosProveedorService(
  new EgresosProveedorRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  periodos,
  reloj,
);
const repoValidacion = new FacturasProveedorValidacionRepositorio();
const validacion = new FacturasProveedorValidacionService(
  repoValidacion,
  repoEdicion,
  new FacturasProveedorRepositorio(dbErp),
  new EfectosValidacionCompraService(repoValidacion),
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new AsientoCompraService(new AsientoCompraRepositorio(), periodos),
  transacciones,
  constantes,
  alcances,
  periodos,
  documentos,
  reloj,
  egresos,
  edicion,
);
const abandono = new AbandonoFacturaProveedorService(
  repoEdicion,
  edicion,
  new FacturasProveedorRepositorio(dbErp),
  alcances,
  periodos,
  constantes,
  transacciones,
  reloj,
);
const admin = {
  id: 1,
  login: mysql(COPIA_PHP, 'SELECT login FROM llx_user WHERE rowid = 1'),
  nombre: 'Admin',
  admin: true,
  entity: 1,
};
const todo = () => true;

// ---------------------------------------------------------------------------------- estado
const RELOJ = [
  'tms',
  'datec',
  'date_creation',
  'date_lim_reglement',
  'datep',
  'datep2',
  'date_closing',
  'date_valid',
  'fecha_ingreso',
];
const HORA = / \d\d\/\d\d\/\d{4} \d\d:\d\d [AP]M por /g;
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f))
    r[k] =
      RELOJ.includes(k) && v !== null
        ? 'fecha'
        : typeof v === 'string'
          ? v.replace(HORA, ' <hora> por ')
          : v;
  return r;
};
const DOCS = [F1, F2, F3, NC];
const maximos = async (db: Pool) => {
  const m = async (t: string, c = 'rowid') =>
    Number((await q(db, `SELECT COALESCE(MAX(${c}), 0) AS m FROM ${t}`))[0]!.m);
  return {
    ev: await m('llx_actioncomm', 'id'),
    au: await m('llx_integros_auditoria_cambios'),
    ewm: await m('llx_ewm_bodega_inicial'),
    prop: await m('llx_integros_productos_precios'),
  };
};
const estado = async (db: Pool, d: Awaited<ReturnType<typeof maximos>>) => ({
  documentos: (
    await q(
      db,
      `SELECT rowid, ref, fk_statut, paye, close_code, close_note, fk_user_valid, note_private
       FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid`,
      [DOCS],
    )
  ).map(sinReloj),
  asientos: (
    await q(
      db,
      `SELECT piece_num, doc_type, doc_date, doc_ref, numero_compte, base, debit, credit, sens,
              fk_centro_costos, fecha_documento
       FROM llx_integros_accounting_bookkeeping
       WHERE doc_type IN ('supplier_invoice', 'credit_note_supplier') AND piece_num IN (?)
       ORDER BY piece_num, doc_type, numero_compte, sens, debit, credit`,
      [DOCS],
    )
  ).map(sinReloj),
  eventos: (
    await q(
      db,
      `SELECT code, label, note, fk_soc, fk_user_author, elementtype, fk_element
       FROM llx_actioncomm WHERE id > ? ORDER BY id`,
      [d.ev],
    )
  ).map(sinReloj),
  auditoria: (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_user, fk_actioncomm IS NOT NULL AS con_evento, cambios
       FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
      [d.au],
    )
  ).map(sinReloj),
  ewm: await q(
    db,
    'SELECT producto_id, factura_id, qty FROM llx_ewm_bodega_inicial WHERE rowid > ? ORDER BY rowid',
    [d.ewm],
  ),
  propuestas: (
    await q(db, 'SELECT * FROM llx_integros_productos_precios WHERE rowid > ? ORDER BY rowid', [
      d.prop,
    ])
  ).map(({ rowid: _r, ...x }) => sinReloj(x)),
});

interface Op {
  nombre: string;
  op: 'abandonar' | 'reabrir';
  id: number;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'B1: abandonar SI2610-0020', op: 'abandonar', id: F1 },
  { nombre: 'B2: abandonar SI2611-0002 (tiene nota crédito)', op: 'abandonar', id: F2 },
  { nombre: 'B3: abandonar SI2611-0032 (noviembre cerrado)', op: 'abandonar', id: F3 },
  { nombre: 'B4: abandonar la nota crédito', op: 'abandonar', id: NC },
  { nombre: 'B5: reabrir SI2610-0020', op: 'reabrir', id: F1 },
  { nombre: 'B6: reabrir SI2610-0020 otra vez', op: 'reabrir', id: F1 },
];

console.log(`Facturas ${F1}, ${F2}, ${F3} y nota ${NC} del proveedor ${PROVEEDOR}`);
let diferencias = 0;
for (const o of OPS) {
  const dp = await maximos(dbPhp);
  const de = await maximos(dbErpPool);
  const p = phpJson('facturas-proveedor-copia.php', {
    op: o.op,
    id: o.id,
    motivo: 'abandon',
    comentario: 'Duplicada',
  });
  const rp = p.ok ? 'aceptada' : `rechazada: ${p.error ?? ''}`;
  let re: string;
  try {
    if (o.op === 'abandonar') {
      await abandono.abandonar(admin, o.id, { motivo: 'abandon', comentario: 'Duplicada' }, todo);
    } else await validacion.reabrir(admin, o.id, todo);
    re = 'aceptada';
  } catch (e) {
    re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
  const sp = await estado(dbPhp, dp);
  const se = await estado(dbErpPool, de);
  const respuesta = rp.startsWith('aceptada') === re.startsWith('aceptada');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) {
    console.log(`  igual      ${o.nombre}\n               PHP ${rp}\n               ERP ${re}`);
  } else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${rp} · ERP ${re} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${rp} · ERP ${re}`);
    }
    for (const k of distintos) {
      const a = sp[k] as Filas;
      const b = se[k] as Filas;
      console.log(`    ${k}`);
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const fa = a[i] ?? {};
        const fb = b[i] ?? {};
        const campos = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(
          (c) => JSON.stringify(fa[c]) !== JSON.stringify(fb[c]),
        );
        if (campos.length)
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
// Sin copias vivas: ocupan el disco del servidor.
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    '-e',
    `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
  ],
  {
    env: mysqlEnv,
  },
);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
