/**
 * Comparador de inmuebles, vehículos y pólizas de los activos fijos: integros
 * (php/activos-fijos-copia.php con saveInmuebleSF, saveVehiculoSF y savePolizaSF, con el cuerpo
 * que arman listInmuebles.js, listVehiculos.js y listPolizas.js) contra erp-node
 * (ActivosRegistrosService), cada uno en su COPIA de mercaboy, con los mismos pasos en el mismo
 * orden. erp-node corre con el usuario MySQL limitado (permisos de producción más
 * sql/2026-12-07_activos-registros.sql).
 *
 * Pasos que se comparan (todas las columnas salvo fechas de creación y la auditoría campo por
 * campo):
 *   1-3. Crear un inmueble, un vehículo y una póliza con todos sus datos.
 *   4-6. Editar cada uno (dirección e inactivar; color y fecha de licencia; monto y fin).
 *   7.   Guardar el vehículo sin cambios (ninguno audita).
 *   8.   Crear un vehículo sin fechas: integros guarda la de hoy; erp-node NULL (esperado).
 * Pasos de comportamiento (al final, porque los lados ya no quedan iguales):
 *   9.   Vehículo sin modelo: integros falla («Error creando el vehículo»); erp-node lo crea.
 *  10.   Placa repetida: integros la crea; erp-node responde 409.
 *  11.   Póliza sin vigencia: integros pone hoy; erp-node responde 400.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-activos-registros.mts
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
const { ActivosRegistrosRepositorio } =
  await import('../../libs/domain/src/contabilidad/activos-registros.repositorio.js');
const { ActivosRegistrosService } =
  await import('../../libs/domain/src/contabilidad/activos-registros.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_afr_php';
const COPIA_ERP = 'mercaboy_prueba_afr_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };

let limitadoCreado: { usuario: string } | null = null;
process.on('exit', () => {
  for (const c of [COPIA_PHP, COPIA_ERP]) {
    try {
      execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${c}`], {
        env: mysqlEnv,
      });
    } catch {
      console.error(`No se pudo borrar ${c}: bórrela a mano.`);
    }
  }
  if (limitadoCreado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoCreado.usuario);
  rmSync(join(tmpdir(), 'documentos-prueba-activos'), { recursive: true, force: true });
});

const volcar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `afr-cmp-${process.pid}.sql`);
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
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

function php(accion: string, cuerpo: Record<string, unknown>): { ok: boolean; r?: unknown } {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/activos-fijos-copia.php'],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        ENTRADA: JSON.stringify({ usuario: 1, accion, cuerpo }),
      },
      encoding: 'utf8',
    },
  );
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(linea) as { ok: boolean; r?: unknown };
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}

volcar('mercaboy', COPIA_PHP);
const dbPhp = pool(COPIA_PHP);
volcar(COPIA_PHP, COPIA_ERP);
const dbErpRoot = pool(COPIA_ERP);

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-07_activos-registros.sql',
]);
limitadoCreado = limitado;
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const servicio = new ActivosRegistrosService(
  new ActivosRegistrosRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbErpServicios as never),
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Bogota' });

let fallas = 0;
let esperadas = 0;
const ok = (nombre: string) => console.log(`  igual      ${nombre}`);
const mal = (nombre: string, detalle: unknown) => {
  fallas++;
  console.log(`  DIFERENTE  ${nombre}\n${JSON.stringify(detalle, null, 1).slice(0, 3000)}`);
};
const esperada = (nombre: string) => {
  esperadas++;
  console.log(`  esperada   ${nombre}`);
};

const TABLAS = {
  inmuebles: 'llx_integros_activosfijosinmuebles',
  vehiculos: 'llx_integros_activosfijosvehiculos',
  polizas: 'llx_integros_polizas',
} as const;
type Tipo = keyof typeof TABLAS;
const filas = async (db: Pool, tipo: Tipo) =>
  (await q(db, `SELECT * FROM ${TABLAS[tipo]} ORDER BY rowid`)).map((o) => {
    const { date_creation: _c, tms: _t, ...resto } = o;
    return resto;
  });
const auditoria = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_user, cambios
         FROM llx_integros_auditoria_cambios
        WHERE modulo IN ('activos_inmuebles', 'activos_vehiculos', 'activos_polizas')
        ORDER BY rowid`,
    )
  ).map((o) => ({
    ...o,
    cambios: JSON.parse(String(o.cambios)) as Array<{ campo: string }>,
  }));

/** Esperado: el vehículo sin fechas (integros pone hoy; erp-node NULL). */
const sinFechas = new Set<number>();
const FECHAS_VEH = ['fecha_matricula', 'fecha_licencia_transito'];

async function comparar(paso: string): Promise<void> {
  for (const tipo of Object.keys(TABLAS) as Tipo[]) {
    const [p, e] = [await filas(dbPhp, tipo), await filas(dbErpRoot, tipo)];
    const dif: unknown[] = [];
    if (p.length !== e.length) dif.push({ cantidad: [p.length, e.length] });
    p.forEach((x, i) => {
      const y = e[i] ?? {};
      for (const k of Object.keys(x)) {
        if (String(x[k]) === String(y[k])) continue;
        if (
          tipo === 'vehiculos' &&
          sinFechas.has(Number(x.rowid)) &&
          FECHAS_VEH.includes(k) &&
          x[k] === hoy &&
          y[k] === null
        ) {
          esperadas++;
          continue;
        }
        dif.push({ id: x.rowid, k, integros: x[k], erp: y[k] });
      }
    });
    if (dif.length) mal(`${paso}: ${tipo}`, dif);
    else ok(`${paso}: ${tipo} (${p.length})`);
  }
  const [ap, ae] = [await auditoria(dbPhp), await auditoria(dbErpRoot)];
  const dif: unknown[] = [];
  if (ap.length !== ae.length) dif.push({ registros: [ap.length, ae.length] });
  ap.forEach((x, i) => {
    const y = ae[i];
    if (!y) return;
    for (const k of ['modulo', 'card', 'elementtype', 'fk_element', 'fk_user'] as const) {
      if (String(x[k]) !== String(y[k])) dif.push({ registro: i, k, integros: x[k], erp: y[k] });
    }
    const quitarEsperadas = (c: Array<{ campo: string }>) =>
      x.modulo === 'activos_vehiculos' && sinFechas.has(Number(x.fk_element))
        ? c.filter((z) => !FECHAS_VEH.includes(z.campo))
        : c;
    const [cx, cy] = [quitarEsperadas(x.cambios), quitarEsperadas(y.cambios)];
    if (cx.length !== x.cambios.length) esperadas++;
    if (JSON.stringify(cx) !== JSON.stringify(cy)) {
      dif.push({ registro: i, integros: x.cambios, erp: y.cambios });
    }
  });
  if (dif.length) mal(`${paso}: auditoría`, dif);
  else ok(`${paso}: auditoría (${ap.length} registros)`);
}

/** Corre el paso en los dos lados; integros debe responder status 0. */
async function paso(
  nombre: string,
  accion: string,
  tipo: Tipo,
  id: number,
  cuerpoPhp: Record<string, unknown>,
  cuerpoErp: Record<string, unknown>,
): Promise<number> {
  const p = php(accion, { rowid: id, ...cuerpoPhp });
  const r = p.r as { status: number; msg: string; rowid?: number | string };
  if (!p.ok || r.status !== 0) throw new Error(`${nombre}: integros falló ${JSON.stringify(p)}`);
  const e =
    id === 0
      ? await servicio.crear(actor, tipo, cuerpoErp)
      : await servicio.actualizar(actor, tipo, id, cuerpoErp);
  if (e.mensaje.replace(/\.$/, '') !== r.msg) {
    mal(`${nombre}: mensaje`, { integros: r.msg, erp: e.mensaje });
  }
  await comparar(nombre);
  return e.registro.id;
}

console.log('Comparando inmuebles, vehículos y pólizas…');
const inm = {
  ref: 'MI-050-12345',
  notaria: 'Notaría 5 de Cali',
  direccion: 'Cra 1 # 2-3',
  descripcion: 'Bodega <b>norte</b>',
};
const idInm = await paso(
  '1 crear inmueble',
  'guardarInmueble',
  'inmuebles',
  0,
  { ...inm, status: 1 },
  { ...inm, activo: true },
);
const veh = {
  ref: 'ABC-123',
  marca: 'Chevrolet',
  modelo: '2024',
  cilindraje: '1600',
  color: 'Blanco',
};
const idVeh = await paso(
  '2 crear vehículo',
  'guardarVehiculo',
  'vehiculos',
  0,
  {
    ...veh,
    numero_matricula: 'M-1002',
    fecha_matricula: '2024-02-01',
    fecha_licencia_transito: '2024-02-15',
    status: 1,
  },
  {
    ...veh,
    numeroMatricula: 'M-1002',
    fechaMatricula: '2024-02-01',
    fechaLicencia: '2024-02-15',
    activo: true,
  },
);
const pol = { ref: 'POL-77', aseguradora: 'Seguros SA', descripcion: 'Todo riesgo' };
const idPol = await paso(
  '3 crear póliza',
  'guardarPoliza',
  'polizas',
  0,
  {
    ...pol,
    monto_asegurado: 85000000.5,
    fecha_inicial: '2026-01-01',
    fecha_final: '2026-12-31',
    status: 1,
  },
  {
    ...pol,
    montoAsegurado: 85000000.5,
    fechaInicial: '2026-01-01',
    fechaFinal: '2026-12-31',
    activo: true,
  },
);
await paso(
  '4 editar inmueble',
  'guardarInmueble',
  'inmuebles',
  idInm,
  { ...inm, direccion: 'Calle 9 # 8-7', status: 0 },
  { ...inm, direccion: 'Calle 9 # 8-7', activo: false },
);
const veh2 = { ...veh, color: 'Rojo' };
await paso(
  '5 editar vehículo',
  'guardarVehiculo',
  'vehiculos',
  idVeh,
  {
    ...veh2,
    numero_matricula: 'M-1002',
    fecha_matricula: '2024-02-01',
    fecha_licencia_transito: '2025-03-01',
    status: 1,
  },
  {
    ...veh2,
    numeroMatricula: 'M-1002',
    fechaMatricula: '2024-02-01',
    fechaLicencia: '2025-03-01',
    activo: true,
  },
);
await paso(
  '6 editar póliza',
  'guardarPoliza',
  'polizas',
  idPol,
  {
    ...pol,
    monto_asegurado: 90000000,
    fecha_inicial: '2026-01-01',
    fecha_final: '2027-01-31',
    status: 1,
  },
  {
    ...pol,
    montoAsegurado: '90000000',
    fechaInicial: '2026-01-01',
    fechaFinal: '2027-01-31',
    activo: true,
  },
);
await paso(
  '7 vehículo sin cambios',
  'guardarVehiculo',
  'vehiculos',
  idVeh,
  {
    ...veh2,
    numero_matricula: 'M-1002',
    fecha_matricula: '2024-02-01',
    fecha_licencia_transito: '2025-03-01',
    status: 1,
  },
  {
    ...veh2,
    numeroMatricula: 'M-1002',
    fechaMatricula: '2024-02-01',
    fechaLicencia: '2025-03-01',
    activo: true,
  },
);
{
  const p = php('guardarVehiculo', {
    rowid: 0,
    ref: 'DEF-456',
    marca: 'Renault',
    modelo: '2020',
    cilindraje: '',
    color: '',
    numero_matricula: '',
    fecha_matricula: '',
    fecha_licencia_transito: '',
    status: 1,
  });
  const idPhp = Number((p.r as { rowid?: number | string }).rowid);
  sinFechas.add(idPhp);
  const e = await servicio.crear(actor, 'vehiculos', {
    ref: 'DEF-456',
    marca: 'Renault',
    modelo: '2020',
  });
  if (e.registro.id !== idPhp) mal('8: id', { integros: idPhp, erp: e.registro.id });
  await comparar('8 vehículo sin fechas (esperado: hoy vs NULL)');
}

// ---------------------------------------------------------------- comportamiento
{
  const p = php('guardarVehiculo', { rowid: 0, ref: 'GHI-789', modelo: '', status: 1 });
  const r = p.r as { status: number; msg: string };
  const e = await servicio.crear(actor, 'vehiculos', { ref: 'GHI-789', modelo: '' });
  if (r.status === 1 && e.registro.modelo === null)
    esperada(`9 sin modelo: integros «${r.msg}», erp-node lo crea`);
  else mal('9 sin modelo', { integros: r, erp: e.registro });
}
{
  const p = php('guardarVehiculo', { rowid: 0, ref: 'abc 123', modelo: '2021', status: 1 });
  const r = p.r as { status: number };
  const e = await servicio.crear(actor, 'vehiculos', { ref: 'abc 123', modelo: 2021 }).then(
    () => '',
    (x: { getStatus(): number }) => x.getStatus(),
  );
  if (r.status === 0 && e === 409) esperada('10 placa repetida: integros la crea, erp-node 409');
  else mal('10 placa repetida', { integros: r, erp: e });
}
{
  const p = php('guardarPoliza', {
    rowid: 0,
    ref: 'POL-88',
    monto_asegurado: 1000,
    fecha_inicial: '',
    fecha_final: '',
    status: 1,
  });
  const r = p.r as { status: number };
  const e = await servicio.crear(actor, 'polizas', { ref: 'POL-88', montoAsegurado: 1000 }).then(
    () => '',
    (x: { getStatus(): number }) => x.getStatus(),
  );
  if (r.status === 0 && e === 400)
    esperada('11 póliza sin vigencia: integros pone hoy, erp-node 400');
  else mal('11 póliza sin vigencia', { integros: r, erp: e });
}

await Promise.all([dbPhp.end(), dbErpRoot.end(), dbErpServicios.end()]);
console.log(`\nDiferencias esperadas (correcciones de erp-node): ${esperadas}.`);
console.log(fallas ? `${fallas} DIFERENCIAS.` : 'Cero diferencias.');
process.exit(fallas ? 1 : 0);
