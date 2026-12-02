/**
 * Comparador de Configuración del POS: integros (php/configuracion-pos-copia.php, un guardado por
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { ConfiguracionPosWebService } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.service.js');
const { PARAMETROS_POS } = await import('../../libs/domain/src/pos/configuracion-pos-parametros.js');
const { cifrarApiKeyDolibarr, descifrarDolibarr } =
  await import('../../libs/dolibarr/src/crypt/dolibarr-crypt.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const CLAVE_INSTANCIA = env.DOLIBARR_INSTANCE_KEY ?? '';
const COPIA_PHP = 'mercaboy_prueba_confpos_php';
const COPIA_ERP = 'mercaboy_prueba_confpos_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-confpos');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `confpos-${process.pid}.sql`);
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
// Dos usuarios activos con API key: el receptor actual y otro.
const receptorActual = descifrarDolibarr(
  String(
    (await q(dbPhp, "SELECT value FROM llx_const WHERE name = 'INTEGROSPOS_WSS_API_KEY' AND entity = 1"))[0]?.value ?? '',
  ),
  CLAVE_INSTANCIA,
);
const conClave = (
  await q(dbPhp, "SELECT rowid, api_key FROM llx_user WHERE statut = 1 AND api_key IS NOT NULL AND api_key <> '' ORDER BY rowid")
).map((u) => ({ id: Number(u.rowid), clave: descifrarDolibarr(String(u.api_key), CLAVE_INSTANCIA) ?? '' }));
const otro = conClave.find((u) => u.clave !== receptorActual && u.clave !== '');
if (!otro) throw new Error('Se necesita otro usuario activo con API key');
// Eventos en cola de dos usuarios, para ver la reasignación.
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    "INSERT INTO llx_integrospos_wss_events (evento, type, entity, payload, idusuario, expires_at) VALUES ('Prueba', 'modify', 'x', '{}', 1, DATE_ADD(NOW(), INTERVAL 1 DAY)), ('Prueba', 'modify', 'x', '{}', ?, DATE_ADD(NOW(), INTERVAL 1 DAY))",
    [otro.id],
  );
}
const categoria = (
  await q(
    dbPhp,
    'SELECT c.rowid FROM llx_categorie c WHERE c.type = 0 AND EXISTS (SELECT 1 FROM llx_categorie h WHERE h.fk_parent = c.rowid AND h.type = 0) ORDER BY c.rowid LIMIT 1',
  )
)[0]?.rowid;
const cliente = Number((await q(dbPhp, 'SELECT MIN(rowid) AS id FROM llx_societe WHERE client IN (1, 3)'))[0]!.id);

// Valores que muestra hoy el formulario (lo que envía "guardar sin cambiar nada").
const v = new Map(
  (await q(dbPhp, 'SELECT name, value FROM llx_const WHERE entity = 1')).map((f) => [String(f.name), String(f.value)]),
);
const formulario: Record<string, string> = {};
for (const d of PARAMETROS_POS) {
  if (d.soloAviso || d.conMultiprecios) continue;
  let x = v.get(d.clave) ?? d.porDefecto ?? '';
  if (d.tipo === 'sino') x = x === '1' ? '1' : '0';
  if (d.tipo === 'clave') x = descifrarDolibarr(x, CLAVE_INSTANCIA) ?? '';
  if (['opciones', 'categoria', 'tipoFactura', 'nivelPrecio'].includes(d.tipo) && x === '') x = '-1';
  if (d.tipo === 'condicionPago' && x === '') x = '0';
  if (d.clave === 'POS_PEDIDOS_ESPERA' && (x === '' || x === '0')) x = '3';
  formulario[d.clave] = x;
}

interface Op {
  nombre: string;
  valores: Record<string, string>;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'guardar sin cambiar nada',
    valores: formulario,
    esperada:
      'integros reescribe todas las constantes (borra sus notas y cambia el IV de la API key) y audita un cambio de huella que no existe',
  },
  {
    nombre: 'cambiar sí/no, números, textos y listas',
    valores: {
      ...formulario,
      VENTAS_SIN_STOCK: formulario.VENTAS_SIN_STOCK === '1' ? '0' : '1',
      CORREGIR_PRECIO_POS: '1',
      ALTO_FILAS: '45',
      FOOTERLEGAL: 'Gracias por su compra.\nRégimen común',
      MASK_CODIGO: 'C{00}',
      MASK_ENTRADA_SALIDAS: '<b>ES</b>{yy}-{00000}',
      POS_PEDIDOS_ESPERA: '4',
      CATEGORIA_INFORME_CIERRE: String(categoria ?? '-1'),
      TIPO_APLICACION_PROMOCIONES: '2',
      CLIENTE_PREDETERMINADO: String(cliente),
      PARIEDAD: '1000',
    },
    esperada: 'integros además audita un cambio de la API key (la reescribe con otro IV)',
  },
  {
    nombre: 'imprimir descuento separado y aplicar retenciones (sí/no)',
    valores: { ...formulario, IMPRIMIR_DESCUENTO_SEPARADO: '1', APLICAR_RETENCIONES: '1' },
    esperada: 'integros los audita como 0 → 1; erp-node como No → Sí',
  },
  {
    nombre: 'número inválido',
    valores: { ...formulario, ALTO_FILAS: 'abc' },
    esperada: 'integros borra ALTO_FILAS; erp-node lo rechaza',
  },
  {
    nombre: 'cambiar el usuario receptor (API key)',
    valores: { ...formulario, INTEGROSPOS_WSS_API_KEY: otro.clave },
  },
  {
    nombre: 'API key de nadie',
    valores: { ...formulario, INTEGROSPOS_WSS_API_KEY: 'clave-que-no-existe' },
    esperada: 'integros la guarda (solo advierte) y las cajas dejan de recibir avisos; erp-node la rechaza',
  },
];

const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/configuracion-pos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACION: JSON.stringify({ valores: o.valores }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as { status: number };
  return s.status === 1 ? 'aceptada' : 'rechazada';
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: CLAVE_INSTANCIA,
} as never);
const usuarioPorApiKey = async (clave: string) => {
  const f = await q(
    dbErpPool,
    'SELECT rowid FROM llx_user WHERE statut = 1 AND api_key IN (?, ?)',
    [clave, cifrarApiKeyDolibarr(clave, CLAVE_INSTANCIA)],
  );
  return f[0] ? { id: Number(f[0].rowid) } : null;
};
const servicio = new ConfiguracionPosWebService(
  constantes,
  new ConfiguracionPosWebRepositorio(),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  {
    avisar: () => undefined,
    // Réplica de AvisosPosService.reasignarCola sobre la copia.
    reasignarCola: async () => {
      const raw = (await constantes.valores(['INTEGROSPOS_WSS_API_KEY'])).get('INTEGROSPOS_WSS_API_KEY') ?? '';
      const u = await usuarioPorApiKey(constantes.descifrar(raw));
      if (!u) return -1;
      const [r] = (await dbErpPool.query(
        'UPDATE llx_integrospos_wss_events SET idusuario = ? WHERE idusuario <> ?',
        [u.id, u.id],
      )) as unknown as [{ affectedRows: number }];
      return r.affectedRows;
    },
  } as never,
  { usuarioPorApiKey } as never,
  {
    arbol: async () =>
      (await q(dbErpPool, 'SELECT rowid, fk_parent, label FROM llx_categorie WHERE type = 0')).map((c) => ({
        id: Number(c.rowid),
        idPadre: Number(c.fk_parent) || null,
        nombre: String(c.label),
      })),
  } as never,
  {
    catalogos: async () => ({
      condicionesPago: (await q(dbErpPool, 'SELECT rowid FROM llx_c_payment_term WHERE active = 1')).map((c) => ({
        id: Number(c.rowid),
        texto: '',
      })),
    }),
  } as never,
  {} as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = async (o: Op) => {
  try {
    await servicio.guardar(admin, { valores: o.valores });
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const claves = PARAMETROS_POS.map((d) => d.clave);
const estado = async (db: ReturnType<typeof pool>) => ({
  constantes: (
    await q(
      db,
      `SELECT name, value, type, visible, note FROM llx_const WHERE entity = 1 AND name IN (${claves.map(() => '?').join(',')}) ORDER BY name`,
      claves,
    )
  ).map((f) =>
    f.name === 'INTEGROSPOS_WSS_API_KEY'
      ? { ...f, value: descifrarDolibarr(String(f.value), CLAVE_INSTANCIA) }
      : f,
  ),
  cola: await q(db, "SELECT idusuario, COUNT(*) AS n FROM llx_integrospos_wss_events WHERE evento = 'Prueba' GROUP BY idusuario ORDER BY idusuario"),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({
    ...f,
    // La huella de la API key: integros la saca del texto cifrado (cambia en cada guardado) y
    // erp-node del valor descifrado (ESPERADA): se compara solo que haya cambio.
    cambios: (JSON.parse(String(f.cambios)) as Array<Record<string, string>>).map((c) =>
      c.campo === 'const_INTEGROSPOS_WSS_API_KEY'
        ? { ...c, antes: c.antes ? '(oculto)' : '', despues: c.despues ? '(oculto)' : '' }
        : c,
    ),
  })),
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
  const igual = p === e.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    for (const k of distintos)
      console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
  };
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else if (o.esperada) {
    console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`);
    if (env.DETALLE) detalle();
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    detalle();
  }
  // Después de un caso esperado, las dos copias vuelven a quedar iguales para el siguiente.
  if (!igual && o.esperada) {
    for (const f of sp.constantes) {
      const valor =
        f.name === 'INTEGROSPOS_WSS_API_KEY'
          ? String((await q(dbPhp, "SELECT value FROM llx_const WHERE name = 'INTEGROSPOS_WSS_API_KEY' AND entity = 1"))[0]?.value ?? '')
          : String(f.value);
      await dbErpPool.query('DELETE FROM llx_const WHERE name = ? AND entity = 1', [f.name]);
      await dbErpPool.query(
        "INSERT INTO llx_const (name, value, type, visible, note, entity) VALUES (?, ?, 'chaine', 0, '', 1)",
        [f.name, valor],
      );
    }
    const nombres = new Set(sp.constantes.map((f) => String(f.name)));
    for (const c of claves.filter((c) => !nombres.has(c)))
      await dbErpPool.query('DELETE FROM llx_const WHERE name = ? AND entity = 1', [c]);
    await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
    await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  }
}
await dbPhp.end();
await dbErpPool.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
