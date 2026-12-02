/**
 * Comparador de Comisión por método de pago: integros (php/comision-metodo-copia.php, el bloque AJAX
 * real de comisionMetodo.php, una acción por proceso) contra erp-node (ComisionesMetodoWebService),
 * cada uno en su COPIA de mercaboy con la misma secuencia. Compara la tabla (sin reloj), el aviso a
 * las cajas (evento y comisiones activas) y las filas nuevas de la auditoría global. La auditoría de
 * erp-node agrega "pedir PIN" (corrección): se quita antes de comparar. Las correcciones se marcan
 * ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-comision-metodo.mts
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
const { ComisionesMetodoWebRepositorio } =
  await import('../../libs/domain/src/pos/comisiones-metodo-web.repositorio.js');
const { ComisionesMetodoWebService } =
  await import('../../libs/domain/src/pos/comisiones-metodo-web.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_comision_php';
const COPIA_ERP = 'mercaboy_prueba_comision_erp';
const AVISO = join(tmpdir(), `aviso-comision-${process.pid}.json`);
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `comision-${process.pid}.sql`);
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
// mercaboy no tiene servicios a la venta: uno para la comisión en las dos copias.
const ID_SERVICIO = 900001;
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    `INSERT INTO llx_product (rowid, ref, label, entity, fk_product_type, tosell, tobuy, price, price_ttc, tva_tx, datec)
     VALUES (?, 'COMTARJ', 'Comisión tarjeta', 1, 1, 1, 0, 1000, 1190, 19, NOW())`,
    [ID_SERVICIO],
  );
}
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

interface Op {
  nombre: string;
  accion: 'guardar' | 'toggle' | 'eliminar';
  id?: number | 'nueva';
  datos?: {
    fk_account: number;
    porcentaje: string;
    monto_fijo: string;
    agregar_automatico?: boolean;
    pedir_pin?: boolean;
  };
  campo?: 'agregar_automatico' | 'pedir_pin' | 'active';
  /** Valor resultante del toggle (erp-node recibe el valor, no invierte). */
  valor?: boolean;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'agregar comisión a TARJETA (WOMPI)',
    accion: 'guardar',
    datos: { fk_account: 9, porcentaje: '2,5', monto_fijo: '1500', agregar_automatico: true },
  },
  {
    nombre: 'otra comisión para el mismo método',
    accion: 'guardar',
    datos: { fk_account: 9, porcentaje: '1', monto_fijo: '0' },
  },
  {
    nombre: 'editar porcentaje, monto y pedir PIN',
    accion: 'guardar',
    id: 'nueva',
    datos: { fk_account: 9, porcentaje: '3.256789', monto_fijo: '0', pedir_pin: true },
  },
  { nombre: 'desactivar', accion: 'toggle', id: 'nueva', campo: 'active', valor: false },
  {
    nombre: 'agregar automáticamente',
    accion: 'toggle',
    id: 'nueva',
    campo: 'agregar_automatico',
    valor: true,
  },
  { nombre: 'activar', accion: 'toggle', id: 'nueva', campo: 'active', valor: true },
  {
    nombre: 'quitar pedir PIN',
    accion: 'toggle',
    id: 'nueva',
    campo: 'pedir_pin',
    valor: false,
    esperada: 'integros no audita "Pedir PIN"; erp-node sí',
  },
  {
    nombre: 'porcentaje fuera de rango',
    accion: 'guardar',
    datos: { fk_account: 3, porcentaje: '150', monto_fijo: '0' },
  },
  {
    nombre: 'porcentaje que no es número',
    accion: 'guardar',
    datos: { fk_account: 3, porcentaje: 'abc', monto_fijo: '0' },
  },
  {
    nombre: 'efectivo con monto fijo (con decimales)',
    accion: 'guardar',
    datos: { fk_account: 3, porcentaje: '0', monto_fijo: '1234.567' },
  },
  {
    nombre: 'método sin etiqueta POS',
    accion: 'guardar',
    datos: { fk_account: 1, porcentaje: '1', monto_fijo: '0' },
  },
  { nombre: 'eliminar la primera', accion: 'eliminar', id: 'nueva' },
  {
    nombre: 'editar una comisión que no existe',
    accion: 'guardar',
    id: 999999,
    datos: { fk_account: 10, porcentaje: '1', monto_fijo: '0' },
    esperada: 'integros responde "actualizada" y avisa a las cajas; erp-node 404',
  },
  {
    nombre: 'eliminar una comisión que no existe',
    accion: 'eliminar',
    id: 999999,
    esperada: 'integros responde "eliminada" y avisa a las cajas; erp-node 404',
  },
];

const nuevas: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const idDe = (o: Op, quien: 'php' | 'erp') => (o.id === 'nueva' ? nuevas[quien] : (o.id ?? 0));

const php = (o: Op) => {
  rmSync(AVISO, { force: true });
  const post: Record<string, string> = {};
  if (o.accion === 'guardar') {
    const d = o.datos!;
    Object.assign(post, {
      rowid: String(idDe(o, 'php')),
      fk_account: String(d.fk_account),
      fk_product: String(ID_SERVICIO),
      porcentaje: d.porcentaje,
      monto_fijo: d.monto_fijo,
      agregar_automatico: d.agregar_automatico ? '1' : '0',
      pedir_pin: d.pedir_pin ? '1' : '0',
    });
  } else {
    post.rowid = String(idDe(o, 'php'));
    if (o.campo) post.campo = o.campo;
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/comision-metodo-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, AVISO, OPERACION: JSON.stringify({ action: o.accion, post }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    msg: string;
    rowid?: number;
  };
  if (s.ok && o.accion === 'guardar' && o.id === undefined && !nuevas.php) nuevas.php = s.rowid ?? 0;
  const aviso = existsSync(AVISO) ? (JSON.parse(readFileSync(AVISO, 'utf8')) as unknown) : null;
  return { resultado: s.ok ? 'aceptada' : `rechazada: ${s.msg}`, aviso };
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
let avisoErp: unknown = null;
const servicio = new ComisionesMetodoWebService(
  new ComisionesMetodoWebRepositorio(dbErp),
  new ConfiguracionPosWebRepositorio(),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  {
    avisar: (a: unknown) => {
      avisoErp = a;
    },
  } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const CAMPO_ERP = { active: 'activo', agregar_automatico: 'agregarAutomatico', pedir_pin: 'pedirPin' };
const erp = async (o: Op) => {
  avisoErp = null;
  try {
    const id = idDe(o, 'erp');
    if (o.accion === 'guardar') {
      const d = o.datos!;
      const cuerpo = {
        fkAccount: d.fk_account,
        fkProduct: ID_SERVICIO,
        porcentaje: d.porcentaje,
        montoFijo: d.monto_fijo,
        agregarAutomatico: d.agregar_automatico ?? false,
        pedirPin: d.pedir_pin ?? false,
      };
      const r = await servicio.guardar(admin, o.id === undefined ? null : id, cuerpo);
      if (o.id === undefined && !nuevas.erp) nuevas.erp = Math.max(...r.comisiones.map((c) => c.id));
    } else if (o.accion === 'toggle') {
      await servicio.cambiarSiNo(admin, id, CAMPO_ERP[o.campo!], { valor: o.valor });
    } else await servicio.eliminar(admin, id);
    return { resultado: 'aceptada', aviso: avisoErp };
  } catch (e) {
    return {
      resultado: `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
      aviso: avisoErp,
    };
  }
};

const sinPin = (v: unknown) => String(v).replace(/ · pedir PIN: (Sí|No)/, '');
const estado = async (db: ReturnType<typeof pool>, erpNode: boolean) => ({
  tabla: (await q(db, 'SELECT * FROM llx_pos_comision_metodo_pago ORDER BY rowid')).map(
    ({ datec: _a, tms: _b, rowid: _c, ...resto }) => resto,
  ),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({
    ...f,
    cambios: (JSON.parse(String(f.cambios)) as Array<Record<string, unknown>>).map((c) => ({
      ...c,
      campo: String(c.campo).replace(/\d+$/, 'N'),
      antes: erpNode ? sinPin(c.antes) : c.antes,
      despues: erpNode ? sinPin(c.despues) : c.despues,
    })),
  })),
});
/** El rowid puede diferir entre copias: se compara sin él. */
const avisoComparable = (a: unknown) =>
  JSON.parse(JSON.stringify(a ?? null).replace(/"rowid":\d+/g, '"rowid":0')) as unknown;

let diferencias = 0;
for (const o of OPS) {
  const p = php(o);
  const e = await erp(o);
  const sp = { ...(await estado(dbPhp, false)), aviso: avisoComparable(p.aviso) };
  const se = { ...(await estado(dbErpPool, true)), aviso: avisoComparable(e.aviso) };
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.resultado.split(':')[0] === e.resultado.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p.resultado}\n    ERP ${e.resultado}`);
    for (const k of distintos)
      console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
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
  // La auditoría se limpia en cada paso: cada caso compara solo sus filas nuevas.
  await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
}
await dbPhp.end();
await dbErpPool.end();
rmSync(AVISO, { force: true });
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
