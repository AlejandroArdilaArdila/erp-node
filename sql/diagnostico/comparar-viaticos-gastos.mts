/**
 * Comparador de Gastos y viáticos GV2b (gastos): la API real de custom/gastosviaticos (ViaticosApi:
 * saveGasto, eliminarGasto y eliminarEvidencia, por php/viaticos-copia.php) contra erp-node
 * (GastosViaticoService, con los permisos de producción más sql/2026-12-10_viaticos-gastos.sql),
 * cada lado en su copia, con los mismos viáticos y gastos sembrados. Compara si la operación se
 * acepta, cómo queda el gasto y los montos del viático.
 *
 * El PHP no puede recibir archivos desde la línea de comandos (move_uploaded_file) y los guardaría
 * en la carpeta real del sitio: los soportes se prueban solo del lado de erp-node, en una carpeta
 * temporal (nunca en htdocs).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-gastos.mts
 *
 * SIN_GRANT=1 corre erp-node sin el script nuevo (debe fallar al escribir).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { existsSync, mkdirSync, rmSync } = await import('node:fs');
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
const { GastosViaticoRepositorio } =
  await import('../../libs/domain/src/viaticos/gastos-viatico.repositorio.js');
const { GastosViaticoService } =
  await import('../../libs/domain/src/viaticos/gastos-viatico.service.js');
const { SoportesGastoArchivos } =
  await import('../../libs/domain/src/viaticos/soportes-gasto.archivos.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { Reloj } = await import('../../libs/shared/src/index.js');

const env = process.env;
const P = 'mercaboy_prueba_viat_php';
const E = 'mercaboy_prueba_viat_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `viat-gas-${process.pid}.sql`);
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
const [A, B] = (
  await q(dbP, 'SELECT rowid FROM llx_user WHERE statut = 1 AND admin = 0 ORDER BY rowid LIMIT 2')
).map((f) => Number(f.rowid)) as [number, number];
const permisosA = [
  'show_list_viaticos',
  'view_viatico',
  'save_gasto_viatico',
  'edit_gasto_viatico',
  'delete_gasto_viatico',
  'archivo_gasto_viatico',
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
const hoja = (cond: string) =>
  q(
    dbP,
    `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND ${cond}
       AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
     ORDER BY c.codigo LIMIT 1`,
  ).then((f) => String(f[0]?.codigo));
const CUENTA = await hoja(`c.fk_grupo_cuenta NOT IN (4,6,7,8,9,10,11) AND c.codigo LIKE '5%'`);
const CUENTA_BASE = await hoja(`c.fk_grupo_cuenta IN (4,6,7,8,9,10,11) AND c.porcentaje > 0`);
const CUENTA_PADRE = String(
  (
    await q(
      dbP,
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE '5%'
         AND EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
       ORDER BY c.codigo LIMIT 1`,
    )
  )[0]?.codigo,
);
const TERCERO = Number((await q(dbP, 'SELECT MIN(rowid) AS m FROM llx_societe'))[0]?.m);

const V: Record<string, number> = {};
const sembrar = async (
  clave: string,
  o: { estado: number; apr: number; quien?: number; gastado?: number },
) => {
  const r = (await dbP.query(
    `INSERT INTO llx_gastosviaticos_solicitud_viaticos (entity, fk_solicitante, fk_aprobador, ref,
       monto_solicitado, monto_aprobado, monto_gastado, monto_extendido, descripcion, fecha_solicitud,
       fecha_aprobacion, fecha_entrega_dinero, fecha_cierre, estado, fk_egreso)
     VALUES (1, ?, 1, ?, ?, ?, ?, 0, ?, '2026-12-01 08:00:00', '2026-12-02 09:00:00', ?, ?, ?, ?)`,
    [
      o.quien ?? A,
      `VT2611-${String(Object.keys(V).length + 1).padStart(4, '0')}`,
      o.apr,
      o.apr,
      o.gastado ?? 0,
      `Viaje ${clave}`,
      o.estado >= 3 ? '2026-12-03 10:00:00' : null,
      o.estado >= 4 ? '2026-12-04 11:00:00' : null,
      o.estado,
      o.estado >= 3 ? 999990 + Object.keys(V).length : null,
    ],
  )) as unknown as [{ insertId: number }];
  V[clave] = r[0].insertId;
};
await sembrar('desA', { estado: 3, apr: 100000 });
await sembrar('desA2', { estado: 3, apr: 100000, gastado: 50000 });
await sembrar('legA', { estado: 4, apr: 100000, gastado: 50000 });
await sembrar('aprA', { estado: 2, apr: 100000 });
await sembrar('desB', { estado: 3, apr: 100000, quien: B });
await sembrar('desA3', { estado: 3, apr: 100000 });
const G: Record<string, number> = {};
const gastoSembrado = async (clave: string, viatico: number, valor: number, soportes: string[]) => {
  const r = (await dbP.query(
    `INSERT INTO llx_gastosviaticos_gastos (fk_solicitud, concepto, fecha, valor, base, evidencia,
       ubicacion, fk_cuenta_contable, fk_centro_costos, tipo_tercero, fk_tercero, gastos_sin_soporte, estado)
     VALUES (?, ?, '2026-12-05 10:20:30', ?, 0, ?, 0, ?, 0, 2, ?, 0, 1)`,
    [viatico, `Gasto ${clave}`, valor, JSON.stringify(soportes), CUENTA, TERCERO],
  )) as unknown as [{ insertId: number }];
  G[clave] = r[0].insertId;
};
await gastoSembrado('editar', V.desA2!, 30000, ['0000000000000_no-esta.jpg']);
await gastoSembrado('borrar', V.desA2!, 20000, []);
await gastoSembrado('legalizado', V.legA!, 50000, []);
await dbP.end();
copiar(P, E);

// Carpeta temporal del «sitio»: los soportes de erp-node nunca van a htdocs real.
const SITIO = join(tmpdir(), `viat-gas-sitio-${process.pid}`);
const ANEXOS = join(SITIO, 'htdocs/custom/gastosviaticos/documentos_anexos');
mkdirSync(ANEXOS, { recursive: true });
process.on('exit', () => rmSync(SITIO, { recursive: true, force: true }));

const dbFilasP = pool(P);
const dbFilasE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  E,
  env.SIN_GRANT
    ? ['sql/2026-12-10_viaticos-solicitudes.sql']
    : ['sql/2026-12-10_viaticos-solicitudes.sql', 'sql/2026-12-10_viaticos-gastos.sql'],
);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const config = {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  dolibarrDocumentsRoot: join(SITIO, 'documents'),
} as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), config);
const transacciones = new TransaccionesLegado(dbErp, dbServicios as never);
const servicio = new GastosViaticoService(
  new GastosViaticoRepositorio(dbErp),
  new SolicitudesViaticoRepositorio(dbErp),
  transacciones,
  constantes,
  new DocumentosService(
    new DocumentosRepositorio(dbErp),
    transacciones,
    constantes,
    config,
    new Reloj(),
  ),
  new SoportesGastoArchivos(config),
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
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 700)}\n      ERP ${jb.slice(0, 700)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`);
  }
};
let fallosErp = 0;
const revisarErp = (nombre: string, ok: boolean, detalle = '') => {
  if (ok) console.log(`  ✓ ${nombre} (solo erp-node)`);
  else {
    fallosErp++;
    console.log(`  ✗ ${nombre} (solo erp-node) ${detalle}`);
  }
};

const gastoFila = async (d: Pool, id: number) => {
  const [g] = await q(d, 'SELECT * FROM llx_gastosviaticos_gastos WHERE rowid = ?', [id]);
  if (!g) return null;
  return {
    viatico: g.fk_solicitud,
    concepto: g.concepto,
    dia: String(g.fecha).slice(0, 10),
    valor: Number(g.valor),
    base: Number(g.base),
    soportes: typeof g.evidencia === 'string' ? JSON.parse(g.evidencia) : g.evidencia,
    ubicacion: g.ubicacion,
    cuenta: String(g.fk_cuenta_contable),
    centro: g.fk_centro_costos,
    tipo: g.tipo_tercero,
    responsable: g.fk_tercero,
    sinSoporte: g.gastos_sin_soporte,
    estado: g.estado,
  };
};
const montos = async (d: Pool, id: number) => {
  const [v] = await q(
    d,
    'SELECT monto_gastado, monto_extendido FROM llx_gastosviaticos_solicitud_viaticos WHERE rowid = ?',
    [id],
  );
  return { gastado: Number(v?.monto_gastado), extendido: Number(v?.monto_extendido) };
};
const ultimo = async (d: Pool) =>
  Number((await q(d, 'SELECT MAX(rowid) AS m FROM llx_gastosviaticos_gastos'))[0]?.m);

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const usuarioA = { id: A, login: 'a', nombre: 'A', admin: false, entity: 1 };
const todo = () => true;
const tieneA = (p: string) => permisosA.map((x) => `gastosviaticos.solicitudes.${x}`).includes(p);
const quien = (u: number) =>
  u === 1 ? { actor: admin, tiene: todo } : { actor: usuarioA, tiene: tieneA };
const okPhp = (r: Record<string, unknown> | null) => ({
  ok: r?.status === true || r?.status === 1 || r?.success === true,
  msg: String(r?.msg ?? r?.message ?? r?.error ?? ''),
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

interface Gasto {
  usuario: number;
  viatico: number;
  idGasto?: number;
  concepto: string;
  fecha: string;
  valor: string;
  base?: string;
  cuenta: string;
  tipo: number;
  responsable: number;
}
/** El formulario del PHP manda todos los campos; erp-node, los mismos en JSON. */
async function gasto(nombre: string, g: Gasto, esperada?: string) {
  const antesP = await ultimo(dbFilasP);
  const antesE = await ultimo(dbFilasE);
  const rp = okPhp(
    php({
      accion: 'gasto',
      usuario: g.usuario,
      post: {
        id: g.viatico,
        id_gasto: g.idGasto ?? '',
        concepto: g.concepto,
        fecha: g.fecha,
        valor: g.valor,
        base: g.base ?? '',
        fk_cuenta_contable: g.cuenta,
        fk_centro_costos: '',
        responsable_tipo: String(g.tipo),
        tercero_id: g.tipo === 2 ? g.responsable : '',
        usuario_id: g.tipo === 1 ? g.responsable : '',
      },
    }),
  );
  const { actor, tiene } = quien(g.usuario);
  const datos = {
    concepto: g.concepto,
    fecha: g.fecha,
    valor: g.valor,
    base: g.base,
    cuenta: g.cuenta,
    tipoResponsable: g.tipo,
    idResponsable: g.responsable,
  };
  const re = await okErp(
    g.idGasto
      ? servicio.editar(actor, g.viatico, g.idGasto, datos, tiene)
      : servicio.crear(actor, g.viatico, datos, tiene),
  );
  const idP = g.idGasto ?? (rp.ok ? await ultimo(dbFilasP) : 0);
  const idE = g.idGasto ?? (re.ok ? await ultimo(dbFilasE) : 0);
  console.log(`    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(
    nombre,
    {
      ok: rp.ok,
      creo: (await ultimo(dbFilasP)) !== antesP,
      gasto: idP ? await gastoFila(dbFilasP, idP) : null,
      montos: await montos(dbFilasP, g.viatico),
    },
    {
      ok: re.ok,
      creo: (await ultimo(dbFilasE)) !== antesE,
      gasto: idE ? await gastoFila(dbFilasE, idE) : null,
      montos: await montos(dbFilasE, g.viatico),
    },
    esperada,
  );
  return { idP, idE };
}

async function borrarGasto(nombre: string, usuario: number, viatico: number, id: number) {
  const rp = okPhp(php({ accion: 'eliminarGasto', usuario, post: { id } }));
  const { actor, tiene } = quien(usuario);
  const re = await okErp(servicio.eliminar(actor, viatico, id, tiene));
  console.log(`    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(
    nombre,
    {
      ok: rp.ok,
      existe: (await gastoFila(dbFilasP, id)) !== null,
      montos: await montos(dbFilasP, viatico),
    },
    {
      ok: re.ok,
      existe: (await gastoFila(dbFilasE, id)) !== null,
      montos: await montos(dbFilasE, viatico),
    },
  );
}

const base = {
  usuario: A,
  concepto: 'Almuerzo',
  fecha: '2026-12-08',
  cuenta: CUENTA,
  tipo: 2,
  responsable: TERCERO,
};
console.log(
  `Gastos de viáticos (A = ${A}, B = ${B}, cuenta ${CUENTA}, con base ${CUENTA_BASE}, tercero ${TERCERO}, hoy ${HOY})`,
);
await gasto('registrar un gasto (tercero)', { ...base, viatico: V.desA!, valor: '45000' });
await gasto('registrar otro que pasa del aprobado: lo gastado de más', {
  ...base,
  viatico: V.desA!,
  concepto: 'Hotel',
  valor: '80000',
});
await gasto('responsable usuario (él mismo)', {
  ...base,
  viatico: V.desA!,
  concepto: 'Peaje',
  valor: '12000',
  tipo: 1,
  responsable: A,
});
await gasto('cuenta con base y tarifa', {
  ...base,
  viatico: V.desA!,
  concepto: 'Retención',
  valor: '2500',
  base: '100000',
  cuenta: CUENTA_BASE,
});
await gasto('en un viático aprobado sin desembolsar: rechazado', {
  ...base,
  viatico: V.aprA!,
  valor: '1000',
});
await gasto('en un legalizado: rechazado', { ...base, viatico: V.legA!, valor: '1000' });
await gasto('valor 0: rechazado', { ...base, viatico: V.desA!, valor: '0' });
await gasto('en el viático de otro sin «ver todos»: rechazado', {
  ...base,
  viatico: V.desB!,
  valor: '1000',
});
await gasto('el de otro, como administrador', {
  ...base,
  usuario: 1,
  viatico: V.desB!,
  valor: '7000',
});
await gasto(
  'cuenta con subcuentas',
  { ...base, viatico: V.desA3!, valor: '1000', cuenta: CUENTA_PADRE },
  'el PHP la acepta (el navegador solo ofrece cuentas de movimiento); erp-node la rechaza',
);
await gasto(
  'fecha futura',
  { ...base, viatico: V.desA3!, valor: '1000', fecha: '2099-01-01' },
  'el PHP la acepta (solo el calendario limita a hoy); erp-node la rechaza',
);
await gasto(
  'editar un gasto el mismo día (otro valor)',
  {
    ...base,
    viatico: V.desA2!,
    idGasto: G.editar!,
    concepto: 'Gasto editado',
    fecha: '2026-12-05',
    valor: '35000',
  },
  'el PHP lo deja marcado «sin soporte» y con ubicación 1 y centro de costos 1; erp-node conserva lo guardado',
);
await gasto(
  'editar cambiando la fecha',
  {
    ...base,
    viatico: V.desA2!,
    idGasto: G.editar!,
    concepto: 'Gasto editado',
    fecha: '2026-12-07',
    valor: '35000',
  },
  'igual que el anterior: «sin soporte», ubicación y centro en 1 en el PHP',
);
await gasto('editar en un legalizado: rechazado', {
  ...base,
  viatico: V.legA!,
  idGasto: G.legalizado!,
  concepto: 'x',
  fecha: '2026-12-05',
  valor: '1',
});
await borrarGasto('eliminar un gasto', A, V.desA2!, G.borrar!);
await borrarGasto('eliminar en un legalizado: rechazado', A, V.legA!, G.legalizado!);

// Quitar un soporte cuyo archivo ya no está (el PHP no puede borrar nada fuera del sitio real).
{
  const nombre = '0000000000000_no-esta.jpg';
  const rp = okPhp(
    php({
      accion: 'eliminarEvidencia',
      usuario: A,
      post: { id: G.editar, nombre_archivo_actual: nombre },
    }),
  );
  const re = await okErp(servicio.eliminarSoporte(usuarioA, V.desA2!, G.editar!, nombre, tieneA));
  console.log(`    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(
    'quitar un soporte cuyo archivo ya no está',
    { ok: rp.ok, soportes: (await gastoFila(dbFilasP, G.editar!))?.soportes },
    { ok: re.ok, soportes: (await gastoFila(dbFilasE, G.editar!))?.soportes },
    'el PHP responde «No se encontró la ruta del archivo.» y lo deja en la lista; erp-node lo quita',
  );
}

// ── Soportes, solo erp-node (carpeta temporal) ───────────────────────────────────────────────
{
  const idGasto = await ultimo(dbFilasE);
  const [g] = await q(
    dbFilasE,
    'SELECT fk_solicitud FROM llx_gastosviaticos_gastos WHERE rowid = ?',
    [idGasto],
  );
  const idV = Number(g?.fk_solicitud);
  const archivo = (n: string) => ({
    originalname: Buffer.from(n, 'utf8').toString('latin1'),
    buffer: Buffer.from('%PDF-1.4 prueba'),
    size: 15,
  });
  const lista = await servicio.subirSoporte(admin, idV, idGasto, archivo('Factura café.pdf'), todo);
  const nombre = lista.documentos[0]?.nombre ?? '';
  revisarErp(
    'subir un soporte: queda en la carpeta y en la lista',
    /^[0-9a-f]{13}_Factura café\.pdf$/.test(nombre) &&
      existsSync(join(ANEXOS, nombre)) &&
      lista.editable,
    JSON.stringify(lista),
  );
  const rechazo = await okErp(
    servicio.subirSoporte(admin, idV, idGasto, archivo('virus.exe'), todo),
  );
  revisarErp(
    'subir un .exe: rechazado',
    !rechazo.ok && rechazo.msg.includes('pdf, jpg'),
    rechazo.msg,
  );
  const abierto = await servicio.abrirSoporte(admin, idV, idGasto, nombre, todo);
  abierto.flujo.destroy();
  revisarErp('descargar el soporte', abierto.tamano === 15);
  const sinPermiso = await okErp(
    servicio.subirSoporte(usuarioA, V.desB!, idGasto, archivo('a.pdf'), tieneA),
  );
  revisarErp('subir en el viático de otro: rechazado', !sinPermiso.ok, sinPermiso.msg);
  const otra = await servicio.subirSoporte(admin, idV, idGasto, archivo('recibo.png'), todo);
  const segundo = otra.documentos[1]?.nombre ?? '';
  await servicio.eliminarSoporte(admin, idV, idGasto, nombre, todo);
  revisarErp(
    'quitar un soporte: sale de la lista y del disco',
    !existsSync(join(ANEXOS, nombre)) &&
      JSON.stringify((await gastoFila(dbFilasE, idGasto))?.soportes) === JSON.stringify([segundo]),
  );
  await servicio.eliminar(admin, idV, idGasto, todo);
  revisarErp('eliminar el gasto borra sus archivos', !existsSync(join(ANEXOS, segundo)));
}

console.log(
  `\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas; erp-node solo: ${fallosErp} fallos.`,
);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 || fallosErp > 0 ? 1 : 0);
