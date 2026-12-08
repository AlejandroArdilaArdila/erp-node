/**
 * Comparador del cuadre de caja (Punto de venta › Aperturas y cierres, etapa P2): integros
 * (php/cuadre-copia.php con guardarCuadre, cerrarCuadre, abrirCuadre, getLogCuadre y
 * getFacturasPostCuadre de CierresApi, con el cuerpo que arma listCierres.js) contra erp-node
 * (CuadreCajaService), cada uno en su COPIA de mercaboy, con los mismos pasos en el mismo orden.
 * erp-node corre con el usuario MySQL limitado (permisos de producción más
 * sql/2026-12-07_pos-cuadre.sql). integros corre sin zona horaria, como en el servidor (UTC).
 *
 * Se comparan, tras cada paso, las columnas del cuadre de la sesión, el historial
 * (integrospos_cuadre_log: acción, usuario y los JSON de antes y después) y la auditoría global
 * (modulo pos_sesiones, campo por campo). Las fechas no se comparan: erp-node escribe hora local
 * e integros UTC (corrección); se revisa que la de erp-node sea la hora local de ahora.
 *
 * Pasos (sesión 13, cerrada y sin cuadre):
 *   1. Guardar Efectivo y CREDIBANCO.
 *   2. Guardar lo mismo (ni historial ni auditoría).
 *   3. Cambiar el efectivo, quitar CREDIBANCO y agregar Nequi.
 *   4. Cerrar con lo escrito (integros: guardar y luego cerrar, como su pantalla).
 *   5. Guardar con el cuadre cerrado: los dos rechazan con el mismo texto.
 *   6. Abrir el cuadre.
 *   7. Guardar sin medios (cuadre NULL, total 0, sin efectivo).
 *   8. Historial (getLogCuadre).
 *   9. Facturas después del cuadre: una sincronizada antes y otra después del registro.
 * Comportamiento (esperadas, corrigen integros):
 *  10. Sesión 15, con la caja abierta: integros guarda; erp-node responde 409.
 *  11. Nota crédito de la 13 solo por pos_source (sin fk_apertura): integros la lista; erp-node no.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-cuadre-caja.mts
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
const { CuadreCajaRepositorio } =
  await import('../../libs/domain/src/pos/cuadre-caja.repositorio.js');
const { CuadreCajaService } = await import('../../libs/domain/src/pos/cuadre-caja.service.js');
const { FacturasPosRepositorio } =
  await import('../../libs/domain/src/facturacion/facturas-pos.repositorio.js');
const { FacturasPosService } =
  await import('../../libs/domain/src/facturacion/facturas-pos.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { Reloj, formatearFechaHora } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_cuadre_php';
const COPIA_ERP = 'mercaboy_prueba_cuadre_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const SESION = 13;
const ABIERTA = 15;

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
  rmSync(join(tmpdir(), 'documentos-prueba-cuadre'), { recursive: true, force: true });
});

const volcar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `cuadre-cmp-${process.pid}.sql`);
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

function php(accion: string, cuerpo: Record<string, unknown> = {}, rowid = 0): unknown {
  const r = spawnSync('php83', ['sql/diagnostico/php/cuadre-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, accion, cuerpo, rowid }),
    },
    encoding: 'utf8',
  });
  const linea =
    r.stdout
      .trim()
      .split('\n')
      .filter((l) => l.trim() !== '')
      .pop() ?? '';
  try {
    return JSON.parse(linea) as unknown;
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}

// ── Copias y casos ────────────────────────────────────────────────────────
volcar('mercaboy', COPIA_PHP);
const dbPhp = pool(COPIA_PHP);
// Facturas de la sesión 13 para «después del cuadre» (fechas en UTC, como la llena MySQL):
// una sincronizada hace una hora (antes de los registros del cuadre) y otra dentro de una hora.
const factura = async (
  ref: string,
  tipo: number,
  total: string,
  apertura: number | null,
  fechas: string,
) => {
  const r = (await dbPhp.query(
    `INSERT INTO llx_facture (ref, entity, type, fk_soc, datec, datef, total_ttc, fk_statut, pos_source)
     VALUES (?, 1, ?, (SELECT MIN(rowid) FROM llx_societe s), NOW(), CURDATE(), ?, 1, ?)`,
    [ref, tipo, total, String(SESION)],
  )) as unknown as [{ insertId: number }];
  await q(
    dbPhp,
    `INSERT INTO llx_facture_extrafields (fk_object, fk_apertura, tipo_fac, fechas) VALUES (?, ?, 2, ${fechas})`,
    [r[0].insertId, apertura],
  );
};
await factura('CMP-ANTES', 0, '10000', SESION, 'UTC_TIMESTAMP() - INTERVAL 1 HOUR');
await factura('CMP-DESPUES', 0, '25000', SESION, 'UTC_TIMESTAMP() + INTERVAL 1 HOUR');
await factura('CMP-NC', 2, '-5000', SESION, 'UTC_TIMESTAMP() + INTERVAL 1 HOUR');
await factura('CMP-NC-SOLO-POS', 2, '-3000', null, 'UTC_TIMESTAMP() + INTERVAL 1 HOUR');
volcar(COPIA_PHP, COPIA_ERP);
const dbErpRoot = pool(COPIA_ERP);

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, ['sql/2026-12-07_pos-cuadre.sql']);
limitadoCreado = limitado;
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const servicio = new CuadreCajaService(
  new CuadreCajaRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbErpServicios as never),
  new FacturasPosService(new FacturasPosRepositorio(dbErp)),
  new DirectorioUsuariosService(new UsuariosRepositorio(dbErp, {} as never)),
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;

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
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const sesion = async (db: Pool, id: number) =>
  (
    await q(
      db,
      `SELECT CAST(cuadre AS CHAR) AS cuadre, monto_contado_cajero, efectivo_entregado, cuadre_estado
         FROM llx_integrospos_terminal_aperturacierre WHERE rowid = ?`,
      [id],
    )
  ).map((o) => ({ ...o, cuadre: o.cuadre === null ? null : JSON.parse(String(o.cuadre)) }))[0];
const historial = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT fk_apertura, accion, CAST(datos_anteriores AS CHAR) AS a, CAST(datos_nuevos AS CHAR) AS n,
              fk_user, fecha
         FROM llx_integrospos_cuadre_log ORDER BY rowid`,
    )
  ).map((o) => ({
    ...o,
    a: o.a === null ? null : JSON.parse(String(o.a)),
    n: o.n === null ? null : JSON.parse(String(o.n)),
  }));
const auditoria = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios, datec
         FROM llx_integros_auditoria_cambios WHERE modulo = 'pos_sesiones' ORDER BY rowid`,
    )
  ).map((o) => ({ ...o, cambios: JSON.parse(String(o.cambios)) as unknown }));

// Las filas nuevas de erp-node van en hora local (las de la sesión 14 ya estaban en mercaboy).
const inicio = formatearFechaHora(new Date());
async function comparar(paso: string, id = SESION): Promise<void> {
  const [sp, se] = [await sesion(dbPhp, id), await sesion(dbErpRoot, id)];
  if (igual(sp, se)) ok(`${paso}: sesión`);
  else mal(`${paso}: sesión`, { integros: sp, erp: se });

  const [hp, he] = [await historial(dbPhp), await historial(dbErpRoot)];
  const sinFecha = (h: Filas) => h.map(({ fecha: _f, ...r }) => r);
  const fechasMal = he.filter(
    (h) => Number(h.fk_apertura) !== 14 && String(h.fecha) < inicio.slice(0, 16),
  );
  if (igual(sinFecha(hp), sinFecha(he)) && fechasMal.length === 0) {
    ok(`${paso}: historial (${he.length})`);
  } else mal(`${paso}: historial`, { integros: hp, erp: he });

  const [ap, ae] = [await auditoria(dbPhp), await auditoria(dbErpRoot)];
  const sinDatec = (a: Filas) => a.map(({ datec: _d, ...r }) => r);
  const datecMal = ae.filter(
    (a) => Number(a.fk_element) !== 14 && String(a.datec) < inicio.slice(0, 16),
  );
  if (igual(sinDatec(ap), sinDatec(ae)) && datecMal.length === 0) {
    ok(`${paso}: auditoría (${ae.length})`);
  } else mal(`${paso}: auditoría`, { integros: ap, erp: ae });
}

const medios = (pares: Array<[number, string, number]>) =>
  pares.map(([id, label, valor]) => ({ id, label, valor }));
const erpCuerpo = (pares: Array<[number, string, number]>) => ({
  cuadre: pares.map(([id, , valor]) => ({ id, valor: String(valor) })),
});

console.log('Comparando el cuadre de caja…');
const errorDe = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return null;
  } catch (e) {
    return (e as { response?: { error?: string } }).response?.error ?? String(e);
  }
};
const pasoGuardar = async (nombre: string, pares: Array<[number, string, number]>) => {
  const p = php('guardarCuadre', { rowid: SESION, cuadre: medios(pares) }) as { ok?: boolean };
  if (!p.ok) throw new Error(`${nombre}: integros falló ${JSON.stringify(p)}`);
  await servicio.guardar(actor, SESION, erpCuerpo(pares));
  await comparar(nombre);
};

await pasoGuardar('1. guardar', [
  [3, 'Efectivo', 150000],
  [12, 'CREDIBANCO', 80000.5],
]);
await pasoGuardar('2. guardar sin cambios', [
  [3, 'Efectivo', 150000],
  [12, 'CREDIBANCO', 80000.5],
]);
await pasoGuardar('3. cambiar medios', [
  [3, 'Efectivo', 140000],
  [1, 'Nequi', 20000],
]);

{
  const pares: Array<[number, string, number]> = [
    [3, 'Efectivo', 140000],
    [1, 'Nequi', 25000],
  ];
  const g = php('guardarCuadre', { rowid: SESION, cuadre: medios(pares) }) as { ok?: boolean };
  const c = php('cerrarCuadre', { rowid: SESION }) as { ok?: boolean };
  if (!g.ok || !c.ok) throw new Error(`4: integros falló ${JSON.stringify([g, c])}`);
  await servicio.cerrar(actor, SESION, erpCuerpo(pares));
  await comparar('4. cerrar con lo escrito');
}

{
  const p = php('guardarCuadre', { rowid: SESION, cuadre: [] }) as { error?: string };
  const e = await errorDe(() => servicio.guardar(actor, SESION, { cuadre: [] }));
  if (p.error && p.error === e) ok(`5. guardar cerrado: «${e}»`);
  else mal('5. guardar cerrado', { integros: p, erp: e });
  await comparar('5. sin cambios');
}

{
  const p = php('abrirCuadre', { rowid: SESION }) as { ok?: boolean };
  if (!p.ok) throw new Error(`6: integros falló ${JSON.stringify(p)}`);
  await servicio.abrir(actor, SESION);
  await comparar('6. abrir');
  const p2 = php('abrirCuadre', { rowid: SESION }) as { error?: string };
  const e2 = await errorDe(() => servicio.abrir(actor, SESION));
  if (p2.error && p2.error === e2) ok(`6b. abrir abierto: «${e2}»`);
  else mal('6b. abrir abierto', { integros: p2, erp: e2 });
}

await pasoGuardar('7. guardar sin medios', []);

{
  const p = php('getLogCuadre', {}, SESION) as Array<Record<string, unknown>>;
  const e = await servicio.historial(SESION);
  const norm = (x: Record<string, unknown> | null) =>
    x === null
      ? null
      : {
          medios: ((x.cuadre ?? x.medios ?? []) as Array<Record<string, unknown>>).map((m) => [
            Number(m.id),
            m.label,
            Number(m.valor),
          ]),
          contado: x.monto_contado_cajero ?? x.contado,
          efectivo: x.efectivo_entregado ?? x.efectivo,
          cerrado:
            x.cuadre_estado !== undefined ? Number(x.cuadre_estado) === 1 : (x.cerrado ?? null),
        };
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const lado = (filas: Array<Record<string, unknown>>, a: string, b: string) =>
    filas.map((f) => {
      const [x, y] = [norm(f[a] as never), norm(f[b] as never)];
      const fijar = (z: ReturnType<typeof norm>) =>
        z && { ...z, contado: n(z.contado), efectivo: n(z.efectivo) };
      return [f.accion, f.usuario, fijar(x), fijar(y)];
    });
  const [lp, le] = [
    lado(p, 'datos_anteriores', 'datos_nuevos'),
    lado(e as never, 'anteriores', 'nuevos'),
  ];
  if (igual(lp, le)) ok(`8. historial (${le.length} filas)`);
  else mal('8. historial', { integros: lp, erp: le });
}

{
  // Para tener referencia con el cuadre cerrado (getFacturasPostCuadre usa el último cierre).
  php('cerrarCuadre', { rowid: SESION });
  await servicio.cerrar(actor, SESION, {});
  const p = php('getFacturasPostCuadre', {}, SESION) as {
    cuadre_cerrado: boolean;
    facturas: Array<{ ref: string; tipo: string; total_ttc: number }>;
    total: number;
  };
  const e = await servicio.facturasPosteriores(SESION);
  const refsP = p.facturas.map((f) => [f.ref, f.tipo, Number(f.total_ttc)]);
  const refsE = e.facturas.map((f) => [f.ref, f.tipo, Number(f.total)]);
  const soloPos = refsP.filter((r) => r[0] === 'CMP-NC-SOLO-POS');
  const sinSoloPos = refsP.filter((r) => r[0] !== 'CMP-NC-SOLO-POS');
  if (p.cuadre_cerrado === e.cuadreCerrado && igual(sinSoloPos, refsE)) {
    ok(`9. facturas después del cuadre: ${refsE.map((r) => r[0]).join(', ')}`);
  } else mal('9. facturas después del cuadre', { integros: refsP, erp: refsE });
  if (soloPos.length === 1) {
    esperada('11. nota solo por pos_source: integros la lista, erp-node solo las de la apertura');
  } else mal('11. nota solo por pos_source', { integros: refsP });
  if (refsE.some((r) => r[0] === 'CMP-ANTES')) mal('9b. la anterior al cuadre no va', refsE);
}

{
  const pares: Array<[number, string, number]> = [[3, 'Efectivo', 1000]];
  const p = php('guardarCuadre', { rowid: ABIERTA, cuadre: medios(pares) }) as { ok?: boolean };
  const e = await errorDe(() => servicio.guardar(actor, ABIERTA, erpCuerpo(pares)));
  if (p.ok && e === 'La caja está abierta: el cuadre se registra cuando se cierre.') {
    esperada('10. caja abierta: integros guarda, erp-node responde 409');
  } else mal('10. caja abierta', { integros: p, erp: e });
}

console.log(
  fallas === 0
    ? `\nSin diferencias (${esperadas} esperadas).`
    : `\n${fallas} diferencia(s), ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpRoot.end(), dbErpServicios.end()]);
process.exit(fallas === 0 ? 0 : 1);
