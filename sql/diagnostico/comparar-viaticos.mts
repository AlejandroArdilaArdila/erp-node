/**
 * Comparador de Gastos y viáticos GV1 (consulta): la API real de custom/gastosviaticos
 * (ViaticosApi: consulta base de /listado, /resumen y /ficha, por php/viaticos-copia.php) contra
 * erp-node (ViaticosService, con los permisos de producción), sobre una COPIA con viáticos
 * sembrados en todos los estados, gastos, documentos contables, asiento, historial y cobro por
 * nómina.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ViaticosRepositorio } =
  await import('../../libs/domain/src/viaticos/viaticos.repositorio.js');
const { ViaticosService } = await import('../../libs/domain/src/viaticos/viaticos.service.js');
const { Reloj } = await import('../../libs/shared/src/index.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_viaticos';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `viaticos-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const db = pool(COPIA);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
const dbServicios = pool(COPIA, limitado.usuario, limitado.clave);
let limpio = false;
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR_COPIAS) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  }
};
process.on('exit', limpiar);
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];
const ins = async (s: string, p: unknown[] = []) =>
  Number(((await db.query(s, p)) as unknown as [{ insertId: number }])[0].insertId);

const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const servicio = new ViaticosService(new ViaticosRepositorio(dbErp), constantes, new Reloj());

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/viaticos-copia.php',
    ],
    {
      env: { ...env, COPIA, OPERACION: JSON.stringify(o) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as unknown;
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`);
  }
};
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const errorDe = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getResponse?: () => { error: string } }) => e.getResponse?.().error ?? String(e),
  );

// ── Siembra ─────────────────────────────────────────────────────────────────────────────────
const usuarios = (
  await q(db, 'SELECT rowid FROM llx_user WHERE statut = 1 AND admin = 0 ORDER BY rowid LIMIT 2')
).map((f) => Number(f.rowid));
const [A, B] = usuarios as [number, number];
const movimiento = (prefijo: string) =>
  q(
    db,
    `SELECT codigo FROM llx_cuentas_contables cc WHERE estado = 1 AND codigo LIKE ?
       AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = cc.codigo)
     ORDER BY codigo LIMIT 1`,
    [`${prefijo}%`],
  ).then((r) => String(r[0]?.codigo));
const cAnticipo = await movimiento('133015');
const cCxc = await movimiento('1380');
const cExceso = await movimiento('2335');
const cGasto = await movimiento('5');
const [padre] = await q(
  db,
  `SELECT codigo FROM llx_cuentas_contables cc
   WHERE EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = cc.codigo) LIMIT 1`,
);
const cPadre = String(padre?.codigo);
for (const [k, v] of [
  ['GASTOSVIATICOS_CUENTA_ANTICIPO', cAnticipo],
  ['GASTOSVIATICOS_CUENTA_CXC', cCxc],
  ['GASTOSVIATICOS_CUENTA_EXCESO', cExceso],
  ['GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR', '10'],
]) {
  await db.query(
    `INSERT INTO llx_const (name, entity, value, type, visible) VALUES (?, 1, ?, 'chaine', 0)`,
    [k, v],
  );
}
// Columnas de la reinicialización del módulo (el banco puede no tenerlas).
const cols = new Set(
  (await q(db, 'SHOW COLUMNS FROM llx_gastosviaticos_solicitud_viaticos')).map((f) =>
    String(f.Field),
  ),
);
for (const c of [
  'fk_recibo_reintegro',
  'fk_egreso_complemento',
  'fk_nota_legalizacion',
  'fk_deduccion_nomina',
]) {
  if (!cols.has(c)) {
    await db.query(`ALTER TABLE llx_gastosviaticos_solicitud_viaticos ADD COLUMN ${c} INT NULL`);
  }
}

const viatico = (o: {
  ref: string;
  estado: number;
  solicitante: number;
  aprobador?: number | null;
  solicitado: number;
  aprobado?: number;
  descripcion?: string;
  fechaSolicitud?: string;
  fechaAprobacion?: string | null;
  entrega?: string | null;
  cierre?: string | null;
  entity?: number;
}) =>
  ins(
    `INSERT INTO llx_gastosviaticos_solicitud_viaticos (entity, fk_solicitante, fk_aprobador, ref,
       monto_solicitado, monto_aprobado, descripcion, fecha_solicitud, fecha_aprobacion,
       fecha_entrega_dinero, fecha_cierre, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      o.entity ?? 1,
      o.solicitante,
      o.aprobador ?? null,
      o.ref,
      o.solicitado,
      o.aprobado ?? 0,
      o.descripcion ?? `Viaje ${o.ref}`,
      o.fechaSolicitud ?? '2026-11-02 09:00:00',
      o.fechaAprobacion ?? null,
      o.entrega ?? null,
      o.cierre ?? null,
      o.estado,
    ],
  );
const gasto = (
  idV: number,
  o: {
    concepto: string;
    fecha: string;
    valor: number;
    base?: number;
    cuenta?: string;
    sinSoporte?: boolean;
    evidencia?: unknown;
    tercero?: [number, number];
  },
) =>
  ins(
    `INSERT INTO llx_gastosviaticos_gastos (fk_solicitud, concepto, fecha, valor, base, evidencia,
       ubicacion, fk_cuenta_contable, tipo_tercero, fk_tercero, gastos_sin_soporte, estado)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 1)`,
    [
      idV,
      o.concepto,
      `${o.fecha} 10:00:00`,
      o.valor,
      o.base ?? 0,
      JSON.stringify(o.evidencia ?? []),
      o.cuenta ?? cGasto,
      o.tercero?.[0] ?? 3,
      o.tercero?.[1] ?? A,
      o.sinSoporte ? 1 : 0,
    ],
  );
const egreso = (ref: string, monto: number, estado: number, soc = A, tipo = '3') =>
  ins(
    `INSERT INTO llx_integros_comprobantes_egresos (ref, entity, fk_soc, tipo_fk_soc, tipo, amount,
       estado, fecha_recibido, fk_user_creat, date_creation, date_modif)
     VALUES (?, 1, ?, ?, 1, ?, ?, '2026-11-05', 1, NOW(), NOW())`,
    [ref, soc, tipo, monto, estado],
  );
const recibo = (ref: string, monto: number, estado: number) =>
  ins(
    `INSERT INTO llx_integros_recibo_caja (ref, entity, fk_soc, tipo_fk_soc, tipo, amount, estado,
       fecha_recibido, fk_user_creat, date_creation, date_modif)
     VALUES (?, 1, ?, '3', 1, ?, ?, '2026-11-20', 1, NOW(), NOW())`,
    [ref, A, monto, estado],
  );
const historial = (idV: number, accion: string, detalle: string, fecha: string) =>
  db.query(
    `INSERT INTO llx_gastosviaticos_historial (entity, fk_viatico, fecha, fk_user, accion, detalle)
     VALUES (1, ?, ?, 1, ?, ?)`,
    [idV, fecha, accion, detalle],
  );
const hace = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const anio = new Date().getFullYear();

const V: Record<string, number> = {};
V.borrador = await viatico({ ref: 'VT-0001', estado: 0, solicitante: A, solicitado: 300000 });
V.solicitado = await viatico({ ref: 'VT-0002', estado: 1, solicitante: A, solicitado: 450000 });
V.solicitadoB = await viatico({ ref: 'VT-0003', estado: 1, solicitante: B, solicitado: 120000 });
V.aprobado = await viatico({
  ref: 'VT-0004',
  estado: 2,
  solicitante: B,
  aprobador: 1,
  solicitado: 500000,
  aprobado: 400000,
  fechaAprobacion: '2026-11-03 08:00:00',
});
// Desembolsado hace 20 días (vencido), con gastos válidos, uno sin soporte, saldo a favor.
V.desembolsado = await viatico({
  ref: 'VT-0005',
  estado: 3,
  solicitante: A,
  aprobador: 1,
  solicitado: 600000,
  aprobado: 600000,
  fechaAprobacion: '2026-11-03 08:00:00',
  entrega: `${hace(20)} 11:00:00`,
});
await db.query('UPDATE llx_gastosviaticos_solicitud_viaticos SET fk_egreso = ? WHERE rowid = ?', [
  await egreso('CE-VT5', 600000, 1),
  V.desembolsado,
]);
await gasto(V.desembolsado, {
  concepto: 'Hotel',
  fecha: hace(15),
  valor: 250000,
  base: 210084,
  evidencia: [{ nombre: 'a.pdf' }, { nombre: 'b.jpg' }],
  tercero: [2, 1],
});
await gasto(V.desembolsado, { concepto: 'Taxi', fecha: hace(14), valor: 35000, sinSoporte: true });
await historial(V.desembolsado, 'desembolso', 'Egreso CE-VT5', `${hace(20)} 11:00:00`);
// Desembolsado hace 3 días con egreso anulado, a nombre de otro, gasto con cuenta padre, de valor
// cero y con fecha futura, y exceso (gastó más de lo aprobado).
V.problemas = await viatico({
  ref: 'VT-0006',
  estado: 3,
  solicitante: B,
  aprobador: 1,
  solicitado: 100000,
  aprobado: 100000,
  entrega: `${hace(3)} 11:00:00`,
});
await db.query('UPDATE llx_gastosviaticos_solicitud_viaticos SET fk_egreso = ? WHERE rowid = ?', [
  await egreso('CE-VT6', 100000, 20, A, '2'),
  V.problemas,
]);
await gasto(V.problemas, { concepto: 'Comida', fecha: hace(2), valor: 90000, cuenta: cPadre });
await gasto(V.problemas, { concepto: 'Peaje', fecha: hace(2), valor: 0 });
await gasto(V.problemas, { concepto: 'Futuro', fecha: hace(-5), valor: 30000 });
// Desembolsado con egreso por otro valor.
V.otroValor = await viatico({
  ref: 'VT-0007',
  estado: 3,
  solicitante: A,
  solicitado: 200000,
  aprobado: 200000,
  entrega: `${hace(1)} 11:00:00`,
});
await db.query('UPDATE llx_gastosviaticos_solicitud_viaticos SET fk_egreso = ? WHERE rowid = ?', [
  await egreso('CE-VT7', 150000, 1),
  V.otroValor,
]);
// Legalizado con nota contable, asiento, saldo a favor, reintegro parcial y cobro por nómina.
const nota = await ins(
  `INSERT INTO llx_integros_notas_contables (ref, entity, observacion, tipo_nota, estado,
     fecha_recibido, fk_user_creat, date_creation, date_modif)
   VALUES ('NC-VT8', 1, 'Legalización VT-0008', 1, 1, '${anio}-11-25', 1, NOW(), NOW())`,
);
V.legalizado = await viatico({
  ref: 'VT-0008',
  estado: 4,
  solicitante: A,
  aprobador: 1,
  solicitado: 300000,
  aprobado: 300000,
  entrega: '2026-11-10 11:00:00',
  cierre: `${anio}-11-25 16:00:00`,
});
await gasto(V.legalizado, { concepto: 'Bus', fecha: '2026-11-12', valor: 200000 });
for (const [cuenta, label, deb, cre] of [
  [cGasto, 'Gasto', 200000, 0],
  [cCxc, 'CxC', 100000, 0],
  [cAnticipo, 'Anticipo', 0, 300000],
] as const) {
  await db.query(
    `INSERT INTO llx_integros_nota_contable_movimientos (fk_nota_contable, entity, fk_cuenta_contable, debito, credito, fk_soc, tipo_tercero)
     VALUES (?, 1, ?, ?, ?, ?, 3)`,
    [nota, cuenta, deb, cre, A],
  );
  await db.query(
    `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref,
       fk_doc, fk_docdet, numero_compte, label_compte, debit, credit, montant, sens, fk_user_author, date_creation, code_journal)
     VALUES (1, ?, '${anio}-11-25', 'nota_contable', 'NC-VT8', 0, 0, ?, ?, ?, ?, ?, ?, 1, NOW(), 'NC')`,
    [nota, cuenta, label, deb, cre, deb || cre, deb ? 'D' : 'C'],
  );
}
const reciboV8 = await recibo('RC-VT8', 30000, 1);
const [nomV] = await q(
  db,
  `SELECT nl.rowid, nl.periodo_inicio, nl.periodo_fin FROM llx_nomina_liquidador nl
   JOIN llx_liquidaciones_totales lt ON lt.rowid = nl.fk_liquidaciones_totales
   WHERE lt.status = 2 ORDER BY nl.rowid LIMIT 1`,
);
const ded = await ins(
  `INSERT INTO llx_c_deducciones_recurrentes (label, value, active, global, fk_user, cuenta_contable)
   VALUES ('Viático VT-0008', 40000, 1, 0, ?, ?)`,
  [A, cCxc],
);
await db.query(
  `INSERT INTO llx_user_deductions (tms, value, fk_object, fk_user, fecha_inicio, fecha_fin) VALUES
   (NOW(), 20000, ?, ?, ?, ?), (NOW(), 20000, ?, ?, '2027-01-01', '2027-01-15')`,
  [
    ded,
    A,
    String(nomV?.periodo_inicio).slice(0, 10),
    String(nomV?.periodo_fin).slice(0, 10),
    ded,
    A,
  ],
);
await db.query(
  `INSERT INTO llx_deducciones (tms, fk_user_creat, fk_user, fk_liquidacion, fk_c_deducciones_recurrentes, valor)
   VALUES (NOW(), 1, ?, ?, ?, 20000)`,
  [A, nomV?.rowid, ded],
);
await db.query(
  `UPDATE llx_gastosviaticos_solicitud_viaticos SET fk_nota_legalizacion = ?, fk_recibo_reintegro = ?,
     fk_deduccion_nomina = ? WHERE rowid = ?`,
  [nota, reciboV8, ded, V.legalizado],
);
await historial(V.legalizado, 'legaliza', 'Nota NC-VT8', `${anio}-11-25 16:00:00`);
await historial(V.legalizado, 'reintegro', 'Recibo RC-VT8', `${anio}-11-26 09:00:00`);
await historial(V.legalizado, 'otra_accion', 'Sin nombre', `${anio}-11-27 09:00:00`);
// Legalizado viejo (asiento por el viático) con exceso y egreso complementario anulado.
V.exceso = await viatico({
  ref: 'VT-0009',
  estado: 4,
  solicitante: B,
  solicitado: 100000,
  aprobado: 100000,
  entrega: '2026-10-10 11:00:00',
  cierre: `${anio - 1}-10-25 16:00:00`,
});
await gasto(V.exceso, { concepto: 'Avión', fecha: '2026-10-11', valor: 130000 });
await db.query(
  `INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref,
     fk_doc, fk_docdet, numero_compte, label_compte, debit, credit, montant, sens, fk_user_author, date_creation, code_journal)
   VALUES (1, ?, '2026-10-25', 'gastos_viaticos', 'VT-0009', 0, 0, ?, 'Gasto', 130000, 0, 130000, 'D', 1, NOW(), 'GV'),
          (1, ?, '2026-10-25', 'gastos_viaticos', 'VT-0009', 0, 0, ?, 'Anticipo', 0, 100000, 100000, 'C', 1, NOW(), 'GV'),
          (1, ?, '2026-10-25', 'gastos_viaticos', 'VT-0009', 0, 0, ?, 'Exceso', 0, 30000, 30000, 'C', 1, NOW(), 'GV')`,
  [V.exceso, cGasto, V.exceso, cAnticipo, V.exceso, cExceso],
);
await db.query(
  'UPDATE llx_gastosviaticos_solicitud_viaticos SET fk_egreso_complemento = ? WHERE rowid = ?',
  [await egreso('CE-VT9X', 30000, 20, B), V.exceso],
);
V.anulado = await viatico({ ref: 'VT-0010', estado: 5, solicitante: B, solicitado: 80000 });
V.otraEntidad = await viatico({
  ref: 'VT-0011',
  estado: 1,
  solicitante: A,
  solicitado: 70000,
  entity: 2,
});

// Permisos: A puede ver el listado y las fichas, solo los suyos.
for (const p of ['show_list_viaticos', 'view_viatico']) {
  await db.query(
    `INSERT INTO llx_user_rights (entity, fk_user, fk_id)
     SELECT 1, ?, id FROM llx_rights_def WHERE module = 'gastosviaticos' AND subperms = ?`,
    [A, p],
  );
}
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const usuarioA = { id: A, login: 'a', nombre: 'A', admin: false, entity: 1 };
const todo = () => true;
const soloA = (p: string) =>
  [
    'gastosviaticos.solicitudes.show_list_viaticos',
    'gastosviaticos.solicitudes.view_viatico',
  ].includes(p);

// ── Normalizadores ──────────────────────────────────────────────────────────────────────────
type Obj = Record<string, unknown>;
const filaPhp = (f: Obj) => ({
  id: Number(f.rowid),
  ref: f.ref,
  estado: Number(f.estado),
  estadoTexto: f.estado_texto,
  solicitante: f.solicitante,
  aprobador: f.aprobador,
  descripcion: f.descripcion,
  fechaSolicitud: f.fecha_solicitud ?? null,
  fechaAprobacion: f.fecha_aprobacion ?? null,
  fechaEntrega: f.fecha_entrega_dinero ?? null,
  fechaCierre: f.fecha_cierre ?? null,
  montoSolicitado: num(f.monto_solicitado),
  montoAprobado: num(f.monto_aprobado),
  montoGastado: num(f.monto_gastado),
  saldo: num(f.saldo),
  idEgreso: f.fk_egreso ? Number(f.fk_egreso) : null,
  refEgreso: f.ref_egreso ?? null,
  diasAbierto: num(f.dias_abierto),
});
const filaErp = (f: Obj) => ({
  ...f,
  montoSolicitado: num(f.montoSolicitado),
  montoAprobado: num(f.montoAprobado),
  montoGastado: num(f.montoGastado),
  saldo: num(f.saldo),
});
const lineas = (l: Obj[]) =>
  l.map((x) => ({ cuenta: String(x.cuenta), debito: num(x.debito), credito: num(x.credito) }));
const fichaPhp = (f: Obj) => {
  const v = f.viatico as Obj;
  const t = f.totales as Obj;
  const ac = f.acciones as Obj;
  const pe = f.permisos as Obj;
  const cobro = f.cobro_nomina as Obj | null;
  return {
    viatico: {
      id: v.rowid,
      ref: v.ref,
      estado: v.estado,
      estadoTexto: v.estado_texto,
      solicitante: v.solicitante,
      idSolicitante: v.fk_solicitante,
      aprobador: v.aprobador,
      descripcion: v.descripcion,
      montoSolicitado: num(v.monto_solicitado),
      fechas: [v.fecha_solicitud, v.fecha_aprobacion, v.fecha_entrega_dinero, v.fecha_cierre],
    },
    totales: [
      t.aprobado,
      t.gastado,
      t.saldo,
      t.sin_soporte,
      t.cant_sin_soporte,
      t.por_cobrar,
      t.por_pagar,
    ].map(num),
    gastos: (f.gastos as Obj[]).map((g) => ({
      id: g.rowid,
      fecha: g.fecha,
      concepto: g.concepto,
      tercero: g.tercero ?? null,
      cuenta: String(g.cuenta),
      cuentaNombre: g.cuenta_nombre ?? null,
      centroCostos: g.centro_costos ?? null,
      valor: num(g.valor),
      base: num(g.base),
      sinSoporte: g.sin_soporte,
      soportes: g.soportes,
    })),
    documentos: (f.documentos as Obj[]).map((d) => ({
      id: d.id,
      ref: d.ref,
      titulo: d.tipo,
      existe: d.existe,
      anulado: d.anulado,
      valor: num(d.valor),
      fecha: d.fecha ?? null,
    })),
    asiento: { real: (f.asiento as Obj).real, lineas: lineas((f.asiento as Obj).lineas as Obj[]) },
    validaciones: f.validaciones,
    historial: (f.historial as Obj[]).map((h) => ({
      fecha: h.fecha,
      accion: h.accion,
      detalle: h.detalle,
      usuario: h.usuario,
    })),
    cobro: cobro
      ? {
          etiqueta: cobro.label,
          activo: cobro.activo,
          cuotas: (cobro.cuotas as Obj[]).map((c) => [c.desde, c.hasta, num(c.valor), c.estado]),
          montos: [
            cobro.total,
            cobro.aplicado,
            cobro.programado,
            cobro.pendiente,
            cobro.cuotas_por_descontar,
          ].map(num),
          nominas: (cobro.nominas as Obj[]).map((n) => [n.ref, n.validada, num(n.valor)]),
        }
      : null,
    motivo: f.motivo_gastos_bloqueados,
    acciones: [
      ac.desembolsar,
      ac.anular_desembolso,
      ac.legalizar,
      ac.revertir_legalizacion,
      ac.reintegro,
      ac.anular_reintegro,
      ac.cobrar_nomina,
      ac.anular_cobro_nomina,
      ac.pagar_exceso,
      ac.anular_exceso,
    ].map(Boolean),
    permisos: [
      pe.guardar_gasto,
      pe.editar_gasto,
      pe.eliminar_gasto,
      pe.ver_soportes,
      pe.ver_egreso,
      pe.pdf,
    ],
  };
};
const fichaErp = (f: Obj) => {
  const v = f.viatico as Obj;
  const t = f.totales as Obj;
  const ac = f.acciones as Obj;
  const pe = f.permisos as Obj;
  const cobro = f.cobroNomina as Obj | null;
  return {
    viatico: {
      id: v.id,
      ref: v.ref,
      estado: v.estado,
      estadoTexto: v.estadoTexto,
      solicitante: v.solicitante,
      idSolicitante: v.idSolicitante,
      aprobador: v.aprobador,
      descripcion: v.descripcion,
      montoSolicitado: num(v.montoSolicitado),
      fechas: [v.fechaSolicitud, v.fechaAprobacion, v.fechaEntrega, v.fechaCierre],
    },
    totales: [
      t.aprobado,
      t.gastado,
      t.saldo,
      t.sinSoporte,
      t.cantSinSoporte,
      t.porCobrar,
      t.porPagar,
    ].map(num),
    gastos: (f.gastos as Obj[]).map((g) => ({
      ...g,
      valor: num(g.valor),
      base: num(g.base),
    })),
    documentos: (f.documentos as Obj[]).map((d) => ({
      id: d.id,
      ref: d.ref,
      titulo: d.titulo,
      existe: d.existe,
      anulado: d.anulado,
      valor: num(d.valor),
      fecha: d.fecha,
    })),
    asiento: { real: (f.asiento as Obj).real, lineas: lineas((f.asiento as Obj).lineas as Obj[]) },
    validaciones: f.validaciones,
    historial: f.historial,
    cobro: cobro
      ? {
          etiqueta: cobro.etiqueta,
          activo: cobro.activo,
          cuotas: (cobro.cuotas as Obj[]).map((c) => [c.desde, c.hasta, num(c.valor), c.estado]),
          montos: [
            cobro.total,
            cobro.aplicado,
            cobro.programado,
            cobro.pendiente,
            cobro.cuotasPorDescontar,
          ].map(num),
          nominas: (cobro.nominas as Obj[]).map((n) => [n.ref, n.validada, num(n.valor)]),
        }
      : null,
    motivo: f.motivoGastosBloqueados,
    acciones: [
      ac.desembolsar,
      ac.anularDesembolso,
      ac.legalizar,
      ac.revertirLegalizacion,
      ac.reintegro,
      ac.anularReintegro,
      ac.cobrarNomina,
      ac.anularCobroNomina,
      ac.pagarExceso,
      ac.anularExceso,
    ],
    permisos: [
      pe.guardarGasto,
      pe.editarGasto,
      pe.eliminarGasto,
      pe.verSoportes,
      pe.verEgreso,
      pe.pdf,
    ],
  };
};

// ── Comparación ─────────────────────────────────────────────────────────────────────────────
console.log('Listado y resumen (administrador)');
const listaPhp = (php({ accion: 'listado', usuario: 1 }) as Obj[]).filter(
  (f) => Number(f.rowid) !== V.otraEntidad,
);
const listaErp = await servicio.consultar(
  admin,
  { desde: 0, cantidad: 500, filtros: [], orden: { campo: 'id', descendente: false } },
  todo,
);
comparar(
  'listado (sin el de otra entidad, que el PHP lista con getEntity)',
  listaPhp.map(filaPhp),
  listaErp.filas.map((f) => filaErp(f as unknown as Obj)),
);
comparar('total del listado', listaPhp.length, listaErp.total);
const resumenPhp = php({ accion: 'resumen', usuario: 1 }) as Obj;
const resumenErp = await servicio.resumen(admin, todo);
comparar(
  'tarjetas',
  [
    resumenPhp.anio,
    resumenPhp.dias_alerta,
    resumenPhp.por_aprobar,
    resumenPhp.monto_por_aprobar,
    resumenPhp.sin_legalizar,
    resumenPhp.saldo_abierto,
    resumenPhp.vencidos,
    resumenPhp.legalizado_anio,
    resumenPhp.cant_legalizado_anio,
  ].map(num),
  [
    resumenErp.anio,
    resumenErp.diasAlerta,
    resumenErp.porAprobar,
    resumenErp.montoPorAprobar,
    resumenErp.sinLegalizar,
    resumenErp.saldoAbierto,
    resumenErp.vencidos,
    resumenErp.legalizadoAnio,
    resumenErp.cantLegalizadoAnio,
  ].map(num),
);
const filtrado = await servicio.consultar(
  admin,
  { desde: 0, cantidad: 50, filtros: [{ campo: 'estado', operador: 'igual', valores: ['3'] }] },
  todo,
);
comparar(
  'filtro por estado desembolsado',
  listaPhp.filter((f) => Number(f.estado) === 3).length,
  filtrado.total,
);

console.log('Fichas (administrador)');
for (const [nombre, id] of Object.entries(V)) {
  if (nombre === 'otraEntidad') continue;
  const p = php({ accion: 'ficha', id, usuario: 1 }) as Obj;
  const e = await servicio.ficha(admin, id, todo);
  comparar(`ficha ${nombre}`, fichaPhp(p), fichaErp(e as unknown as Obj));
}
const otraPhp = php({ accion: 'ficha', id: V.otraEntidad, usuario: 1 }) as Obj;
comparar(
  'ficha de otra entidad',
  otraPhp.error ?? 'abre',
  await errorDe(servicio.ficha(admin, V.otraEntidad, todo)),
  'Corrige gastosviaticos: la ficha no revisaba la entidad; erp-node responde que no existe',
);

console.log('Usuario sin «ver todos»');
const listaA = (php({ accion: 'listado', usuario: A }) as Obj[]).filter(
  (f) => Number(f.rowid) !== V.otraEntidad,
);
const listaAErp = await servicio.consultar(
  usuarioA,
  { desde: 0, cantidad: 500, filtros: [], orden: { campo: 'id', descendente: false } },
  soloA,
);
comparar(
  'solo sus viáticos',
  listaA.map((f) => Number(f.rowid)),
  listaAErp.filas.map((f) => f.id),
);
const resA = php({ accion: 'resumen', usuario: A }) as Obj;
const resAErp = await servicio.resumen(usuarioA, soloA);
comparar('sus tarjetas', [resA.por_aprobar, resA.sin_legalizar].map(num), [
  resAErp.porAprobar,
  resAErp.sinLegalizar,
]);
const ajena = php({ accion: 'ficha', id: V.aprobado, usuario: A }) as Obj;
comparar(
  'ficha de otro empleado',
  ajena.error,
  await errorDe(servicio.ficha(usuarioA, V.aprobado, soloA)),
);
const propia = php({ accion: 'ficha', id: V.desembolsado, usuario: A }) as Obj;
comparar(
  'ficha propia (sin permisos de tesorería)',
  fichaPhp(propia),
  fichaErp((await servicio.ficha(usuarioA, V.desembolsado, soloA)) as unknown as Obj),
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([db.end(), dbServicios.end()]);
limpiar();
