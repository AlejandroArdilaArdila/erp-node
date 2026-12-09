/**
 * Comparador de la importación del PUC desde Excel: integros (php/puc-importacion-copia.php: la
 * revisión de puc_conf.php, lo que hace confPuc.js y api_integrosconf::cargarArchivo, su código
 * real) contra erp-node (PucImportacionService con los permisos de producción). En una COPIA de
 * mercaboy, cada caso corre en los dos desde el mismo plan (se restauran llx_cuentas_contables y la
 * auditoría antes de cada corrida) y compara:
 *  - los conteos y el estado de cada cuenta en el registro de la importación;
 *  - el plan que queda (todas las columnas; en el modo completo sin el rowid, que el TRUNCATE de
 *    integros reinicia);
 *  - la auditoría (módulo, elemento, usuario y cambios).
 * Las correcciones (docs/pendientes-equipo.md) se marcan ESPERADA. Al terminar borra la copia.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-puc-importacion.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { PucRepositorio } = await import('../../libs/domain/src/contabilidad/puc.repositorio.js');
const { PucImportacionRepositorio } =
  await import('../../libs/domain/src/contabilidad/puc-importacion.repositorio.js');
const { PucImportacionService } =
  await import('../../libs/domain/src/contabilidad/puc-importacion.service.js');
const { crearXlsx } = await import('../../libs/shared/src/archivos/xlsx.js');
const { ENCABEZADOS_COMPLETO } =
  await import('../../libs/domain/src/contabilidad/puc-importacion.reglas.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_pucimp';
const DIR = join(tmpdir(), 'prueba-pucimp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
process.on('exit', () => {
  try {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  } catch {
    console.error(`No se pudo borrar ${COPIA}: bórrela a mano.`);
  }
  rmSync(DIR, { recursive: true, force: true });
});
const volcado = join(DIR, 'volcado.sql');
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

type Filas = Array<Record<string, unknown>>;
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
const admin = pool();
const q = async (s: string, p: unknown[] = []) =>
  ((await admin.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- estado inicial y restauración
await q('CREATE TABLE zz_puc_base AS SELECT * FROM llx_cuentas_contables');
const maxCuenta = Number((await q('SELECT MAX(rowid) AS m FROM llx_cuentas_contables'))[0]!.m);
const maxAuditoria = Number(
  (await q('SELECT MAX(rowid) AS m FROM llx_integros_auditoria_cambios'))[0]!.m ?? 0,
);
async function restaurar(): Promise<void> {
  await q('DELETE FROM llx_cuentas_contables');
  await q('INSERT INTO llx_cuentas_contables SELECT * FROM zz_puc_base');
  await q(`ALTER TABLE llx_cuentas_contables AUTO_INCREMENT = ${maxCuenta + 1}`);
  await q('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [maxAuditoria]);
  await q(`ALTER TABLE llx_integros_auditoria_cambios AUTO_INCREMENT = ${maxAuditoria + 1}`);
}
async function plan(conRowid: boolean): Promise<Filas> {
  return q(
    `SELECT ${conRowid ? 'rowid, ' : ''}codigo, nombre, fk_cuenta_padre, fk_tipo_cuenta, fk_grupo_cuenta,
       fk_clasificacion, tercero, inflacion, oculto, moneda_extranjera, fk_impuesto, fk_tercero, base,
       porcentaje, estado, concepto_autorretencion
     FROM llx_cuentas_contables ORDER BY codigo, rowid`,
  );
}
async function auditoria(): Promise<string[]> {
  const f = await q(
    `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
     FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
    [maxAuditoria],
  );
  return f
    .map((o) =>
      JSON.stringify({ ...o, cambios: JSON.parse(String(o.cambios)) as unknown }, null, 0),
    )
    .sort();
}

// ---------------------------------------------------------------- datos de los casos
const existe = async (c: string) =>
  (await q('SELECT 1 FROM llx_cuentas_contables WHERE codigo = ?', [c])).length > 0;
const libre = async (prefijos: string[], sufijos: string[]) => {
  for (const p of prefijos) {
    let ok = true;
    for (const s of sufijos) if (await existe(p + s)) ok = false;
    if (ok) return p;
  }
  throw new Error(`No hay ${sufijos.join(', ')} libres`);
};
const seis = (
  await q(
    `SELECT codigo, nombre FROM llx_cuentas_contables WHERE CHAR_LENGTH(codigo) = 6 AND estado = 1
     AND fk_tipo_cuenta IS NOT NULL ORDER BY codigo`,
  )
).map((o) => String(o.codigo));
const cuatro = (
  await q(`SELECT codigo FROM llx_cuentas_contables WHERE CHAR_LENGTH(codigo) = 4 ORDER BY codigo`)
).map((o) => String(o.codigo));
const dos = (
  await q(`SELECT codigo FROM llx_cuentas_contables WHERE CHAR_LENGTH(codigo) = 2 ORDER BY codigo`)
).map((o) => String(o.codigo));
const ocho = await q(
  `SELECT codigo, nombre, base, porcentaje FROM llx_cuentas_contables WHERE CHAR_LENGTH(codigo) = 8
   ORDER BY codigo LIMIT 3`,
);
// Subcuentas con lugar para auxiliares nuevos, una cuenta sin las subcuentas 98 y 99 y un grupo sin
// la cuenta 97.
const p6a = await libre(seis.slice(10), ['91', '92', '93', '94', '95']);
const p6b = await libre(
  seis.filter((c) => c > p6a),
  ['96'],
);
const p4 = await libre(cuatro.slice(5), ['98', '99']);
const p2 = await libre(dos.slice(3), ['97']);
const enUso = String(
  (
    await q(
      `SELECT b.numero_compte AS c FROM llx_integros_accounting_bookkeeping b
       JOIN llx_cuentas_contables cc ON cc.codigo = b.numero_compte
       GROUP BY b.numero_compte ORDER BY COUNT(*) DESC LIMIT 1`,
    )
  )[0]!.c,
);
const e = ocho.map((o) => ({ codigo: String(o.codigo), nombre: String(o.nombre) }));

/** Vuelve a guardar el libro con PhpSpreadsheet: textos compartidos, como los escribe Excel. */
function comoExcel(ruta: string): string {
  const r = spawnSync(
    'php83',
    [
      '-r',
      `require '/var/www/erp-mercaboy/erp/htdocs/custom/integros/vendor/autoload.php';
       $l = \\PhpOffice\\PhpSpreadsheet\\IOFactory::load($argv[1]);
       foreach ($l->getActiveSheet()->getCellCollection()->getCoordinates() as $k) {
         $c = $l->getActiveSheet()->getCell($k);
         if ($c->getValue() instanceof \\PhpOffice\\PhpSpreadsheet\\RichText\\RichText) {
           $c->setValueExplicit($c->getValue()->getPlainText(), 's');
         }
       }
       \\PhpOffice\\PhpSpreadsheet\\IOFactory::createWriter($l, 'Xlsx')->save($argv[1]);`,
      ruta,
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(`No se pudo guardar ${ruta}: ${r.stderr}`);
  return ruta;
}

function xlsxAux(nombre: string, filas: Array<[string, string]>): string {
  const ruta = join(DIR, `${nombre}.xlsx`);
  writeFileSync(
    ruta,
    crearXlsx([
      {
        nombre: 'PUC',
        filas: [
          { celdas: [{ v: 'Código' }, { v: 'Nombre' }] },
          ...filas.map(([c, n]) => ({ celdas: [{ v: c }, { v: n }] })),
        ],
      },
    ]),
  );
  return comoExcel(ruta);
}
async function xlsxCompleto(
  nombre: string,
  cambiar: (filas: string[][]) => string[][],
): Promise<string> {
  const f = await q(
    `SELECT codigo, nombre, IFNULL(fk_cuenta_padre, '') AS padre, IFNULL(fk_grupo_cuenta, '') AS g,
       IFNULL(fk_tipo_cuenta, '') AS t, IFNULL(fk_clasificacion, '') AS c, oculto, tercero, inflacion,
       moneda_extranjera, IFNULL(fk_impuesto, '') AS i, IFNULL(fk_tercero, '') AS ft, base,
       TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM porcentaje)) AS p
     FROM zz_puc_base ORDER BY codigo`,
  );
  const filas = cambiar(
    f.map((o) => [
      'Integros365',
      String(o.codigo),
      String(o.nombre),
      String(o.padre),
      String(o.g),
      String(o.t),
      String(o.c),
      String(o.oculto),
      String(o.tercero),
      String(o.inflacion),
      String(o.moneda_extranjera),
      String(o.i),
      String(o.ft),
      String(o.base),
      String(o.p),
    ]),
  );
  const ruta = join(DIR, `${nombre}.xlsx`);
  writeFileSync(
    ruta,
    crearXlsx([
      {
        nombre: 'PUC',
        filas: [
          { celdas: ENCABEZADOS_COMPLETO.map((v) => ({ v })) },
          ...filas.map((r) => ({ celdas: r.map((v) => ({ v })) })),
        ],
      },
    ]),
  );
  return comoExcel(ruta);
}

interface Caso {
  nombre: string;
  modo: 'auxiliares' | 'completo';
  archivo: string;
  actualizarNombres?: boolean;
  /** Padres a crear: la fila hija y los nombres (vacío = el sugerido). */
  padres?: Array<{ hijo: string; nombres: string[] }>;
  ajustes?: Record<string, { base?: number; porcentaje?: number }>;
  esperada?: string;
}
const CASOS: Caso[] = [
  {
    nombre: 'auxiliares: nuevas, existentes y sin padre (sin crear padres)',
    modo: 'auxiliares',
    archivo: xlsxAux('aux1', [
      [`${p6a}91`, 'AUXILIAR NUEVO UNO'],
      [`${p6a}92`, 'AUXILIAR NUEVO DOS'],
      [`${p6b}96`, 'OTRO AUXILIAR'],
      [`${p6a}9101`, 'AUXILIAR DE 10 DIGITOS SIN PADRE'],
      [e[0]!.codigo, e[0]!.nombre],
      [e[1]!.codigo, `${e[1]!.nombre} CAMBIADO`],
      [e[2]!.codigo, e[2]!.nombre],
      [`${p4}9801`, 'SIN PADRE'],
    ]),
    actualizarNombres: true,
    ajustes: { [e[2]!.codigo]: { base: 27, porcentaje: 2.5 }, [`${p6a}92`]: { porcentaje: 11 } },
  },
  {
    nombre: 'auxiliares: sin actualizar nombres',
    modo: 'auxiliares',
    archivo: xlsxAux('aux2', [
      [e[1]!.codigo, `${e[1]!.nombre} CAMBIADO`],
      [`${p6a}93`, 'AUXILIAR TRES'],
    ]),
    actualizarNombres: false,
  },
  {
    nombre: 'auxiliares: crear padres (cadena de dos y uno)',
    modo: 'auxiliares',
    archivo: xlsxAux('aux3', [
      [`${p2}970101`, 'HIJA DE CADENA'],
      [`${p2}970102`, 'OTRA HIJA DE CADENA'],
      [`${p2}97`, 'PADRE QUE VIENE EN EL ARCHIVO'],
      [`${p4}9801`, 'HIJA DE PADRE NUEVO'],
      [`${p4}9901`, 'SIN PADRE Y SIN CREAR'],
    ]),
    padres: [
      { hijo: `${p2}970101`, nombres: ['GRUPO NUEVO', ''] },
      { hijo: `${p4}9801`, nombres: ['SUBCUENTA NUEVA'] },
    ],
    ajustes: { [`${p4}9801`]: { base: 3 } },
  },
  {
    nombre: 'completo: el plan de hoy con dos nombres cambiados y una cuenta nueva',
    modo: 'completo',
    archivo: await xlsxCompleto('completo1', (f) => [
      ...f.map((r) =>
        r[1] === e[0]!.codigo || r[1] === e[1]!.codigo
          ? r.map((v, i) => (i === 2 ? `${v} X` : v))
          : r,
      ),
      [
        'Integros365',
        `${p6a}95`,
        'NUEVA EN EL PLAN',
        p6a,
        '4',
        '1',
        '1',
        '0',
        '1',
        '0',
        '0',
        '',
        '',
        '0',
        '0.025',
      ],
    ]),
  },
  {
    nombre: 'auxiliares: repetido en el archivo, de nivel inválido y una clase que ya existe',
    modo: 'auxiliares',
    archivo: xlsxAux('aux4', [
      [`${p6a}94`, 'UNA VEZ'],
      [`${p6a}94`, 'DOS VECES'],
      ['3', 'CLASE QUE YA EXISTE'],
      ['123', 'NIVEL INVALIDO'],
    ]),
    esperada:
      'Corrige integros: un código repetido se importa una vez y un código de nivel inválido no se importa',
  },
  {
    nombre: 'completo: falta una cuenta con movimientos',
    modo: 'completo',
    archivo: await xlsxCompleto('completo2', (f) => f.filter((r) => r[1] !== enUso)),
    esperada:
      'Corrige integros: el reemplazo no deja sin cuenta lo que usa el sistema (movimientos, plantillas…)',
  },
];

// ---------------------------------------------------------------- erp-node
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
const poolServicio = pool(limitado.usuario, limitado.clave);
const db = drizzle({ client: poolServicio, schema: esquema, mode: 'default' }) as never;
const servicio = new PucImportacionService(
  new PucImportacionRepositorio(db),
  new PucRepositorio(db),
  new TransaccionesLegado(db, poolServicio as never),
  { ahora: () => new Date() } as never,
);
const USUARIO = 1;
const actor = { id: USUARIO, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;

interface Resultado {
  error: string | null;
  conteos: Record<string, number> | null;
  log: string[];
  plan: Filas;
  auditoria: string[];
}

async function correrErp(c: Caso): Promise<Resultado> {
  await restaurar();
  let error: string | null = null;
  let conteos: Record<string, number> | null = null;
  let log: string[] = [];
  try {
    const contenido = readFileSync(c.archivo);
    const archivo = { originalname: 'x.xlsx', buffer: contenido, size: contenido.length };
    const rev = await servicio.revisar(archivo, c.modo);
    let entrada: unknown = null;
    if (c.modo === 'auxiliares') {
      const padres = new Map<string, { codigo: string; nombre: string }>();
      for (const d of c.padres ?? []) {
        const f = rev.auxiliares.find((r) => r.codigo === d.hijo);
        f?.padresFaltantes.forEach((p, i) =>
          padres.set(p.codigo, { codigo: p.codigo, nombre: d.nombres[i] || p.sugerido }),
        );
      }
      entrada = {
        modo: 'auxiliares',
        actualizarNombres: !!c.actualizarNombres,
        padresCrear: [...padres.values()],
        filas: rev.auxiliares.map((r) => ({
          fila: r.fila,
          codigo: r.codigo,
          nombre: r.nombre,
          base: c.ajustes?.[r.codigo]?.base ?? null,
          porcentaje: c.ajustes?.[r.codigo]?.porcentaje ?? null,
        })),
      };
    }
    const r =
      c.modo === 'completo'
        ? await servicio.reemplazar(actor, archivo, '1')
        : await servicio.importar(actor, entrada);
    conteos = {
      cargados: r.cargados,
      repetidos: r.repetidos,
      noCargados: r.noCargados,
      nombresActualizados: r.nombresActualizados,
      padresCreados: r.padresCreados,
    };
    log = c.modo === 'completo' ? [] : r.log.map((l) => `${l.codigo} ${l.estado}`);
  } catch (err) {
    const x = err as { response?: { error?: string }; message: string };
    error = x.response?.error ?? x.message;
  }
  return {
    error,
    conteos,
    log,
    plan: await plan(c.modo === 'auxiliares'),
    auditoria: await auditoria(),
  };
}

const ESTADOS: Record<string, string> = { nombre_actualizado: 'actualizada', error_db: 'error' };
async function correrIntegros(c: Caso): Promise<Resultado> {
  await restaurar();
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=America/Bogota', 'php/puc-importacion-copia.php'],
    {
      cwd: new URL('.', import.meta.url).pathname,
      env: {
        ...env,
        COPIA,
        ENTRADA: JSON.stringify({
          usuario: USUARIO,
          modo: c.modo,
          archivo: c.archivo,
          actualizarNombres: c.actualizarNombres ? 1 : 0,
          padres: c.padres ?? [],
          ajustes: c.ajustes ?? {},
        }),
      },
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  let salida: {
    revision?: { estado: unknown } | null;
    respuesta?: Record<string, unknown> | null;
    salida?: string;
  };
  try {
    salida = JSON.parse(linea) as typeof salida;
  } catch {
    throw new Error(
      `integros no respondió JSON (${c.nombre}):\n${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`,
    );
  }
  const res = salida.respuesta;
  if (env.DEPURAR)
    console.log(
      `      integros: ${JSON.stringify((salida as { depuracion?: unknown }).depuracion)}`,
    );
  const error =
    !salida.revision || String(salida.revision.estado) !== '0'
      ? `revisión: ${JSON.stringify(salida.revision?.estado ?? salida.salida)}`
      : res && Number(res.status) !== 0
        ? String(res.msg)
        : null;
  const conteos = res
    ? {
        cargados: Number(res.cargados ?? 0),
        repetidos: Number(res.repetidos ?? 0),
        noCargados: Number(res.noCargados ?? 0),
        nombresActualizados: Number(res.nombresActualizados ?? 0),
        padresCreados: Number(res.padresCreados ?? 0),
      }
    : null;
  const log =
    c.modo === 'completo'
      ? []
      : ((res?.log as Array<{ codigo: unknown; estado: string }> | undefined) ?? []).map(
          (l) => `${String(l.codigo)} ${ESTADOS[l.estado] ?? l.estado}`,
        );
  return {
    error: error && error !== 'null' ? error : null,
    conteos: error ? null : conteos,
    log,
    plan: await plan(c.modo === 'auxiliares'),
    auditoria: await auditoria(),
  };
}

// ---------------------------------------------------------------- comparación
const norm = (v: unknown) => (v === null || v === undefined ? null : String(v));
const base = new Map(
  (await q('SELECT codigo, estado, concepto_autorretencion FROM zz_puc_base')).map((o) => [
    String(o.codigo),
    o,
  ]),
);
const trimPhp = (v: string | null) =>
  v?.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '') ?? null;
let esperadasCompleto = 0;
function diferencias(a: Resultado, b: Resultado, completo = false): string[] {
  const d: string[] = [];
  if (a.error !== b.error) d.push(`error: integros ${a.error} · erp-node ${b.error}`);
  if (JSON.stringify(a.conteos) !== JSON.stringify(b.conteos)) {
    d.push(
      `conteos: integros ${JSON.stringify(a.conteos)} · erp-node ${JSON.stringify(b.conteos)}`,
    );
  }
  if (JSON.stringify(a.log) !== JSON.stringify(b.log)) {
    d.push(`registro: integros ${JSON.stringify(a.log)} · erp-node ${JSON.stringify(b.log)}`);
  }
  if (a.plan.length !== b.plan.length) {
    d.push(`cuentas en el plan: integros ${a.plan.length} · erp-node ${b.plan.length}`);
  }
  const clave = (o: Record<string, unknown>) => `${norm(o.codigo)}#${norm(o.rowid)}`;
  const pa = new Map(a.plan.map((o) => [clave(o), o]));
  const pb = new Map(b.plan.map((o) => [clave(o), o]));
  for (const k of new Set([...pa.keys(), ...pb.keys()])) {
    const x = pa.get(k);
    const y = pb.get(k);
    if (!x || !y) {
      d.push(`cuenta ${k}: ${x ? 'solo en integros' : 'solo en erp-node'}`);
      continue;
    }
    for (const c of Object.keys(x)) {
      if (norm(x[c]) === norm(y[c])) continue;
      // Correcciones del modo completo (pendientes-equipo): integros no quitaba los espacios de los
      // lados del nombre y dejaba todas activas y sin concepto de autorretención.
      if (completo && c === 'nombre' && trimPhp(norm(x[c])) === norm(y[c])) {
        esperadasCompleto++;
        continue;
      }
      if (
        completo &&
        (c === 'estado' || c === 'concepto_autorretencion') &&
        norm(y[c]) === norm(base.get(norm(x.codigo) ?? '')?.[c])
      ) {
        esperadasCompleto++;
        continue;
      }
      d.push(`cuenta ${k} ${c}: integros ${norm(x[c])} · erp-node ${norm(y[c])}`);
    }
  }
  // Auditoría: por módulo y elemento, campo por campo.
  type Reg = { modulo: string; fk_element: unknown; cambios: Array<Record<string, string>> };
  const porClave = (l: string[]) => {
    const m = new Map<string, Reg>();
    for (const x of l) {
      const o = JSON.parse(x) as Reg;
      const { cambios: _c, ...resto } = o;
      m.set(`${o.modulo}#${norm(o.fk_element)}#${JSON.stringify(resto)}`, o);
    }
    return m;
  };
  const ma = porClave(a.auditoria);
  const mb = porClave(b.auditoria);
  for (const k of new Set([...ma.keys(), ...mb.keys()])) {
    const x = ma.get(k);
    const y = mb.get(k);
    if (!x || !y) {
      d.push(`auditoría ${k.slice(0, 200)}: ${x ? 'solo en integros' : 'solo en erp-node'}`);
      continue;
    }
    const ca = new Map(x.cambios.map((c) => [c.campo, JSON.stringify(c)]));
    const cb = new Map(y.cambios.map((c) => [c.campo, JSON.stringify(c)]));
    for (const c of new Set([...ca.keys(), ...cb.keys()])) {
      if (ca.get(c) !== cb.get(c)) {
        // En el modo completo la huella y las activas cambian por esas mismas correcciones.
        if (completo && x.modulo === 'puc_plan' && c !== 'total') {
          esperadasCompleto++;
          continue;
        }
        d.push(
          `auditoría ${x.modulo}#${norm(x.fk_element)} ${c}: integros ${ca.get(c)} · erp-node ${cb.get(c)}`,
        );
      }
    }
  }
  return d;
}

let fallas = 0;
try {
  for (const c of CASOS) {
    const a = await correrIntegros(c);
    const b = await correrErp(c);
    const d = diferencias(a, b, c.modo === 'completo');
    if (c.modo === 'completo' && !b.error) {
      // erp-node conserva el rowid de las cuentas que siguen (los formatos de exógenas apuntan a él).
      const [o] = await q(
        `SELECT COUNT(*) AS movidas FROM zz_puc_base z JOIN llx_cuentas_contables cc ON cc.codigo = z.codigo
         WHERE cc.rowid <> z.rowid`,
      );
      if (Number(o!.movidas) > 0)
        d.push(`erp-node cambió el rowid de ${String(o!.movidas)} cuentas`);
    }
    const marca = d.length === 0 ? 'igual    ' : c.esperada ? 'ESPERADA ' : 'DIFERENTE';
    console.log(
      `  ${marca}  ${c.nombre}${d.length ? `: ${d.length} diferencias${c.esperada ? ` — ${c.esperada}` : ''}` : ''}`,
    );
    if (d.length && (!c.esperada || env.DEPURAR))
      for (const x of d.slice(0, 40)) console.log(`      ${x}`);
    if (d.length && !c.esperada) fallas++;
  }
} finally {
  await poolServicio.end();
  await admin.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, COPIA);
}
console.log(
  `Diferencias esperadas del modo completo (nombre sin espacios a los lados, estado y concepto conservados): ${esperadasCompleto}.`,
);
console.log(fallas === 0 ? 'Cero diferencias.' : `${fallas} casos con diferencias.`);
process.exitCode = fallas === 0 ? 0 : 1;
