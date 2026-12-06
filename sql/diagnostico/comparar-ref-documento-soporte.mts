/**
 * Comparador del consecutivo del documento soporte y de la nota de ajuste (etapa DS1): integros
 * (getNextRefCC, php/documento-soporte-ref-copia.php) contra erp-node (DocumentoSoporteService, con
 * los permisos de producción de erp_node), sobre la MISMA copia de mercaboy. Mercaboy no tiene
 * resoluciones de documento soporte: se siembran (vigentes, vencida, agotada, de nota de ajuste) y
 * se ponen refs de documento soporte a facturas de la copia. Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-ref-documento-soporte.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { DocumentoSoporteRepositorio } =
  await import('../../libs/domain/src/compras/documento-soporte.repositorio.js');
const { DocumentoSoporteService } =
  await import('../../libs/domain/src/compras/documento-soporte.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_dsref';
const DOCS = join(tmpdir(), 'documentos-prueba-dsref');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `dsref-${process.pid}.sql`);
const mysql = (s: string) =>
  execFileSync('mysql', [...mysqlArgs, COPIA, '-N', '-e', s], { env: mysqlEnv })
    .toString()
    .trim();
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
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], {
    env: mysqlEnv,
  });
  rmSync(volcado, { force: true });

  // Resoluciones: DS vigente (1-100), DSE vigente (50-60), DSV vencida, DSX agotada (1-3) y de
  // notas de ajuste NAS (1-50) y NAV vencida.
  const hoy = mysql(
    "SELECT DATE_FORMAT(CONVERT_TZ(NOW(), @@session.time_zone, '-05:00'), '%Y-%m-%d')",
  );
  mysql(`INSERT INTO llx_facturacione_config_cuenta_cobro
      (prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, date_creation, estado) VALUES
      ('DS', 18760000001, 1, 1, 100, '2026-01-01', '2027-12-31', NOW(), 1),
      ('DSE', 18760000002, 1, 50, 60, '2026-01-01', '2027-12-31', NOW(), 1),
      ('DSV', 18760000003, 1, 1, 100, '2025-01-01', '2025-12-31', NOW(), 1),
      ('DSX', 18760000004, 1, 1, 3, '2026-01-01', '2027-12-31', NOW(), 1),
      ('DSI', 18760000005, 1, 1, 100, '2026-01-01', '2027-12-31', NOW(), 0)`);
  mysql(`INSERT INTO llx_facturacione_config_creditnote_cuenta_cobro
      (prefijo, resolucion, tipo_factura, de, a, fecha_desde, fecha_hasta, date_creation, estado) VALUES
      ('NAS', 18760000010, 1, 1, 50, '2026-01-01', '2027-12-31', NOW(), 1),
      ('NAV', 18760000011, 1, 1, 50, '2025-01-01', '2025-06-30', NOW(), 1)`);
  const ids = new Map(
    mysql(
      `SELECT prefijo, rowid FROM llx_facturacione_config_cuenta_cobro
       UNION ALL SELECT prefijo, rowid FROM llx_facturacione_config_creditnote_cuenta_cobro`,
    )
      .split('\n')
      .map((l) => l.split('\t') as [string, string])
      .map(([p, id]) => [p, Number(id)]),
  );
  // Refs ya usadas: DS7, DSE55, DSX1..DSX3 y NAS4 en facturas de la copia.
  const facturas = mysql('SELECT rowid FROM llx_facture_fourn ORDER BY rowid LIMIT 6')
    .split('\n')
    .map(Number);
  ['DS7', 'DSE55', 'DSX1', 'DSX2', 'DSX3', 'NAS4'].forEach((ref, i) =>
    mysql(`UPDATE llx_facture_fourn SET ref = '${ref}' WHERE rowid = ${facturas[i]}`),
  );

  const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
  const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
  const pool = createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: limitado.usuario,
    password: limitado.clave,
    database: COPIA,
    dateStrings: true,
    timezone: 'local',
  });
  try {
    const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
    const servicio = new DocumentoSoporteService(new DocumentoSoporteRepositorio(db), new Reloj());
    const casos: Array<{ nombre: string; tipo: 0 | 2; prefijo: string | null; esperada?: string }> =
      [
        { nombre: 'DS con DS7 usado', tipo: 0, prefijo: 'DS' },
        { nombre: 'DSE desde 50 con DSE55 usado', tipo: 0, prefijo: 'DSE' },
        { nombre: 'DSV vencida', tipo: 0, prefijo: 'DSV' },
        { nombre: 'DSX agotada', tipo: 0, prefijo: 'DSX' },
        { nombre: 'DSI inactiva', tipo: 0, prefijo: 'DSI' },
        { nombre: 'sin elegir: la vigente más reciente', tipo: 0, prefijo: null },
        { nombre: 'nota de ajuste NAS', tipo: 2, prefijo: 'NAS' },
        { nombre: 'nota de ajuste NAV vencida', tipo: 2, prefijo: 'NAV' },
      ];
    const r = spawnSync(
      'php83',
      ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/documento-soporte-ref-copia.php'],
      {
        env: {
          ...env,
          COPIA,
          DOCUMENTOS: DOCS,
          ENTRADA: JSON.stringify(
            casos.map((c) => ({ tipo: c.tipo, resolucion: c.prefijo ? ids.get(c.prefijo) : 0 })),
          ),
        },
      },
    );
    if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
    const php = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '[]') as Array<{
      ref: string | number;
    }>;
    const conn = await pool.getConnection();
    try {
      const tx = drizzle({ client: conn, schema: esquema, mode: 'default' }) as never;
      for (const [i, c] of casos.entries()) {
        let erp: string;
        try {
          erp = (
            await servicio.siguiente(tx, c.tipo === 2, 1, c.prefijo ? ids.get(c.prefijo)! : null)
          ).ref;
        } catch (e) {
          erp = `error: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
        }
        const p = php[i]!.ref;
        const iguales = p === -2 ? erp.startsWith('error') : p === erp;
        if (iguales) console.log(`  igual      ${c.nombre}: PHP ${p} · ERP ${erp}`);
        else if (c.esperada) {
          esperadas++;
          console.log(`  ESPERADA   ${c.nombre}: PHP ${p} · ERP ${erp} — ${c.esperada}`);
        } else {
          diferencias++;
          console.log(`  DIFERENCIA ${c.nombre}: PHP ${p} · ERP ${erp}`);
        }
      }
      const opciones = await servicio.opciones(tx, false, 1);
      console.log(
        `  opciones del diálogo (hoy ${hoy}): ${opciones.map((o) => `${o.prefijo}→${o.siguiente}`).join(', ')}`,
      );
    } finally {
      conn.release();
    }
  } finally {
    await pool.end();
    borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  }
} finally {
  rmSync(volcado, { force: true });
  rmSync(DOCS, { recursive: true, force: true });
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
    env: mysqlEnv,
  });
}
console.log(
  diferencias === 0
    ? `\nCero diferencias (${esperadas} esperadas).`
    : `\n${diferencias} diferencias (${esperadas} esperadas).`,
);
process.exit(diferencias === 0 ? 0 : 1);
