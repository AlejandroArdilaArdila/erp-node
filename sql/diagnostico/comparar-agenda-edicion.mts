/**
 * Comparador de Agenda AG2: crear, modificar, mover, marcar hecho y eliminar eventos con la clase
 * real ActionComm y la auditoría de integros de la ficha (php/agenda-copia.php) contra erp-node
 * (AgendaEdicionService con los permisos de producción), cada lado en su copia.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-agenda-edicion.mts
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
const { AgendaEdicionRepositorio } =
  await import('../../libs/domain/src/agenda/agenda-edicion.repositorio.js');
const { AgendaEdicionService } =
  await import('../../libs/domain/src/agenda/agenda-edicion.service.js');
const { TercerosRepositorio } =
  await import('../../libs/domain/src/terceros/terceros.repositorio.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_ag_php';
const E = 'mercaboy_prueba_ag_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `agenda-${process.pid}.sql`);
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
      { env: mysqlEnv },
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

// ── Siembra: un tercero activo con un contacto, dos usuarios activos; categoría y recordatorio ──
const db0 = pool(P);
const uno = async (s: string) => Number(Object.values((await q(db0, s))[0] ?? {})[0] ?? 0);
const TERCERO = await uno(
  'SELECT s.rowid FROM llx_societe s WHERE s.status = 1 ORDER BY s.rowid DESC LIMIT 1',
);
const [U1 = 1, U2 = 1] = (
  await q(db0, 'SELECT rowid FROM llx_user WHERE statut = 1 ORDER BY rowid LIMIT 2')
).map((f) => Number(f.rowid));
await db0.query(
  `INSERT INTO llx_socpeople (entity, fk_soc, firstname, lastname, statut, datec, fk_user_creat)
   VALUES (1, ?, 'Luis', 'Contacto Prueba', 1, NOW(), ?)`,
  [TERCERO, U1],
);
const CONTACTO = await uno('SELECT MAX(rowid) FROM llx_socpeople');
await db0.query('DELETE FROM llx_integros_auditoria_cambios WHERE modulo = ?', ['agenda_eventos']);
await db0.end();
copiar(P, E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, ['sql/2026-12-11_agenda-edicion.sql']);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const tr = new TercerosRepositorio(dbErp);
const terceros = {
  paraAgenda: async (id: number, entity: number, comercial: number | null) =>
    (await tr.paraAgenda({ id }, entity, comercial))[0] ?? null,
  contactosActivos: (id: number) => tr.contactosActivos(id),
  nombresPorIds: async (ids: number[]) =>
    new Map((await tr.nombresPorIds(ids)).map((f) => [f.id, f.nombre])),
  nombresContactosPorIds: async (ids: number[]) =>
    new Map((await tr.nombresContactos(ids)).map((f) => [f.id, f.nombre])),
};
const servicio = new AgendaEdicionService(
  new AgendaEdicionRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbServicios as never),
  new DirectorioUsuariosService(new UsuariosRepositorio(dbErp, {} as never)),
  terceros as never,
  new Reloj(),
);
const admin = { id: U1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (funcion: string, datos: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/agenda-copia.php',
    ],
    {
      env: { ...env, COPIA: P, PETICION: JSON.stringify({ funcion, usuario: U1, datos }) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()} ${r.stdout.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
    resultado: number;
    id: number;
    error: string;
  };
};
const erp = <T,>(p: Promise<T>) =>
  p.then(
    (r) => r,
    (e: { getResponse?: () => { error: string } }) => ({
      error: e.getResponse?.().error ?? String(e),
      detalle: JSON.stringify(e.getResponse?.() ?? null),
    }),
  );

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
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 2500)}\n      ERP ${jb.slice(0, 2500)}`);
  }
};
const evento = async (d: Pool, id: number) =>
  (
    await q(
      d,
      `SELECT ref, code, fk_action, label, datep, datep2, durationp, fulldayevent, percent, priority,
              location, fk_soc, fk_contact, fk_user_author, fk_user_action, fk_user_mod, note,
              transparency, entity, fk_element, elementtype, status, event_paid
         FROM llx_actioncomm WHERE id = ?`,
      [id],
    )
  )[0] ?? null;
const recursos = async (d: Pool, id: number) =>
  (
    await q(
      d,
      `SELECT element_type, fk_element, mandatory, transparency, answer_status
         FROM llx_actioncomm_resources WHERE fk_actioncomm = ? ORDER BY element_type, fk_element`,
      [id],
    )
  ).map((f) => Object.values(f));
const auditoria = async (d: Pool, id: number) =>
  (
    await q(
      d,
      `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE modulo = 'agenda_eventos' AND fk_element = ?
         ORDER BY rowid`,
      [id],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown }));

const base = {
  tipo: 'AC_RDV',
  titulo: 'Reunión de seguimiento',
  todoElDia: false,
  inicio: '2026-12-15 09:00:00',
  fin: '2026-12-15 10:30:00',
  porcentaje: 0,
  prioridad: 0,
  lugar: 'Sala de juntas',
  idTercero: TERCERO,
  idContacto: CONTACTO,
  asignados: [U1, U2],
  nota: 'Llevar el informe',
};
const sinFecha = (s: string) => s.slice(0, 16);

console.log(`Tercero ${TERCERO}, contacto ${CONTACTO}, usuarios ${U1} y ${U2}`);
const casos: Array<[string, Record<string, unknown>]> = [
  ['reunión con tercero, contacto y dos asignados', base],
  [
    'todo el día, varios días, sin tercero',
    {
      ...base,
      tipo: 'AC_OTH',
      titulo: 'Feria',
      todoElDia: true,
      inicio: '2026-12-16 00:00:00',
      fin: '2026-12-18 23:59:59',
      porcentaje: -1,
      idTercero: null,
      idContacto: null,
      asignados: [U1],
      lugar: '',
      nota: '',
    },
  ],
  [
    'llamada sin fin, en curso',
    {
      ...base,
      tipo: 'AC_TEL',
      titulo: 'Llamar al cliente',
      fin: null,
      porcentaje: 40,
      idContacto: null,
      asignados: [U2],
    },
  ],
];
const ids: number[] = [];
console.log('\n1. Crear');
for (const [nombre, d] of casos) {
  const a = php('crear', d);
  const b = await erp(
    servicio.crear(admin, todo, {
      ...d,
      inicio: d.todoElDia ? String(d.inicio).slice(0, 10) : sinFecha(String(d.inicio)),
      fin: d.fin ? (d.todoElDia ? String(d.fin).slice(0, 10) : sinFecha(String(d.fin))) : null,
    }),
  );
  const idE = 'id' in b ? b.id : 0;
  if (!idE) console.log('      error ERP:', JSON.stringify(b));
  comparar(`${nombre}: mismo id`, a.id, idE);
  ids.push(a.id);
  comparar(`${nombre}: evento`, await evento(dbP, a.id), await evento(dbE, idE));
  comparar(`${nombre}: asignados`, await recursos(dbP, a.id), await recursos(dbE, idE));
  comparar(`${nombre}: auditoría`, await auditoria(dbP, a.id), await auditoria(dbE, idE));
}
const [R1 = 0, R2 = 0, R3 = 0] = ids;

console.log('\n2. Modificar');
const cambio = {
  ...base,
  id: R1,
  titulo: 'Reunión de cierre',
  inicio: '2026-12-15 14:00:00',
  fin: '2026-12-15 15:00:00',
  lugar: 'Oficina',
  idContacto: null,
  asignados: [U2, U1],
  nota: 'Cambió la hora',
};
php('editar', cambio);
const { id: _id, ...sinId } = cambio;
const bEd = await erp(
  servicio.editar(admin, todo, R1, {
    ...sinId,
    inicio: '2026-12-15 14:00',
    fin: '2026-12-15 15:00',
  }),
);
if (!('id' in bEd)) console.log('      error ERP:', JSON.stringify(bEd));
comparar('evento', await evento(dbP, R1), await evento(dbE, R1));
comparar('asignados', await recursos(dbP, R1), await recursos(dbE, R1));
comparar('auditoría', await auditoria(dbP, R1), await auditoria(dbE, R1));

console.log('\n3. Mover (arrastrar)');
php('mover', { id: R1, inicio: '2026-12-17 08:00:00', fin: '2026-12-17 09:00:00' });
await erp(servicio.mover(admin, todo, R1, { inicio: '2026-12-17 08:00', fin: '2026-12-17 09:00' }));
comparar('evento', await evento(dbP, R1), await evento(dbE, R1));
comparar('auditoría', await auditoria(dbP, R1), await auditoria(dbE, R1));

console.log('\n4. Marcar hecho');
php('porcentaje', { id: R3, porcentaje: 100 });
await erp(servicio.marcarHecho(admin, todo, R3, { hecho: true }));
comparar('evento', await evento(dbP, R3), await evento(dbE, R3));
comparar('auditoría', await auditoria(dbP, R3), await auditoria(dbE, R3));

console.log('\n5. Correcciones');
const bFin = await erp(
  servicio.crear(admin, todo, {
    ...base,
    inicio: '2026-12-15 10:00',
    fin: '2026-12-15 09:00',
  }),
);
const aFin = php('crear', { ...base, inicio: '2026-12-15 10:00:00', fin: '2026-12-15 09:00:00' });
comparar(
  'fin antes del inicio',
  aFin.resultado > 0 ? 'creado' : aFin.error,
  'error' in bFin ? bFin.error : 'creado',
  'ActionComm::create iguala el fin al inicio sin avisar; erp-node lo rechaza',
);
const bTer = await erp(
  servicio.crear(admin, todo, { ...base, idTercero: 999999, idContacto: null }),
);
comparar(
  'tercero inexistente',
  'creado',
  'error' in bTer ? bTer.error : 'creado',
  'el ERP clásico guarda el id que llegue; erp-node exige un tercero activo',
);

console.log('\n6. Eliminar');
await dbP.query(
  'INSERT INTO llx_actioncomm_reminder (entity, fk_actioncomm, fk_user, typeremind, offsetvalue, offsetunit, status, dateremind) VALUES (1, ?, ?, ?, 10, ?, 0, NOW())',
  [R2, U1, 'browser', 'i'],
);
await dbE.query(
  'INSERT INTO llx_actioncomm_reminder (entity, fk_actioncomm, fk_user, typeremind, offsetvalue, offsetunit, status, dateremind) VALUES (1, ?, ?, ?, 10, ?, 0, NOW())',
  [R2, U1, 'browser', 'i'],
);
const a6 = php('eliminar', { id: R2 });
const b6 = await erp(servicio.eliminar(admin, todo, R2));
comparar('respuesta', a6.resultado > 0, 'id' in b6);
comparar('evento', await evento(dbP, R2), await evento(dbE, R2));
comparar(
  'asignados y recordatorios',
  [
    await recursos(dbP, R2),
    (
      await q(dbP, 'SELECT COUNT(*) AS n FROM llx_actioncomm_reminder WHERE fk_actioncomm = ?', [
        R2,
      ])
    )[0]?.n,
  ],
  [
    await recursos(dbE, R2),
    (
      await q(dbE, 'SELECT COUNT(*) AS n FROM llx_actioncomm_reminder WHERE fk_actioncomm = ?', [
        R2,
      ])
    )[0]?.n,
  ],
);
comparar('auditoría', await auditoria(dbP, R2), await auditoria(dbE, R2));

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
