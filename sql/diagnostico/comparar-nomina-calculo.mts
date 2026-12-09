/**
 * Comparador del cálculo de la liquidación: ejecuta las funciones ORIGINALES del liquidador de
 * Dolibarr (custom/nomina/js/nomina2.js: calcNetPay, calcPeriodoDates, calcDiasTrabajados, con
 * moment.js) en una máquina virtual de Node y las compara, campo por campo, con
 * libs/domain/src/nomina/calculo (erp-node). Sin base de datos: casos generados con semilla fija
 * que recorren todas las ramas (tipos de contrato, incapacidades, pensionados, fondo de
 * solidaridad, quincenal / mensual / semanal, ingresos y retiros a mitad de período, valores en
 * texto o vacíos).
 *
 * Uso (desde /var/www/erp-node):
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-calculo.mts [casos=20000]
 *   DOLIBARR_NOMINA=/ruta/custom/nomina  (por omisión la de erp-mercaboy)
 */
const { readFileSync } = await import('node:fs');
const vm = await import('node:vm');
const calculo = await import('../../libs/domain/src/nomina/calculo/index.js');

const RAIZ = process.env.DOLIBARR_NOMINA ?? '/var/www/erp-mercaboy/erp/htdocs/custom/nomina';
const CASOS = Number(process.argv[2] ?? 20000);
const fuente = readFileSync(`${RAIZ}/js/nomina2.js`, 'utf8');

/** El texto de una función de nomina2.js (desde su firma hasta la llave que la cierra). */
function funcion(nombre: string): string {
  const i = fuente.search(new RegExp(`\\nfunction ${nombre}\\(`));
  if (i < 0) throw new Error(`No está ${nombre} en nomina2.js`);
  let profundidad = 0;
  for (let j = fuente.indexOf('{', i); j < fuente.length; j++) {
    if (fuente[j] === '{') profundidad++;
    else if (fuente[j] === '}' && --profundidad === 0) return fuente.slice(i, j + 1);
  }
  throw new Error(`Función ${nombre} sin cerrar`);
}
const linea = (inicio: string) => {
  const i = fuente.indexOf(inicio);
  if (i < 0) throw new Error(`No está "${inicio}"`);
  return fuente.slice(i, fuente.indexOf('\n', i));
};

const contexto: Record<string, unknown> = { console, Math, Number, String, isNaN, parseInt };
vm.createContext(contexto);
vm.runInContext(readFileSync(`${RAIZ}/js/moment.min.js`, 'utf8'), contexto);
vm.runInContext(
  [
    'var configuracion = { salarioMinimo: 0 };',
    'var valoresAuxilioTransporte = {};',
    'var prestacionesSociales = {};',
    'var payTerm = 2; var ddlMes = { value: 1 }; var ddlPeriodo = { value: 1 }; var yearInicial = 2026;',
    linea('const nrnd ='),
    linea('const nNum ='),
    ...[
      'calcEarnedSalary',
      'calcAllowance',
      'calcSumExtras',
      'calcExtraBonus',
      'calcTotalEarned',
      'calcHealth',
      'calcPension',
      'calcSolidarityFund',
      'calcTotalDeductions',
      'calcNetPay',
      'calcPeriodoDates',
      'calcDiasTrabajados',
      'diasComerciales',
    ].map(funcion),
    'globalThis.__js = { calcNetPay, calcPeriodoDates, calcDiasTrabajados };',
  ].join('\n'),
  contexto,
);
const original = contexto.__js as {
  calcNetPay: (p: Record<string, unknown>) => void;
  calcPeriodoDates: () => { start: string; end: string; diasComercial: number };
  calcDiasTrabajados: (r: Record<string, unknown>, a: string, b: string, d: number) => number;
};
const fijar = (codigo: string) => vm.runInContext(codigo, contexto);

// Generador con semilla fija (mulberry32): los mismos casos en cada corrida.
let semilla = 20261209;
const azar = () => {
  semilla = (semilla + 0x6d2b79f5) | 0;
  let t = semilla;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const entre = (a: number, b: number) => a + Math.floor(azar() * (b - a + 1));
const uno = <T,>(xs: readonly T[]): T => xs[Math.floor(azar() * xs.length)];
const aveces = (p: number) => azar() < p;
/** Un monto: a veces vacío, en texto, con decimales o redondo. */
/** Monto que el JavaScript suma con `+` sin convertir: siempre número (en texto concatenaría). */
const montoNumero = (max: number, pVacio = 0.6): unknown => {
  const v = monto(max, pVacio);
  return typeof v === 'string' ? (v === '' ? 0 : Number(v)) : v;
};
const monto = (max: number, pVacio = 0.6): unknown => {
  if (aveces(pVacio)) return uno([undefined, null, 0, '', undefined]);
  const n = aveces(0.2) ? entre(1, max) + uno([0.5, 0.25, 0.75, 0.4]) : entre(1, max);
  return aveces(0.25) ? String(n) : n;
};

const SALARIOS_MINIMOS = [1300000, 1423500, 1750905];
const CONTRATOS = [
  ['Contrato a término indefinido', 1],
  ['Contrato a término fijo', 2],
  ['Tiempo parcial', 3],
  ['Aprendiz SENA lectiva', 106],
  ['Aprendiz SENA productiva', 109],
  ['Pensión no aplica', 107],
  [null, null],
] as const;
const CAMPOS_SALIDA = [
  'salarioDevengado',
  'sueldoIncapacidadEmpresa',
  'sueldoIncapacidadEPS',
  'sueldoIncapacidadARL',
  'sueldoIncapacidad100',
  'auxTransporte',
  'totalExtras',
  'extraBonus',
  'totalDevengado',
  'salud',
  'pension',
  'fondoSolidaridad',
  'deduccionesRecurrentes',
  'totalDeducciones',
  'pagoNeto',
] as const;

let iguales = 0;
let esperadas = 0;
const diferencias: string[] = [];
const numeroJs = (v: unknown) => (typeof v === 'number' ? v : Number(v));

for (let n = 0; n < CASOS; n++) {
  const sm = uno(SALARIOS_MINIMOS);
  const tipoNomina = uno([1, 2, 2, 2, 3] as const);
  const params = {
    tipoNomina,
    salarioMinimo: sm,
    auxilioTransporte: uno([162000, 200000, 249095]),
    salariosAuxilioTransporte: uno([2, 2, 3]),
    tasaSalud: uno([0.04, 0.04, 0.085]),
    tasaPension: uno([0.04, 0.04, 0.16]),
  };
  const [nombreContrato, idContrato] = uno(CONTRATOS);
  const salario = uno([sm, sm, entre(sm, 3 * sm), entre(3 * sm, 25 * sm), sm + 0.5]);
  const fila: Record<string, unknown> = {
    salary: aveces(0.1) ? String(salario) : salario,
    diasTrabajados: uno([15, 15, 30, 7, 9, 0, entre(1, 30), 14.5]),
    diasDescansoVacaciones: montoNumero(4, 0.85),
    tipo_contrato: nombreContrato,
    id_contrato: aveces(0.2) && idContrato !== null ? String(idContrato) : idContrato,
    disability: aveces(0.15) ? entre(1, 15) : monto(3, 0.95),
    origenIncapacidad: uno([1, 1, 2, '1', 0]),
    diasIncapacidad100: monto(5, 0.8),
    customAllowance: aveces(0.15) ? entre(0, 15) : undefined,
    notlivefar: uno([0, 0, 0, 1, '1', null]),
    pensionado: uno([0, 0, 0, 0, 1, '1']),
    pensionado_descuenta_salud: uno([0, 1, null]),
    diurnaTotal: monto(400000),
    nocturnaTotal: monto(200000),
    dominicalTotal: monto(300000),
    dominicalNocturnaTotal: monto(200000),
    extraNocturnaTotal: monto(200000),
    dominicalExtraTotal: monto(200000),
    dominicalExtraNocturnaTotal: monto(200000),
    bonosRecurrentes: aveces(0.3) ? entre(1, 500000) : uno([0, undefined]),
    dotacion: monto(200000, 0.9),
    apoyo_sostenimiento: monto(1000000, 0.9),
    teletrabajo: monto(100000, 0.9),
    bonificacion: monto(500000, 0.8),
    indemnizacion: monto(3000000, 0.95),
    reintegro: monto(100000, 0.9),
    anticipos: monto(300000, 0.9),
    helpPay: monto(200000, 0.9),
    helpPayNs: monto(200000, 0.9),
    primaNs: monto(500000, 0.9),
    viaticos: monto(400000, 0.9),
    viaticosNs: monto(400000, 0.9),
    valorVacacionesPeriodo: monto(2000000, 0.85),
    valorLicenciaPeriodo: monto(1000000, 0.9),
    valorPrimaPeriodo: monto(2000000, 0.85),
    pay_vacation: monto(2000000, 0.85),
    descuentoVacaciones: montoNumero(500000, 0.9),
    bonoOcasional: aveces(0.2) ? entre(1, 300000) : undefined,
    interesesCesantias: aveces(0.1) ? entre(1, 300000) : undefined,
    allsalaries: aveces(0.3) ? entre(sm, 30 * sm) : undefined,
    allSolidarityFundBiannual: aveces(0.05) ? entre(0, 50000) : undefined,
    deduccionesRecurrentes: monto(400000, 0.7),
    deduccionRecurrente: monto(400000, 0.8),
    retencion: monto(800000, 0.8),
    retencionIca: monto(50000, 0.9),
    deduccionOcasional: monto(200000, 0.85),
    libranza: aveces(0.2)
      ? aveces(0.5)
        ? { suma: monto(300000, 0.2) }
        : entre(1, 300000)
      : undefined,
    sancionPrivada: monto(100000, 0.95),
    sancionPublica: monto(100000, 0.95),
    anticiposNegativos: monto(300000, 0.9),
  };
  // Original: las variables globales del liquidador y calcNetPay sobre una copia de la fila.
  fijar(`configuracion.salarioMinimo = ${sm};
    valoresAuxilioTransporte = { maxValueAllowedForTransportanceAllowance: ${sm} * ${params.salariosAuxilioTransporte}, transportanceAllowance: ${params.auxilioTransporte} };
    prestacionesSociales = { salud: ${params.tasaSalud}, pension: ${params.tasaPension} };
    payTerm = ${tipoNomina};`);
  const viejo = structuredClone(fila);
  original.calcNetPay(viejo);
  const nuevo = calculo.calcularEmpleado(fila as calculo.EntradaEmpleado, params);
  const malos = CAMPOS_SALIDA.filter((c) => {
    const a = numeroJs(viejo[c === 'totalDeducciones' ? 'totalDeductions' : c]);
    const b = nuevo[c].aNumero();
    return !(a === b || (Number.isNaN(a) && b === 0));
  });

  // Período y días trabajados del mismo caso.
  const anio = uno([2025, 2026, 2028]);
  const mes = entre(1, 12);
  const periodo = tipoNomina === 2 ? entre(1, 2) : tipoNomina === 1 ? entre(1, 4) : 1;
  fijar(
    `payTerm = ${tipoNomina}; ddlMes = { value: ${mes} }; ddlPeriodo = { value: ${periodo} }; yearInicial = ${anio};`,
  );
  const pv = original.calcPeriodoDates();
  const pn = calculo.periodoNomina(tipoNomina, anio, mes, periodo);
  const iso = (dmy: string) => dmy.split('/').reverse().join('-');
  if (
    iso(pv.start) !== pn.inicio ||
    iso(pv.end) !== pn.fin ||
    pv.diasComercial !== pn.diasComercial
  ) {
    malos.push('periodo' as never);
  }
  const fechaAl = () =>
    `${anio}-${String(mes).padStart(2, '0')}-${String(entre(1, 28)).padStart(2, '0')}`;
  const empleado = {
    fechaingreso: aveces(0.3) ? fechaAl() : aveces(0.2) ? `${anio - 1}-03-10` : null,
    dateemploymentend: aveces(0.2) ? fechaAl() : null,
  };
  const dv = original.calcDiasTrabajados(empleado, pv.start, pv.end, pv.diasComercial);
  const dn = calculo.diasTrabajados(pn, {
    fechaIngreso: empleado.fechaingreso,
    fechaRetiro: empleado.dateemploymentend,
  });
  if (dv !== dn) malos.push('diasTrabajados' as never);

  // Redondeo exacto de ,5 (esperada): el JavaScript multiplica en coma flotante y un valor exacto
  // terminado en ,5 queda a veces en ,4999…; con Decimal se redondea hacia arriba (1 peso más).
  const D = (v: unknown) => calculo.js(v as calculo.ValorJs);
  const fraccionMedia = (x: InstanceType<typeof Object> & { toString(): string }) =>
    /\.5$/.test(x.toString());
  const salarioD = D(fila.salary);
  const diasD = D(fila.diasTrabajados).sumar(D(fila.diasDescansoVacaciones));
  const diasAuxD =
    fila.customAllowance === null || fila.customAllowance === undefined
      ? D(fila.diasTrabajados)
      : D(fila.customAllowance);
  const exactos = [
    diasD.multiplicar(salarioD).dividir(D(30)),
    D(params.auxilioTransporte).multiplicar(diasAuxD).dividir(D(30)),
    D(fila.disability).multiplicar(salarioD).dividir(D(30)),
    D(2).multiplicar(salarioD).dividir(D(30)),
    salarioD.multiplicar(D('30.31')).dividir(D(180)),
    // Salud y pensión sobre la base del servidor, y el fondo de solidaridad (redondea a decenas).
    ...[params.tasaSalud, params.tasaPension].map((t) =>
      nuevo.totalDevengado
        .restar(nuevo.auxTransporte)
        .restar(D(fila.valorPrimaPeriodo))
        .restar(calculo.entero(fila.pay_vacation as calculo.ValorJs))
        .sumar(D(fila.descuentoVacaciones))
        .multiplicar(D(t)),
    ),
  ];
  const exactosFsp = [
    ...['0.01', '0.012', '0.014', '0.016', '0.018', '0.02'].map((t) =>
      (params.tipoNomina === 2
        ? fila.allsalaries
          ? D(fila.allsalaries)
          : salarioD
        : nuevo.totalDevengado
      )
        .multiplicar(D(t))
        .dividir(D(params.tipoNomina === 2 ? 20 : 10)),
    ),
  ];
  const medias = exactos.filter(fraccionMedia).length;
  const mediasFsp = exactosFsp.filter(fraccionMedia).length;
  const media = medias + mediasFsp > 0;
  const pequenas = malos.every((c) => {
    if (typeof c !== 'string' || c === 'periodo' || c === 'diasTrabajados') return false;
    const a = numeroJs(viejo[c === 'totalDeducciones' ? 'totalDeductions' : c]);
    return (
      Math.abs(a - nuevo[c as (typeof CAMPOS_SALIDA)[number]].aNumero()) <=
      (c === 'fondoSolidaridad' ? 10 * mediasFsp : medias + 10 * mediasFsp)
    );
  });
  if (malos.length > 0 && media && pequenas) {
    esperadas++;
    continue;
  }
  if (malos.length === 0) iguales++;
  else if (diferencias.length < 25) {
    diferencias.push(
      `Caso ${n}: ${malos
        .map((c) =>
          c === ('periodo' as never)
            ? `periodo JS ${JSON.stringify(pv)} / nuevo ${JSON.stringify(pn)}`
            : c === ('diasTrabajados' as never)
              ? `días JS ${dv} / nuevo ${dn} (${JSON.stringify(empleado)} ${JSON.stringify(pn)})`
              : `${c} JS ${viejo[c === 'totalDeducciones' ? 'totalDeductions' : c]} / nuevo ${nuevo[c]}`,
        )
        .join('; ')}\n  fila: ${JSON.stringify(fila)} params: ${JSON.stringify(params)}`,
    );
  }
}

console.log(
  `${iguales} iguales, ${esperadas} esperadas (redondeo exacto de ,5: 1 peso) de ${CASOS} casos.`,
);
if (diferencias.length) {
  console.log(`Diferencias (primeras ${diferencias.length}):\n${diferencias.join('\n')}`);
  process.exitCode = 1;
} else console.log('Cero diferencias.');
