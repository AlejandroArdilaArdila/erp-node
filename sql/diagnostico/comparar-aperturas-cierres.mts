/**
 * Comparador de Punto de venta › Aperturas y cierres (solo lectura): integros
 * (php/cierres-copia.php: CierresApi::getCierres, agrupado y por sesión, con el cuerpo de
 * listCierres.js) contra erp-node (AperturasWebService.lista), los dos sobre la MISMA copia de
 * mercaboy. erp-node lee con el usuario MySQL limitado (permisos de producción, sin script nuevo).
 *
 * A la copia se le agregan casos (mercaboy no tiene notas crédito, entradas/salidas ni errores de
 * sincronización): entrada y salida de la sesión 14, una nota crédito de la 14, una factura con
 * el medio de pago editado, un error de sincronización, y para las correcciones (ESPERADA):
 *  - una factura en borrador en la 13 (integros la suma; erp-node solo validadas o pagadas);
 *  - una salida del cajero 1 dentro de la hora de la 13 pero sin fk_apertura (integros la suma
 *    por usuario y hora; erp-node por la apertura);
 *  - una sesión cerrada del cajero 1 el día que tiene otra abierta (integros: día «Cerrado»).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-aperturas-cierres.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { AperturasWebRepositorio } =
  await import('../../libs/domain/src/pos/aperturas-web.repositorio.js');
const { AperturasWebService } = await import('../../libs/domain/src/pos/aperturas-web.service.js');
const { AperturasRepositorio } = await import('../../libs/domain/src/pos/aperturas.repositorio.js');
const { UbicacionesCaja } = await import('../../libs/domain/src/pos/ubicaciones-caja.js');
const { FacturasPosRepositorio } =
  await import('../../libs/domain/src/facturacion/facturas-pos.repositorio.js');
const { FacturasPosService } =
  await import('../../libs/domain/src/facturacion/facturas-pos.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_cierres';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };

let limitadoCreado: { usuario: string } | null = null;
process.on('exit', () => {
  try {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  } catch {
    console.error(`No se pudo borrar ${COPIA}: bórrela a mano.`);
  }
  if (limitadoCreado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoCreado.usuario);
  rmSync(join(tmpdir(), 'documentos-prueba-cierres'), { recursive: true, force: true });
});

const volcado = join(tmpdir(), `cierres-cmp-${process.pid}.sql`);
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
rmSync(volcado);

const pool = (usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
    database: COPIA,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const raiz = pool();
const q = async (s: string, p: unknown[] = []) =>
  ((await raiz.query(s, p)) as unknown as [Filas])[0];

// ── Casos en la copia ─────────────────────────────────────────────────────
const nuevaFactura = async (
  ref: string,
  tipo: number,
  estado: number,
  total: string,
  apertura: number,
  fecha: string,
  metodo: string | null,
) => {
  const r = (await raiz.query(
    `INSERT INTO llx_facture (ref, entity, type, fk_soc, datec, datef, total_ttc, fk_statut, pos_source)
     VALUES (?, 1, ?, (SELECT MIN(rowid) FROM llx_societe s), ?, ?, ?, ?, ?)`,
    [ref, tipo, fecha, fecha.slice(0, 10), total, estado, String(apertura)],
  )) as unknown as [{ insertId: number }];
  const id = r[0].insertId;
  await q(
    'INSERT INTO llx_facture_extrafields (fk_object, fk_apertura, metodoPago, tipo_fac) VALUES (?, ?, ?, 2)',
    [id, apertura, metodo],
  );
  return id;
};
const [efectivo] = await q(
  "SELECT rowid FROM llx_bank_account WHERE ref = 'LIQ' OR label LIKE '%fectivo%' ORDER BY rowid LIMIT 1",
);
const idEfectivo = Number(efectivo?.rowid ?? 1);
await nuevaFactura('PRUEBA-NC1', 2, 1, '-25000', 14, '2026-12-02 16:00:00', null);
await nuevaFactura(
  'PRUEBA-BORR',
  0,
  0,
  '40000',
  13,
  '2026-12-02 15:00:00',
  JSON.stringify([{ idMetodo: idEfectivo, valor: 40000 }]),
);
await q(
  `INSERT INTO llx_pos_entrada_salidas (monto, tipo, fecha, fk_usuario, descripcion, fk_apertura) VALUES
   (30000, 1, '2026-12-02 16:10:00', 4, 'Base adicional', 14),
   (5000, 2, '2026-12-02 17:00:00', 4, 'Pago domicilio', 14),
   (7000, 2, '2026-12-02 18:00:00', 1, 'Sin apertura', NULL)`,
);
const [editada] = await q(
  'SELECT f.rowid FROM llx_facture f JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid WHERE fe.fk_apertura = 14 AND f.type = 0 ORDER BY f.rowid LIMIT 1',
);
if (editada) {
  await q(
    "INSERT INTO llx_actioncomm (ref, label, code, elementtype, fk_element, datep, entity) VALUES ('PRUEBA-MP', 'Medio de pago editado', 'AC_MP_EDIT', 'invoice', ?, NOW(), 1)",
    [editada.rowid],
  );
}
await q(
  "INSERT INTO llx_integrospos_terminal_error (deviceid, user_id, id_local, tipo, data, error_erp, fecha, estado, fk_caja_local) VALUES ('PC', 4, 1, 'venta', '{}', 'prueba', '2026-12-02 17:30:00', 1, 1)",
);
await q(
  `INSERT INTO llx_integrospos_terminal_aperturacierre (fk_user, fecha_apertura, base, fecha_cierre, estado, ref_local, device_ape, monto_contado_cajero, ventas_medios)
   VALUES (1, '2026-12-03 07:00:00', 20000, '2026-12-03 08:00:00', 2, '1-PRUEBA-MIXTO', 'PC9', 20000, '[]')`,
);

// ── integros ──────────────────────────────────────────────────────────────
function php(cuerpo: Record<string, unknown>): {
  rowData: Filas;
  count: number;
  summary: { total: unknown };
} {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/cierres-copia.php'],
    { env: { ...env, COPIA, ENTRADA: JSON.stringify(cuerpo) }, encoding: 'utf8' },
  );
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  try {
    return (
      JSON.parse(linea) as { r: { rowData: Filas; count: number; summary: { total: unknown } } }
    ).r;
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}
const base = { skip: 0, take: 1000, where: [], sorted: [], startDate: '', endDate: '' };
const phpDias = php({ ...base, agrupado: true });
const phpSesiones = php({ ...base, agrupado: false });

// ── erp-node ──────────────────────────────────────────────────────────────
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
limitadoCreado = limitado;
const poolErp = pool(limitado.usuario, limitado.clave);
const db = drizzle({ client: poolErp, schema: esquema, mode: 'default' }) as never;
const servicio = new AperturasWebService(
  new AperturasWebRepositorio(db),
  new FacturasPosService(new FacturasPosRepositorio(db)),
  new DirectorioUsuariosService(new UsuariosRepositorio(db, {} as never)),
  new UbicacionesCaja(
    new AperturasRepositorio(db),
    new AlmacenesService(new AlmacenesRepositorio(db)),
  ),
  {} as never,
  new Reloj(),
);
const erp = await servicio.lista('2026-11-01', '2026-12-07');

// ── Comparación ───────────────────────────────────────────────────────────
const n = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;
const medios = (raw: unknown) =>
  JSON.stringify(
    ((raw as Array<{ tipo: string; valor: number }>) ?? []).map((m) => [m.tipo, n(m.valor)]).sort(),
  );
const mediosErp = (m: Array<{ medio: string; valor: string }>) =>
  JSON.stringify(m.map((x) => [x.medio, n(x.valor)]).sort());
const totalCajaPhp = (f: Record<string, unknown>) => {
  const ventas = n(f.total_medios) || n(f.total_ventas);
  return n(n(f.base) + ventas + n(f.m_entradas) - n(f.m_salidas) - n(f.notas_credito));
};

let diferencias = 0;
let esperadas = 0;
const marca = (que: string, a: unknown, b: unknown, esperada: string | null) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (esperada) {
    esperadas++;
    console.log(
      `  ESPERADA ${que}: integros ${JSON.stringify(a)} · erp-node ${JSON.stringify(b)} (${esperada})`,
    );
  } else {
    diferencias++;
    console.log(
      `  DIFERENCIA ${que}: integros ${JSON.stringify(a)} · erp-node ${JSON.stringify(b)}`,
    );
  }
};

console.log(`Sesiones: integros ${phpSesiones.rowData.length}, erp-node ${erp.sesiones.length}`);
marca('cantidad de sesiones', phpSesiones.rowData.length, erp.sesiones.length, null);
for (const p of phpSesiones.rowData) {
  const e = erp.sesiones.find((s) => s.id === Number(p.rowid));
  if (!e) {
    marca(`sesión ${String(p.rowid)}`, 'existe', 'falta', null);
    continue;
  }
  const id = `sesión ${e.id}`;
  const borrador = e.id === 13 ? 'factura en borrador: integros la cuenta' : null;
  const sinApertura =
    e.id === 13 ? 'salida sin fk_apertura: integros la toma por usuario y hora' : null;
  marca(`${id} usuario`, String(p.usuario).trim(), e.usuario, null);
  marca(`${id} caja`, p.ref_local, e.refLocal, null);
  marca(`${id} apertura`, p.fecha_apertura, e.fechaApertura, null);
  marca(
    `${id} cierre`,
    p.fecha_cierre === '0000-00-00' ? null : p.fecha_cierre,
    e.fechaCierre,
    null,
  );
  marca(`${id} estado`, Number(p.estado), e.estado, null);
  marca(`${id} base`, n(p.base), n(e.base), null);
  marca(`${id} ventas`, n(p.total_ventas), n(e.ventas), borrador);
  marca(`${id} medios`, medios(p.ventas_medios_raw), mediosErp(e.medios), borrador);
  marca(`${id} medios editados`, Number(p.mp_editados), e.mediosEditados, null);
  marca(`${id} entradas`, n(p.m_entradas), n(e.entradas), null);
  marca(`${id} salidas`, n(p.m_salidas), n(e.salidas), sinApertura);
  marca(`${id} notas crédito`, n(p.notas_credito), n(e.notasCredito), null);
  marca(`${id} total caja`, totalCajaPhp(p), n(e.totalCaja), borrador ?? sinApertura);
  marca(
    `${id} contado`,
    p.monto_contado_cajero === null ? null : n(p.monto_contado_cajero),
    e.contadoCajero === null ? null : n(e.contadoCajero),
    null,
  );
  marca(`${id} almacén`, p.almacen ?? null, e.almacen, null);
  marca(`${id} turno`, p.turno ?? null, e.turno, null);
  marca(`${id} sucursal`, p.sucursal ?? null, e.sucursal, null);
  marca(`${id} dispositivo`, p.device_ape, e.dispositivoApertura, null);
  const obs: unknown =
    typeof p.observacion === 'string' ? JSON.parse(p.observacion) : p.observacion;
  marca(`${id} observaciones`, Array.isArray(obs) ? obs.length : 0, e.observaciones.length, null);
}

console.log(`Días: integros ${phpDias.rowData.length}, erp-node ${erp.dias.length}`);
marca('cantidad de días', phpDias.rowData.length, erp.dias.length, null);
for (const p of phpDias.rowData) {
  const clave = `${String(p.fk_user)}_${String(p.fecha_dia)}`;
  const e = erp.dias.find((d) => d.clave === clave);
  if (!e) {
    marca(`día ${clave}`, 'existe', 'falta', null);
    continue;
  }
  const id = `día ${clave}`;
  const borrador = clave === '1_2026-12-02' ? 'factura en borrador: integros la cuenta' : null;
  const sinApertura = clave === '1_2026-12-02' ? 'salida sin fk_apertura' : null;
  const mixto = clave === '1_2026-12-03' ? 'una sesión abierta: integros MAX(estado)' : null;
  marca(`${id} sesiones`, Number(p.num_sesiones), e.sesiones, null);
  marca(`${id} estado`, Number(p.estado), e.estado, mixto);
  marca(`${id} base`, n(p.base), n(e.base), null);
  marca(`${id} ventas`, n(p.total_ventas), n(e.ventas), borrador);
  marca(`${id} medios`, medios(p.ventas_medios_raw), mediosErp(e.medios), borrador);
  marca(`${id} medios editados`, Number(p.mp_editados), e.mediosEditados, null);
  marca(`${id} entradas`, n(p.m_entradas), n(e.entradas), null);
  marca(`${id} salidas`, n(p.m_salidas), n(e.salidas), sinApertura);
  marca(`${id} notas crédito`, n(p.notas_credito), n(e.notasCredito), null);
  marca(`${id} total caja`, totalCajaPhp(p), n(e.totalCaja), borrador ?? sinApertura);
  marca(
    `${id} contado`,
    p.monto_contado_cajero === null ? null : n(p.monto_contado_cajero),
    e.contadoCajero === null ? null : n(e.contadoCajero),
    null,
  );
  marca(`${id} sync`, Number(p.sync_pendientes), e.syncPendientes, null);
  marca(`${id} cajas`, p.ref_local, e.refsLocales, null);
}
marca(
  'total de ventas',
  n(phpSesiones.summary.total),
  n(erp.totalVentas),
  'factura en borrador: integros la cuenta',
);

await raiz.end();
await poolErp.end();
console.log(
  diferencias === 0
    ? `Cero diferencias (${esperadas} esperadas).`
    : `${diferencias} diferencias, ${esperadas} esperadas.`,
);
process.exitCode = diferencias === 0 ? 0 : 1;
