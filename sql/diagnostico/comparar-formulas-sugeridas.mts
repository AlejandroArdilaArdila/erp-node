/**
 * Comparador de Compras sugeridas, etapa 3b (guardar las fórmulas de pedido por proveedor): integros
 * (php/compras-sugeridas-formula-copia.php, lo de CompraspendientesApi::saveFormula con su
 * auditoría) contra erp-node (FormulasComprasSugeridasService, con los permisos de producción de
 * erp_node y sql/2026-12-06_compras-sugeridas-formulas.sql), cada uno en su COPIA de mercaboy. Una
 * llamada de integros por proveedor (como la pantalla); erp-node guarda los mismos de una vez.
 * Compara la tabla de fórmulas y las filas de auditoría nuevas. Borra las copias al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-formulas-sugeridas.mts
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
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { FormulasComprasSugeridasService } =
  await import('../../libs/domain/src/compras/formulas-compras-sugeridas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_formulas_php';
const COPIA_ERP = 'mercaboy_prueba_formulas_erp';
const DOCS = join(tmpdir(), 'documentos-prueba-formulas');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `formulas-${process.pid}.sql`);
const mysql = (copia: string, s: string) =>
  execFileSync('mysql', [...mysqlArgs, copia, '-N', '-e', s], { env: mysqlEnv })
    .toString()
    .trim();
type Filas = Array<Record<string, unknown>>;
let diferencias = 0;
let esperadas = 0;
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

  const provs = mysql(
    COPIA_PHP,
    `SELECT s.rowid FROM llx_societe s WHERE s.fournisseur = 1
       AND EXISTS (SELECT 1 FROM llx_product_fournisseur_price p WHERE p.fk_soc = s.rowid)
     ORDER BY s.rowid LIMIT 3`,
  )
    .split('\n')
    .map(Number);
  const cliente = Number(
    mysql(COPIA_PHP, 'SELECT MIN(rowid) FROM llx_societe WHERE fournisseur = 0 AND client = 1'),
  );

  const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
  const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
    'sql/2026-12-06_compras-sugeridas-formulas.sql',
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
  const dbErpPool = pool(COPIA_ERP);
  const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
  try {
    const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
      ((await db.query(s, p)) as unknown as [Filas])[0];
    const db = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
    const servicio = new FormulasComprasSugeridasService(
      new ComprasSugeridasRepositorio(db),
      new TransaccionesLegado(db, dbErpServicios as never),
      new Reloj(),
    );
    const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
    const estado = async (db: ReturnType<typeof pool>, desde: number) => ({
      formulas: await q(
        db,
        'SELECT fk_soc, formula FROM llx_informes_proveedor_formula ORDER BY fk_soc',
      ),
      auditoria: await q(
        db,
        `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
        [desde],
      ),
    });
    const maximo = async (db: ReturnType<typeof pool>) =>
      Number(
        (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!
          .m,
      );
    const ops: Array<{
      nombre: string;
      proveedores: number[];
      formula: string;
      esperada?: string;
    }> = [
      { nombre: `${provs[0]} quincenal`, proveedores: [provs[0]!], formula: 'x1.5' },
      { nombre: `${provs[0]} a 3 semanas`, proveedores: [provs[0]!], formula: '/4x3' },
      {
        nombre: `${provs[1]} y ${provs[2]} mensual (aplicar a los elegidos)`,
        proveedores: [provs[1]!, provs[2]!],
        formula: 'x30',
      },
      { nombre: `${provs[0]} sin configurar`, proveedores: [provs[0]!], formula: '' },
      {
        nombre: `${provs[1]} otra vez mensual (sin cambio)`,
        proveedores: [provs[1]!],
        formula: 'x30',
      },
      {
        nombre: `un cliente (${cliente}) que no es proveedor`,
        proveedores: [cliente],
        formula: 'x30',
        esperada: 'integros la guarda sin revisar el tercero; erp-node 409',
      },
    ];
    for (const o of ops) {
      const dp = await maximo(dbPhp);
      const de = await maximo(dbErpPool);
      const rp: string[] = [];
      for (const id of o.proveedores) {
        const r = spawnSync(
          'php83',
          [
            '-d',
            'date.timezone=America/Bogota',
            'sql/diagnostico/php/compras-sugeridas-formula-copia.php',
          ],
          {
            env: {
              ...env,
              COPIA: COPIA_PHP,
              DOCUMENTOS: DOCS,
              ENTRADA: JSON.stringify({ usuario: 1, fk_soc: id, formula: o.formula }),
            },
          },
        );
        if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
        const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
          ok: boolean;
          error?: string;
        };
        rp.push(s.ok ? 'aceptada' : `rechazada: ${s.error ?? ''}`);
      }
      let re: string;
      try {
        await servicio.guardar(
          admin,
          { proveedores: o.proveedores, formula: o.formula },
          () => true,
        );
        re = 'aceptada';
      } catch (e) {
        re = `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
      }
      const sp = await estado(dbPhp, dp);
      const se = await estado(dbErpPool, de);
      const p = rp.every((x) => x === 'aceptada') ? 'aceptada' : rp.join(' · ');
      const iguales =
        p.startsWith('aceptada') === re.startsWith('aceptada') &&
        JSON.stringify(sp) === JSON.stringify(se);
      if (iguales) console.log(`  igual      ${o.nombre}: ${re}`);
      else {
        if (o.esperada) {
          esperadas++;
          console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${re} — ${o.esperada}`);
        } else {
          diferencias++;
          console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${re}`);
        }
        console.log(`    PHP ${JSON.stringify(sp)}\n    ERP ${JSON.stringify(se)}`);
      }
    }
  } finally {
    await dbPhp.end();
    await dbErpPool.end();
    await dbErpServicios.end();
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
    ? `\nCero diferencias (${esperadas} esperadas).`
    : `\n${diferencias} diferencias (${esperadas} esperadas).`,
);
process.exit(diferencias === 0 ? 0 : 1);
