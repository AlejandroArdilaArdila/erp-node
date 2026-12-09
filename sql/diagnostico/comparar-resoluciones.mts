/**
 * Comparador de Resoluciones de facturación: integros (php/resoluciones-copia.php, una acción por
 * proceso) contra erp-node (ResolucionesWebService), cada uno en su COPIA de mercaboy con la misma
 * secuencia. Compara la tabla de resoluciones del tipo (sin reloj) y las filas nuevas de la
 * auditoría global. Las correcciones se marcan ESPERADA.
 *
 * erp-node corre con los permisos de producción más sql/2026-12-09_resoluciones-escrituras.sql
 * (usuario-limitado.mts): antes corría como administrador y no vio que en producción guardar fallaba.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-resoluciones.mts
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
const { ResolucionesWebRepositorio } =
  await import('../../libs/domain/src/facturacion/resoluciones-web.repositorio.js');
const { ResolucionesWebService } =
  await import('../../libs/domain/src/facturacion/resoluciones-web.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const CLAVE_INSTANCIA = env.DOLIBARR_INSTANCE_KEY ?? '';
const COPIA_PHP = 'mercaboy_prueba_resol_php';
const COPIA_ERP = 'mercaboy_prueba_resol_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-resol');
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `resol-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const dbPhp = pool(COPIA_PHP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
// SIN_GRANT=1 reproduce producción sin el script (guardar falla con "command denied").
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  COPIA_ERP,
  env.SIN_GRANT ? [] : ['sql/2026-12-09_resoluciones-escrituras.sql'],
);
process.on('exit', () => {
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
      ],
      { env: mysqlEnv },
    );
  }
});
const dbErpAdmin = pool(COPIA_ERP);
const dbErpPool = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);
const TABLAS: Record<number, string> = {
  1: 'facturacione_config_invoice',
  7: 'facturacione_config_invoice_borrador',
  9: 'facturacione_config_creditnote_cuenta_cobro',
};
const fe = {
  prefijo: 'FEP',
  resolucion: '18764000000777',
  clave_tecnica: 'clave-tecnica-prueba',
  tipo_factura: '1',
  de: '1',
  a: '5000',
  fecha_desde: '2026-12-01',
  fecha_hasta: '2027-12-01',
};
const aErp = (d: Record<string, string>) => ({
  prefijo: d.prefijo,
  resolucion: d.resolucion,
  claveTecnica: d.clave_tecnica ?? null,
  tipoFactura: Number(d.tipo_factura ?? 1),
  desde: Number(d.de),
  hasta: Number(d.a),
  fechaDesde: d.fecha_desde ?? null,
  fechaHasta: d.fecha_hasta ?? null,
  infoQr: d.info_qr ?? null,
});
interface Op {
  nombre: string;
  op: 'add' | 'modify' | 'activate' | 'disable' | 'confirm_delete';
  tipo: number;
  id?: number | 'nueva';
  datos?: Record<string, string>;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'crear resolución de facturas', op: 'add', tipo: 1, datos: fe },
  {
    nombre: 'editar rango, fechas y clave técnica',
    op: 'modify',
    tipo: 1,
    id: 'nueva',
    datos: { ...fe, a: '9000', fecha_hasta: '2028-01-31', clave_tecnica: 'otra-clave' },
  },
  { nombre: 'desactivar', op: 'disable', tipo: 1, id: 'nueva' },
  { nombre: 'activar', op: 'activate', tipo: 1, id: 'nueva' },
  {
    nombre: 'rango invertido',
    op: 'add',
    tipo: 1,
    datos: { ...fe, prefijo: 'MAL', de: '900', a: '10' },
    esperada: 'integros la guarda; erp-node la rechaza',
  },
  { nombre: 'eliminar la nueva (sin uso)', op: 'confirm_delete', tipo: 1, id: 'nueva' },
  {
    nombre: 'eliminar la resolución en uso (350 facturas)',
    op: 'confirm_delete',
    tipo: 1,
    id: 1,
    esperada: 'integros la borra y deja las facturas apuntando a nada; erp-node la rechaza',
  },
  {
    nombre: 'borrador con fechas y QR',
    op: 'add',
    tipo: 7,
    datos: {
      prefijo: 'BOR',
      resolucion: '1',
      clave_tecnica: 'k',
      tipo_factura: '2',
      de: '1',
      a: '100',
      fecha_desde: '2026-12-01',
      fecha_hasta: '2027-12-01',
      info_qr: 'https://ejemplo.com/qr',
    },
  },
  {
    nombre: 'nota de ajuste de documento soporte',
    op: 'add',
    tipo: 9,
    datos: {
      prefijo: 'NAS',
      resolucion: '1',
      tipo_factura: '1',
      de: '1',
      a: '50',
      fecha_desde: '2026-12-01',
      fecha_hasta: '2027-12-01',
    },
    esperada: 'integros no audita las notas de ajuste; erp-node sí',
  },
];

const nuevas: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const idDe = (o: Op, quien: 'php' | 'erp') => (o.id === 'nueva' ? nuevas[quien] : (o.id ?? 0));
const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/resoluciones-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS,
      OPERACION: JSON.stringify({ op: o.op, tipo: o.tipo, id: idDe(o, 'php'), datos: o.datos }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    status: number;
    msg: string;
    id: number;
  };
  if (o.op === 'add' && s.status === 1 && o.tipo === 1 && !o.esperada) nuevas.php = s.id;
  return s.status === 1 ? 'aceptada' : `rechazada: ${s.msg}`;
};
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new ResolucionesWebService(
  new ResolucionesWebRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = async (o: Op) => {
  try {
    const id = idDe(o, 'erp');
    if (o.op === 'add') {
      const r = await servicio.crear(admin, o.tipo, aErp(o.datos!));
      if (o.tipo === 1) nuevas.erp = r.id;
    } else if (o.op === 'modify') await servicio.editar(admin, o.tipo, id, aErp(o.datos!));
    else if (o.op === 'activate' || o.op === 'disable')
      await servicio.activar(admin, o.tipo, id, o.op === 'activate');
    else await servicio.eliminar(admin, o.tipo, id);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};
const estado = async (db: ReturnType<typeof pool>, tipo: number) => ({
  tabla: (await q(db, `SELECT * FROM llx_${TABLAS[tipo]} ORDER BY rowid`)).map(
    ({ date_creation: _a, tms: _b, ...resto }) => resto,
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
  const sp = await estado(dbPhp, o.tipo);
  const se = await estado(dbErpAdmin, o.tipo);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.split(':')[0] === e.split(':')[0] && distintos.length === 0;
  const detalle = () => {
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
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    detalle();
  }
  // Tras un caso esperado se igualan las copias: la tabla del tipo y la auditoría.
  if (!igual && o.esperada) {
    const tabla = `llx_${TABLAS[o.tipo]}`;
    await dbErpAdmin.query(`DELETE FROM ${tabla}`);
    for (const f of await q(dbPhp, `SELECT * FROM ${tabla}`)) {
      await dbErpAdmin.query(`INSERT INTO ${tabla} SET ?`, [f]);
    }
    await dbErpAdmin.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [
      desdeAud,
    ]);
    await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  }
}
await dbPhp.end();
await dbErpPool.end();
await dbErpAdmin.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
