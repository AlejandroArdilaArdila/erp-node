/**
 * Comparador de Gastos y viáticos GV2a (solicitudes): la API real de custom/gastosviaticos
 * (ViaticosApi: nuevoViatico, actualizarViatico y borrarViatico, por php/viaticos-copia.php) contra
 * erp-node (SolicitudesViaticoService, con los permisos de producción más
 * sql/2026-12-10_viaticos-solicitudes.sql), cada lado en su copia, con los mismos viáticos
 * sembrados. Compara si la operación se acepta y cómo queda la fila.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-solicitudes.mts
 *
 * SIN_GRANT=1 corre erp-node sin el script nuevo (debe fallar al escribir).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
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
const { SolicitudesViaticoRepositorio } =
  await import('../../libs/domain/src/viaticos/solicitudes-viatico.repositorio.js');
const { SolicitudesViaticoService } =
  await import('../../libs/domain/src/viaticos/solicitudes-viatico.service.js');
const { Reloj } = await import('../../libs/shared/src/index.js');

const env = process.env;
const P = 'mercaboy_prueba_viat_php';
const E = 'mercaboy_prueba_viat_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `viat-sol-${process.pid}.sql`);
const copiar = (de: string, a: string) => {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${de} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${a}; CREATE DATABASE ${a} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${a} < ${volcado}`], { env: mysqlEnv });
  rmSync(volcado);
};
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}; DROP DATABASE IF EXISTS ${E}`],
      {
        env: mysqlEnv,
      },
    );
  }
};
process.on('exit', limpiar);
copiar(ORIGEN, P);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];

// ── Siembra (en la copia PHP; luego se copia a la de erp-node) ──────────────────────────────
const dbP = pool(P);
await dbP.query(`DELETE FROM llx_const WHERE name = 'GASTOS_VIATICOS_MASCARA'`);
await dbP.query(
  `INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('GASTOS_VIATICOS_MASCARA', 1, 'VT{yy}{mm}-{0000}', 'chaine', 0)`,
);
const [A, B] = (
  await q(dbP, 'SELECT rowid FROM llx_user WHERE statut = 1 AND admin = 0 ORDER BY rowid LIMIT 2')
).map((f) => Number(f.rowid)) as [number, number];
const permisosA = [
  'show_list_viaticos',
  'view_viatico',
  'create_viatico',
  'edit_viatico',
  'delete_viatico',
];
await dbP.query(
  `DELETE FROM llx_user_rights WHERE fk_user = ? AND fk_id IN
  (SELECT id FROM llx_rights_def WHERE module = 'gastosviaticos')`,
  [A],
);
for (const p of permisosA) {
  await dbP.query(
    `INSERT INTO llx_user_rights (entity, fk_user, fk_id)
     SELECT 1, ?, id FROM llx_rights_def WHERE module = 'gastosviaticos' AND subperms = ?`,
    [A, p],
  );
}
const V: Record<string, number> = {};
const sembrar = async (
  clave: string,
  o: {
    estado: number;
    sol: number;
    apr?: number;
    quien?: number;
    entity?: number;
    egreso?: number;
  },
) => {
  const r = (await dbP.query(
    `INSERT INTO llx_gastosviaticos_solicitud_viaticos (entity, fk_solicitante, fk_aprobador, ref,
       monto_solicitado, monto_aprobado, descripcion, fecha_solicitud, fecha_aprobacion,
       fecha_entrega_dinero, fecha_cierre, estado, fk_egreso)
     VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-01 08:00:00', ?, ?, ?, ?, ?)`,
    [
      o.entity ?? 1,
      o.quien ?? A,
      o.estado >= 2 ? 1 : null,
      `VT2611-${String(Object.keys(V).length + 1).padStart(4, '0')}`,
      o.sol,
      o.apr ?? 0,
      `Viaje ${clave}`,
      o.estado >= 2 ? '2026-12-02 09:00:00' : null,
      o.estado >= 3 ? '2026-12-03 10:00:00' : null,
      o.estado >= 4 ? '2026-12-04 11:00:00' : null,
      o.estado,
      o.egreso ?? null,
    ],
  )) as unknown as [{ insertId: number }];
  V[clave] = r[0].insertId;
};
await sembrar('solicitadoA', { estado: 1, sol: 500000 });
await sembrar('borradorA', { estado: 0, sol: 0 });
await sembrar('borradorA2', { estado: 0, sol: 0 });
await sembrar('aprobadoA', { estado: 2, sol: 300000, apr: 250000 });
await sembrar('desembolsadoA', { estado: 3, sol: 400000, apr: 400000, egreso: 999999 });
await sembrar('desembolsadoA2', { estado: 3, sol: 400000, apr: 400000, egreso: 999997 });
await sembrar('desembolsadoA3', { estado: 3, sol: 400000, apr: 400000, egreso: 999996 });
await sembrar('legalizadoA', { estado: 4, sol: 200000, apr: 200000, egreso: 999998 });
await sembrar('anuladoA', { estado: 5, sol: 100000 });
await sembrar('solicitadoB', { estado: 1, sol: 150000, quien: B });
await sembrar('otraEntidad', { estado: 1, sol: 90000, entity: 2 });
await sembrar('aprobadoB', { estado: 2, sol: 80000, apr: 80000, quien: B });
await dbP.end();
copiar(P, E);

const dbFilasP = pool(P);
const dbFilasE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  E,
  env.SIN_GRANT ? [] : ['sql/2026-12-10_viaticos-solicitudes.sql'],
);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const servicio = new SolicitudesViaticoService(
  new SolicitudesViaticoRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbServicios as never),
  constantes,
  new Reloj(),
);

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/viaticos-copia.php',
    ],
    { env: { ...env, COPIA: P, OPERACION: JSON.stringify(o) }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as Record<
    string,
    unknown
  >;
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 600)}\n      ERP ${jb.slice(0, 600)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`);
  }
};

const dia = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const fila = async (d: Pool, id: number) => {
  const [f] = await q(d, 'SELECT * FROM llx_gastosviaticos_solicitud_viaticos WHERE rowid = ?', [
    id,
  ]);
  if (!f) return null;
  return {
    ref: f.ref,
    entity: f.entity,
    estado: f.estado,
    solicitante: f.fk_solicitante,
    aprobador: f.fk_aprobador,
    sol: f.monto_solicitado,
    apr: f.monto_aprobado,
    ext: f.monto_extendido,
    descripcion: f.descripcion,
    fechas: [f.fecha_solicitud, f.fecha_aprobacion, f.fecha_entrega_dinero, f.fecha_cierre].map(
      dia,
    ),
  };
};
const ultimo = async (d: Pool) =>
  Number((await q(d, 'SELECT MAX(rowid) AS m FROM llx_gastosviaticos_solicitud_viaticos'))[0]?.m);

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const usuarioA = { id: A, login: 'a', nombre: 'A', admin: false, entity: 1 };
const todo = () => true;
const tieneA = (p: string) => permisosA.map((x) => `gastosviaticos.solicitudes.${x}`).includes(p);
const quien = (u: number) =>
  u === 1 ? { actor: admin, tiene: todo } : { actor: usuarioA, tiene: tieneA };
const okPhp = (r: Record<string, unknown>) => ({
  ok: r.status === true || r.status === 1,
  msg: String(r.msg ?? r.error ?? ''),
});
const okErp = async (p: Promise<unknown>) =>
  p.then(
    () => ({ ok: true, msg: '' }),
    (e: { getResponse?: () => { error: string }; message?: string }) => ({
      ok: false,
      msg: e.getResponse?.().error ?? String(e.message ?? e),
    }),
  );
const HOY = new Date().toLocaleDateString('sv-SE');

interface Nuevo {
  usuario: number;
  solicitante?: number;
  sol: string;
  apr?: string;
  desc: string;
  fSol?: string;
  fApr?: string;
  estado: number;
}
async function nuevo(nombre: string, n: Nuevo, esperada?: string) {
  const antesP = await ultimo(dbFilasP);
  const antesE = await ultimo(dbFilasE);
  const rp = okPhp(
    php({
      accion: 'nuevo',
      usuario: n.usuario,
      post: {
        solicitante_nombre: n.solicitante ?? '',
        monto_solicitado: n.sol,
        monto_aprobado: n.apr ?? '',
        descripcion: n.desc,
        fecha_solicitud: n.fSol ?? '',
        fecha_aprobacion: n.fApr ?? '',
        estado: n.estado,
      },
    }),
  );
  const { actor, tiene } = quien(n.usuario);
  const re = await okErp(
    servicio.crear(
      actor,
      {
        idSolicitante: n.solicitante,
        montoSolicitado: n.sol,
        montoAprobado: n.apr,
        descripcion: n.desc,
        fechaSolicitud: n.fSol,
        fechaAprobacion: n.fApr,
        estado: n.estado,
      },
      tiene,
    ),
  );
  const fp = rp.ok ? await fila(dbFilasP, await ultimo(dbFilasP)) : null;
  const fe = re.ok ? await fila(dbFilasE, await ultimo(dbFilasE)) : null;
  console.log(`    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(
    nombre,
    { ok: rp.ok, fila: fp, creo: (await ultimo(dbFilasP)) !== antesP },
    {
      ok: re.ok,
      fila: fe,
      creo: (await ultimo(dbFilasE)) !== antesE,
    },
    esperada,
  );
}

interface Cambio {
  usuario: number;
  id: number;
  solicitante?: number;
  sol?: string;
  apr?: string;
  desc?: string;
  fApr?: string;
  estado?: number;
}
/** El formulario del PHP manda todos los campos con lo que ya tiene; erp-node, solo lo que cambia. */
async function actualizar(nombre: string, c: Cambio, esperada?: string) {
  const [v] = await q(
    dbFilasP,
    'SELECT * FROM llx_gastosviaticos_solicitud_viaticos WHERE rowid = ?',
    [c.id],
  );
  const rp = okPhp(
    php({
      accion: 'actualizar',
      usuario: c.usuario,
      post: {
        id: c.id,
        solicitante_nombre: c.solicitante ?? v?.fk_solicitante,
        monto_solicitado: c.sol ?? v?.monto_solicitado,
        monto_aprobado: c.apr ?? v?.monto_aprobado,
        descripcion: c.desc ?? v?.descripcion,
        fecha_solicitud: dia(v?.fecha_solicitud) ?? '',
        fecha_aprobacion: c.fApr ?? dia(v?.fecha_aprobacion) ?? '',
        fecha_entrega_dinero: dia(v?.fecha_entrega_dinero) ?? '',
        fecha_cierre: dia(v?.fecha_cierre) ?? '',
        estado: c.estado ?? v?.estado,
      },
    }),
  );
  const { actor, tiene } = quien(c.usuario);
  const re = await okErp(
    servicio.editar(
      actor,
      c.id,
      {
        idSolicitante: c.solicitante,
        montoSolicitado: c.sol,
        montoAprobado: c.apr,
        descripcion: c.desc,
        fechaAprobacion: c.fApr,
        estado: c.estado,
      },
      tiene,
    ),
  );
  console.log(`    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(
    nombre,
    { ok: rp.ok, fila: await fila(dbFilasP, c.id) },
    { ok: re.ok, fila: await fila(dbFilasE, c.id) },
    esperada,
  );
}

async function borrar(nombre: string, usuario: number, id: number, esperada?: string) {
  const rp = okPhp(php({ accion: 'borrar', usuario, post: { id } }));
  const { actor, tiene } = quien(usuario);
  const re = await okErp(servicio.eliminar(actor, id, tiene));
  console.log(`    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(
    nombre,
    { ok: rp.ok, existe: (await fila(dbFilasP, id)) !== null },
    { ok: re.ok, existe: (await fila(dbFilasE, id)) !== null },
    esperada,
  );
}

console.log(`Solicitudes de viáticos (A = ${A}, B = ${B}, hoy ${HOY})`);
await nuevo('crear solicitado a nombre de B (admin)', {
  usuario: 1,
  solicitante: B,
  sol: '300000',
  desc: 'Viaje a Cali',
  fSol: '2026-12-05',
  estado: 1,
});
await nuevo('crear a nombre de B sin «a nombre de otros»: queda de A', {
  usuario: A,
  solicitante: B,
  sol: '120000',
  desc: 'Taxi aeropuerto',
  estado: 1,
});
await nuevo('crear aprobado sin «Aprobar»: rechazado', {
  usuario: A,
  sol: '120000',
  apr: '100000',
  desc: 'x',
  fApr: HOY,
  estado: 2,
});
await nuevo('crear aprobado (admin)', {
  usuario: 1,
  sol: '500000',
  apr: '450000',
  desc: 'Feria',
  fSol: '2026-12-05',
  fApr: '2026-12-06',
  estado: 2,
});
await nuevo(
  'crear aprobado por más de lo solicitado',
  { usuario: 1, sol: '100000', apr: '200000', desc: 'x', fApr: HOY, estado: 2 },
  'el PHP lo acepta; erp-node exige aprobado ≤ solicitado',
);
await nuevo(
  'crear borrador',
  { usuario: A, sol: '0', desc: 'Borrador', estado: 0 },
  'el PHP le pone fecha de aprobación, entrega y cierre de hoy; erp-node las deja vacías',
);
await nuevo('crear solicitado en cero: rechazado', { usuario: A, sol: '0', desc: 'x', estado: 1 });
await nuevo('crear desembolsado: rechazado', {
  usuario: 1,
  sol: '1000',
  apr: '1000',
  desc: 'x',
  estado: 3,
});

await actualizar('aprobar un solicitado (admin)', {
  usuario: 1,
  id: V.solicitadoA,
  apr: '400000',
  fApr: '2026-12-03',
  estado: 2,
});
await actualizar('editar el de otro sin «ver todos»: rechazado', {
  usuario: A,
  id: V.solicitadoB,
  desc: 'Mío',
});
await actualizar(
  'editar un borrador sin cambiarle el estado',
  { usuario: A, id: V.borradorA, desc: 'Borrador corregido', sol: '80000' },
  'el PHP responde «Estado no válido.»; erp-node lo guarda',
);
await actualizar('pasar el borrador a solicitado', {
  usuario: A,
  id: V.borradorA2,
  sol: '90000',
  estado: 1,
});
await actualizar('anular sin el permiso: rechazado', { usuario: A, id: V.aprobadoA, estado: 5 });
await actualizar(
  'anular un aprobado (admin)',
  { usuario: 1, id: V.aprobadoA, estado: 5 },
  'el PHP no deja anular un viático sin desembolsar («Para desembolsar usa el botón…», porque 5 ≥ 3); erp-node lo anula con fecha de cierre hoy',
);
await actualizar(
  'anular un desembolsado: rechazado',
  { usuario: 1, id: V.desembolsadoA, estado: 5 },
  'el PHP responde el error pero deja el viático anulado (guarda el estado antes de validar); erp-node no cambia nada',
);
await actualizar('cambiar el aprobado de un desembolsado: rechazado', {
  usuario: 1,
  id: V.desembolsadoA2,
  apr: '350000',
});
await actualizar('editar la descripción de un desembolsado', {
  usuario: 1,
  id: V.desembolsadoA3,
  desc: 'Viaje con soportes',
});
await actualizar('editar un legalizado: rechazado', { usuario: 1, id: V.legalizadoA, desc: 'x' });
await actualizar('editar un anulado: rechazado', { usuario: 1, id: V.anuladoA, desc: 'x' });
await actualizar('volver un aprobado a solicitado: rechazado', {
  usuario: 1,
  id: V.aprobadoB,
  estado: 1,
});
await actualizar(
  'editar el de otra entidad',
  { usuario: 1, id: V.otraEntidad, desc: 'Cambiado' },
  'el PHP no revisa la entidad; erp-node responde que no existe',
);

await borrar('eliminar el de otro sin «ver todos»: rechazado', A, V.solicitadoB);
await borrar('eliminar un desembolsado: rechazado', 1, V.desembolsadoA2);
await borrar('eliminar un legalizado: rechazado', 1, V.legalizadoA);
await borrar('eliminar un anulado: rechazado', 1, V.anuladoA);
await borrar('eliminar un aprobado propio', A, V.solicitadoA);
await borrar('eliminar uno de B (admin)', 1, V.solicitadoB);

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
