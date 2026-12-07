/**
 * Comparador de los activos fijos: integros (php/activos-fijos-copia.php con saveActivoSF,
 * getActivoByIdSF y getCronogramaSF de class/api_activosfijos.class.php, con el cuerpo que arma
 * listActivosFijos.js) contra erp-node (ActivosFijosService), cada uno en su COPIA de mercaboy,
 * con los mismos pasos en el mismo orden. erp-node corre con el usuario MySQL limitado (permisos
 * de producción más sql/2026-12-07_activos-fijos.sql).
 *
 * Mercaboy no tiene activos: la copia lleva la máscara AF{mm}{yy}-{0000000}, un vehículo y una
 * póliza. Pasos:
 *   1-4. Crear un activo por método (línea recta con 37 meses, suma de dígitos con vehículo,
 *        póliza y fecha de inicio propia, saldo decreciente, por producción).
 *   5.   Editar solo el nombre (integros regenera el cronograma igual; erp-node no lo toca).
 *   6.   Cambiar la vida útil (los dos regeneran).
 *   7.   Con una cuota contabilizada, cambiar el valor: integros cambia el activo y deja el
 *        cronograma viejo; erp-node lo rechaza (esperado).
 * Tras cada paso se comparan el activo (todas sus columnas), el cronograma y la auditoría campo
 * por campo.
 *
 * Diferencias esperadas (correcciones de erp-node, ver docs/pendientes-equipo.md):
 *  - la última cuota de línea recta y suma de dígitos se lleva el residuo del redondeo (y con ella
 *    la depreciación acumulada, el valor en libros y el total del cronograma en la auditoría);
 *  - la entidad del cronograma es la del usuario (integros deja 0);
 *  - sin método por producción la capacidad queda NULL (el formulario de integros manda 0);
 *  - el paso 7.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-activos-fijos.mts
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
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { DepreciacionesRepositorio } =
  await import('../../libs/domain/src/contabilidad/depreciaciones.repositorio.js');
const { ActivosFijosRepositorio } =
  await import('../../libs/domain/src/contabilidad/activos-fijos.repositorio.js');
const { ActivosFijosService } =
  await import('../../libs/domain/src/contabilidad/activos-fijos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_af_php';
const COPIA_ERP = 'mercaboy_prueba_af_erp';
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
  rmSync(join(tmpdir(), 'documentos-prueba-activos'), { recursive: true, force: true });
});

const volcar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `af-cmp-${process.pid}.sql`);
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

function php(entrada: Record<string, unknown>): { ok: boolean; r?: unknown } {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'sql/diagnostico/php/activos-fijos-copia.php'],
    {
      env: { ...env, COPIA: COPIA_PHP, ENTRADA: JSON.stringify({ usuario: 1, ...entrada }) },
      encoding: 'utf8',
    },
  );
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(linea) as { ok: boolean; r?: unknown };
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}

// ---------------------------------------------------------------- copia de integros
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
const cuenta = (await auxiliar('1524')) ?? (await auxiliar('15'));
if (!gasto || !acumulada || !cuenta) throw new Error('La copia no tiene cuentas 15 / 1592 / 5160.');
await q(
  dbPhp,
  `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
     ('INTEGROS_ACTIVOSFIJOS_MASCARA', 1, 'AF{mm}{yy}-{0000000}', 'chaine', 0)`,
);
const vehiculo = (
  (await dbPhp.query(
    `INSERT INTO llx_integros_activosfijosvehiculos (ref, entity, marca, status, date_creation, fk_user_creat)
     VALUES ('XYZ123', 1, 'Chevrolet', 1, NOW(), 1)`,
  )) as unknown as [{ insertId: number }]
)[0].insertId;
const poliza = (
  (await dbPhp.query(
    `INSERT INTO llx_integros_polizas (ref, entity, aseguradora, monto_asegurado, fecha_inicial, fecha_final, status, date_creation)
     VALUES ('POL-1', 1, 'Seguros SA', 1000000, '2025-01-01', '2025-12-31', 1, NOW())`,
  )) as unknown as [{ insertId: number }]
)[0].insertId;
const responsable = Number(
  (await uno('SELECT MIN(rowid) AS id FROM llx_user WHERE statut = 1'))?.id,
);
console.log(`Cuentas ${cuenta} / ${acumulada} / ${gasto}, vehículo ${vehiculo}, póliza ${poliza}`);
volcar(COPIA_PHP, COPIA_ERP);
const dbErpRoot = pool(COPIA_ERP);

// ---------------------------------------------------------------- servicio de erp-node
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-07_depreciaciones.sql',
  'sql/2026-12-07_activos-fijos.sql',
]);
limitadoCreado = limitado;
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const servicio = new ActivosFijosService(
  new ActivosFijosRepositorio(dbErp),
  new DepreciacionesRepositorio(dbErp),
  new NotasContablesRepositorio(dbErp),
  constantes,
  transacciones,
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

// ---------------------------------------------------------------- lectura de cada lado
const COLUMNAS_ACTIVO = `rowid, ref, entity, label, amount, qty, fk_catuser_ubicacion, fk_centro_costo,
  fk_user_responsable, descripcion, fecha_ingreso, vida_util, valor_vida_util, valor_salvamento,
  cuenta_contable_codigo, cuenta_depreciacion_activo, cuenta_depreciacion_gasto, es_vehiculo,
  fk_activofijo_vehiculo, es_inmueble, fk_activofijo_inmueble, aplica_poliza, fk_integros_poliza,
  es_maquinaria_equipo, es_equipo_computo, metodo_depreciacion, capacidad_produccion,
  unidad_produccion, fecha_inicio_deprec, estado, fk_user_creat, fk_user_modif`;
const activos = (db: Pool) =>
  q(db, `SELECT ${COLUMNAS_ACTIVO} FROM llx_integros_activosfijos ORDER BY rowid`);
const cronograma = (db: Pool) =>
  q(
    db,
    `SELECT fk_activo, entity, periodo, fecha_inicio, fecha_fin, valor_libros_inicio, depreciacion_periodo,
            depreciacion_acumulada, valor_libros_fin, fraccion_aplicada, tasa_aplicada,
            unidades_produccion, estado, fk_user_creat
       FROM llx_integros_depreciacion_cronograma ORDER BY fk_activo, periodo`,
  );
const auditoria = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE modulo = 'activos_fijos' ORDER BY rowid`,
    )
  ).map((o) => ({
    ...o,
    cambios: JSON.parse(String(o.cambios)) as Array<{
      campo: string;
      etiqueta: string;
      antes: string;
      despues: string;
    }>,
  }));

/** Últimos períodos de línea recta y suma de dígitos: los que pueden llevar el residuo. */
const ultimos = async (db: Pool) =>
  new Set(
    (
      await q(
        db,
        `SELECT a.rowid, a.vida_util FROM llx_integros_activosfijos a
          WHERE a.metodo_depreciacion IN ('linea_recta', 'suma_digitos')`,
      )
    ).map((o) => `${String(o.rowid)}|${String(o.vida_util)}`),
  );

async function comparar(paso: string): Promise<void> {
  // Activo: todas las columnas.
  const [ap, ae] = [await activos(dbPhp), await activos(dbErpRoot)];
  const difA: unknown[] = [];
  ap.forEach((p, i) => {
    const e = ae[i] ?? {};
    for (const k of Object.keys(p)) {
      if (String(p[k]) === String(e[k])) continue;
      // Esperado: sin método por producción la capacidad queda NULL (integros guarda el 0 del formulario).
      if (
        k === 'capacidad_produccion' &&
        p.metodo_depreciacion !== 'por_produccion' &&
        Number(p[k]) === 0 &&
        e[k] === null
      ) {
        esperadas++;
        continue;
      }
      difA.push({ activo: p.rowid, k, integros: p[k], erp: e[k] });
    }
  });
  if (ap.length !== ae.length) difA.push({ cantidad: [ap.length, ae.length] });
  if (difA.length) mal(`${paso}: activos`, difA);
  else ok(`${paso}: activos (${ap.length})`);

  // Cronograma.
  const ult = await ultimos(dbErpRoot);
  const [cp, ce] = [await cronograma(dbPhp), await cronograma(dbErpRoot)];
  const difC: unknown[] = [];
  cp.forEach((p, i) => {
    const e = ce[i] ?? {};
    for (const k of Object.keys(p)) {
      if (p[k] === e[k] || (p[k] !== null && e[k] !== null && Number(p[k]) === Number(e[k])))
        continue;
      if (k === 'entity' && Number(p[k]) === 0 && Number(e[k]) === 1) {
        esperadas++;
        continue;
      }
      const llevaResiduo =
        ult.has(`${String(p.fk_activo)}|${String(p.periodo)}`) &&
        [
          'valor_libros_inicio',
          'depreciacion_periodo',
          'depreciacion_acumulada',
          'valor_libros_fin',
        ].includes(k) &&
        Math.abs(Number(p[k]) - Number(e[k])) < 1;
      if (llevaResiduo) {
        esperadas++;
        continue;
      }
      difC.push({ activo: p.fk_activo, periodo: p.periodo, k, integros: p[k], erp: e[k] });
    }
  });
  if (cp.length !== ce.length) difC.push({ cantidad: [cp.length, ce.length] });
  if (difC.length) mal(`${paso}: cronograma`, difC.slice(0, 20));
  else ok(`${paso}: cronograma (${cp.length} cuotas)`);

  // Auditoría.
  const [up, ue] = [await auditoria(dbPhp), await auditoria(dbErpRoot)];
  const difU: unknown[] = [];
  if (up.length !== ue.length) difU.push({ registros: [up.length, ue.length] });
  up.forEach((p, i) => {
    const e = ue[i];
    if (!e) return;
    for (const k of ['modulo', 'card', 'elementtype', 'fk_element', 'fk_user'] as const) {
      if (String(p[k]) !== String(e[k])) difU.push({ registro: i, k, integros: p[k], erp: e[k] });
    }
    const mapa = (c: typeof p.cambios) => new Map(c.map((x) => [x.campo, x]));
    const [mp, me] = [mapa(p.cambios), mapa(e.cambios)];
    for (const campo of new Set([...mp.keys(), ...me.keys()])) {
      const x = mp.get(campo);
      const y = me.get(campo);
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      // Esperado: el total del cronograma lleva el residuo; la capacidad «0» de integros.
      if (
        campo === 'cronograma' ||
        (campo === 'capacidad_produccion' && (x?.despues ?? '') === '0' && !y)
      ) {
        esperadas++;
        continue;
      }
      difU.push({ registro: i, campo, integros: x, erp: y });
    }
  });
  if (difU.length) mal(`${paso}: auditoría`, difU);
  else ok(`${paso}: auditoría (${up.length} registros)`);
}

/** Cuerpo de listActivosFijos.js (guardarActivoFijo). */
interface Datos {
  label: string;
  descripcion?: string;
  fecha: string;
  vida: number;
  valor: number;
  salvamento?: number;
  metodo: string;
  inicio?: string;
  capacidad?: number;
  unidad?: string;
  vehiculo?: boolean;
  poliza?: boolean;
  computo?: boolean;
  maquinaria?: boolean;
  estado?: boolean;
}
const cuerpoPhp = (rowid: number, d: Datos) => ({
  rowid,
  label: d.label,
  descripcion: d.descripcion ?? '',
  fecha_ingreso: d.fecha,
  vida_util: d.vida,
  valor_vida_util: d.valor,
  valor_salvamento: d.salvamento ?? 0,
  fk_user_responsable: responsable,
  fk_centro_costo: null,
  cuenta_contable_codigo: cuenta,
  cuenta_depreciacion_activo: acumulada,
  cuenta_depreciacion_gasto: gasto,
  es_vehiculo: d.vehiculo ? 1 : 0,
  fk_activofijo_vehiculo: d.vehiculo ? vehiculo : 0,
  es_inmueble: 0,
  fk_activofijo_inmueble: 0,
  aplica_poliza: d.poliza ? 1 : 0,
  fk_integros_poliza: d.poliza ? poliza : 0,
  es_maquinaria_equipo: d.maquinaria ? 1 : 0,
  es_equipo_computo: d.computo ? 1 : 0,
  estado: d.estado === false ? 0 : 1,
  metodo_depreciacion: d.metodo,
  fecha_inicio_deprec: d.inicio ?? '',
  capacidad_produccion: d.capacidad ?? 0,
  unidad_produccion: d.unidad ?? '',
});
const cuerpoErp = (d: Datos) => ({
  label: d.label,
  descripcion: d.descripcion ?? '',
  fechaIngreso: d.fecha,
  vidaUtil: d.vida,
  valor: String(d.valor),
  salvamento: String(d.salvamento ?? 0),
  idResponsable: responsable,
  idCentroCosto: null,
  cuentaActivo: cuenta,
  cuentaDepAcumulada: acumulada,
  cuentaGasto: gasto,
  esVehiculo: !!d.vehiculo,
  idVehiculo: d.vehiculo ? vehiculo : null,
  esInmueble: false,
  idInmueble: null,
  aplicaPoliza: !!d.poliza,
  idPoliza: d.poliza ? poliza : null,
  esMaquinaria: !!d.maquinaria,
  esComputo: !!d.computo,
  metodo: d.metodo,
  capacidad: d.capacidad === undefined ? null : String(d.capacidad),
  unidad: d.unidad ?? '',
  fechaInicioDeprec: d.inicio ?? null,
  activo: d.estado !== false,
});

const erp = async <T,>(f: () => Promise<T>) => {
  try {
    return { ok: true as const, r: await f() };
  } catch (e) {
    const x = e as { status?: number; response?: { error?: string } };
    return { ok: false as const, codigo: x.status, error: x.response?.error ?? String(e) };
  }
};

async function guardar(paso: string, id: number, d: Datos): Promise<number> {
  const p = php({ accion: 'guardar', cuerpo: cuerpoPhp(id, d) }).r as {
    status: number;
    msg: string;
    rowid?: number;
  };
  const e = await erp(() =>
    id === 0 ? servicio.crear(actor, cuerpoErp(d)) : servicio.actualizar(actor, id, cuerpoErp(d)),
  );
  if (p.status !== 0 || !e.ok) {
    mal(`${paso}: respuesta`, { integros: p, erp: e });
  } else {
    ok(`${paso}: guardado (integros: ${p.msg} · erp-node: ${e.r.mensaje})`);
  }
  await comparar(paso);
  return Number(p.rowid ?? 0);
}

try {
  const a1 = await guardar('1 línea recta', 0, {
    label: 'Computador portátil',
    descripcion: '<p>Equipo de <b>gerencia</b></p>',
    fecha: '2025-03-15',
    vida: 37,
    valor: 10000000,
    metodo: 'linea_recta',
    computo: true,
  });
  const a2 = await guardar('2 suma de dígitos', 0, {
    label: 'Camión de reparto',
    fecha: '2024-11-20',
    inicio: '2025-01-01',
    vida: 24,
    valor: 85000000.5,
    salvamento: 1000000,
    metodo: 'suma_digitos',
    vehiculo: true,
    poliza: true,
  });
  const a3 = await guardar('3 saldo decreciente', 0, {
    label: 'Servidor',
    fecha: '2025-06-30',
    vida: 10,
    valor: 999999.99,
    salvamento: 50000,
    metodo: 'saldo_decreciente',
    computo: true,
    maquinaria: true,
  });
  const a4 = await guardar('4 por producción', 0, {
    label: 'Troqueladora',
    fecha: '2025-09-01',
    vida: 12,
    valor: 4500000,
    salvamento: 500000,
    metodo: 'por_produccion',
    capacidad: 50000,
    unidad: 'Golpes',
    maquinaria: true,
  });
  console.log(`  activos ${a1}, ${a2}, ${a3}, ${a4}`);
  await guardar('5 solo el nombre', a1, {
    label: 'Computador portátil gerencia',
    descripcion: '<p>Equipo de <b>gerencia</b></p>',
    fecha: '2025-03-15',
    vida: 37,
    valor: 10000000,
    metodo: 'linea_recta',
    computo: true,
  });
  await guardar('6 cambia la vida útil', a3, {
    label: 'Servidor',
    fecha: '2025-06-30',
    vida: 12,
    valor: 999999.99,
    salvamento: 50000,
    metodo: 'saldo_decreciente',
    computo: true,
    maquinaria: true,
  });

  // 7. Una cuota contabilizada (como si se hubiera hecho en el cierre fiscal) y cambiar el valor.
  for (const db of [dbPhp, dbErpRoot]) {
    await q(
      db,
      'UPDATE llx_integros_depreciacion_cronograma SET estado = 1 WHERE fk_activo = ? AND periodo = 1',
      [a2],
    );
  }
  const d7 = {
    label: 'Camión de reparto',
    fecha: '2024-11-20',
    inicio: '2025-01-01',
    vida: 24,
    valor: 90000000,
    salvamento: 1000000,
    metodo: 'suma_digitos',
    vehiculo: true,
    poliza: true,
  };
  const p7 = php({ accion: 'guardar', cuerpo: cuerpoPhp(a2, d7) }).r as {
    status: number;
    msg: string;
  };
  const e7 = await erp(() => servicio.actualizar(actor, a2, cuerpoErp(d7)));
  if (p7.status === 0 && /no regenerado/.test(p7.msg) && !e7.ok && e7.codigo === 409) {
    esperadas++;
    console.log(
      `  ESPERADA   7 con cuota contabilizada — integros cambia el valor y deja el cronograma viejo (${p7.msg}); erp-node: ${e7.error}`,
    );
  } else {
    mal('7 con cuota contabilizada', { integros: p7, erp: e7 });
  }

  // Lectura: la ficha de erp-node trae lo que getActivoByIdSF y el cronograma de getCronogramaSF.
  const fp = php({ accion: 'ficha', cuerpo: { rowid: a4 } }).r as Record<string, unknown>;
  const fe = await servicio.ficha(actor, a4);
  const cp = php({ accion: 'cronograma', cuerpo: { fk_activo: a4 } }).r as {
    data: Array<Record<string, unknown>>;
  };
  const igualFicha =
    fp.label === fe.activo.label &&
    fp.vida_util === fe.activo.vidaUtil &&
    Number(fp.valor_vida_util) === Number(fe.activo.valor) &&
    Number(fp.capacidad_produccion) === Number(fe.activo.capacidad) &&
    fp.unidad_produccion === fe.activo.unidad &&
    fp.metodo_depreciacion === fe.activo.metodo &&
    cp.data.length === fe.cronograma.length &&
    cp.data.every(
      (x, i) =>
        Number(x.tasa_aplicada) === Number(fe.cronograma[i]?.tasa) &&
        x.fecha_fin === fe.cronograma[i]?.fechaFin,
    );
  if (igualFicha) ok('8 ficha y cronograma del activo');
  else mal('8 ficha y cronograma del activo', { fp, fe: fe.activo });
} finally {
  await Promise.all([dbPhp.end(), dbErpRoot.end(), dbErpServicios.end()]);
}
console.log(`\nDiferencias esperadas (correcciones de erp-node): ${esperadas}.`);
console.log(fallas === 0 ? 'Cero diferencias.' : `${fallas} diferencia(s).`);
process.exit(fallas === 0 ? 0 : 1);
