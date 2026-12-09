/**
 * Comparador de la nómina electrónica sin firmar (T9c1): custom/nomina (Liquidador::getPreXml con
 * formato=json vía php/nomina-electronica-copia.php) contra erp-node (NominaElectronicaService),
 * los dos sobre la misma COPIA (solo leen) y erp-node con los permisos de producción.
 *
 * 1. Enero de 2026 con los datos del origen.
 * 2. Febrero de 2026 con casos sembrados en las nóminas validadas, guardados como los deja la
 *    liquidación (los totales siguen cuadrando): incapacidad común, licencia por luto, bono
 *    ocasional, libranza (con & en la descripción), retención y deducción ocasional, intereses
 *    de cesantías pagados en la nómina y un contrato de prestación de servicios.
 *
 * Se comparan, por empleado, los datos y valores del XML. Las correcciones de erp-node (período
 * completo del mes, básico sin auxilio, totales con todos los conceptos, período quincenal 4,
 * contratistas fuera, incapacidades y licencias con lo pagado) salen como ESPERADA. Además, cada
 * documento de erp-node debe cuadrar (conceptos = totales de las nóminas) y ser XML bien formado.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-electronica.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, writeFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { ParametrosNominaService } =
  await import('../../libs/domain/src/nomina/comun/parametros-nomina.service.js');
const { ProvisionesRepositorio } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.repositorio.js');
const { NominaElectronicaRepositorio } =
  await import('../../libs/domain/src/nomina/electronica/nomina-electronica.repositorio.js');
const { NominaElectronicaService } =
  await import('../../libs/domain/src/nomina/electronica/nomina-electronica.service.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_ne';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `ne-${process.pid}.sql`);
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
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], {
  env: mysqlEnv,
});
rmSync(volcado);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const dbAdmin = pool(COPIA);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, [
  'sql/2026-12-08_nomina-escrituras.sql',
]);
const dbServicios = pool(COPIA, limitado.usuario, limitado.clave);
process.on('exit', () => {
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR_COPIAS) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  }
});
const q = async (s: string, p: unknown[] = []) =>
  ((await dbAdmin.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const base = new BaseNominaRepositorio(dbErp);
const servicio = new NominaElectronicaService(
  new NominaElectronicaRepositorio(dbErp, base),
  new ProvisionesRepositorio(dbErp, base),
  new ParametrosNominaService(constantes, base),
  constantes,
);

/** Documentos del PHP del mes: fk_user → XML. */
const php = (anio: number, mes: number): Map<number, string> => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'display_errors=stderr',
      '-d',
      'date.timezone=America/Bogota',
      'sql/diagnostico/php/nomina-electronica-copia.php',
    ],
    {
      env: { ...env, COPIA, OPERACION: JSON.stringify({ anio, mes }) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const v = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
    ok: boolean;
    r?: Array<{ fk_user: number; xml: string }>;
    error?: string;
  };
  if (!v.ok) throw new Error(`PHP: ${v.error}`);
  return new Map((v.r ?? []).map((f) => [f.fk_user, f.xml]));
};

let iguales = 0;
let esperadas = 0;
let diferencias = 0;
const igual = (nombre: string) => {
  iguales++;
  console.log(`  igual      ${nombre}`);
};
const esperada = (nombre: string, motivo: string) => {
  esperadas++;
  console.log(`  ESPERADA   ${nombre} — ${motivo}`);
};
const diferencia = (nombre: string, detalle: string) => {
  diferencias++;
  console.log(`  DIFERENCIA ${nombre}: ${detalle}`);
};

/** Atributo de la primera aparición del elemento ('' si no está). */
const atributo = (xml: string, el: string, at: string) => {
  const m = new RegExp(`<${el}\\b[^>]*?\\s${at}=(['"])([^'"]*)\\1`).exec(xml);
  return m ? m[2] : '';
};
/** Suma del atributo en todas las apariciones del elemento. */
const sumaAtributo = (xml: string, el: string, at: string) => {
  let s = 0;
  for (const m of xml.matchAll(new RegExp(`<${el}\\b[^>]*?\\s${at}=(['"])([^'"]*)\\1`, 'g'))) {
    s += Number(m[2]) || 0;
  }
  return s;
};
const contenido = (xml: string, el: string) => {
  const m = new RegExp(`<${el}>([^<]*)</${el}>`).exec(xml);
  return m ? m[1].trim() : '';
};

const TEXTOS: ReadonlyArray<[string, (x: string) => string]> = [
  ['FechaIngreso', (x) => atributo(x, 'Periodo', 'FechaIngreso')],
  ['FechaLiquidacionInicio', (x) => atributo(x, 'Periodo', 'FechaLiquidacionInicio')],
  ['FechaLiquidacionFin', (x) => atributo(x, 'Periodo', 'FechaLiquidacionFin')],
  ['PeriodoNomina', (x) => atributo(x, 'InformacionGeneral', 'PeriodoNomina')],
  ['TipoDocumento', (x) => atributo(x, 'Trabajador', 'TipoDocumento')],
  ['NumeroDocumento', (x) => atributo(x, 'Trabajador', 'NumeroDocumento')],
  ['PrimerApellido', (x) => atributo(x, 'Trabajador', 'PrimerApellido')],
  ['PrimerNombre', (x) => atributo(x, 'Trabajador', 'PrimerNombre')],
  ['TipoContrato', (x) => atributo(x, 'Trabajador', 'TipoContrato')],
  ['NIT', (x) => atributo(x, 'Empleador', 'NIT')],
  ['DV', (x) => atributo(x, 'Empleador', 'DV')],
];
const NUMEROS: ReadonlyArray<[string, (x: string) => number]> = [
  ['Sueldo', (x) => Number(atributo(x, 'Trabajador', 'Sueldo')) || 0],
  ['DiasTrabajados', (x) => Number(atributo(x, 'Basico', 'DiasTrabajados')) || 0],
  ['SueldoTrabajado', (x) => Number(atributo(x, 'Basico', 'SueldoTrabajado')) || 0],
  ['AuxilioTransporte', (x) => Number(atributo(x, 'Transporte', 'AuxilioTransporte')) || 0],
  ['HED', (x) => sumaAtributo(x, 'HED', 'Pago')],
  ['Incapacidad', (x) => sumaAtributo(x, 'Incapacidad', 'Pago')],
  ['LicenciaR', (x) => sumaAtributo(x, 'LicenciaR', 'Pago')],
  ['BonificacionNS', (x) => sumaAtributo(x, 'Bonificacion', 'BonificacionNS')],
  ['PagoIntereses', (x) => sumaAtributo(x, 'Cesantias', 'PagoIntereses')],
  ['Salud', (x) => Number(atributo(x, 'Salud', 'Deduccion')) || 0],
  ['FondoPension', (x) => Number(atributo(x, 'FondoPension', 'Deduccion')) || 0],
  ['Libranza', (x) => sumaAtributo(x, 'Libranza', 'Deduccion')],
  ['RetencionFuente', (x) => Number(contenido(x, 'RetencionFuente')) || 0],
  ['DevengadosTotal', (x) => Number(contenido(x, 'DevengadosTotal')) || 0],
  ['DeduccionesTotal', (x) => Number(contenido(x, 'DeduccionesTotal')) || 0],
  ['ComprobanteTotal', (x) => Number(contenido(x, 'ComprobanteTotal')) || 0],
];

/** Totales de las nóminas validadas del mes por empleado, para explicar las diferencias. */
const totalesMes = async (anio: number, mes: number) => {
  const desde = `${anio}-${String(mes).padStart(2, '0')}-01`;
  const r = await q(
    `SELECT t.fk_user, SUM(t.total_devengado) td, SUM(t.total_deducido) tded,
       SUM(COALESCE(t.bono_ocasional, 0)) bo, SUM(COALESCE(t.intereses_cesantias, 0)) ic,
       SUM(COALESCE(t.deduccion_ocasional, 0)) dedo, SUM(COALESCE(t.auxilio_transporte, 0)) aux,
       GROUP_CONCAT(DATE_FORMAT(t.periodo_inicio, '%Y-%m-%d')) inicios,
       GROUP_CONCAT(DATE_FORMAT(t.periodo_fin, '%Y-%m-%d')) fines, MAX(ue.tipo_contrato) contrato
     FROM llx_nomina_liquidador t LEFT JOIN llx_user_extrafields ue ON ue.fk_object = t.fk_user
     WHERE t.status = 2 AND t.periodo_fin >= ? AND t.periodo_fin < DATE_ADD(?, INTERVAL 1 MONTH)
     GROUP BY t.fk_user`,
    [desde, desde],
  );
  return new Map(r.map((f) => [Number(f.fk_user), f]));
};

const cerca = (a: number, b: number) => Math.abs(a - b) < 0.011;

async function compararMes(anio: number, mes: number) {
  console.log(`\n== ${anio}-${String(mes).padStart(2, '0')}`);
  const docsPhp = php(anio, mes);
  const previa = await servicio.previa(anio, mes);
  const tot = await totalesMes(anio, mes);
  const erp = new Map(previa.empleados.map((e) => [e.fk_user, e]));
  const usuarios = [...new Set([...docsPhp.keys(), ...erp.keys()])].sort((a, b) => a - b);
  for (const u of usuarios) {
    const t = tot.get(u);
    const xp = docsPhp.get(u);
    if (!erp.has(u)) {
      if (t && [106, 109].includes(Number(t.contrato))) {
        esperada(
          `empleado ${u}`,
          'contrato de servicios u honorarios: no lleva nómina electrónica',
        );
      } else diferencia(`empleado ${u}`, 'solo está en el PHP');
      continue;
    }
    const fila = erp.get(u)!;
    const { contenido: xe } = await servicio.xml(anio, mes, u);
    // Bien formado
    const archivo = join(tmpdir(), `ne-${process.pid}-${u}.xml`);
    writeFileSync(archivo, xe);
    const lint = spawnSync('xmllint', ['--noout', archivo]);
    rmSync(archivo);
    if (lint.status !== 0) diferencia(`empleado ${u} XML`, lint.stderr.toString().slice(0, 200));
    const noCuadra = fila.avisos.filter((a) => /suman|da \d/.test(a));
    if (noCuadra.length > 0) diferencia(`empleado ${u} cuadre`, noCuadra.join(' '));
    if (!xp) {
      diferencia(`empleado ${u}`, 'solo está en erp-node');
      continue;
    }
    const malos: string[] = [];
    const esperados: string[] = [];
    for (const [campo, f] of TEXTOS) {
      const a = f(xp);
      const b = f(xe);
      if (a === b) continue;
      if (campo === 'PeriodoNomina' && a === '5' && b === '4') {
        esperados.push('PeriodoNomina 5→4 (quincenal es 4 en la tabla de la DIAN)');
      } else if (
        (campo === 'FechaLiquidacionInicio' || campo === 'FechaLiquidacionFin') &&
        t &&
        (String(t.inicios).split(',').includes(a) || String(t.fines).split(',').includes(a))
      ) {
        esperados.push(`${campo} ${a}→${b} (el PHP tomaba una sola quincena)`);
      } else malos.push(`${campo}: PHP ${a} · ERP ${b}`);
    }
    for (const [campo, f] of NUMEROS) {
      const a = f(xp);
      const b = f(xe);
      if (cerca(a, b)) continue;
      const td = Number(t?.td ?? 0);
      if (campo === 'SueldoTrabajado' && cerca(a, td)) {
        esperados.push(`SueldoTrabajado ${a}→${b} (el PHP ponía el devengado total, con auxilio)`);
      } else if (
        campo === 'DevengadosTotal' &&
        cerca(a, td) &&
        cerca(b, td + Number(t?.bo ?? 0) + Number(t?.ic ?? 0))
      ) {
        esperados.push(`DevengadosTotal ${a}→${b} (suma bono ocasional e intereses de cesantías)`);
      } else if (
        campo === 'DeduccionesTotal' &&
        cerca(b, Number(t?.tded ?? 0)) &&
        cerca(a, b - Number(t?.dedo ?? 0))
      ) {
        esperados.push(`DeduccionesTotal ${a}→${b} (suma la deducción ocasional)`);
      } else if (campo === 'HED' && a === 0) {
        esperados.push(
          `HED ${a}→${b} (lo pagado en la nómina; el PHP las buscaba en llx_horas_extras y no las listaba aunque estaban en el total)`,
        );
      } else if (campo === 'PagoIntereses' && a === 0) {
        esperados.push(
          `PagoIntereses ${a}→${b} (el PHP no listaba los intereses pagados en la nómina)`,
        );
      } else if (campo === 'Incapacidad' || campo === 'LicenciaR') {
        esperados.push(
          `${campo} ${a}→${b} (lo pagado en la nómina; el PHP recalculaba con salario/30)`,
        );
      } else malos.push(`${campo}: PHP ${a} · ERP ${b}`);
    }
    if (malos.length > 0) diferencia(`empleado ${u}`, malos.join('; '));
    else if (esperados.length > 0) esperada(`empleado ${u}`, esperados.join('; '));
    else igual(`empleado ${u}`);
  }
  console.log(
    `  resumen erp-node: ${previa.resumen.empleados} empleados, ${previa.resumen.listos} listos; avisos del mes: ${previa.avisos.join(' | ')}`,
  );
}

await compararMes(2026, 1);

// ── Casos sembrados en febrero ─────────────────────────────────────────────────────────────
const feb = await q(
  `SELECT t.rowid, t.fk_user, DATE_FORMAT(t.periodo_inicio, '%Y-%m-%d') ini, t.basico
   FROM llx_nomina_liquidador t
   WHERE t.status = 2 AND t.periodo_fin >= '2026-02-01' AND t.periodo_fin < '2026-03-01'
   ORDER BY t.fk_user, t.periodo_inicio`,
);
const usuariosFeb = [...new Set(feb.map((f) => Number(f.fk_user)))];
const nomina = (u: number, primera: boolean) =>
  Number(feb.find((f) => Number(f.fk_user) === u && (f.ini === '2026-02-01') === primera)?.rowid);
const [uInc, uLic, uBono, uLib, uDed, uServ, uInt] = usuariosFeb.slice(0, 7);
console.log(
  `\nSembrado: incapacidad ${uInc}, licencia ${uLic}, bono ${uBono}, libranza ${uLib}, deducciones ${uDed}, servicios ${uServ}, intereses ${uInt}`,
);
// Incapacidad común del 3 al 6 (regresa el 7): 2 días de la empresa y 2 de la EPS
await q(
  `INSERT INTO llx_incapacidades (fk_user_creat, fk_user, fechaCreacion, dias, fechaInicio, fechaFin, origen, pago_completo)
   VALUES (1, ?, NOW(), 4, '2026-02-03', '2026-02-07', 1, 0)`,
  [uInc],
);
await q(
  `UPDATE llx_nomina_liquidador SET sueldo_incapacidad_empresa = 117327, sueldo_incapacidad_eps = 78221, origen_incapacidad = 1 WHERE rowid = ?`,
  [nomina(uInc, true)],
);
// Licencia por luto del 10 al 14 (regresa el 15), pagada en la nómina
await q(
  `INSERT INTO llx_licencias (fk_user_creat, fk_object, fk_user, dias_tomados, fecha_ida, fecha_vuelta)
   VALUES (1, 103, ?, 5, '2026-02-10', '2026-02-15')`,
  [uLic],
);
await q(
  `UPDATE llx_nomina_liquidador SET valor_licencia_periodo = 293318, salario_devengado = salario_devengado - 293318 WHERE rowid = ?`,
  [nomina(uLic, true)],
);
// Bono ocasional: va al neto, no al total devengado de la nómina
await q(
  `UPDATE llx_nomina_liquidador SET bono_ocasional = 100000, total_neto = total_neto + 100000 WHERE rowid = ?`,
  [nomina(uBono, false)],
);
// Libranza descontada en la segunda quincena
await q(
  `INSERT INTO llx_libranzas (fk_user_creat, valor, cuotas, cuotas_pagadas, descripcion, fk_user, status)
   VALUES (1, 500000, 10, 1, 'Banco & Cía', ?, 1)`,
  [uLib],
);
await q(
  `INSERT INTO llx_libranzas_pagos (fk_nomina, fk_libranza, value) VALUES (?, LAST_INSERT_ID(), 50000)`,
  [nomina(uLib, false)],
);
await q(
  `UPDATE llx_nomina_liquidador SET total_deducido = total_deducido + 50000, total_neto = total_neto - 50000 WHERE rowid = ?`,
  [nomina(uLib, false)],
);
// Retención en la fuente y deducción ocasional
await q(
  `UPDATE llx_nomina_liquidador SET retencion = 30000, deduccion_ocasional = 20000,
     total_deducido = total_deducido + 50000, total_neto = total_neto - 50000 WHERE rowid = ?`,
  [nomina(uDed, false)],
);
// Contrato de prestación de servicios
await q(`UPDATE llx_user_extrafields SET tipo_contrato = 106 WHERE fk_object = ?`, [uServ]);
// Intereses de cesantías pagados en la nómina (van al neto)
await q(
  `UPDATE llx_nomina_liquidador SET intereses_cesantias = 120000, total_neto = total_neto + 120000 WHERE rowid = ?`,
  [nomina(uInt, true)],
);

await compararMes(2026, 2);

// Caso de un mes sin nóminas
const vacio = await servicio.previa(2026, 6);
if (vacio.status === 0 && vacio.avisos[0] === 'No hay nóminas validadas en ese mes.') {
  igual('mes sin nóminas validadas');
} else diferencia('mes sin nóminas validadas', JSON.stringify(vacio.avisos));

await dbAdmin.end();
await dbServicios.end();
console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
process.exitCode = diferencias > 0 ? 1 : 0;
