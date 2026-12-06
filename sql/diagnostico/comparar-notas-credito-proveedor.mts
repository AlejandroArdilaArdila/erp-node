/**
 * Comparador de notas crédito de proveedor, etapa 1 (borrador): integros
 * (php/facturas-proveedor-copia.php, op notacredito/linea/editarlinea/quitarlinea, con las llamadas
 * de custom/integros/fourn/card.php action=add type=2 e invoiceAvoirWithLines) contra erp-node
 * (FacturasProveedorEdicionService.crearNotaCredito y las líneas), cada uno en su COPIA de
 * mercaboy. La factura de origen es la validada con retefuente que tenga más líneas. Tras cada
 * operación compara las notas (sin reloj), sus líneas y los extrafields de ambas. Las correcciones
 * (docs/pendientes-equipo.md, notas crédito de proveedor) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-notas-credito-proveedor.mts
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
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_ncprov_php';
const COPIA_ERP = 'mercaboy_prueba_ncprov_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-ncprov-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-ncprov-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const mysql = (copia: string, sentencia: string) =>
  execFileSync('mysql', [...mysqlArgs, copia, '-N', '-e', sentencia], { env: mysqlEnv })
    .toString()
    .trim();
const volcado = join(tmpdir(), `ncprov-${process.pid}.sql`);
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

// La factura de origen: validada, de compra, con retefuente y la que más líneas tenga.
const [origen, proveedor, condicion, modo, cuenta] = mysql(
  COPIA_PHP,
  `SELECT f.rowid, f.fk_soc, COALESCE(f.fk_cond_reglement, ''), COALESCE(f.fk_mode_reglement, ''), COALESCE(f.fk_account, 0)
   FROM llx_facture_fourn f JOIN llx_facture_fourn_extrafields fe ON fe.fk_object = f.rowid
   WHERE f.type = 0 AND f.fk_statut = 1 AND COALESCE(fe.cuenta_cobro, 0) = 0 AND fe.retefuente > 0
   ORDER BY (SELECT COUNT(*) FROM llx_facture_fourn_det d WHERE d.fk_facture_fourn = f.rowid) DESC, f.rowid
   LIMIT 1`,
).split('\t');
const lineasOrigen = mysql(
  COPIA_PHP,
  `SELECT rowid, qty FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${origen} AND product_type <> 9 ORDER BY rang, rowid`,
)
  .split('\n')
  .map((x) => x.split('\t'))
  .map(([idLinea, cantidad]) => ({ idLinea: Number(idLinea), cantidad: String(Number(cantidad)) }));
const [producto, ivaProducto] = mysql(
  COPIA_PHP,
  `SELECT d.fk_product, d.tva_tx FROM llx_facture_fourn_det d WHERE d.fk_facture_fourn = ${origen}
   AND d.fk_product IS NOT NULL ORDER BY d.rang LIMIT 1`,
).split('\t');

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
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
  'sql/2026-12-05_facturas-proveedor-borrador.sql',
  'sql/2026-12-05_facturas-proveedor-lineas.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ------------------------------------------------------------------------------ operaciones
interface Op {
  nombre: string;
  op: 'notacredito' | 'linea' | 'editarlinea' | 'quitarlinea';
  /** Índice de la nota (en el orden en que se crearon; -1 la última). */
  nota?: number;
  datos?: Record<string, unknown>;
  esperada?: string;
}
const cabecera = {
  fecha: '2026-12-05',
  condicionPago: condicion === '' ? null : Number(condicion),
  modoPago: modo === '' ? null : Number(modo),
  cuenta: Number(cuenta) || null,
  etiqueta: 'Devolución',
  notaPublica: '',
  notaPrivada: '',
};
const OPS: Op[] = [
  {
    nombre: `nota crédito de la factura ${origen} copiando todas sus líneas`,
    op: 'notacredito',
    datos: { ...cabecera, origen: Number(origen), refProveedor: 'NC-1', conLineas: true },
  },
  {
    nombre: 'nota crédito sin factura de origen',
    op: 'notacredito',
    datos: { ...cabecera, refProveedor: 'NC-2' },
  },
  {
    nombre: 'agregar un producto a la nota sin origen',
    op: 'linea',
    nota: -1,
    datos: {
      producto: Number(producto),
      cantidad: '3',
      precio: '1000.37',
      iva: String(Number(ivaProducto)),
    },
  },
  {
    nombre: 'agregar una línea libre',
    op: 'linea',
    nota: -1,
    datos: { cantidad: '1', precio: '5000', iva: '0', descripcion: 'Ajuste de precio', tipo: 1 },
    esperada:
      'erp-node recalcula las retenciones también con una línea libre (integros no; ya documentado en facturas)',
  },
  {
    nombre: 'cambiar la cantidad del producto',
    op: 'editarlinea',
    nota: -1,
    datos: { linea: 1, cantidad: '5' },
  },
  { nombre: 'quitar la línea libre', op: 'quitarlinea', nota: -1, datos: { linea: 2 } },
  {
    nombre: 'agregar un producto con precio que se ajusta al TTC entero (840,34 + IVA)',
    op: 'linea',
    nota: -1,
    datos: { producto: Number(producto), cantidad: '2', precio: '840.34', iva: '19' },
    esperada:
      'integros, al ajustar el precio al TTC entero, deja la línea en positivo (resta a la nota); erp-node la deja negativa',
  },
  {
    nombre: 'otra nota crédito de la misma factura copiando todo',
    op: 'notacredito',
    datos: { ...cabecera, origen: Number(origen), refProveedor: 'NC-3', conLineas: true },
    esperada:
      'integros la crea aunque la factura ya esté acreditada; erp-node 409 (no pasa lo que queda por acreditar)',
  },
];

const notas = { php: [] as number[], erp: [] as number[] };
const nota = (lado: 'php' | 'erp', o: Op) => {
  const i = o.nota ?? 0;
  return notas[lado][i < 0 ? notas[lado].length + i : i] ?? 0;
};

const php = async (o: Op) => {
  const d = o.datos ?? {};
  const entrada: Record<string, unknown> =
    o.op === 'notacredito'
      ? {
          op: 'notacredito',
          usuario: 1,
          proveedor: Number(proveedor),
          ...d,
          condicionPago: d.condicionPago ?? '',
          modoPago: d.modoPago ?? '',
          cuenta: d.cuenta ?? 0,
        }
      : { op: o.op, usuario: 1, id: nota('php', o), ...d };
  if (o.op === 'editarlinea') {
    const l = (
      await q(
        dbPhp,
        `SELECT qty, pu_ht, remise_percent, tva_tx, description, COALESCE(fk_product, 0) AS producto, product_type, COALESCE(ref, '') AS ref
         FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? ORDER BY rang, rowid LIMIT 1 OFFSET ?`,
        [nota('php', o), Number(d.linea) - 1],
      )
    )[0]!;
    Object.assign(entrada, {
      cantidad: l.qty,
      precio: l.pu_ht,
      descuento: l.remise_percent,
      iva: l.tva_tx,
      descripcion: l.description,
      producto: Number(l.producto),
      tipo: Number(l.product_type),
      refProveedor: l.ref,
      ...d,
    });
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/facturas-proveedor-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS: DOCS_PHP, ENTRADA: JSON.stringify(entrada) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    error?: string;
    id?: number;
    retenciones?: { status: number; msg: string };
  };
  if (o.op === 'notacredito' && s.ok) notas.php.push(s.id ?? 0);
  const ret =
    s.retenciones && s.retenciones.status !== 1 ? ` (retenciones: ${s.retenciones.msg})` : '';
  return s.ok ? `aceptada${ret}` : `rechazada: ${s.error ?? ''}`;
};

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(dbErp));
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const servicio = new FacturasProveedorEdicionService(
  new FacturasProveedorEdicionRepositorio(),
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const erp = async (o: Op) => {
  try {
    const d = o.datos ?? {};
    const id = nota('erp', o);
    const idLinea = async () =>
      Number(
        (
          await q(
            dbErpPool,
            'SELECT rowid FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? ORDER BY rang, rowid LIMIT 1 OFFSET ?',
            [id, Number(d.linea) - 1],
          )
        )[0]?.rowid ?? 0,
      );
    if (o.op === 'notacredito') {
      const { origen: idOrigen, conLineas, ...cab } = d;
      const r = await servicio.crearNotaCredito(
        admin,
        idOrigen
          ? { ...cab, idOrigen, lineas: conLineas ? lineasOrigen : [] }
          : { ...cab, idProveedor: Number(proveedor) },
        todo,
      );
      notas.erp.push(r.id);
    } else if (o.op === 'linea') {
      await servicio.agregarLinea(
        admin,
        id,
        {
          idProducto: d.producto ?? null,
          tipo: d.tipo ?? 0,
          cantidad: d.cantidad,
          precio: d.precio,
          descuento: d.descuento ?? '0',
          iva: d.iva,
          descripcion: d.descripcion ?? '',
        },
        todo,
      );
    } else if (o.op === 'editarlinea') {
      const { linea: _l, ...cambios } = d;
      await servicio.editarLinea(admin, id, await idLinea(), cambios, todo);
    } else await servicio.quitarLinea(admin, id, await idLinea(), todo);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String((e as { cause?: unknown }).cause ?? e)}`;
  }
};

// ---------------------------------------------------------------------------------- estado
const RELOJ = ['tms', 'datec', 'date_valid', 'date_closing'];
const PROV = /PROV\d+/g;
/**
 * Sin los totales en multimoneda (erp-node los niega en las líneas copiadas; integros los deja
 * positivos, ESPERADA en la primera operación) y con los impuestos adicionales de la cabecera
 * vacíos como 0 (erp-node los suma de las líneas copiadas; integros los deja en NULL).
 */
const IMPUESTOS = ['icui', 'ibua', 'icl', 'adv', 'otros_impuestos', 'impuesto_consumo'];
const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f))
    if (k.startsWith('multicurrency_')) continue;
    else if (IMPUESTOS.includes(k) && (v === null || Number(v) === 0)) r[k] = 0;
    else
      r[k] =
        RELOJ.includes(k) && v !== null
          ? 'fecha'
          : typeof v === 'string'
            ? v.replace(PROV, 'PROVn')
            : v;
  return r;
};
const estado = async (db: Pool, lado: 'php' | 'erp') => {
  const ids = notas[lado].length ? notas[lado] : [0];
  const indice = (v: unknown) => notas[lado].indexOf(Number(v));
  return {
    notas: (
      await q(db, 'SELECT * FROM llx_facture_fourn WHERE rowid IN (?) ORDER BY rowid', [ids])
    ).map(({ rowid: r, ...resto }) => ({ nota: indice(r), ...sinReloj(resto) })),
    lineas: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_det WHERE fk_facture_fourn IN (?) ORDER BY fk_facture_fourn, rang, rowid',
        [ids],
      )
    ).map(({ rowid: _r, fk_facture_fourn: f, ...resto }) => ({
      nota: indice(f),
      ...sinReloj(resto),
    })),
    extrasLineas: (
      await q(
        db,
        `SELECT d.fk_facture_fourn AS nota_id, d.rang AS linea_rang, e.*
         FROM llx_facture_fourn_det_extrafields e JOIN llx_facture_fourn_det d ON d.rowid = e.fk_object
         WHERE d.fk_facture_fourn IN (?) ORDER BY d.fk_facture_fourn, d.rang, d.rowid`,
        [ids],
      )
    ).map(({ rowid: _r, fk_object: _o, nota_id: f, ...resto }) => ({
      nota: indice(f),
      ...sinReloj(resto),
    })),
    extras: (
      await q(
        db,
        'SELECT * FROM llx_facture_fourn_extrafields WHERE fk_object IN (?) ORDER BY fk_object',
        [ids],
      )
    ).map(({ rowid: _r, fk_object: f, ...resto }) => ({ nota: indice(f), ...sinReloj(resto) })),
  };
};

console.log(`Factura de origen ${origen} · proveedor ${proveedor} · ${lineasOrigen.length} líneas`);
let diferencias = 0;
for (const o of OPS) {
  const p = await php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, 'php');
  const se = await estado(dbErpPool, 'erp');
  const respuesta = p.startsWith('aceptada') === e.startsWith('aceptada');
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (respuesta && distintos.length === 0) console.log(`  igual      ${o.nombre}: ${e}`);
  else {
    if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
    else {
      diferencias++;
      console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    }
    for (const k of distintos) {
      const a = sp[k] as Filas;
      const b = se[k] as Filas;
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const fa = a[i] ?? {};
        const fb = b[i] ?? {};
        const campos = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(
          (c) => JSON.stringify(fa[c]) !== JSON.stringify(fb[c]),
        );
        if (campos.length)
          console.log(
            `    ${k}[${i}] ${campos.map((c) => `${c}: PHP ${JSON.stringify(fa[c])} · ERP ${JSON.stringify(fb[c])}`).join('; ')}`,
          );
      }
    }
  }
}
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
