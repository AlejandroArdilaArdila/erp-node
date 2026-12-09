/**
 * Comparador de las depreciaciones del cierre fiscal: integros (php/depreciaciones-copia.php con
 * los endpoints depreciacion-* de class/api_cierrefiscal.class.php) contra erp-node
 * (DepreciacionesService), cada uno en su COPIA de mercaboy, con los mismos pasos en el mismo
 * orden. erp-node corre con el usuario MySQL limitado (permisos de producción más
 * sql/2026-12-07_depreciaciones.sql).
 *
 * Mercaboy no tiene activos fijos: se crean tres en la copia de integros (línea recta con centro de
 * costo, por producción y suma de dígitos que cruza de año), su cronograma lo genera integros
 * (Depreciacion::guardarCronograma) y la copia de erp-node se clona de esa.
 *
 *   1. Vista previa de 2025: activos, cuotas, montos, estados y resumen.
 *   2. Contabiliza cuotas en orden: asientos (todas las columnas), estados y auditoría.
 *   3. Revertir una que no es la última: los dos la rechazan con el mismo mensaje. Revertir la
 *      última: sin asiento y pendiente.
 *   4. Unidades de producción de dos cuotas: valores del cronograma y llx_integros_depreciacion_unidades;
 *      contabilizar una sin unidades se rechaza igual; contabilizar con unidades.
 *   5. Historial del año, historial por años y cronograma del activo.
 *
 * Diferencias esperadas (correcciones de erp-node, que se prueban solo de su lado): contabilizar
 * fuera de orden se rechaza (integros lo dejaba por la API); unidades en un activo que no es por
 * producción se rechazan; la entidad del asiento y del registro de unidades es la del usuario
 * (integros deja 0 en las unidades porque ActivosFijos no carga su entidad sin multicompany).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-depreciaciones.mts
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { DepreciacionesRepositorio } =
  await import('../../libs/domain/src/contabilidad/depreciaciones.repositorio.js');
const { DepreciacionesService } =
  await import('../../libs/domain/src/contabilidad/depreciaciones.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_dep_php';
const COPIA_ERP = 'mercaboy_prueba_dep_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };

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
  rmSync(join(tmpdir(), 'documentos-prueba-depreciaciones'), { recursive: true, force: true });
});

const volcar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `dep-cmp-${process.pid}.sql`);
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

function php(entrada: Record<string, unknown>): { ok: boolean; r?: unknown; error?: string } {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/depreciaciones-copia.php'],
    {
      env: { ...env, COPIA: COPIA_PHP, ENTRADA: JSON.stringify({ usuario: 1, ...entrada }) },
      encoding: 'utf8',
    },
  );
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(linea) as { ok: boolean; r?: unknown; error?: string };
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}

// ---------------------------------------------------------------- copia de integros con activos
volcar('mercaboy', COPIA_PHP);
const dbPhp = pool(COPIA_PHP);
const uno = async (s: string, p: unknown[] = []) => (await q(dbPhp, s, p))[0];
const auxiliar = async (prefijo: string) =>
  (
    await uno(
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE ?
     AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
     ORDER BY c.codigo LIMIT 1`,
      [`${prefijo}%`],
    )
  )?.codigo as string;
const gasto = await auxiliar('5160');
const acumulada = await auxiliar('1592');
const costo = await auxiliar('1524');
// Mercaboy no tiene centros de costo: uno en la copia para probar el débito con centro.
const centro = (
  (await dbPhp.query(
    "INSERT INTO llx_integros_centros_costos (fk_padre, titulo, descripcion) VALUES (NULL, 'Prueba', 'Prueba')",
  )) as unknown as [{ insertId: number }]
)[0].insertId;
if (!gasto || !acumulada) throw new Error('La copia no tiene cuentas 5160 / 1592 auxiliares.');
console.log(`Gasto ${gasto}, acumulada ${acumulada}, costo ${costo}, centro de costo ${centro}`);
await q(
  dbPhp,
  `INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('MAIN_INFO_COSTCENTER', 1, '1', 'chaine', 0)
   ON DUPLICATE KEY UPDATE value = '1'`,
);
const ACTIVOS = [
  // ref, label, amount, salvamento, vida, método, capacidad, unidad, inicio, centro
  ['CMP-DEP-1', 'Computador portátil', '1200.00', '0.00', 12, 'linea_recta', null, null, '2025-07-01', centro || null],
  ['CMP-DEP-2', 'Troqueladora', '1000.00', '100.00', 6, 'por_produccion', '100.00', 'Golpes', '2025-10-01', null],
  ['CMP-DEP-3', 'Vehículo de reparto', '5000.00', '500.00', 24, 'suma_digitos', null, null, '2024-11-01', null],
] as const;
const ids: number[] = [];
for (const [ref, label, monto, salv, vida, metodo, cap, unidad, inicio, cc] of ACTIVOS) {
  const r = (await dbPhp.query(
    `INSERT INTO llx_integros_activosfijos (ref, entity, label, amount, qty, fk_centro_costo, fecha_ingreso,
       vida_util, valor_vida_util, valor_salvamento, cuenta_contable_codigo, cuenta_depreciacion_activo,
       cuenta_depreciacion_gasto, es_vehiculo, fk_activofijo_vehiculo, es_inmueble, fk_activofijo_inmueble,
       aplica_poliza, fk_integros_poliza, metodo_depreciacion, capacidad_produccion, unidad_produccion,
       fecha_inicio_deprec, estado, date_creation, fk_user_creat)
     VALUES (?, 1, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, 1, NOW(), 1)`,
    [ref, label, monto, cc, inicio, vida, monto, salv, costo ?? gasto, acumulada, gasto, metodo, cap, unidad, inicio],
  )) as unknown as [{ insertId: number }];
  const id = r[0].insertId;
  ids.push(id);
  const c = php({ accion: 'cronograma', id });
  if (!c.ok) throw new Error(`integros no generó el cronograma de ${ref}: ${JSON.stringify(c)}`);
}
const [A1, A2, A3] = ids as [number, number, number];
volcar(COPIA_PHP, COPIA_ERP);
const dbErpRoot = pool(COPIA_ERP);

// ---------------------------------------------------------------- servicios de erp-node
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-07_depreciaciones.sql',
]);
limitadoCreado = limitado;
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const dep = new DepreciacionesService(
  new DepreciacionesRepositorio(dbErp),
  new NotasContablesRepositorio(dbErp),
  periodos,
  constantes,
  transacciones,
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;

const erp = async <T,>(f: () => Promise<T>) => {
  try {
    return { ok: true as const, r: await f() };
  } catch (e) {
    const x = e as { status?: number; response?: { error?: string } };
    return { ok: false as const, codigo: x.status, error: x.response?.error ?? String(e) };
  }
};
const msgPhp = (r: { r?: unknown }) => {
  const o = r.r as { status: number; msg?: string };
  return o.status === 0 ? { ok: true } : { ok: false, error: o.msg };
};
const msgErp = (r: { ok: boolean; error?: string }) =>
  r.ok ? { ok: true } : { ok: false, error: r.error };

let fallas = 0;
const igual = (nombre: string, a: unknown, b: unknown) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    console.log(`✓ ${nombre}`);
  } else {
    fallas++;
    console.log(`✗ ${nombre}\n   integros: ${ja}\n   erp-node: ${jb}`);
  }
};
const verdad = (nombre: string, v: boolean, detalle?: unknown) => {
  if (v) console.log(`✓ ${nombre}`);
  else {
    fallas++;
    console.log(`✗ ${nombre} ${detalle === undefined ? '' : JSON.stringify(detalle)}`);
  }
};
const num = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);

// Estado de la base de cada lado.
const cronogramaDb = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT fk_activo, periodo, fecha_fin, valor_libros_inicio, depreciacion_periodo,
              depreciacion_acumulada, valor_libros_fin, unidades_produccion, estado
         FROM llx_integros_depreciacion_cronograma WHERE fk_activo IN (?) ORDER BY rowid`,
      [ids],
    )
  ).map((o) => ({ ...o }));
const asientosDb = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT entity, piece_num, DATE_FORMAT(doc_date, '%Y-%m-%d') AS doc_date, doc_type, doc_ref, fk_doc,
              doc_amarre_ref, doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero,
              thirdparty_code, subledger_account, subledger_label, numero_compte, label_compte,
              label_operation, base, debit, credit, montant, sens, fk_user_author, fk_user, code_journal,
              journal_label, fk_centro_costos, DATE_FORMAT(fecha_documento, '%Y-%m-%d') AS fecha_documento
         FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'depreciacion_activo'
        ORDER BY piece_num, sens DESC, rowid`,
    )
  ).map((o) => ({ ...o, base: num(o.base), debit: num(o.debit), credit: num(o.credit) }));
const unidadesDb = async (db: Pool) =>
  q(
    db,
    `SELECT fk_activo, fk_cronograma, fecha, unidades, descripcion, entity, fk_user_creat
       FROM llx_integros_depreciacion_unidades ORDER BY rowid`,
  );
const auditoriaDb = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE modulo = 'activos_fijos' ORDER BY rowid`,
    )
  ).map((o) => ({
    ...o,
    cambios: (JSON.parse(String(o.cambios)) as Array<Record<string, string>>).sort((a, b) =>
      String(a.campo).localeCompare(String(b.campo)),
    ),
  }));
const cuotaId = async (db: Pool, activo: number, periodo: number) =>
  Number(
    (
      await q(
        db,
        'SELECT rowid FROM llx_integros_depreciacion_cronograma WHERE fk_activo = ? AND periodo = ?',
        [activo, periodo],
      )
    )[0]?.rowid,
  );

const pasoBase = async (nombre: string) => {
  igual(`${nombre}: cronograma`, await cronogramaDb(dbPhp), await cronogramaDb(dbErpRoot));
  igual(`${nombre}: asientos`, await asientosDb(dbPhp), await asientosDb(dbErpRoot));
  igual(`${nombre}: auditoría`, await auditoriaDb(dbPhp), await auditoriaDb(dbErpRoot));
};

const contabilizar = async (nombre: string, activo: number, periodo: number) => {
  const id = await cuotaId(dbPhp, activo, periodo);
  igual(
    `${nombre}: respuesta`,
    msgPhp(php({ accion: 'contabilizarPeriodo', cuerpo: { rowid_cron: id } })),
    msgErp(await erp(() => dep.contabilizar(actor, id))),
  );
};

try {
  igual('0 cronogramas iguales de partida', await cronogramaDb(dbPhp), await cronogramaDb(dbErpRoot));

  // 1. Vista previa
  const pp = php({ accion: 'preview', cuerpo: { anio: 2025, periodos_a_depreciar: 12 } }).r as {
    activos: Array<Record<string, unknown>>;
    resumen: Record<string, unknown>;
  };
  const pe = await dep.vistaPrevia(actor, 2025);
  igual(
    '1 vista previa: activos',
    pp.activos.map((a) => [a.rowid, a.ref, a.metodo, a.periodos_pendientes, a.periodos_contabilizados, num(a.monto_pendiente), num(a.monto_contabilizado), a.estado]),
    pe.activos.map((a) => [a.id, a.ref, a.metodoTexto, a.pendientes, a.contabilizados, num(a.montoPendiente), num(a.montoContabilizado), a.estado]),
  );
  igual(
    '1 vista previa: resumen',
    [pp.resumen.total_activos, num(pp.resumen.total_anio), num(pp.resumen.total_contabilizado), num(pp.resumen.total_pendiente)],
    [pe.resumen.activos, num(pe.resumen.total), num(pe.resumen.contabilizado), num(pe.resumen.pendiente)],
  );

  // 2. Contabilizar en orden
  await contabilizar('2 A1 período 1 (con centro de costo)', A1, 1);
  await contabilizar('2 A1 período 2', A1, 2);
  await contabilizar('2 A3 período 1 (año anterior)', A3, 1);
  await contabilizar('2 A3 período 2', A3, 2);
  await pasoBase('2 contabilizar');
  const fuera = await erp(async () => dep.contabilizar(actor, await cuotaId(dbErpRoot, A1, 4)));
  verdad('2 erp-node rechaza contabilizar fuera de orden', !fuera.ok && /primero el período 3/.test(fuera.error ?? ''), fuera);
  const repetida = await erp(async () => dep.contabilizar(actor, await cuotaId(dbErpRoot, A1, 2)));
  igual('2 repetida', { ok: false, error: 'El período ya fue contabilizado.' }, msgErp(repetida));

  // 3. Revertir
  const r1 = await cuotaId(dbPhp, A1, 1);
  igual(
    '3 revertir una que no es la última',
    msgPhp(php({ accion: 'revertirPeriodo', cuerpo: { rowid_cron: r1 } })),
    msgErp(await erp(() => dep.revertir(actor, r1))),
  );
  const r2 = await cuotaId(dbPhp, A1, 2);
  igual(
    '3 revertir la última',
    msgPhp(php({ accion: 'revertirPeriodo', cuerpo: { rowid_cron: r2 } })),
    msgErp(await erp(() => dep.revertir(actor, r2))),
  );
  await pasoBase('3 revertir');

  // 4. Unidades de producción
  const u1 = await cuotaId(dbPhp, A2, 1);
  const u2 = await cuotaId(dbPhp, A2, 2);
  const u3 = await cuotaId(dbPhp, A2, 3);
  igual(
    '4 unidades período 1',
    msgPhp({ r: { status: (php({ accion: 'unidades', cuerpo: { rowid_cron: u1, unidades: 10.5, descripcion: 'Turno 1' } }).r as { status: number }).status } }),
    msgErp(await erp(() => dep.guardarUnidades(actor, u1, { unidades: '10.5', descripcion: 'Turno 1' }))),
  );
  igual(
    '4 unidades período 2',
    (php({ accion: 'unidades', cuerpo: { rowid_cron: u2, unidades: 20, descripcion: '' } }).r as { status: number }).status === 0,
    (await erp(() => dep.guardarUnidades(actor, u2, { unidades: 20 }))).ok,
  );
  // integros deja entity 0 (ActivosFijos no carga su entidad sin multicompany); erp-node, la del usuario.
  igual(
    '4 unidades: registro',
    (await unidadesDb(dbPhp)).map((o) => ({ ...o, entity: 1 })),
    await unidadesDb(dbErpRoot),
  );
  igual(
    '4 contabilizar sin unidades',
    msgPhp(php({ accion: 'contabilizarPeriodo', cuerpo: { rowid_cron: u3 } })),
    msgErp(await erp(() => dep.contabilizar(actor, u3))),
  );
  await contabilizar('4 A2 período 1', A2, 1);
  await pasoBase('4 unidades');
  const noPP = await erp(async () => dep.guardarUnidades(actor, await cuotaId(dbErpRoot, A1, 3), { unidades: 5 }));
  verdad('4 erp-node rechaza unidades en línea recta', !noPP.ok && /no se deprecia por producción/.test(noPP.error ?? ''), noPP);

  // 5. Lecturas
  const hp = php({ accion: 'historico', cuerpo: { anio: 2025 } }).r as {
    anio_ya_paso: boolean;
    activos: Array<Record<string, unknown>>;
    resumen: Record<string, unknown>;
  };
  const he = await dep.historial(actor, 2025);
  igual(
    '5 historial 2025',
    [hp.anio_ya_paso, hp.activos.map((a) => [a.rowid, a.total_periodos, a.periodos_contabilizados, a.periodos_pendientes, num(a.monto_contabilizado), num(a.monto_pendiente), a.estado]), num(hp.resumen.monto_contabilizado), num(hp.resumen.monto_pendiente)],
    [he.anioYaPaso, he.activos.map((a) => [a.id, a.periodos, a.contabilizados, a.pendientes, num(a.montoContabilizado), num(a.montoPendiente), a.estado]), num(he.resumen.contabilizado), num(he.resumen.pendiente)],
  );
  const ap = php({ accion: 'anios' }).r as { anios: Array<Record<string, unknown>> };
  const ae = await dep.anios(actor);
  igual(
    '5 historial por años',
    ap.anios.map((a) => [a.anio, a.total_activos, a.total_periodos, a.periodos_contabilizados, a.periodos_pendientes, num(a.monto_contabilizado), num(a.monto_pendiente), a.anio_ya_paso, a.estado]),
    ae.map((a) => [a.anio, a.activos, a.periodos, a.contabilizados, a.pendientes, num(a.montoContabilizado), num(a.montoPendiente), a.anioYaPaso, a.estado]),
  );
  for (const [nombre, activo, anio] of [
    ['A2', A2, 2025],
    ['A3', A3, 2025],
  ] as const) {
    const cp = php({ accion: 'cronogramaActivo', cuerpo: { fk_activo: activo, anio } }).r as {
      periodos: Array<Record<string, unknown>>;
    };
    const ce = await dep.cronograma(actor, activo, anio);
    igual(
      `5 cronograma ${nombre} ${anio}`,
      cp.periodos.map((p) => [p.rowid, p.periodo, p.fecha_fin, num(p.valor_libros_inicio), num(p.depreciacion_periodo), num(p.depreciacion_acumulada), num(p.valor_libros_fin), num(p.unidades_produccion), p.estado]),
      ce.periodos.map((p) => [p.id, p.periodo, p.fechaFin, num(p.valorLibrosInicio), num(p.depreciacionPeriodo), num(p.depreciacionAcumulada), num(p.valorLibrosFin), num(p.unidades), p.estado]),
    );
  }
} finally {
  await Promise.all([dbPhp.end(), dbErpRoot.end(), dbErpServicios.end()]);
}
console.log(fallas === 0 ? '\nComparador OK' : `\n${fallas} diferencia(s)`);
process.exit(fallas === 0 ? 0 : 1);
