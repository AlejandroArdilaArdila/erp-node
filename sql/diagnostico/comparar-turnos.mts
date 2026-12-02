/**
 * Comparador de Turnos: integros (php/turnos-copia.php, las funciones y el bloque AJAX reales de turnosPos.php,
 * una acción por proceso) contra erp-node (TurnosPosWebService), cada uno en su COPIA de mercaboy
 * con la misma secuencia. Compara la tabla, el aviso TurnoCambiado (tipo, mensaje y turno) y las filas nuevas
 * de la auditoría global. Las correcciones se marcan ESPERADA y después se igualan las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-turnos.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { existsSync, readFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { TurnosPosWebRepositorio } =
  await import('../../libs/domain/src/pos/turnos-pos-web.repositorio.js');
const { TurnosPosWebService } = await import('../../libs/domain/src/pos/turnos-pos-web.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_turnos_php';
const COPIA_ERP = 'mercaboy_prueba_turnos_erp';
const AVISO = join(tmpdir(), `aviso-turnos-${process.pid}.json`);
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `turnos-${process.pid}.sql`);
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
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

interface Op {
  nombre: string;
  accion: 'ajax_guardar' | 'ajax_toggle' | 'ajax_eliminar';
  /** Turno a buscar por nombre (o un id fijo). */
  id?: string | number;
  datos?: { nombre: string; inicio: string; fin: string; activo?: boolean };
  /** Valor resultante del toggle (erp-node recibe el valor). */
  activo?: boolean;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'crear Mañana',
    accion: 'ajax_guardar',
    datos: { nombre: 'Mañana', inicio: '06:00', fin: '14:00', activo: true },
  },
  {
    nombre: 'crear Tarde & noche <b>',
    accion: 'ajax_guardar',
    datos: { nombre: 'Tarde & "noche" <b>', inicio: '14:00', fin: '22:00', activo: true },
  },
  {
    nombre: 'hora de inicio repetida',
    accion: 'ajax_guardar',
    datos: { nombre: 'Otro', inicio: '06:00', fin: '10:00', activo: true },
  },
  {
    nombre: 'horas iguales',
    accion: 'ajax_guardar',
    datos: { nombre: 'Otro', inicio: '08:00', fin: '08:00' },
  },
  {
    nombre: 'hora inválida',
    accion: 'ajax_guardar',
    datos: { nombre: 'Otro', inicio: '25:00', fin: '08:00' },
  },
  {
    nombre: 'sin nombre',
    accion: 'ajax_guardar',
    datos: { nombre: '  ', inicio: '01:00', fin: '05:00' },
  },
  {
    nombre: 'editar Mañana (cruza medianoche, inactivo)',
    accion: 'ajax_guardar',
    id: 'Mañana',
    datos: { nombre: 'Madrugada', inicio: '22:30', fin: '06:00', activo: false },
  },
  { nombre: 'activar', accion: 'ajax_toggle', id: 'Madrugada', activo: true },
  { nombre: 'desactivar', accion: 'ajax_toggle', id: 'Madrugada', activo: false },
  { nombre: 'eliminar Madrugada', accion: 'ajax_eliminar', id: 'Madrugada' },
  {
    nombre: 'editar uno que no existe',
    accion: 'ajax_guardar',
    id: 999999,
    datos: { nombre: 'X', inicio: '01:00', fin: '02:00' },
    esperada: 'integros responde "actualizado correctamente"; erp-node 404',
  },
  {
    nombre: 'activar uno que no existe',
    accion: 'ajax_toggle',
    id: 999999,
    activo: true,
    esperada: 'integros responde "actualizado"; erp-node 404',
  },
  {
    nombre: 'eliminar uno que no existe',
    accion: 'ajax_eliminar',
    id: 999999,
    esperada: 'integros responde "eliminado"; erp-node 404',
  },
];

const idDe = async (db: ReturnType<typeof pool>, id: Op['id']) =>
  typeof id === 'string'
    ? Number(
        (await q(db, 'SELECT rowid FROM llx_integrospos_turnos WHERE nombre = ?', [id]))[0]
          ?.rowid ?? 0,
      )
    : (id ?? 0);

const php = async (o: Op) => {
  rmSync(AVISO, { force: true });
  const post: Record<string, string> = { rowid: String(await idDe(dbPhp, o.id)) };
  if (o.datos) {
    post.nombre = o.datos.nombre;
    post.hora_inicio = o.datos.inicio;
    post.hora_fin = o.datos.fin;
    post.activo = o.datos.activo ? '1' : '0';
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/turnos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, AVISO, OPERACION: JSON.stringify({ action: o.accion, post }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    success: boolean;
    error?: string;
  };
  const aviso = existsSync(AVISO) ? (JSON.parse(readFileSync(AVISO, 'utf8')) as unknown) : null;
  return { resultado: s.success ? 'aceptada' : `rechazada: ${s.error}`, aviso };
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
let avisoErp: unknown = null;
const servicio = new TurnosPosWebService(
  new TurnosPosWebRepositorio(dbErp),
  new ConfiguracionPosWebRepositorio(),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  {
    avisar: (a: { tipo: string; datos: { mensaje: string; turno: unknown } }) => {
      avisoErp = { tipo: a.tipo, mensaje: a.datos.mensaje, turno: a.datos.turno };
    },
  } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  avisoErp = null;
  try {
    const id = await idDe(dbErpPool, o.id);
    if (o.accion === 'ajax_guardar') {
      const d = o.datos!;
      await servicio.guardar(admin, o.id === undefined ? null : id, {
        nombre: d.nombre,
        horaInicio: d.inicio,
        horaFin: d.fin,
        activo: d.activo ?? false,
      });
    } else if (o.accion === 'ajax_toggle') await servicio.activar(admin, id, { activo: o.activo });
    else await servicio.eliminar(admin, id);
    return { resultado: 'aceptada', aviso: avisoErp };
  } catch (e) {
    return {
      resultado: `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
      aviso: avisoErp,
    };
  }
};

const estado = async (db: ReturnType<typeof pool>) => ({
  tabla: (await q(db, 'SELECT * FROM llx_integrospos_turnos ORDER BY rowid')).map(
    ({ date_creation: _a, date_modification: _b, ...resto }) => resto,
  ),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
});

let diferencias = 0;
for (const o of OPS) {
  const p = await php(o);
  const e = await erp(o);
  const sp = { ...(await estado(dbPhp)), aviso: p.aviso };
  const se = { ...(await estado(dbErpPool)), aviso: e.aviso };
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.resultado.split(':')[0] === e.resultado.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p.resultado}\n    ERP ${e.resultado}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  };
  if (igual) console.log(`  igual      ${o.nombre}: ${e.resultado}`);
  else if (o.esperada) {
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p.resultado} · ERP ${e.resultado} [${distintos.join(', ')}] — ${o.esperada}`,
    );
    if (env.DETALLE) detalle();
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}`);
    detalle();
  }
  await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
}
await dbPhp.end();
await dbErpPool.end();
rmSync(AVISO, { force: true });
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
