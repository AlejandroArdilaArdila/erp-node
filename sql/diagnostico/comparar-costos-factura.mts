/**
 * Comparador de Costos y utilidad de la factura: la API real de integros
 * (php/costos-factura-copia.php → api_costosfactura.class.php, una llamada por proceso) contra
 * erp-node (CostosFacturaWebService), cada uno en su COPIA de mercaboy con la misma secuencia.
 * Compara los costos de la factura, los tipos de costo, las filas nuevas de la auditoría global y
 * los eventos de agenda creados (sin ids ni reloj).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-costos-factura.mts
 */
/**
 * (cabecera común con comparar-configuracion-pos.mts): integros (php/configuracion-pos-copia.php, un guardado por
 * proceso) contra erp-node (ConfiguracionPosWebService.guardar), cada uno en su COPIA de mercaboy con
 * la misma secuencia. Tras cada guardado compara las constantes de la página (la API key
 * descifrada), la cola del socket (a quién quedó asignada) y las filas nuevas de la auditoría
 * global. Las correcciones (docs/pendientes-equipo.md, Configuración del POS) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-configuracion-pos.mts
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
const { CostosFacturaWebRepositorio } =
  await import('../../libs/domain/src/facturacion/costos-factura-web.repositorio.js');
const { CostosFacturaWebService } =
  await import('../../libs/domain/src/facturacion/costos-factura-web.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const CLAVE_INSTANCIA = env.DOLIBARR_INSTANCE_KEY ?? '';
const COPIA_PHP = 'mercaboy_prueba_costos_php';
const COPIA_ERP = 'mercaboy_prueba_costos_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-costos');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `costos-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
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

// ---------------------------------------------------------------- datos (iguales en las dos)
const FACTURA = 3638;
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);
const desdeEvento = Number((await q(dbPhp, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m);
const linea = Number(
  (await q(dbPhp, 'SELECT MIN(rowid) AS id FROM llx_facturedet WHERE fk_facture = ?', [FACTURA]))[0]!.id,
);
const ultimo = async (db: ReturnType<typeof pool>, tabla: string) =>
  Number((await q(db, `SELECT COALESCE(MAX(rowid), 0) AS m FROM ${tabla}`))[0]!.m);

interface Op {
  nombre: string;
  php: { metodo: string; post: Record<string, unknown> } | (() => Promise<{ metodo: string; post: Record<string, unknown> }>);
  erp: () => Promise<unknown>;
  esperada?: string;
}
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new CostosFacturaWebService(
  new CostosFacturaWebRepositorio(dbErp),
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: '' } as never),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
let tipoNuevo = 0;
let costoNuevo = 0;
const OPS: Op[] = [
  {
    nombre: 'crear tipo de costo',
    php: { metodo: 'tipoCrear', post: { label: 'Fletes de prueba', es_mano_obra: 0, position: 15 } },
    erp: () => servicio.crearTipo(admin, { nombre: 'Fletes de prueba', porHoras: false, posicion: 15 }, todo),
  },
  {
    nombre: 'tipo con nombre repetido',
    php: { metodo: 'tipoCrear', post: { label: 'fletes de PRUEBA', es_mano_obra: 0, position: 1 } },
    erp: () => servicio.crearTipo(admin, { nombre: 'fletes de PRUEBA', porHoras: false, posicion: 1 }, todo),
  },
  {
    nombre: 'agregar costo (envío, con línea)',
    php: {
      metodo: 'save',
      post: {
        fk_facture: FACTURA,
        fk_tipo_costo: 1,
        fk_facturedet: linea,
        fecha: '2026-12-02',
        descripcion: 'Envío a domicilio',
        cantidad: '2',
        valor_unitario: '15000.5',
      },
    },
    erp: () =>
      servicio.guardar(
        admin,
        FACTURA,
        null,
        { idTipo: 1, idLinea: linea, fecha: '2026-12-02', descripcion: 'Envío a domicilio', cantidad: '2', valorUnitario: '15000.5' },
        todo,
      ),
  },
  {
    nombre: 'editar el costo (3 unidades)',
    php: async () => ({
      metodo: 'save',
      post: {
        rowid: costoNuevo,
        fk_facture: FACTURA,
        fk_tipo_costo: 1,
        fk_facturedet: linea,
        fecha: '2026-12-02',
        descripcion: 'Envío a domicilio',
        cantidad: '3',
        valor_unitario: '15000.5',
      },
    }),
    erp: () =>
      servicio.guardar(
        admin,
        FACTURA,
        costoNuevo,
        { idTipo: 1, idLinea: linea, fecha: '2026-12-02', descripcion: 'Envío a domicilio', cantidad: '3', valorUnitario: '15000.5' },
        todo,
      ),
  },
  {
    nombre: 'mano de obra con valor manual',
    php: {
      metodo: 'save',
      post: { fk_facture: FACTURA, fk_tipo_costo: 2, tipo_hora: 'MANUAL', fecha: '2026-12-01', cantidad: '4', valor_total: '80000' },
    },
    erp: () =>
      servicio.guardar(
        admin,
        FACTURA,
        null,
        { idTipo: 2, tipoHora: 'MANUAL', fecha: '2026-12-01', cantidad: '4', valorTotal: '80000' },
        todo,
      ),
  },
  {
    nombre: 'cambiar "por horas" de un tipo usado',
    php: { metodo: 'tipoEditar', post: { rowid: 2, label: 'Mano de obra (horas)', es_mano_obra: 0, position: 20 } },
    erp: () => servicio.editarTipo(admin, 2, { nombre: 'Mano de obra (horas)', porHoras: false, posicion: 20 }, todo),
  },
  {
    nombre: 'eliminar un tipo usado',
    php: { metodo: 'tipoEliminar', post: { rowid: 1 } },
    erp: () => servicio.eliminarTipo(admin, 1, todo),
  },
  {
    nombre: 'eliminar el costo de envío',
    php: async () => ({ metodo: 'delete', post: { rowid: costoNuevo, fk_facture: FACTURA } }),
    erp: () => servicio.eliminar(admin, FACTURA, costoNuevo, todo),
  },
  {
    nombre: 'desactivar el tipo nuevo',
    php: async () => ({ metodo: 'tipoEstado', post: { rowid: tipoNuevo, active: 0 } }),
    erp: () => servicio.estadoTipo(admin, tipoNuevo, false, todo),
  },
  {
    nombre: 'eliminar el tipo nuevo (sin uso)',
    php: async () => ({ metodo: 'tipoEliminar', post: { rowid: tipoNuevo } }),
    erp: () => servicio.eliminarTipo(admin, tipoNuevo, todo),
  },
];

const php = async (o: Op) => {
  const op = typeof o.php === 'function' ? await o.php() : o.php;
  const r = spawnSync('php83', ['sql/diagnostico/php/costos-factura-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACION: JSON.stringify(op) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as { status: string; msg: string };
  return s.status === 'ok' ? 'aceptada' : `rechazada: ${s.msg}`;
};
const erp = async (o: Op) => {
  try {
    await o.erp();
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};
const estado = async (db: ReturnType<typeof pool>) => ({
  costos: (await q(db, 'SELECT * FROM llx_integros_factura_costo WHERE fk_facture = ? ORDER BY rowid', [FACTURA])).map(
    ({ date_creation: _a, tms: _b, ...resto }) => resto,
  ),
  tipos: (await q(db, 'SELECT * FROM llx_integros_tipo_costo ORDER BY rowid')).map(
    ({ date_creation: _a, tms: _b, ...resto }) => resto,
  ),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm IS NOT NULL AS conEvento, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
  eventos: await q(
    db,
    'SELECT code, fk_action, label, note, fk_element, elementtype, percent, fk_user_author, fk_user_action FROM llx_actioncomm WHERE id > ? ORDER BY id',
    [desdeEvento],
  ),
});

let diferencias = 0;
for (const o of OPS) {
  const p = await php(o);
  const e = await erp(o);
  if (o.nombre === 'crear tipo de costo') tipoNuevo = await ultimo(dbPhp, 'llx_integros_tipo_costo');
  if (o.nombre.startsWith('agregar costo')) costoNuevo = await ultimo(dbPhp, 'llx_integros_factura_costo');
  const sp = await estado(dbPhp);
  const se = await estado(dbErpPool);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.split(':')[0] === e.split(':')[0] && distintos.length === 0;
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    for (const k of distintos)
      console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
  }
}
await dbPhp.end();
await dbErpPool.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
