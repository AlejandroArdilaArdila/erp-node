/**
 * Comparador de crear, editar, activar / desactivar y eliminar puestos de trabajo (fase 3 del área
 * Product Manager): ERP clásico (php/puestos-trabajo-copia.php, Workstation real, una operación por
 * proceso) contra erp-node (PuestosTrabajoService), cada uno en su COPIA de mercaboy con la misma
 * secuencia. Tras cada operación compara el puesto (sin fecha de creación, tms ni usuario creador),
 * sus grupos de usuarios, sus recursos y sus vínculos en llx_element_element. Las correcciones
 * (docs/pendientes-equipo.md, Product Manager fase 3) se marcan ESPERADA.
 *
 * CREA Y BORRA DOS BASES (mercaboy_prueba_puestos_php / _erp): correrlo solo en un servidor de
 * pruebas y con espacio en disco para dos copias de mercaboy.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-puestos-trabajo.mts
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
const { GruposPermisosRepositorio } =
  await import('../../libs/domain/src/auth/grupos-permisos.repositorio.js');
const { GruposPermisosService } =
  await import('../../libs/domain/src/auth/grupos-permisos.service.js');
const { PuestosTrabajoRepositorio } =
  await import('../../libs/domain/src/fabricacion/puestos-trabajo.repositorio.js');
const { PuestosTrabajoService } =
  await import('../../libs/domain/src/fabricacion/puestos-trabajo.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_puestos_php';
const COPIA_ERP = 'mercaboy_prueba_puestos_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-puestos');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `puestos-${process.pid}.sql`);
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
const grupos = (await q(dbPhp, 'SELECT rowid FROM llx_usergroup ORDER BY rowid LIMIT 2')).map((r) =>
  Number(r.rowid),
);
const recursos = (await q(dbPhp, 'SELECT rowid FROM llx_resource ORDER BY rowid LIMIT 1')).map(
  (r) => Number(r.rowid),
);
const producto = Number((await q(dbPhp, 'SELECT MIN(rowid) AS id FROM llx_product'))[0]!.id);

interface Op {
  nombre: string;
  op: 'add' | 'update' | 'estado' | 'delete' | 'usar' | 'liberar';
  id?: number | 'nueva';
  datos?: Record<string, unknown>;
  activo?: boolean;
  esperada?: string;
}
const base = {
  ref: '',
  etiqueta: 'Ensamble',
  tipo: 'HUMAN',
  operarios: 2,
  tarifaOperario: '12500.5',
  tarifaMaquina: '',
  grupos,
  recursos: [] as number[],
};
/** Edición a máquina (la ESPERADA siguiente repite estos datos con la ref vacía). */
const maquina = {
  ...base,
  ref: 'MAQ 1/A',
  etiqueta: 'Corte (máquina)',
  tipo: 'MACHINE',
  operarios: 0,
  tarifaOperario: '',
  tarifaMaquina: '3000.25',
  grupos: [] as number[],
  recursos,
};
const OPS: Op[] = [
  { nombre: 'crear sin ref (siguiente número), con grupos y tarifa', op: 'add', datos: base },
  {
    nombre: 'crear con la ref de otro puesto',
    op: 'add',
    datos: { ...base, ref: 'WKSTATION-0001', etiqueta: 'Repetido' },
    esperada: 'el clásico acepta refs repetidas (sin índice único); erp-node 409',
  },
  {
    nombre: 'crear con tarifa negativa',
    op: 'add',
    datos: { ...base, tarifaOperario: '-100', etiqueta: 'Negativo' },
    esperada: 'el clásico guarda la tarifa negativa; erp-node 400',
  },
  {
    nombre: 'editar a máquina, tarifa de máquina, sin grupos, con recursos',
    op: 'update',
    id: 'nueva',
    datos: maquina,
  },
  {
    nombre: 'editar con la ref vacía',
    op: 'update',
    id: 'nueva',
    datos: { ...maquina, ref: '' },
    esperada: 'el clásico guarda la ref vacía; erp-node 400',
  },
  { nombre: 'desactivar', op: 'estado', id: 'nueva', activo: false },
  { nombre: 'activar', op: 'estado', id: 'nueva', activo: true },
  { nombre: '(un producto lo usa como puesto por defecto)', op: 'usar', id: 'nueva' },
  { nombre: 'eliminar usado por un producto', op: 'delete', id: 'nueva' },
  { nombre: '(el producto deja de usarlo)', op: 'liberar', id: 'nueva' },
  { nombre: 'eliminar libre', op: 'delete', id: 'nueva' },
];

const nuevas: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const idDe = (o: Op, quien: 'php' | 'erp') => (o.id === 'nueva' ? nuevas[quien] : (o.id ?? 0));
/** Los datos como los envía el formulario de la web (tarifa vacía → null). */
const paraErp = (d: Record<string, unknown> | undefined) =>
  d && {
    ...d,
    tarifaOperario: d.tarifaOperario || null,
    tarifaMaquina: d.tarifaMaquina || null,
  };
const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/puestos-trabajo-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS,
      OPERACION: JSON.stringify({ op: o.op, id: idDe(o, 'php'), datos: o.datos, activo: o.activo }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    status: number;
    msg: string;
    id: number;
  };
  if (o.op === 'add' && s.status === 1 && nuevas.php === 0) nuevas.php = s.id;
  return s.status === 1 ? 'aceptada' : `rechazada: ${s.msg}`;
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbErpPool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const servicio = new PuestosTrabajoService(
  new PuestosTrabajoRepositorio(dbErp),
  new GruposPermisosService(
    new GruposPermisosRepositorio(dbErp),
    {} as never,
    transacciones,
    new Reloj(),
  ),
  constantes,
  transacciones,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = async (o: Op) => {
  try {
    const id = idDe(o, 'erp');
    if (o.op === 'add') {
      const f = await servicio.crear(admin, { ...paraErp(o.datos), estado: 1 });
      if (nuevas.erp === 0) nuevas.erp = f.id;
    } else if (o.op === 'update') await servicio.editar(admin, id, paraErp(o.datos));
    else if (o.op === 'estado') await servicio.cambiarEstado(admin, id, { activo: !!o.activo });
    else await servicio.eliminar(admin, id);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const estado = async (db: ReturnType<typeof pool>, id: number) => ({
  puesto: (await q(db, 'SELECT * FROM llx_workstation_workstation WHERE rowid = ?', [id])).map(
    ({ date_creation: _a, tms: _b, fk_user_creat: _c, ...resto }) => resto,
  ),
  grupos: await q(
    db,
    'SELECT fk_usergroup FROM llx_workstation_workstation_usergroup WHERE fk_workstation = ? ORDER BY fk_usergroup',
    [id],
  ),
  recursos: await q(
    db,
    'SELECT fk_resource FROM llx_workstation_workstation_resource WHERE fk_workstation = ? ORDER BY fk_resource',
    [id],
  ),
  vinculos: await q(
    db,
    "SELECT COUNT(*) AS n FROM llx_element_element WHERE (fk_source = ? AND sourcetype = 'workstation') OR (fk_target = ? AND targettype = 'workstation')",
    [id, id],
  ),
  total: await q(db, 'SELECT COUNT(*) AS n FROM llx_workstation_workstation'),
});

let diferencias = 0;
for (const o of OPS) {
  if (o.op === 'usar' || o.op === 'liberar') {
    for (const [db, quien] of [
      [dbPhp, 'php'],
      [dbErpPool, 'erp'],
    ] as const) {
      await db.query('UPDATE llx_product SET fk_default_workstation = ? WHERE rowid = ?', [
        o.op === 'usar' ? idDe(o, quien) : null,
        producto,
      ]);
    }
    console.log(`  ·          ${o.nombre}`);
    continue;
  }
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, idDe(o, 'php'));
  const se = await estado(dbErpPool, idDe(o, 'erp'));
  // Los textos de error difieren (el clásico: claves de traducción); se compara aceptada/rechazada.
  const respuesta = p.startsWith('aceptada') === e.startsWith('aceptada');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = respuesta && distintos.length === 0;
  if (igual) console.log(`  igual      ${o.nombre}: PHP ${p} · ERP ${e}`);
  else if (o.esperada)
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`,
    );
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  }
  // Tras una ESPERADA el clásico queda con lo que erp-node rechazó: se iguala para seguir.
  if (o.esperada && o.op === 'update' && p.startsWith('aceptada') && !e.startsWith('aceptada')) {
    const [fila] = await q(
      dbErpPool,
      'SELECT ref FROM llx_workstation_workstation WHERE rowid = ?',
      [idDe(o, 'erp')],
    );
    await dbPhp.query('UPDATE llx_workstation_workstation SET ref = ? WHERE rowid = ?', [
      fila?.ref,
      idDe(o, 'php'),
    ]);
  }
  if (o.esperada && o.op === 'add' && p.startsWith('aceptada') && !e.startsWith('aceptada')) {
    await dbPhp.query(
      'DELETE FROM llx_workstation_workstation_usergroup WHERE fk_workstation = (SELECT m FROM (SELECT MAX(rowid) AS m FROM llx_workstation_workstation) x)',
    );
    await dbPhp.query('DELETE FROM llx_workstation_workstation ORDER BY rowid DESC LIMIT 1');
  }
}
await dbPhp.end();
await dbErpPool.end();
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
    env: mysqlEnv,
  });
}
rmSync(DOCUMENTOS, { recursive: true, force: true });
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
