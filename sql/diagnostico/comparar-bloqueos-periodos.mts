/**
 * Comparador de Bloqueos de periodos, etapa 1 (consulta y configuración): integros
 * (php/bloqueos-periodos-copia.php, BloqueosConfApi real, una llamada por proceso) contra erp-node
 * (BloqueosPeriodosService), cada uno en su COPIA de mercaboy. Mercaboy no tiene bloqueos: se cargan
 * los mismos de ejemplo en las dos copias. Compara las respuestas (llevadas a los mismos campos), las
 * constantes INTEGROS_BLOQUEO_*, la bitácora nueva y las excepciones de naturaleza. Las correcciones
 * se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bloqueos-periodos.mts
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
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { BloqueosPeriodosService } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { horaBaseALocal } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.reglas.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_bloqueos_php';
const COPIA_ERP = 'mercaboy_prueba_bloqueos_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `bloqueos-${process.pid}.sql`);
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

// ---------------------------------------------------------------- bloqueos de ejemplo (iguales)
const semilla = `
INSERT INTO llx_integros_periodo_bloqueo (rowid, entity, modo, fecha_desde, fecha_hasta, alcance,
  estado, motivo, fk_user_bloqueo, date_bloqueo, fk_user_reapertura, date_reapertura,
  motivo_reapertura, reapertura_vence, total_debito, total_credito, nb_movimientos, nb_documentos,
  hash_foto, verificacion_estado, date_verificacion, fecha_programada) VALUES
 (9001, 1, 'mes', '2026-09-01', '2026-09-30', 'todo', 1, 'Cierre de septiembre', 1,
  '2026-10-08 07:00:00', NULL, NULL, NULL, NULL, 15234567.5, 15234567.5, 812, 140,
  'abc123', 1, '2026-10-09 02:00:00', NULL),
 (9002, 1, 'rango', '2026-08-01', '2026-08-31', 'grupos', 0, 'Agosto: ventas y compras', 8,
  '2026-09-08 07:00:00', 1, '2026-10-01 10:00:00', 'Ajuste de una factura\\nmal contabilizada',
  '2026-10-01 15:00:00', 1000.25, 1000.25, 10, 3, 'def456', 2, '2026-10-01 11:00:00', NULL),
 (9003, 1, 'hasta_fecha', '1900-01-01', '2025-12-31', 'todo', 2, 'Todo 2025', 1,
  '2026-01-10 07:00:00', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
  '2026-12-10 06:00:00'),
 (9004, 1, 'periodo13', '2025-01-01', '2025-12-31', 'todo', 3, 'Cierre anual 2025', 1,
  '2026-02-01 07:00:00', NULL, NULL, NULL, NULL, 0, 0, 0, 0, '', NULL, NULL, NULL),
 (9005, 1, 'rango', '2026-07-05', '2026-07-20', 'grupos', 1, 'Solo nómina', 1,
  '2026-07-21 07:00:00', NULL, NULL, NULL, NULL, 5, 5, 2, 1, 'x', NULL, NULL, NULL),
 (9006, 2, 'mes', '2026-06-01', '2026-06-30', 'todo', 1, 'Otra entidad', 1,
  '2026-07-21 07:00:00', NULL, NULL, NULL, NULL, 5, 5, 2, 1, 'x', NULL, NULL, NULL);
INSERT INTO llx_integros_periodo_bloqueo_grupo (fk_bloqueo, grupo) VALUES
 (9002, 'ventas'), (9002, 'compras'), (9005, 'nomina'), (9005, 'otro');
INSERT INTO llx_integros_periodo_bloqueo_log (entity, fk_bloqueo, accion, fk_user, datec, doc_type,
  fk_doc, doc_ref, origen, detalle) VALUES
 (1, 9002, 'bloqueo', 8, '2026-09-08 07:00:00', NULL, NULL, NULL, 'manual', 'Bloqueo inicial'),
 (1, 9002, 'reapertura', 1, '2026-10-01 10:00:00', NULL, NULL, NULL, 'manual', 'Reabierto 5 h'),
 (1, 9002, 'intento_rechazado', NULL, '2026-10-01 10:00:00', 'customer_invoice', 55, 'FV-55',
  'factura', NULL),
 (1, 9002, 'accion_nueva', 1, '2026-10-02 10:00:00', NULL, NULL, NULL, NULL, 'Sin nombre');`;
for (const db of [dbPhp, dbErpPool]) {
  const c = await db.getConnection();
  await c.query('SET SESSION sql_mode = ""');
  for (const s of semilla
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean))
    await c.query(s);
  c.release();
}

const desdeLog = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_periodo_bloqueo_log'))[0]!
    .m,
);

// ---------------------------------------------------------------- llamadas
type Json = Record<string, unknown> & { status?: number; msg?: string };
const php = (metodo: string, cuerpo: unknown = {}, get: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/bloqueos-periodos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, cuerpo, get }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
};
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new BloqueosPeriodosService(
  new BloqueosPeriodosRepositorio(dbErp),
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: '' } as never),
  new DirectorioUsuariosService(new UsuariosRepositorio(dbErp)),
  new TransaccionesLegado(dbErp, dbErpPool as never),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async <T,>(f: () => Promise<T>): Promise<T | { error: string }> => {
  try {
    return await f();
  } catch (e) {
    return { error: (e as { response?: { error?: string } }).response?.error ?? String(e) };
  }
};
const num = (v: unknown) => Number(v ?? 0);
/** integros entrega las horas con el reloj de la base (UTC); erp-node, en hora local. */
const local = (v: unknown) => (typeof v === 'string' ? horaBaseALocal(v, 0) : v);

let diferencias = 0;
const comparar = (nombre: string, p: unknown, e: unknown, esperada?: string) => {
  const igual = JSON.stringify(p) === JSON.stringify(e);
  if (igual) console.log(`  igual      ${nombre}`);
  else if (esperada) {
    console.log(`  ESPERADA   ${nombre} — ${esperada}`);
    if (env.DETALLE) console.log(`    PHP ${JSON.stringify(p)}\n    ERP ${JSON.stringify(e)}`);
  } else {
    diferencias++;
    console.log(
      `  DIFERENCIA ${nombre}\n    PHP ${JSON.stringify(p)}\n    ERP ${JSON.stringify(e)}`,
    );
  }
};

// ---------------------------------------------------------------- lecturas
console.log('Lecturas');
const pantalla = await servicio.pantalla();
const periodosPhp = (php('getPeriodos') as Json[]).map((o) => ({
  id: o.id,
  periodo: o.periodo,
  alcance: o.alcance,
  grupos: o.grupos,
  alcanceTexto: o.alcance_texto,
  estado: o.estado,
  motivo: o.motivo,
  bloqueadoPor: o.bloqueado_por,
  fechaBloqueo: local(o.date_bloqueo),
  reabiertoPor: o.reabierto_por,
  fechaReapertura: local(o.date_reapertura),
  motivoReapertura: o.motivo_reapertura,
  reaperturaVence: local(o.reapertura_vence),
  fechaProgramada: local(o.fecha_programada),
  totalDebito: num(o.total_debito),
  totalCredito: num(o.total_credito),
  movimientos: o.nb_movimientos,
  documentos: o.nb_documentos,
  huella: o.hash_foto,
  verificacion: o.verificacion_estado,
  fechaVerificacion: local(o.date_verificacion),
}));
const periodosErp = pantalla.periodos.map((o) => ({
  id: o.id,
  periodo: o.periodo,
  alcance: o.alcance,
  grupos: o.grupos,
  alcanceTexto: o.alcanceTexto,
  estado: o.estado,
  motivo: o.motivo,
  bloqueadoPor: o.bloqueadoPor,
  fechaBloqueo: o.fechaBloqueo,
  reabiertoPor: o.reabiertoPor,
  fechaReapertura: o.fechaReapertura,
  motivoReapertura: o.motivoReapertura,
  reaperturaVence: o.reaperturaVence,
  fechaProgramada: o.fechaProgramada,
  totalDebito: num(o.totalDebito),
  totalCredito: num(o.totalCredito),
  movimientos: o.movimientos,
  documentos: o.documentos,
  huella: o.huella,
  verificacion: o.verificacion,
  fechaVerificacion: o.fechaVerificacion,
}));
comparar('periodos', periodosPhp, periodosErp);
comparar(
  'grupos',
  php('getGrupos'),
  pantalla.grupos.map((g) => ({ value: g.clave, text: g.etiqueta })),
);
const estadoBd = php('getEstadoBd') as Json;
comparar('protección del libro', estadoBd, {
  triggers: pantalla.proteccion.controles,
  error: pantalla.proteccion.error,
});
comparar('usuarios activos', php('getUsuarios'), pantalla.usuarios);
for (const id of [9002, 9001, 9006, 123456]) {
  const p = (php('getHistorial', {}, { id }) as Json[]).map((o) => ({
    fecha: local(o.datec),
    accion: o.accion,
    codigo: o.accion_codigo,
    usuario: o.usuario,
    documento: o.doc_ref,
    detalle: o.detalle,
  }));
  const e = await erp(() => servicio.historial(id));
  comparar(
    `historial ${id}`,
    p,
    e,
    p.length === 0 && 'error' in e ? 'integros responde lista vacía; erp-node, 404' : undefined,
  );
}

// ---------------------------------------------------------------- escrituras
const configAuto = (o: Json) => ({
  activo: num(o.activo) === 1,
  dia: o.dia,
  diasAviso: o.aviso_dias,
  usuarios: o.usuarios,
});
const configReglas = (o: Json) => ({
  sinContabilizar: o.sin_contabilizar,
  maxHorasReapertura: o.reapertura_max_horas,
  volteadas: o.volteadas,
  cuentasTercero: o.cuentas_tercero,
});
const estado = async (db: ReturnType<typeof pool>) => ({
  constantes: await q(
    db,
    "SELECT name, value, type, visible, note, entity FROM llx_const WHERE name LIKE 'INTEGROS_BLOQUEO%' ORDER BY name, entity",
  ),
  bitacora: await q(
    db,
    'SELECT entity, fk_bloqueo, accion, fk_user, doc_type, fk_doc, doc_ref, origen, detalle FROM llx_integros_periodo_bloqueo_log WHERE rowid > ? ORDER BY rowid',
    [desdeLog],
  ),
  excepciones: await q(
    db,
    'SELECT entity, prefijo, naturaleza, descripcion, fk_user_creat FROM llx_integros_periodo_naturaleza_excepcion ORDER BY prefijo',
  ),
});
const idExcepcion = async (db: ReturnType<typeof pool>, prefijo: string) =>
  num(
    (
      await q(db, 'SELECT rowid FROM llx_integros_periodo_naturaleza_excepcion WHERE prefijo = ?', [
        prefijo,
      ])
    )[0]?.rowid,
  );

interface Op {
  nombre: string;
  php: () => Promise<unknown> | unknown;
  erp: () => Promise<unknown>;
  esperada?: string;
}
const resultado = (r: unknown): string => {
  const o = r as Json & { error?: string };
  if (o && typeof o === 'object' && 'error' in o) return `rechazada: ${o.error}`;
  if (o && typeof o === 'object' && 'status' in o)
    return num(o.status) === 1 ? 'aceptada' : `rechazada: ${o.msg}`;
  return 'aceptada';
};
const OPS: Op[] = [
  {
    nombre: 'cierre automático: activar',
    php: () => php('postConfigAuto', { activo: 1, dia: 10, aviso_dias: 2, usuarios: [1, 8] }),
    erp: () =>
      servicio.guardarCierreAutomatico(admin, {
        activo: true,
        dia: 10,
        diasAviso: 2,
        usuarios: [1, 8],
      }),
  },
  {
    nombre: 'cierre automático: día 29',
    php: () => php('postConfigAuto', { activo: 1, dia: 29, aviso_dias: 2 }),
    erp: () => servicio.guardarCierreAutomatico(admin, { activo: true, dia: 29, diasAviso: 2 }),
  },
  {
    nombre: 'cierre automático: aviso 11',
    php: () => php('postConfigAuto', { activo: 1, dia: 5, aviso_dias: 11 }),
    erp: () => servicio.guardarCierreAutomatico(admin, { activo: true, dia: 5, diasAviso: 11 }),
  },
  {
    nombre: 'cierre automático: apagar sin usuarios',
    php: () => php('postConfigAuto', { activo: 0, dia: 8, aviso_dias: 0, usuarios: [] }),
    erp: () =>
      servicio.guardarCierreAutomatico(admin, {
        activo: false,
        dia: 8,
        diasAviso: 0,
        usuarios: [],
      }),
  },
  {
    nombre: 'cierre automático: usuario que no existe',
    php: () => php('postConfigAuto', { activo: 1, dia: 8, aviso_dias: 3, usuarios: [999999] }),
    erp: () =>
      servicio.guardarCierreAutomatico(admin, {
        activo: true,
        dia: 8,
        diasAviso: 3,
        usuarios: [999999],
      }),
    esperada: 'integros guarda cualquier id; erp-node solo usuarios activos',
  },
  {
    nombre: 'reglas: mover, 8 h, bloquear, otras cuentas',
    php: () =>
      php('postConfigReglas', {
        sin_contabilizar: 'mover',
        reapertura_max_horas: 8,
        volteadas: 'bloquear',
        cuentas_tercero: '13, 22,2805',
      }),
    erp: () =>
      servicio.guardarReglas(admin, {
        sinContabilizar: 'mover',
        maxHorasReapertura: 8,
        volteadas: 'bloquear',
        cuentasTercero: '13, 22,2805',
      }),
  },
  {
    nombre: 'reglas: sin cambios',
    php: () =>
      php('postConfigReglas', {
        sin_contabilizar: 'mover',
        reapertura_max_horas: 8,
        volteadas: 'bloquear',
        cuentas_tercero: '13,22,2805',
      }),
    erp: () =>
      servicio.guardarReglas(admin, {
        sinContabilizar: 'mover',
        maxHorasReapertura: 8,
        volteadas: 'bloquear',
        cuentasTercero: '13,22,2805',
      }),
  },
  {
    nombre: 'reglas: modo inválido',
    php: () => php('postConfigReglas', { sin_contabilizar: 'x', reapertura_max_horas: 8 }),
    erp: () => servicio.guardarReglas(admin, { sinContabilizar: 'x', maxHorasReapertura: 8 }),
  },
  {
    nombre: 'reglas: 25 horas',
    php: () => php('postConfigReglas', { sin_contabilizar: 'rechazar', reapertura_max_horas: 25 }),
    erp: () =>
      servicio.guardarReglas(admin, { sinContabilizar: 'rechazar', maxHorasReapertura: 25 }),
  },
  {
    nombre: 'reglas: cuentas con letras',
    php: () =>
      php('postConfigReglas', {
        sin_contabilizar: 'rechazar',
        reapertura_max_horas: 5,
        cuentas_tercero: '13,ab',
      }),
    erp: () =>
      servicio.guardarReglas(admin, {
        sinContabilizar: 'rechazar',
        maxHorasReapertura: 5,
        cuentasTercero: '13,ab',
      }),
  },
  {
    nombre: 'reglas: volver a rechazar, 5 h, avisar',
    php: () =>
      php('postConfigReglas', {
        sin_contabilizar: 'rechazar',
        reapertura_max_horas: 5,
        volteadas: 'avisar',
        cuentas_tercero: '13,22,23,2805',
      }),
    erp: () =>
      servicio.guardarReglas(admin, {
        sinContabilizar: 'rechazar',
        maxHorasReapertura: 5,
        volteadas: 'avisar',
        cuentasTercero: '13,22,23,2805',
      }),
  },
  {
    nombre: 'reglas: ninguna cuenta por tercero',
    php: () =>
      php('postConfigReglas', {
        sin_contabilizar: 'rechazar',
        reapertura_max_horas: 5,
        volteadas: 'avisar',
        cuentas_tercero: '',
      }),
    erp: () =>
      servicio.guardarReglas(admin, {
        sinContabilizar: 'rechazar',
        maxHorasReapertura: 5,
        volteadas: 'avisar',
        cuentasTercero: '',
      }),
    esperada:
      "integros borra la constante y vuelven los prefijos por defecto; erp-node guarda '-' (ninguna)",
  },
  {
    nombre: 'excepción: crear 9991592 crédito',
    php: () =>
      php('postExcepcionesNaturaleza', {
        prefijo: ' 9991592 ',
        naturaleza: 'credito',
        descripcion: 'Depreciación acumulada',
      }),
    erp: () =>
      servicio.guardarExcepcion(admin, null, {
        prefijo: ' 9991592 ',
        naturaleza: 'credito',
        descripcion: 'Depreciación acumulada',
      }),
  },
  {
    nombre: 'excepción: crear 9992408 ambas sin descripción',
    php: () => php('postExcepcionesNaturaleza', { prefijo: '9992408', naturaleza: 'ambas' }),
    erp: () => servicio.guardarExcepcion(admin, null, { prefijo: '9992408', naturaleza: 'ambas' }),
  },
  {
    nombre: 'excepción: prefijo repetido',
    php: () => php('postExcepcionesNaturaleza', { prefijo: '9991592', naturaleza: 'debito' }),
    erp: () => servicio.guardarExcepcion(admin, null, { prefijo: '9991592', naturaleza: 'debito' }),
  },
  {
    nombre: 'excepción: prefijo con letras',
    php: () => php('postExcepcionesNaturaleza', { prefijo: '15A', naturaleza: 'debito' }),
    erp: () => servicio.guardarExcepcion(admin, null, { prefijo: '15A', naturaleza: 'debito' }),
  },
  {
    nombre: 'excepción: naturaleza inválida',
    php: () => php('postExcepcionesNaturaleza', { prefijo: '15', naturaleza: 'x' }),
    erp: () => servicio.guardarExcepcion(admin, null, { prefijo: '15', naturaleza: 'x' }),
  },
  {
    nombre: 'excepción: editar 9992408 a débito',
    php: async () =>
      php('postExcepcionesNaturaleza', {
        id: await idExcepcion(dbPhp, '9992408'),
        prefijo: '9992408',
        naturaleza: 'debito',
        descripcion: 'IVA',
      }),
    erp: async () =>
      servicio.guardarExcepcion(admin, await idExcepcion(dbErpPool, '9992408'), {
        prefijo: '9992408',
        naturaleza: 'debito',
        descripcion: 'IVA',
      }),
  },
  {
    nombre: 'excepción: editar 9992408 con el prefijo de 9991592',
    php: async () =>
      php('postExcepcionesNaturaleza', {
        id: await idExcepcion(dbPhp, '9992408'),
        prefijo: '9991592',
        naturaleza: 'debito',
      }),
    erp: async () =>
      servicio.guardarExcepcion(admin, await idExcepcion(dbErpPool, '9992408'), {
        prefijo: '9991592',
        naturaleza: 'debito',
      }),
  },
  {
    nombre: 'excepción: eliminar 9991592',
    php: async () =>
      php('postEliminarExcepcionNaturaleza', { id: await idExcepcion(dbPhp, '9991592') }),
    erp: async () => servicio.eliminarExcepcion(admin, await idExcepcion(dbErpPool, '9991592')),
  },
  {
    nombre: 'excepción: eliminar una que no existe',
    php: () => php('postEliminarExcepcionNaturaleza', { id: 999999 }),
    erp: () => servicio.eliminarExcepcion(admin, 999999),
  },
];

console.log('Escrituras');
for (const o of OPS) {
  const p = resultado(await o.php());
  const e = resultado(await erp(o.erp));
  const sp = await estado(dbPhp);
  const se = await estado(dbErpPool);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p === e && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p}\n    ERP ${e}`);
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
    // Las dos copias siguen iguales para las operaciones siguientes
    await dbErpPool.query("DELETE FROM llx_const WHERE name LIKE 'INTEGROS_BLOQUEO%'");
    for (const c of sp.constantes)
      await dbErpPool.query(
        'INSERT INTO llx_const (name, value, type, visible, note, entity) VALUES (?, ?, ?, ?, ?, ?)',
        [c.name, c.value, c.type, c.visible, c.note, c.entity],
      );
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}`);
    detalle();
  }
}

// Lecturas de configuración después de las escrituras
const final = await servicio.pantalla();
comparar(
  'config del cierre automático',
  configAuto(php('getConfigAuto') as Json),
  final.cierreAutomatico,
);
comparar('config de las reglas', configReglas(php('getConfigReglas') as Json), final.reglas);
comparar(
  'excepciones',
  (php('getExcepcionesNaturaleza') as Json[]).map(({ id: _i, ...x }) => x),
  final.excepciones.map(({ id: _i, ...x }) => x),
);
// La hora de la bitácora: las dos con el reloj de la base
const horas = async (db: ReturnType<typeof pool>) =>
  (
    await q(
      db,
      'SELECT TIMESTAMPDIFF(MINUTE, datec, NOW()) AS m FROM llx_integros_periodo_bloqueo_log WHERE rowid > ? ORDER BY rowid DESC LIMIT 1',
      [desdeLog],
    )
  ).map((f) => Math.round(num(f.m) / 60));
comparar(
  'hora de la bitácora (horas de diferencia con NOW())',
  await horas(dbPhp),
  await horas(dbErpPool),
);

await dbPhp.end();
await dbErpPool.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
