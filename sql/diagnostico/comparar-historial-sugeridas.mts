/**
 * Comparador de Compras sugeridas, etapa 3c (historial de análisis): integros
 * (php/compras-sugeridas-historial-copia.php, lo de guardarHistorial y deleteHistorial con su
 * auditoría) contra erp-node (HistorialComprasSugeridasService, con los permisos de producción de
 * erp_node y sql/2026-12-06_compras-sugeridas-historial.sql), cada uno en su COPIA de mercaboy.
 * Compara la fila del historial (conteos, período, notas, usuario), el detalle producto a producto
 * y la auditoría de guardar y de eliminar. Correcciones de erp-node (ESPERADAS): la sugerencia ya
 * resta lo que viene en camino y el detalle trae además filtros, en camino y almacén.
 * Borra las copias al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-historial-sugeridas.mts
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
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { ComprasSugeridasService } =
  await import('../../libs/domain/src/compras/compras-sugeridas.service.js');
const { HistorialComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/historial-compras-sugeridas.repositorio.js');
const { HistorialComprasSugeridasService } =
  await import('../../libs/domain/src/compras/historial-compras-sugeridas.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_hist_php';
const COPIA_ERP = 'mercaboy_prueba_hist_erp';
const DOCS = join(tmpdir(), 'documentos-prueba-hist');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `hist-${process.pid}.sql`);
type Filas = Array<Record<string, unknown>>;
let diferencias = 0;
let esperadas = 0;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const igualNum = (a: unknown, b: unknown) => {
  const x = num(a);
  const y = num(b);
  if (x === null || y === null) return x === y;
  return Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));
};

try {
  rmSync(DOCS, { recursive: true, force: true });
  mkdirSync(DOCS, { recursive: true });
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  for (const c of [COPIA_PHP, COPIA_ERP]) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${c}; CREATE DATABASE ${c} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
      ],
      { env: mysqlEnv },
    );
    execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${c} < ${volcado}`], { env: mysqlEnv });
  }
  rmSync(volcado, { force: true });

  const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
  const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
    'sql/2026-12-06_compras-sugeridas-historial.sql',
  ]);
  const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
    createPool({
      socketPath: '/var/lib/mysql/mysql.sock',
      user: usuario,
      password: clave,
      database,
      dateStrings: true,
      timezone: 'local',
    });
  const dbPhp = pool(COPIA_PHP);
  const dbErp = pool(COPIA_ERP);
  const dbServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
  try {
    const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
      ((await db.query(s, p)) as unknown as [Filas])[0];
    // "Hoy" de integros sale del MySQL (UTC): erp-node calcula con el mismo reloj.
    const ahoraDb = String(
      (await q(dbErp, "SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS a"))[0]!.a,
    );
    const reloj = { ahora: () => new Date(ahoraDb.replace(' ', 'T')) };
    const db = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
    const constantes = new ConstantesService(new ConstantesRepositorio(db), {
      dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
    } as never);
    const almacenes = new AlmacenesService(new AlmacenesRepositorio(db));
    const sugeridas = new ComprasSugeridasService(
      new ComprasSugeridasRepositorio(db),
      constantes,
      new AlcanceComprasService(constantes, almacenes),
      almacenes,
      reloj as never,
    );
    const servicio = new HistorialComprasSugeridasService(
      new HistorialComprasSugeridasRepositorio(db),
      sugeridas,
      new TransaccionesLegado(db, dbServicios as never),
      reloj as never,
    );
    const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };

    const php = (entrada: object) => {
      const r = spawnSync(
        'php83',
        [
          '-d',
          'date.timezone=America/Bogota',
          '-d',
          'memory_limit=1G',
          'sql/diagnostico/php/compras-sugeridas-historial-copia.php',
        ],
        {
          env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS: DOCS, ENTRADA: JSON.stringify(entrada) },
          maxBuffer: 64 * 1024 * 1024,
        },
      );
      if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
      return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
        ok: boolean;
        rowid?: number;
        error?: string;
      };
    };
    const maximo = async (db: ReturnType<typeof pool>) =>
      Number(
        (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!
          .m,
      );
    const auditoria = (db: ReturnType<typeof pool>, desde: number) =>
      q(
        db,
        `SELECT modulo, card, elementtype, fk_actioncomm, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
        [desde],
      );
    const historial = async (db: ReturnType<typeof pool>, id: number) =>
      (
        await q(
          db,
          `SELECT fk_user, fk_soc, nombre_proveedor, periodo, fecha_inicio, fecha_fin, total_productos,
                  cnt_quiebre, cnt_critico, cnt_alerta, cnt_ok, notas, detalle
           FROM llx_informes_compras_historial WHERE rowid = ?`,
          [id],
        )
      )[0];

    const cat = Number(
      (
        await q(
          dbPhp,
          'SELECT fk_categorie AS id FROM llx_categorie_product GROUP BY fk_categorie ORDER BY COUNT(*) DESC LIMIT 1',
        )
      )[0]!.id,
    );
    const casos: Array<{
      nombre: string;
      php: Record<string, unknown>;
      erp: Record<string, unknown>;
    }> = [
      {
        nombre: 'semanal con notas',
        php: { notas: 'Revisión semanal', periodo: 'week' },
        erp: { periodo: 'week' },
      },
      {
        nombre: 'mensual, solo pendientes',
        php: { notas: '', periodo: 'month', soloPendientes: true },
        erp: { periodo: 'month', soloPendientes: true },
      },
      {
        nombre: `quincenal, categoría ${cat}`,
        php: { notas: 'Licores', periodo: '15d', categoriaProductoId: [cat] },
        erp: { periodo: '15d', categoriasProducto: [cat] },
      },
    ];
    for (const c of casos) {
      const malas: string[] = [];
      let esperadasCaso = 0;
      const ap = await maximo(dbPhp);
      const ae = await maximo(dbErp);
      const rp = php({ usuario: 1, accion: 'guardar', body: c.php });
      if (!rp.ok) throw new Error(`PHP: ${rp.error}`);
      const re = await servicio.guardar(
        admin,
        { notas: String(c.php.notas ?? ''), consulta: { filtros: [], parametros: c.erp } },
        () => true,
      );
      const hp = (await historial(dbPhp, rp.rowid!))!;
      const he = (await historial(dbErp, re.id))!;
      for (const k of Object.keys(hp).filter((k) => k !== 'detalle')) {
        if (String(hp[k] ?? '') !== String(he[k] ?? '')) {
          malas.push(`fila ${k}: integros ${JSON.stringify(hp[k])} · erp ${JSON.stringify(he[k])}`);
        }
      }
      const dp = JSON.parse(String(hp.detalle)) as Filas;
      const de = JSON.parse(String(he.detalle)) as { productos: Filas };
      const porRef = new Map(de.productos.map((p) => [String(p.ref), p]));
      if (dp.length !== de.productos.length) {
        malas.push(`productos: integros ${dp.length} · erp ${de.productos.length}`);
      }
      for (const a of dp) {
        const b = porRef.get(String(a.ref));
        if (!b) {
          malas.push(`${String(a.ref)}: solo en integros`);
          continue;
        }
        const pares: Array<[string, unknown, unknown]> = [
          ['nombre', a.nombre, b.nombre],
          ['stock', a.stock, Math.trunc(Number(b.stock))],
          ['urgencia', a.urgencia, b.urgencia],
          ['margen', a.margen, b.margen],
        ];
        for (const [campo, x, y] of pares) {
          const n = (v: unknown) =>
            typeof v === 'number' ||
            (typeof v === 'string' && v !== '' && Number.isFinite(Number(v)));
          if (n(x) && n(y) ? igualNum(x, y) : (x ?? null) === (y ?? null)) continue;
          malas.push(
            `${String(a.ref)} ${campo}: integros ${JSON.stringify(x)} · erp ${JSON.stringify(y)}`,
          );
        }
        const esperada = Math.max(Number(a.suger) - Number(b.enCamino), 0);
        if (Math.trunc(Number(b.suger)) !== esperada) {
          malas.push(
            `${String(a.ref)} suger: integros ${String(a.suger)} − en camino ${String(b.enCamino)} · erp ${String(b.suger)}`,
          );
        } else if (Number(b.enCamino) > 0 && Number(a.suger) > 0) esperadasCaso++;
      }
      const audP = await auditoria(dbPhp, ap);
      const audE = await auditoria(dbErp, ae);
      if (JSON.stringify(audP) !== JSON.stringify(audE)) {
        malas.push(
          `auditoría guardar:\n      PHP ${JSON.stringify(audP)}\n      ERP ${JSON.stringify(audE)}`,
        );
      }
      // Eliminar
      const bp = await maximo(dbPhp);
      const be = await maximo(dbErp);
      php({ usuario: 1, accion: 'borrar', rowid: rp.rowid });
      await servicio.borrar(admin, re.id);
      const quedan = [await historial(dbPhp, rp.rowid!), await historial(dbErp, re.id)];
      if (quedan.some((x) => x)) malas.push('eliminar: el análisis sigue');
      const bP = await auditoria(dbPhp, bp);
      const bE = await auditoria(dbErp, be);
      if (JSON.stringify(bP) !== JSON.stringify(bE)) {
        malas.push(
          `auditoría eliminar:\n      PHP ${JSON.stringify(bP)}\n      ERP ${JSON.stringify(bE)}`,
        );
      }
      esperadas += esperadasCaso;
      diferencias += malas.length;
      console.log(
        `${malas.length ? 'DIFERENCIA' : 'igual     '} ${c.nombre}: ${dp.length} productos, ${malas.length} diferencias, ${esperadasCaso} ESPERADAS (en camino)`,
      );
      for (const m of malas.slice(0, 12)) console.log(`    ${m}`);
      if (malas.length > 12) console.log(`    … y ${malas.length - 12} más`);
    }
  } finally {
    await dbPhp.end();
    await dbErp.end();
    await dbServicios.end();
    borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  }
} finally {
  rmSync(volcado, { force: true });
  rmSync(DOCS, { recursive: true, force: true });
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
console.log(
  diferencias === 0
    ? `\nCero diferencias (${esperadas} ESPERADAS).`
    : `\n${diferencias} diferencias (${esperadas} ESPERADAS).`,
);
process.exit(diferencias === 0 ? 0 : 1);
