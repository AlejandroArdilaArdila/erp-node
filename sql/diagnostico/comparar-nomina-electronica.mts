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
 * 3. Febrero con pagos por egreso (T9c2), con las casillas de prima y cesantías del PHP marcadas:
 *    anticipo de vacaciones, anticipo de prima, prima del semestre con anticipo de otro mes,
 *    cesantías e intereses del año anterior, retiro pagado en el mes, retiro con el egreso sin
 *    validar y un empleado sin nómina en el mes que solo tiene un anticipo de prima.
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
const php = (anio: number, mes: number, get: Record<string, string> = {}): Map<number, string> => {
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
      env: { ...env, COPIA, OPERACION: JSON.stringify({ anio, mes, get }) },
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
  ['FechaRetiro', (x) => atributo(x, 'Periodo', 'FechaRetiro')],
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
  ['Cesantias', (x) => sumaAtributo(x, 'Cesantias', 'Pago')],
  ['Primas', (x) => sumaAtributo(x, 'Primas', 'Pago')],
  ['DiasPrima', (x) => sumaAtributo(x, 'Primas', 'Cantidad')],
  ['VacacionesComunes', (x) => sumaAtributo(x, 'VacacionesComunes', 'Pago')],
  ['VacacionesCompensadas', (x) => sumaAtributo(x, 'VacacionesCompensadas', 'Pago')],
  ['OtroConcepto', (x) => sumaAtributo(x, 'OtroConcepto', 'ConceptoS')],
  ['Indemnizacion', (x) => sumaAtributo(x, 'Indemnizacion', 'Pago')],
  ['FondoSP', (x) => Number(atributo(x, 'FondoSP', 'DeduccionSP')) || 0],
  ['OtraDeduccion', (x) => sumaAtributo(x, 'OtraDeduccion', 'OtraDeduccion')],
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

/**
 * Diferencias explicadas de un empleado: devengados o neto que erp-node suma y el PHP no (pagos
 * por egreso que el PHP solo reporta con casillas a mano y fuera de los totales), lo que el PHP
 * suma al básico además del devengado, o un caso que difiere entero (todo) por una corrección.
 */
interface Ajuste {
  motivo: string;
  dev?: number;
  neto?: number;
  sueldoPhp?: number;
  todo?: boolean;
}

async function compararMes(
  anio: number,
  mes: number,
  op: { get?: Record<string, string>; solo?: number[]; ajustes?: Map<number, Ajuste> } = {},
) {
  console.log(
    `\n== ${anio}-${String(mes).padStart(2, '0')}${op.solo ? ` (empleados ${op.solo.join(', ')})` : ''}`,
  );
  const docsPhp = php(anio, mes, op.get);
  const previa = await servicio.previa(anio, mes);
  const tot = await totalesMes(anio, mes);
  const erp = new Map(previa.empleados.map((e) => [e.fk_user, e]));
  const usuarios = [...new Set([...docsPhp.keys(), ...erp.keys()])]
    .filter((u) => !op.solo || op.solo.includes(u))
    .sort((a, b) => a - b);
  for (const u of usuarios) {
    const t = tot.get(u);
    const aj = op.ajustes?.get(u);
    const xp = docsPhp.get(u);
    if (!erp.has(u)) {
      if (aj?.todo) {
        esperada(`empleado ${u}`, aj.motivo);
      } else if (t && [106, 109].includes(Number(t.contrato))) {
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
      if (aj?.todo) esperada(`empleado ${u}`, aj.motivo);
      else diferencia(`empleado ${u}`, 'solo está en erp-node');
      continue;
    }
    const malos: string[] = [];
    const esperados: string[] = [];
    for (const [campo, f] of TEXTOS) {
      const a = f(xp);
      const b = f(xe);
      if (a === b) continue;
      if (aj?.todo) {
        esperados.push(`${campo} ${a}→${b}`);
      } else if (campo === 'PeriodoNomina' && a === '5' && b === '4') {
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
      if (aj?.todo) {
        esperados.push(`${campo} ${a}→${b}`);
      } else if (campo === 'SueldoTrabajado' && cerca(a, td + (aj?.sueldoPhp ?? 0))) {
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
      } else if (campo === 'DevengadosTotal' && aj?.dev !== undefined && cerca(b - a, aj.dev)) {
        esperados.push(`DevengadosTotal ${a}→${b} (${aj.motivo})`);
      } else if (campo === 'ComprobanteTotal' && aj?.neto !== undefined && cerca(b - a, aj.neto)) {
        esperados.push(`ComprobanteTotal ${a}→${b} (${aj.motivo})`);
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
    else if (aj?.todo && esperados.length > 0)
      esperada(`empleado ${u}`, `${aj.motivo}: ${esperados.join('; ')}`);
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

// ── Pagos por egreso en febrero (T9c2) ─────────────────────────────────────────────────────
// Egresos: 900101 validado en febrero, 900102 sin validar y 900103 validado en enero.
await q(
  `INSERT INTO llx_integros_comprobantes_egresos
     (rowid, ref, tipo, fk_soc, estado, fecha_recibido, date_creation, date_modif, fk_user_creat) VALUES
     (900101, 'CE-NE-1', 1, 1, 10, '2026-02-20 10:00:00', '2026-02-20 10:00:00', '2026-02-20 10:00:00', 1),
     (900102, 'CE-NE-2', 1, 1, 20, '2026-02-21 10:00:00', '2026-02-21 10:00:00', '2026-02-21 10:00:00', 1),
     (900103, 'CE-NE-3', 1, 1, 10, '2026-01-20 10:00:00', '2026-01-20 10:00:00', '2026-01-20 10:00:00', 1)`,
);
const [uVac, uAnt, uPrima, uCes, uLiq, uLiqSinEgreso, uSoloPagos] = usuariosFeb.slice(7, 14);
console.log(
  `\nSembrado con egresos: vacaciones ${uVac}, anticipo de prima ${uAnt}, prima ${uPrima}, cesantías ${uCes}, retiro ${uLiq}, retiro sin egreso validado ${uLiqSinEgreso}, solo pagos ${uSoloPagos}`,
);
// Vacaciones disfrutadas del 2 al 8 de marzo pagadas por anticipado el 20 de febrero
await q(
  `INSERT INTO llx_vacaciones (fk_user_creat, fk_user, fecha, dias_vacaciones, inicia_vacaciones, vuelve_vacaciones, vacaciones_trabajadas)
   VALUES (1, ?, '2026-02-10', 6, '2026-03-02', '2026-03-09', 0)`,
  [uVac],
);
await q(
  `INSERT INTO llx_nomina_vacaciones_pagos (fk_user_creat, fk_vacacion, fk_user, origen, fk_egreso, fecha_pago,
     desde, hasta, dias, valor, salud, pension, fondo_solidaridad, retencion, neto, dias_descanso, valor_descanso, estado)
   VALUES (1, LAST_INSERT_ID(), ?, 'anticipo', 900101, '2026-02-20', '2026-03-02', '2026-03-08', 6, 351980,
     18692, 18692, 0, 0, 431923, 1, 117327, 1)`,
  [uVac],
);
// Anticipo de prima del primer semestre pagado en febrero
await q(
  `INSERT INTO llx_nomina_prima_anticipos (fk_user_creat, fk_user, anio, semestre, fk_egreso, fecha_pago, dias_causados, causado, valor, retencion, neto)
   VALUES (1, ?, 2026, 1, 900101, '2026-02-20', 50, 244431, 244431, 0, 244431)`,
  [uAnt],
);
// Prima del semestre pagada en febrero, con 200.000 anticipados en enero: el egreso paga el saldo
await q(
  `INSERT INTO llx_nomina_prima_anticipos (fk_user_creat, fk_user, anio, semestre, fk_egreso, fecha_pago, dias_causados, causado, valor, retencion, neto)
   VALUES (1, ?, 2026, 1, 900103, '2026-01-20', 20, 200000, 200000, 0, 200000)`,
  [uPrima],
);
await q(
  `INSERT INTO llx_prima (fk_user_creat, fk_user, semestre, fecha, dias_trabajados, valor_prima, fk_egreso)
   VALUES (1, ?, 1, '2026-06-30', 180, 879953, 900101)`,
  [uPrima],
);
// Cesantías e intereses de 2025 pagados en febrero
await q(
  `INSERT INTO llx_cesantias (fk_user_creat, fk_user, fecha, dias_trabajados, valor_cesantias, interes_cesantias, fk_egreso)
   VALUES (1, ?, '2025-12-31', 360, 1759905, 211189, 900101)`,
  [uCes],
);
// Retiro el 28 de febrero pagado el 25 con egreso validado, y otro sin egreso validado
const liquidacion = (u: number, egreso: number, retiro: string, pago: string) =>
  q(
    `INSERT INTO llx_nomina_liquidacion_contrato (fk_user, fecha_retiro, fecha_pago, dias_sueldo, sueldo, auxilio,
       horas_extras, incapacidades, licencias, salud, pension, prima, dias_prima, cesantias, intereses, vacaciones,
       dias_vacaciones, indemnizacion, bono, prestamos, neto, fk_egreso, anulada, fk_user_creat, date_creation)
     VALUES (?, ?, ?, 0, 0, 0, 25000, 0, 0, 0, 0, 293318, 58, 287651, 5562, 400000, 7, 0, 0, 50000, 961531, ?, 0, 1, NOW())`,
    [u, retiro, pago, egreso],
  );
await liquidacion(uLiq, 900101, '2026-02-28', '2026-02-25');
await liquidacion(uLiqSinEgreso, 900102, '2026-02-27', '2026-02-27');
// Empleado sin nómina validada en febrero con un anticipo de prima pagado en el mes
await q(
  `UPDATE llx_nomina_liquidador SET status = 1 WHERE fk_user = ? AND periodo_fin >= '2026-02-01' AND periodo_fin < '2026-03-01'`,
  [uSoloPagos],
);
await q(
  `INSERT INTO llx_nomina_prima_anticipos (fk_user_creat, fk_user, anio, semestre, fk_egreso, fecha_pago, dias_causados, causado, valor, retencion, neto)
   VALUES (1, ?, 2026, 1, 900101, '2026-02-25', 55, 268874, 268874, 0, 268874)`,
  [uSoloPagos],
);

const pagoManual =
  'con egreso del mes: erp-node lo suma al total; el PHP lo reportaba solo con la casilla y fuera del total';
await compararMes(2026, 2, {
  // Las casillas de la pantalla del PHP para reportar la prima del semestre y las cesantías del año anterior
  get: { primas: 'yes', primassemester: '1', cesantias: 'yes', interescesantias: 'yes' },
  solo: [uVac, uAnt, uPrima, uCes, uLiq, uLiqSinEgreso, uSoloPagos],
  ajustes: new Map<number, Ajuste>([
    [uVac, { motivo: 'descanso del anticipo de vacaciones', sueldoPhp: 117327 }],
    [uPrima, { motivo: `prima pagada ${pagoManual}`, dev: 679953, neto: 679953 }],
    [uCes, { motivo: `cesantías e intereses pagados ${pagoManual}`, dev: 1971094, neto: 1971094 }],
    [
      uLiqSinEgreso,
      {
        todo: true,
        motivo:
          'retiro con egreso sin validar: el PHP lo reportaba por la fecha de retiro; erp-node, en el mes en que se paga',
      },
    ],
    [
      uSoloPagos,
      {
        todo: true,
        motivo:
          'sin nómina en el mes y con un anticipo de prima pagado: el PHP no lo reportaba; erp-node arma su documento',
      },
    ],
  ]),
});
const solo = (await servicio.previa(2026, 2)).empleados.find((e) => e.fk_user === uSoloPagos);
const xmlSolo = solo ? (await servicio.xml(2026, 2, uSoloPagos)).contenido : '';
if (
  solo &&
  cerca(Number(contenido(xmlSolo, 'DevengadosTotal')), 268874) &&
  sumaAtributo(xmlSolo, 'Primas', 'Pago') === 268874 &&
  atributo(xmlSolo, 'NumeroSecuenciaXML', 'Consecutivo') === String(900000000 + uSoloPagos)
) {
  igual(`empleado ${uSoloPagos}: documento solo con el anticipo de prima`);
} else diferencia(`empleado ${uSoloPagos} solo pagos`, xmlSolo.slice(0, 300));

// Caso de un mes sin nóminas
const vacio = await servicio.previa(2026, 6);
if (
  vacio.status === 0 &&
  vacio.avisos[0] === 'No hay nóminas validadas ni pagos por egreso en ese mes.'
) {
  igual('mes sin nóminas validadas');
} else diferencia('mes sin nóminas validadas', JSON.stringify(vacio.avisos));

await dbAdmin.end();
await dbServicios.end();
console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
process.exitCode = diferencias > 0 ? 1 : 0;
