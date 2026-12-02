/**
 * Comparador de Comisiones Wompi / Bold: integros (php/tarifas-pasarelas-copia.php, el código real de
 * comisiones.php, una acción por proceso) contra erp-node (TarifasPasarelasWebService), cada uno en su
 * COPIA de mercaboy. Compara la constante INTEGROSPOS_TARIFAS_PASARELAS (valor y nota) y las filas
 * nuevas de la auditoría global. Las correcciones se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tarifas-pasarelas.mts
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
const { TarifasPasarelasWebService } =
  await import('../../libs/domain/src/pos/tarifas-pasarelas-web.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tarifas_php';
const COPIA_ERP = 'mercaboy_prueba_tarifas_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tarifas-${process.pid}.sql`);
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

type Medio = { nombre: string; grupo: string; pct: string; fijo: string; nota: string };
interface Op {
  nombre: string;
  action: 'guardar' | 'restaurar';
  datos?: { wompi: Medio[]; bold: Medio[]; impuestos: Record<string, string> };
  esperada?: string;
}
const imp = {
  iva_comision: '19',
  retefuente: '1,5',
  reteiva: '15',
  reteica: '9.66',
  iva_venta: '19',
  gmf: '0.4',
};
const wompi: Medio[] = [
  {
    nombre: 'Tarjeta débito',
    grupo: 'tarjeta',
    pct: '2,8',
    fijo: '700',
    nota: 'Visa / Mastercard',
  },
  { nombre: '', grupo: 'tarjeta', pct: '1', fijo: '0', nota: 'se omite' },
  { nombre: 'Nequi', grupo: 'billetera', pct: '2.65', fijo: '700.5', nota: '' },
  { nombre: '<b>QR</b> Bancolombia', grupo: 'otro', pct: '150', fijo: '-3', nota: 'Más barato' },
];
const bold: Medio[] = [
  {
    nombre: 'Datáfono · Tarjeta crédito',
    grupo: 'tarjeta',
    pct: '2.69',
    fijo: '300',
    nota: 'Visa / Mastercard',
  },
  { nombre: 'QR Bold Pro', grupo: 'qr', pct: '1.5', fijo: '0', nota: 'Incluye el 4x1000' },
];
const OPS: Op[] = [
  { nombre: 'guardar tarifas propias', action: 'guardar', datos: { wompi, bold, impuestos: imp } },
  {
    nombre: 'impuestos fuera de rango',
    action: 'guardar',
    datos: { wompi, bold, impuestos: { ...imp, gmf: '25', iva_comision: '-4' } },
  },
  {
    nombre: 'sin medios en Wompi',
    action: 'guardar',
    datos: { wompi: [{ ...wompi[0], nombre: '  ' }], bold, impuestos: imp },
  },
  {
    nombre: 'porcentaje que no es número',
    action: 'guardar',
    datos: { wompi: [{ ...wompi[0], pct: 'abc' }], bold, impuestos: imp },
    esperada: 'integros lo guarda como 0; erp-node lo rechaza',
  },
  { nombre: 'restaurar las de referencia', action: 'restaurar' },
  { nombre: 'restaurar otra vez (nada que cambiar)', action: 'restaurar' },
];

const php = (o: Op) => {
  const post: Record<string, unknown> = {};
  if (o.datos) {
    for (const p of ['wompi', 'bold'] as const) {
      const l = o.datos[p];
      post[`${p}_nombre`] = l.map((x) => x.nombre);
      post[`${p}_grupo`] = l.map((x) => x.grupo);
      post[`${p}_pct`] = l.map((x) => x.pct);
      post[`${p}_fijo`] = l.map((x) => x.fijo);
      post[`${p}_nota`] = l.map((x) => x.nota);
    }
    Object.assign(post, o.datos.impuestos);
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/tarifas-pasarelas-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ action: o.action, post }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const linea = r.stdout.toString().trim().split('\n').pop() ?? '';
  if (!linea.startsWith('{')) return 'aceptada';
  const s = JSON.parse(linea) as { ok: boolean; msg: string };
  return s.ok ? 'aceptada' : `rechazada: ${s.msg}`;
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new TarifasPasarelasWebService(
  new ConstantesService(new ConstantesRepositorio(dbErp), {
    dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  } as never),
  new ConfiguracionPosWebRepositorio(),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  try {
    if (o.action === 'guardar') {
      await servicio.guardar(admin, {
        wompi: o.datos!.wompi,
        bold: o.datos!.bold,
        ...o.datos!.impuestos,
      });
    } else await servicio.restaurar(admin);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const estado = async (db: ReturnType<typeof pool>) => ({
  constante: await q(
    db,
    "SELECT name, value, type, visible, note, entity FROM llx_const WHERE name = 'INTEGROSPOS_TARIFAS_PASARELAS'",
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
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp);
  const se = await estado(dbErpPool);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.split(':')[0] === e.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p}\n    ERP ${e}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  };
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else if (o.esperada) {
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`,
    );
    if (env.DETALLE) detalle();
    // Se igualan las copias: la constante como la dejó integros.
    await dbErpPool.query("DELETE FROM llx_const WHERE name = 'INTEGROSPOS_TARIFAS_PASARELAS'");
    for (const f of await q(
      dbPhp,
      "SELECT * FROM llx_const WHERE name = 'INTEGROSPOS_TARIFAS_PASARELAS'",
    )) {
      await dbErpPool.query('INSERT INTO llx_const SET ?', [f]);
    }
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
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
