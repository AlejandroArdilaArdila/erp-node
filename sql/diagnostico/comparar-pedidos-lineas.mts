/**
 * Comparador de agregar, cambiar y quitar productos del pedido en borrador (Pedidos PD4b):
 * integros (php/pedidos-edicion-copia.php: addline, updateline y confirm_deleteline de
 * custom/integros/src/commande/card.php con la foto de auditoría de su hook) contra erp-node
 * (PedidosLineasService, con los permisos de producción). Dolibarr crea los pedidos de partida
 * (php/pedidos-copia.php) en una copia del banco de capturas; esa copia se clona para erp-node y
 * cada operación corre en las dos. Compara la respuesta, las líneas con sus campos adicionales, el
 * pedido, los eventos de la agenda y la auditoría. Las diferencias que son correcciones se marcan
 * ESPERADA y van al final (dejan las copias distintas). Al terminar borra las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pedidos-lineas.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdirSync, rmSync } = await import('node:fs');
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
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { PedidoDesdePresupuestoRepositorio } =
  await import('../../libs/domain/src/pedidos/pedido-desde-presupuesto.repositorio.js');
const { PedidosEdicionRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-edicion.repositorio.js');
const { PedidosEdicionService } =
  await import('../../libs/domain/src/pedidos/pedidos-edicion.service.js');
const { PedidosLineasRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-lineas.repositorio.js');
const { PedidosLineasService } =
  await import('../../libs/domain/src/pedidos/pedidos-lineas.service.js');
const { PedidosWebRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-web.repositorio.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = 'mercaboy_prueba_capturas';
const COPIA_PHP = 'mercaboy_prueba_pedlin_php';
const COPIA_ERP = 'mercaboy_prueba_pedlin_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-pedlin-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-pedlin-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
let limitado: { usuario: string; clave: string } | null = null;
// Las copias ocupan espacio en el disco: se borran siempre al salir.
process.on('exit', () => {
  for (const copia of [COPIA_PHP, COPIA_ERP]) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
      env: mysqlEnv,
    });
  }
  if (limitado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  for (const d of [DOCS_PHP, DOCS_ERP]) rmSync(d, { recursive: true, force: true });
});

const clonar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `pedlin-${process.pid}.sql`);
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

// ---------------------------------------------------------------- pedidos de partida (Dolibarr)
clonar(ORIGEN, COPIA_PHP);
const semilla = spawnSync(
  'php83',
  ['-d', 'error_reporting=0', 'sql/diagnostico/php/pedidos-copia.php'],
  {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1 }),
    },
    encoding: 'utf8',
  },
);
if (semilla.status !== 0) {
  console.error('El PHP de partida falló:', semilla.stderr || semilla.stdout);
  process.exit(1);
}
const partida = JSON.parse(semilla.stdout.slice(semilla.stdout.indexOf('{'))) as {
  cliente: number;
  pedidos: Record<string, { id: number; ref: string }>;
};
const P = Object.fromEntries(Object.entries(partida.pedidos).map(([k, v]) => [k, v.id]));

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
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// Productos de prueba (el banco solo tiene precios con IVA 0 en base con IVA): sin IVA con IVA 19 y
// precio mínimo, con IVA 19, un servicio, uno que no está en venta y poco stock.
{
  const db = pool(COPIA_PHP);
  await q(
    db,
    `UPDATE llx_product SET price_base_type = 'HT', price = 10000, price_ttc = 11900, tva_tx = 19,
       price_min = 9000, price_min_ttc = 10710 WHERE rowid = 5033`,
  );
  await q(
    db,
    'UPDATE llx_product SET tva_tx = 19, price = 8571.42857143, price_ttc = 10200 WHERE rowid = 5032',
  );
  await q(db, 'UPDATE llx_product SET fk_product_type = 1 WHERE rowid = 5036');
  await q(db, 'UPDATE llx_product SET tosell = 0 WHERE rowid = 5035');
  await db.end();
}
clonar(COPIA_PHP, COPIA_ERP);

const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, []);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const edicion = new PedidosEdicionService(
  new PedidosEdicionRepositorio(),
  new PedidoDesdePresupuestoRepositorio(),
  new PedidosWebRepositorio(dbErp),
  transacciones,
  constantes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const servicio = new PedidosLineasService(
  new PedidosLineasRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

type Datos = Record<string, unknown>;
interface Op {
  nombre: string;
  /** linea, editarlinea o quitarlinea (op del puente PHP). */
  op: 'linea' | 'editarlinea' | 'quitarlinea';
  pedido: string;
  /** Línea: alias de una agregada antes o 'partida:<n>' (n-ésima línea de partida del pedido). */
  linea?: string;
  /** Alias con que se guarda la línea agregada. */
  alias?: string;
  datos: Datos;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'producto sin IVA (precio de la ficha)',
    op: 'linea',
    pedido: 'borrador',
    alias: 'A',
    datos: { producto: 5033, cantidad: '3' },
  },
  {
    nombre: 'descuento en pesos',
    op: 'linea',
    pedido: 'borrador',
    alias: 'B',
    datos: { producto: 5032, cantidad: '2', descuentoMonto: '1000' },
  },
  {
    nombre: 'precio con IVA y descuento %',
    op: 'linea',
    pedido: 'borrador',
    alias: 'C',
    datos: { producto: 5034, cantidad: '1', precio: '3333', conIva: true, descuento: '10' },
  },
  {
    nombre: 'precio con IVA 19 digitado',
    op: 'linea',
    pedido: 'borrador',
    alias: 'D',
    datos: { producto: 5032, cantidad: '1', precio: '11000', conIva: true },
  },
  {
    nombre: 'servicio (sin revisar stock)',
    op: 'linea',
    pedido: 'borrador',
    alias: 'E',
    datos: { producto: 5036, cantidad: '500' },
  },
  {
    nombre: 'con descripción',
    op: 'linea',
    pedido: 'borrador',
    alias: 'F',
    datos: { producto: 5034, cantidad: '1.5', descripcion: 'Empaque especial' },
  },
  {
    nombre: 'precio sin IVA digitado',
    op: 'linea',
    pedido: 'borrador',
    alias: 'G',
    datos: { producto: 5033, cantidad: '2', precio: '12000' },
  },
  {
    nombre: 'stock insuficiente',
    op: 'linea',
    pedido: 'borrador',
    datos: { producto: 5038, cantidad: '25' },
  },
  {
    nombre: 'precio bajo el mínimo',
    op: 'linea',
    pedido: 'borrador',
    datos: { producto: 5033, cantidad: '1', precio: '8000' },
  },
  {
    nombre: 'cantidad con descuento en pesos',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'B',
    datos: { cantidad: '4' },
  },
  {
    nombre: 'a precio con IVA y descuento %',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'A',
    datos: { precio: '11900', conIva: true, descuento: '5' },
  },
  {
    nombre: 'cantidad 0 (opción)',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'C',
    datos: { cantidad: '0' },
  },
  {
    nombre: 'descripción e IVA',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'F',
    datos: { descripcion: 'Otra descripción', iva: '19' },
  },
  {
    nombre: 'a descuento en pesos',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'G',
    datos: { descuentoMonto: '500' },
  },
  {
    nombre: 'precio bajo el mínimo al cambiar',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'A',
    datos: { precio: '8000' },
  },
  {
    nombre: 'más de lo que pidió la preorden',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'E',
    datos: { cantidad: '600' },
  },
  {
    nombre: 'menos de lo que pidió la preorden',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'E',
    datos: { cantidad: '400' },
  },
  {
    nombre: 'línea de partida',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'partida:1',
    datos: { cantidad: '3', descuento: '2.5' },
  },
  { nombre: 'quitar una línea', op: 'quitarlinea', pedido: 'borrador', linea: 'D', datos: {} },
  {
    nombre: 'quitar una línea de partida',
    op: 'quitarlinea',
    pedido: 'borrador',
    linea: 'partida:0',
    datos: {},
  },
  {
    nombre: 'agregar a un pedido validado',
    op: 'linea',
    pedido: 'validado',
    datos: { producto: 5034, cantidad: '1' },
  },
  {
    nombre: 'agregar a un pedido con factura',
    op: 'linea',
    pedido: 'facturado',
    datos: { producto: 5034, cantidad: '1' },
  },
  {
    nombre: 'cambiar en un pedido validado',
    op: 'editarlinea',
    pedido: 'validado',
    linea: 'partida:0',
    datos: { cantidad: '9' },
  },
  {
    nombre: 'quitar en un pedido validado',
    op: 'quitarlinea',
    pedido: 'validado',
    linea: 'partida:0',
    datos: {},
  },
  {
    nombre: 'precio con IVA y descuento en pesos',
    op: 'editarlinea',
    pedido: 'borrador',
    linea: 'B',
    datos: { precio: '10200', conIva: true, descuentoMonto: '1000' },
    esperada:
      'Corrige integros: con el precio con IVA calculaba el descuento en pesos sobre el precio sin IVA vacío y lo perdía',
  },
  {
    nombre: 'precio mínimo con descuento',
    op: 'linea',
    pedido: 'borrador',
    datos: { producto: 5033, cantidad: '1', precio: '9500', descuento: '20' },
    esperada:
      'Corrige integros: el formulario no manda remise_percent y la revisión del mínimo ignoraba el descuento',
  },
  {
    nombre: 'producto que no está en venta',
    op: 'linea',
    pedido: 'borrador',
    datos: { producto: 5035, cantidad: '1' },
    esperada:
      'erp-node solo agrega productos en venta (el buscador de integros solo los ofrece a ellos)',
  },
];

// Líneas de partida de cada pedido (las mismas en las dos copias) y una preorden para E.
const deP: Record<string, number[]> = {};
for (const k of Object.keys(P)) {
  deP[k] = (
    await q(dbPhp, 'SELECT rowid FROM llx_commandedet WHERE fk_commande = ? ORDER BY rang, rowid', [
      P[k],
    ])
  ).map((f) => Number(f.rowid));
}
const lineas: Record<'php' | 'erp', Record<string, number>> = { php: {}, erp: {} };
const idLinea = (lado: 'php' | 'erp', o: Op) =>
  o.linea?.startsWith('partida:')
    ? deP[o.pedido]![Number(o.linea.slice(8))]
    : lineas[lado][o.linea ?? ''];

const php = (o: Op) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/pedidos-edicion-copia.php',
    ],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({
          op: o.op,
          usuario: 1,
          id: P[o.pedido],
          linea: idLinea('php', o),
          ...o.datos,
        }),
      },
      encoding: 'utf8',
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr}`);
  const s = JSON.parse(r.stdout.slice(r.stdout.lastIndexOf('{"ok"'))) as {
    ok: boolean;
    idLinea?: number;
    error?: string;
  };
  if (s.ok && o.alias && s.idLinea) lineas.php[o.alias] = s.idLinea;
  if (!s.ok) rechazosPhp.push(`${o.nombre}: ${s.error}`);
  return s.ok ? 'aceptada' : 'rechazada';
};
/** Los datos del puente en el formato de erp-node. */
const aErp = (d: Datos): Datos => {
  const { producto, conIva, ...resto } = d;
  return {
    ...resto,
    ...(producto ? { idProducto: producto } : {}),
    ...(conIva ? { precioIncluyeIva: true } : {}),
  };
};
const erp = async (o: Op) => {
  try {
    const id = P[o.pedido]!;
    if (o.op === 'linea') {
      const r = await servicio.agregarLinea(admin, id, aErp(o.datos), todo);
      if (o.alias) lineas.erp[o.alias] = r.idLinea;
    } else if (o.op === 'editarlinea') {
      await servicio.editarLinea(admin, id, idLinea('erp', o)!, aErp(o.datos), todo);
    } else {
      await servicio.borrarLinea(admin, id, idLinea('erp', o)!, todo);
    }
    return 'aceptada';
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (!r) throw e;
    errores.push(`${o.nombre}: ${r.error}`);
    return 'rechazada';
  }
};
const errores: string[] = [];
const rechazosPhp: string[] = [];

const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (['tms', 'date_creation', 'date_valid', 'date_cloture'].includes(k))
      r[k] = v === null ? null : 'fecha';
    else r[k] = v;
  }
  return r;
};
const ultimo = async (db: ReturnType<typeof pool>) => ({
  evento: Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m),
  auditoria: Number(
    (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
  ),
});
const estado = async (
  db: ReturnType<typeof pool>,
  id: number,
  desde: { evento: number; auditoria: number },
) => {
  const ids = (
    await q(db, 'SELECT id FROM llx_actioncomm WHERE id > ? ORDER BY id', [desde.evento])
  ).map((f) => Number(f.id));
  const rel = (v: unknown) =>
    v === null ? null : Number(v) > desde.evento ? `+${ids.indexOf(Number(v)) + 1}` : 'anterior';
  return {
    pedido: (await q(db, 'SELECT * FROM llx_commande WHERE rowid = ?', [id])).map(sinReloj),
    lineas: await q(
      db,
      'SELECT * FROM llx_commandedet WHERE fk_commande = ? ORDER BY rang, rowid',
      [id],
    ),
    extras: (
      await q(
        db,
        `SELECT e.* FROM llx_commandedet_extrafields e JOIN llx_commandedet d ON d.rowid = e.fk_object
         WHERE d.fk_commande = ? ORDER BY e.fk_object`,
        [id],
      )
    )
      // El PHP deja status NULL al editar una línea sin fila de extras; erp-node
      // deja 0 (el valor por defecto). Para integros los dos son "sin facturar".
      .map(({ rowid: _r, tms: _t, ...resto }) => ({ ...resto, status: resto.status ?? 0 })),
    eventos: (
      await q(
        db,
        `SELECT id, ref, code, fk_action, label, note, fk_soc, fk_user_author, fk_user_action,
                elementtype, fk_element, percent, fk_contact
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [desde.evento],
      )
    ).map((e) => ({ ...e, id: rel(e.id), ref: rel(e.ref) })),
    auditoria: (
      await q(
        db,
        `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
        [desde.auditoria],
      )
    ).map((a) => ({ ...a, fk_actioncomm: rel(a.fk_actioncomm) })),
  };
};

let diferencias = 0;
let iguales = 0;
let preorden = false;
for (const o of OPS) {
  // La línea E viene de una preorden que pidió 500 (para el límite de integros).
  if (!preorden && lineas.php.E && lineas.erp.E) {
    preorden = true;
    for (const [db, idl] of [
      [dbPhp, lineas.php.E],
      [dbErpPool, lineas.erp.E],
    ] as const) {
      await q(
        db,
        `INSERT INTO llx_integros_precommande_venta_link (fk_precommande, fk_precommandedet,
           fk_commande, fk_commandedet, fk_product, qty_total, qty_realizada, qty_excedente, datec, fk_user)
         VALUES (1, 1, ?, ?, 5036, 500, 500, 0, NOW(), 1)`,
        [P.borrador, idl],
      );
    }
  }
  const [dp, de] = [await ultimo(dbPhp), await ultimo(dbErpPool)];
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, P[o.pedido]!, dp);
  const se = await estado(dbErpPool, P[o.pedido]!, de);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (p === e && distintos.length === 0) {
    iguales++;
    console.log(`  igual      ${o.nombre}: ${e}`);
    continue;
  }
  if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
  }
  for (const k of distintos)
    console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
}
console.log(`\nRechazos de integros:\n  ${rechazosPhp.join('\n  ')}`);
console.log(`\nRechazos de erp-node:\n  ${errores.join('\n  ')}`);
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
console.log(
  `\n${iguales} iguales, ${diferencias} diferencias, ${OPS.length - iguales - diferencias} esperadas.`,
);
process.exit(diferencias === 0 ? 0 : 1);
