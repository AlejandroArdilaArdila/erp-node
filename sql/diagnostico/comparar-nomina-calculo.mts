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
/** Desde `inicio` hasta la primera línea que empieza con `fin` (un objeto de varias líneas). */
const bloque = (inicio: string, fin: string) => {
  const i = fuente.indexOf(inicio);
  if (i < 0) throw new Error(`No está "${inicio}"`);
  const j = fuente.indexOf(`\n${fin}`, i);
  return fuente.slice(i, j + 1 + fin.length);
};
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
      'calculateAllRows',
      '_ajusteDiasVigente',
      'reiniciarNovedadesFilas',
      'cargarRecurrentesPeriodo',
      'recalcularNovedades',
      'dominicalSoloRecargo',
      'calcValorHE',
      'calcValorHEFila',
      '_revalorizarDominicales',
      '_retTotalCatalogo',
      '_retValoresComoLista',
      '_retAplicarModoQuincenal',
      '_retBracket',
      '_retFinalizarGuardado',
      '_retRoute',
      '_retAbrirHonorarios',
      '_retAplicarSemestralDirecto',
      '_retIniciarWizard',
      '_retRenderPaso1',
      '_retRenderPaso2',
      '_retRenderPaso3',
      '_retRenderPaso4',
    ].map(funcion),
    bloque('const _ret = {', '};'),
    // El diálogo: cada paso avanza solo con los valores de los catálogos del caso.
    'var retencionModoQuincenal = "dividida"; var retencionQuincenaCompleta = 2; var uvt = 0; var __catalogos = {}; var __botones = {};',
    'var dialogRetencion = { show() {}, hide() {}, header: "" };',
    'var __el = { textContent: "", innerHTML: "", querySelector(sel) { return (__botones[sel] = __botones[sel] || {}); } };',
    'var document = { getElementById() { return __el; }, querySelectorAll() { return []; } };',
    'function _retFetchCatalogo() { return { then(f) { f({}); } }; }',
    'function _retFilasCatalogo() { return ""; } function _retModoQuincenalTexto() { return ""; }',
    'function _retWireCatalogo(key) { _ret.valores[key] = Object.assign({}, __catalogos[key] || {}); }',
    'function _retWireNav(o) { if (o.siguiente) o.siguiente(); }',
    'function fmt(x) { return String(x); } function autoMostrarConValor() {} function _retWizardShell() { return ""; }',
    linea('const TIPOS_RECARGO ='),
    linea('const TIPOS_DOMINICAL_JORNADA ='),
    'var horasMensuales = 240; var valoresHorasExtras = {};',
    // Lo que recalcularNovedades usa del resto de la pantalla.
    'var gridData = []; var _novedadesToken = 0; var gridLiquidador2 = null; var apikey = "";',
    'function prefetchDayBreakdowns() {} function prefetchRecargosRotativos() {} function showToast() {}',
    'function _toISO(s) { return s; }',
    // $.ajax responde en el acto con los datos del caso según la URL.
    'var __respuestas = {}; var $ = { ajax(o) { const k = Object.keys(__respuestas).find((u) => o.url.includes(u)); o.success(k ? __respuestas[k] : {}); } };',
    'globalThis.__js = { calcNetPay, calcPeriodoDates, calcDiasTrabajados, recalcularNovedades, calcValorHEFila, _revalorizarDominicales, _retRoute };',
  ].join('\n'),
  contexto,
);
const original = contexto.__js as {
  calcNetPay: (p: Record<string, unknown>) => void;
  calcPeriodoDates: () => { start: string; end: string; diasComercial: number };
  calcDiasTrabajados: (r: Record<string, unknown>, a: string, b: string, d: number) => number;
  recalcularNovedades: (inicio: string, fin: string) => void;
  calcValorHEFila: (horas: number, tipo: string, fila: Record<string, unknown>) => number;
  _revalorizarDominicales: (fila: Record<string, unknown>) => void;
  _retRoute: (fila: Record<string, unknown>, datos: Record<string, unknown>) => void;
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

// ── Segunda vuelta: novedades del período (recalcularNovedades) + cálculo ─────────────────────────
const CAMPOS_NOVEDADES = [
  'diasTrabajados',
  'disability',
  'origenIncapacidad',
  'valorLicenciaPeriodo',
  'valorVacacionesPeriodo',
  'pay_vacation',
  'diasDescansoVacaciones',
  'customAllowance',
  'valorPrimaPeriodo',
  'bonosRecurrentes',
  'deduccionesRecurrentes',
] as const;
let igualesN = 0;
let esperadasN = 0;
const diferenciasN: string[] = [];
const CASOS_N = Math.ceil(CASOS / 4);
for (let n = 0; n < CASOS_N; n++) {
  const sm = uno(SALARIOS_MINIMOS);
  const tipoNomina = uno([1, 2, 2, 3] as const);
  const mes = uno([1, 3, 6, 6, 12, 12, 9]);
  const periodo = tipoNomina === 2 ? entre(1, 2) : tipoNomina === 1 ? entre(1, 4) : 1;
  const anio = uno([2025, 2026]);
  const params = {
    tipoNomina,
    salarioMinimo: sm,
    auxilioTransporte: uno([200000, 249095]),
    salariosAuxilioTransporte: 2,
    tasaSalud: 0.04,
    tasaPension: 0.04,
  };
  const salario = uno([sm, entre(sm, 4 * sm), entre(sm, 20 * sm)]);
  const diasInc = aveces(0.3) ? entre(1, 10) : 0;
  const diasIna = aveces(0.2) ? entre(1, 3) : 0;
  const ausencias = aveces(0.5)
    ? {
        dias: String(diasInc + diasIna),
        diasInasistencia: String(diasIna),
        diasIncapacidad: String(diasInc),
        diasInasistenciaRem: '0',
        diasIncapacidad100: String(aveces(0.2) ? entre(0, diasInc) : 0),
        origenIncapacidad: uno([1, 1, 2]),
        user: 1,
      }
    : null;
  const licencias = aveces(0.3)
    ? {
        dias: entre(1, 5),
        dias_remunerados: aveces(0.5) ? entre(0, 3) : undefined,
        tipo: uno([100, 1, 2]),
        user: 1,
      }
    : null;
  const habiles = entre(0, 12);
  const vacaciones = aveces(0.4)
    ? {
        dias: habiles + entre(0, 4),
        dias_habiles: aveces(0.9) ? habiles : undefined,
        valor_vacaciones_trabajadas: aveces(0.3) ? `${entre(0, 900000)}.${entre(0, 99)}` : '0',
        dias_vacaciones_trabajadas: 0,
        dias_habiles_anticipados: aveces(0.2) ? entre(0, habiles) : 0,
        dias_descanso_anticipados: aveces(0.2) ? entre(0, 3) : 0,
        detalle: [],
      }
    : null;
  const prima = aveces(0.5) ? uno([entre(1, 3000000), `${entre(1, 3000000)}`]) : undefined;
  const recurrentes = aveces(0.4)
    ? { bonosRecurrentes: String(entre(0, 400000)), deduccionesRecurrentes: entre(0, 200000) }
    : null;
  const ajuste = aveces(0.1) ? entre(1, 3) : 0;
  const ingreso = aveces(0.2)
    ? `${anio}-${String(mes).padStart(2, '0')}-${String(entre(1, 28)).padStart(2, '0')}`
    : null;

  fijar(`configuracion.salarioMinimo = ${sm};
    valoresAuxilioTransporte = { maxValueAllowedForTransportanceAllowance: ${sm} * 2, transportanceAllowance: ${params.auxilioTransporte} };
    prestacionesSociales = { salud: 0.04, pension: 0.04 };
    payTerm = ${tipoNomina}; ddlMes = { value: ${mes} }; ddlPeriodo = { value: ${periodo} }; yearInicial = ${anio};`);
  const pv = original.calcPeriodoDates();
  const filaJs: Record<string, unknown> = {
    rowid: 1,
    salary: aveces(0.3) ? String(salario) : salario,
    fechaingreso: ingreso,
    tipo_contrato: 'Contrato a término indefinido',
    id_contrato: 1,
    ajusteDias: ajuste ? { dias: ajuste, periodo: `${pv.start}|${pv.end}` } : undefined,
  };
  contexto.__respuestas = {
    'absenses-dates': ausencias ? { 1: ausencias } : {},
    'licences-without-salary': licencias ? { 1: licencias } : {},
    checkVacations: vacaciones ? { 1: vacaciones } : {},
    checkPrimasPeriodo: prima !== undefined ? { 1: prima } : {},
    'recurrentes-periodo': recurrentes ? { 1: recurrentes } : {},
  };
  fijar('gridData = [__fila];'.replace('__fila', JSON.stringify(filaJs)));
  original.recalcularNovedades(pv.start, pv.end);
  const viejo = (contexto.gridData as Record<string, unknown>[])[0];

  const pn = calculo.periodoNomina(tipoNomina, anio, mes, periodo);
  const diasPeriodo = Math.max(0, calculo.diasTrabajados(pn, { fechaIngreso: ingreso }) - ajuste);
  const conNovedades = calculo.aplicarNovedades(
    { salary: filaJs.salary as calculo.ValorJs, diasPeriodo },
    { mes, ausencias, licencias, vacaciones, prima, recurrentes },
  );
  const entrada = {
    ...conNovedades,
    salary: filaJs.salary as calculo.ValorJs,
    tipo_contrato: 'Contrato a término indefinido',
    id_contrato: 1,
  };
  const nuevo = calculo.calcularEmpleado(entrada, params);

  const valorNuevo = (c: string): number => {
    const v = (CAMPOS_SALIDA as readonly string[]).includes(c)
      ? nuevo[c as (typeof CAMPOS_SALIDA)[number]]
      : (entrada as Record<string, unknown>)[c];
    return v === undefined ? NaN : calculo.js(v as calculo.ValorJs).aNumero();
  };
  const valorViejo = (c: string): number => {
    const v = viejo[c === 'totalDeducciones' ? 'totalDeductions' : c];
    return v === undefined ? NaN : Number(v) || 0;
  };
  const campos = [...CAMPOS_NOVEDADES, ...CAMPOS_SALIDA];
  const malos = campos.filter((c) => {
    const a = valorViejo(c);
    const b = valorNuevo(c);
    return !(a === b || (Number.isNaN(a) && Number.isNaN(b)));
  });

  // Esperadas: redondeo exacto de ,5 en el salario, la licencia o las vacaciones.
  const D = (v: unknown) => calculo.js(v as calculo.ValorJs);
  const salD = D(filaJs.salary);
  const exactos = [
    D(entrada.diasTrabajados)
      .sumar(D(entrada.diasDescansoVacaciones))
      .multiplicar(salD)
      .dividir(D(30)),
    D(params.auxilioTransporte)
      .multiplicar(
        entrada.customAllowance === undefined
          ? D(entrada.diasTrabajados)
          : D(entrada.customAllowance),
      )
      .dividir(D(30)),
    ...(licencias
      ? [
          D(licencias.dias_remunerados ?? (licencias.tipo !== 100 ? licencias.dias : 0))
            .multiplicar(salD)
            .dividir(D(30)),
        ]
      : []),
    ...(vacaciones
      ? [
          D(vacaciones.dias_habiles ?? vacaciones.dias)
            .restar(D(entrada.diasVacacionesAnticipadas))
            .multiplicar(salD)
            .dividir(D(30)),
        ]
      : []),
    D(entrada.disability).multiplicar(salD).dividir(D(30)),
    D(2).multiplicar(salD).dividir(D(30)),
    ...[0.04].map((t) =>
      nuevo.totalDevengado
        .restar(nuevo.auxTransporte)
        .restar(D(entrada.valorPrimaPeriodo))
        .restar(calculo.entero(entrada.pay_vacation))
        .multiplicar(D(t)),
    ),
  ];
  const medias = exactos.filter((x) => /\.5$/.test(x.toString())).length;
  const tolerable =
    medias > 0 &&
    malos.every(
      (c) =>
        Math.abs(valorViejo(c) - valorNuevo(c)) <= medias * 2 + (c === 'fondoSolidaridad' ? 10 : 0),
    );
  if (malos.length === 0) igualesN++;
  else if (tolerable) esperadasN++;
  else if (diferenciasN.length < 15) {
    diferenciasN.push(
      `Caso N${n}: ${malos.map((c) => `${c} JS ${String(viejo[c === 'totalDeducciones' ? 'totalDeductions' : c])} / nuevo ${valorNuevo(c)}`).join('; ')}\n  datos: ${JSON.stringify({ filaJs, ausencias, licencias, vacaciones, prima, recurrentes, mes, tipoNomina, periodo, anio })}`,
    );
  }
}
console.log(`Novedades: ${igualesN} iguales, ${esperadasN} esperadas (,5) de ${CASOS_N} casos.`);
diferencias.push(...diferenciasN);

// ── Tercera vuelta: valor de las horas extra y recargos ────────────────────────────────────────────
const TIPOS = [
  'diurna',
  'extraNocturna',
  'nocturna',
  'dominical',
  'dominicalNocturna',
  'dominicalExtra',
  'dominicalExtraNocturna',
] as const;
let igualesH = 0;
let esperadasH = 0;
const CASOS_H = Math.ceil(CASOS / 4);
for (let n = 0; n < CASOS_H; n++) {
  const horasMes = uno([240, 230, 220, 210]);
  const porcentajes = {
    diurna: uno([25, 25]),
    extraNocturna: 75,
    nocturna: uno([35, 35]),
    dominical: uno([75, 80, 90]),
    dominicalNocturna: uno([110, 115, 125]),
    dominicalExtra: uno([100, 105, 115]),
    dominicalExtraNocturna: uno([150, 155, 165]),
  };
  const fila: Record<string, unknown> = {
    salary: uno([1750905, entre(1300000, 9000000), String(entre(1300000, 4000000))]),
    es_rotativo: uno([0, 0, 1, '1']),
    semana_habil: uno([1, 2, 3, 4, 5, '3']),
    dia_descanso: uno([0, 1, 3, null, '', '0']),
  };
  if (aveces(0.3)) {
    fila.dominicalJornada = {
      defecto: uno([true, false]),
      dias: { '2026-03-01': aveces(0.5), '2026-03-08': aveces(0.5) },
    };
  }
  const horas: Record<string, number> = {};
  const detalle: Array<{ tipo: string; fecha: string; horas: number }> = [];
  for (const t of TIPOS) {
    if (!aveces(0.4)) continue;
    const h = uno([1, 2, 3.5, 8, 12, 0.5, entre(1, 40)]);
    horas[t] = h;
    if ((t === 'dominical' || t === 'dominicalNocturna') && aveces(0.6)) {
      const partes = aveces(0.8) ? [h / 2, h / 2] : [h, 1];
      partes.forEach((x, i) =>
        detalle.push({ tipo: t, fecha: ['2026-03-01', '2026-03-08'][i], horas: x }),
      );
    }
  }
  fijar(`horasMensuales = ${horasMes}; valoresHorasExtras = ${JSON.stringify(porcentajes)};`);
  const viejoFila = { ...fila, ...horas, heDetalle: detalle };
  original._revalorizarDominicales(viejoFila);
  const viejos = Object.fromEntries(
    TIPOS.map((t) => [
      t,
      t === 'dominical' || t === 'dominicalNocturna'
        ? Number(viejoFila[`${t}Total`] ?? 0)
        : original.calcValorHEFila(horas[t] ?? 0, t, viejoFila),
    ]),
  );
  const nuevoH = calculo.valorarHorasExtra(
    { ...(fila as calculo.JornadaFila), salary: fila.salary as calculo.ValorJs, horas, detalle },
    { porcentajes, horasMes },
  );
  let esperado = false;
  const malos = TIPOS.filter((t) => {
    const d = Math.abs(viejos[t] - nuevoH.porCategoria[t].aNumero());
    if (d === 0) return false;
    // Esperadas: redondeo por día del JavaScript (≤ 1 peso por día) o ,5 en coma flotante.
    if (d <= Math.max(1, detalle.filter((x) => x.tipo === t).length)) {
      esperado = true;
      return false;
    }
    return true;
  });
  if (malos.length) {
    if (diferencias.length < 40)
      diferencias.push(
        `Horas H${n}: ${malos.map((t) => `${t} JS ${viejos[t]} / nuevo ${nuevoH.porCategoria[t]}`).join('; ')}\n  ${JSON.stringify({ fila, horas, detalle, porcentajes, horasMes })}`,
      );
  } else if (esperado) esperadasH++;
  else igualesH++;
}
console.log(
  `Horas extra: ${igualesH} iguales, ${esperadasH} esperadas (redondeo por día o ,5) de ${CASOS_H} casos.`,
);

// ── Cuarta vuelta: retención en la fuente (abrirRetencion → asistente) ─────────────────────────────
let igualesR = 0;
let esperadasR = 0;
const CASOS_R = Math.ceil(CASOS / 4);
for (let n = 0; n < CASOS_R; n++) {
  const sm = uno(SALARIOS_MINIMOS);
  const tipoNomina = uno([1, 2, 2, 3] as const);
  const periodo = tipoNomina === 2 ? entre(1, 2) : tipoNomina === 1 ? entre(1, 4) : 1;
  const uvtValor = uno([42412, 47065, 49799, 0]);
  const modo = uno(['dividida', 'completa', 'completa']);
  const quincenaCompleta = uno([1, 2]);
  const params = {
    tipoNomina,
    salarioMinimo: sm,
    auxilioTransporte: 249095,
    salariosAuxilioTransporte: 2,
    tasaSalud: 0.04,
    tasaPension: 0.04,
  };
  const salario = uno([entre(sm, 5 * sm), entre(5 * sm, 30 * sm), entre(30 * sm, 120 * sm)]);
  const base: Record<string, unknown> = {
    rowid: 1,
    salary: salario,
    diasTrabajados: uno([15, 30, 7]),
    withholdingmethod: uno([1, 1, 2, '2', null]),
    dependents: aveces(0.3) ? entre(0, 900000) : undefined,
    housingInterest: aveces(0.2) ? entre(0, 3000000) : undefined,
    prepaidHealth: aveces(0.2) ? entre(0, 800000) : undefined,
  };
  const datos: Record<string, unknown> = {};
  const camino = uno(['honorarios', 'p1', 'p1', 'p2', 'p2', 'nada']);
  if (camino === 'honorarios')
    datos.wholeValue = uno([entre(0, 3000000), `${entre(0, 3000000)}.${entre(0, 99)}`]);
  if (camino === 'p1' || camino === 'p2') {
    datos.withholdingmethod = camino === 'p1' ? 1 : 2;
    if (aveces(0.9)) datos.allsalaries = entre(salario, salario * 2);
    datos.monthsQty = uno([1, 6, 12, 13, 0, undefined]);
    datos.diasLicencia = aveces(0.2) ? entre(1, 10) : 0;
    if (aveces(0.5)) datos.dependantsDeductions = entre(0, 900000);
    if (aveces(0.3)) datos.housingDeductions = entre(0, 4000000);
    if (aveces(0.3)) datos.prepaidDeductions = entre(0, 900000);
    if (camino === 'p2') {
      datos.biannual = aveces(0.5);
      datos.withholdingpercent = aveces(0.7) ? uno([0, 1.5, 3.25, 12.4, 0.07]) : undefined;
      datos.allsalariesBiannual = entre(salario * 5, salario * 7);
      datos.allSolidarityFundBiannual = aveces(0.4) ? entre(0, 400000) : 0;
    }
  }
  const catalogos = {
    trabajo: aveces(0.4) ? { 1: entre(0, 2000000), 2: entre(0, 500000) } : {},
    noConstitutivos: aveces(0.4) ? { 3: entre(0, 800000) } : {},
    exentas: aveces(0.4) ? { 4: entre(0, 1500000), 5: entre(0, 300000) } : {},
  };

  fijar(`configuracion.salarioMinimo = ${sm};
    valoresAuxilioTransporte = { maxValueAllowedForTransportanceAllowance: ${sm} * 2, transportanceAllowance: 249095 };
    prestacionesSociales = { salud: 0.04, pension: 0.04 };
    payTerm = ${tipoNomina}; ddlPeriodo = { value: ${periodo} };
    uvt = ${uvtValor}; retencionModoQuincenal = ${JSON.stringify(modo)}; retencionQuincenaCompleta = ${quincenaCompleta};
    __botones = {}; __catalogos = ${JSON.stringify(catalogos)};`);
  // Original: la fila calculada, la ruta de la retención y, si hay botón "Guardar", su clic.
  const viejo = structuredClone(base);
  original.calcNetPay(viejo);
  const antes = structuredClone(viejo);
  original._retRoute(viejo, structuredClone(datos));
  const botones = contexto.__botones as Record<string, { onclick?: () => void }>;
  botones['#ret-btn-guardar-simple']?.onclick?.();

  // Nuevo.
  const entradaBase = base as calculo.EntradaEmpleado;
  const fila1 = calculo.calcularEmpleado(entradaBase, params);
  const r = calculo.calcularRetencion(
    {
      ...base,
      salarioDevengado: fila1.salarioDevengado,
      fondoSolidaridad: fila1.fondoSolidaridad,
    } as calculo.FilaRetencion,
    datos as calculo.DatosRetencion,
    catalogos,
    { tipoNomina, periodo, modoQuincenal: modo, quincenaCompleta, uvt: uvtValor },
  );
  const conRet =
    'retencion' in r
      ? calculo.calcularEmpleado(
          { ...entradaBase, retencion: r.retencion, allsalaries: r.allsalaries },
          params,
        )
      : fila1;

  const pares: Array<[string, unknown, number | undefined]> = [
    ['retencion', viejo.retencion, 'retencion' in r ? r.retencion.aNumero() : undefined],
    ['allsalaries', viejo.allsalaries, 'allsalaries' in r ? r.allsalaries.aNumero() : undefined],
    [
      'withholdingpercent',
      viejo.withholdingpercent,
      'withholdingpercent' in r ? r.withholdingpercent?.aNumero() : undefined,
    ],
    ['fondoSolidaridad', viejo.fondoSolidaridad, conRet.fondoSolidaridad.aNumero()],
    ['pagoNeto', viejo.pagoNeto, conRet.pagoNeto.aNumero()],
  ];
  const json = (viejo.retencionJson ?? {}) as Record<string, unknown>;
  const conf = (viejo.retfntconfiguration ?? {}) as Record<string, unknown>;
  if ('detalle' in r) {
    for (const [k, v] of Object.entries(r.detalle)) {
      const ant =
        k in json
          ? json[k]
          : k in conf
            ? conf[k]
            : k === 'salaryOnWithHoldingApplied'
              ? conf.totalOnWithHoldingApplied
              : undefined;
      if (ant !== undefined) pares.push([k, ant, v.aNumero()]);
    }
  }
  if (!('retencion' in r) && viejo.retencion !== antes.retencion)
    pares.push(['camino', 'aplicó', undefined]);
  let esperado = false;
  const malos = pares.filter(([k, a, b]) => {
    const x = a === undefined ? undefined : Number(a);
    if (x === b || (x === undefined && b === undefined)) return false;
    if (x === undefined || b === undefined) return true;
    const d = Math.abs(x - b);
    // Esperadas: coma flotante (≤ 1 peso; casi nada en el porcentaje).
    if (
      d <= 1 ||
      // El neto y el fondo arrastran los redondeos de ,5 de N3a (salario y auxilio).
      (k === 'pagoNeto' && d <= 2) ||
      // Procedimiento 2: pasos redondeados a miles (nrnd(·, 3)) con un ,5 exacto.
      ([
        'baseexemptIncomeat25',
        'exemptIncomingAt40',
        'deductionsExemptIncoming',
        'Subwithholdingbase',
        'withholdingbaseDivided',
      ].includes(k) &&
        d <= 1000) ||
      (k === 'fondoSolidaridad' && d <= 10) ||
      (k === 'withholdingPercentage' && d < 1e-6) ||
      (k === 'withholdingpercent' && d <= 0.01)
    ) {
      esperado = true;
      return false;
    }
    return true;
  });
  if (malos.length) {
    if (diferencias.length < 60)
      diferencias.push(
        `Retención R${n} (${'camino' in r ? r.camino : ''}): ${malos.map(([k, a, b]) => `${k} JS ${String(a)} / nuevo ${b}`).join('; ')}\n  ${JSON.stringify({ base, datos, catalogos, tipoNomina, periodo, uvtValor, modo, quincenaCompleta })}`,
      );
  } else if (esperado) esperadasR++;
  else igualesR++;
}
console.log(
  `Retención: ${igualesR} iguales, ${esperadasR} esperadas (coma flotante) de ${CASOS_R} casos.`,
);
if (diferencias.length) {
  console.log(`Diferencias (primeras ${diferencias.length}):\n${diferencias.join('\n')}`);
  process.exitCode = 1;
} else console.log('Cero diferencias.');
