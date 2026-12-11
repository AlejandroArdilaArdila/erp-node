import { Decimal } from '@erp/shared';
import {
  cuentasEntidades,
  entidadesMes,
  etiquetaMes,
  porPagar,
  resumenMes,
} from './pagos-entidades.js';
import {
  auditoriaConceptos,
  conceptosDetalle,
  configDe,
  esperadoMes,
  type FilaNominaMes,
  fmtPct,
  fmtPesos,
  hayMovimiento,
  type LiquidacionContratoFila,
  primaPagadaConEgreso,
  refProvision,
  semestrePrimaDeNomina,
  totalesVacios,
} from './provisiones.js';

const d = (v: string | number) => Decimal.desdeTexto(String(v));

const cfg = configDe(
  new Map([
    ['CESANTIAS', '0.0833'],
    ['INTERES', '0.12'],
    ['PRIMA', '0.0833'],
    ['VACACIONES', '0.0417'],
    ['SALUD_EMPRESA', '8.5'],
    ['SENA', '2'],
    ['ICBF', '3'],
    ['exempt_from_payment', '1'],
    ['SALARIO_MINIMO', '1300000'],
  ]),
);

function fila(sobre: Partial<FilaNominaMes> = {}): FilaNominaMes {
  return {
    idUsuario: 3,
    nombre: 'Ana Pérez',
    idLiquidacion: 10,
    totalDevengado: d(1000000),
    auxilioTransporte: d(100000),
    primaPagada: d(0),
    vacacionesPagadas: d(0),
    vacacionesCompensadas: d(0),
    interesesPagados: d(0),
    incapacidades: d(0),
    arl: d(4698),
    pensionado: false,
    salarioMensual: d(1000000),
    saludEmpleado: d(36000),
    pensionEmpleado: d(36000),
    fondoSolidaridad: d(0),
    riesgoDescripcion: 'Clase I',
    riesgoValor: d('0.522'),
    ...sobre,
  };
}

const LIQS = [
  { id: 10, ref: 'LIQ-2026-12-I', status: 2 },
  { id: 11, ref: 'LIQ-2026-12-II', status: 1 },
];

describe('Provisiones: textos y configuración', () => {
  it('formatos de pesos y porcentajes como NominaContable', () => {
    expect(fmtPesos(d('1234567.5'))).toBe('$1.234.568');
    expect(fmtPesos(d(0))).toBe('$0');
    expect(fmtPesos(d(-1500))).toBe('$-1.500');
    expect(fmtPct(d('0.0833'))).toBe('8,33%');
    expect(fmtPct(d('0.12'))).toBe('12%');
    expect(fmtPct(d('0.522'), true)).toBe('0,522%');
    expect(refProvision(2026, 3)).toBe('APR-2026-03');
  });

  it('configuración: tasas de aportes normalizadas y exoneración como el PHP', () => {
    expect(cfg.aportes.tasas.salud.toString()).toBe('0.085');
    expect(cfg.tolerancia.toString()).toBe('100');
    // exempt_from_payment sin configurar cuenta como exonerada (getDolGlobalString !== '0')
    expect(configDe(new Map()).aportes.empresaExonerada).toBe(true);
    expect(configDe(new Map([['exempt_from_payment', '0']])).aportes.empresaExonerada).toBe(false);
    expect(configDe(new Map([['NOMINA_PROVISIONES_TOLERANCIA', '50']])).tolerancia.toString()).toBe(
      '50',
    );
  });
});

describe('Provisiones: lo esperado del mes (calcularEsperado)', () => {
  it('una fila: prestaciones, aportes y explicación con los mismos números', () => {
    const e = esperadoMes({
      filas: [fila()],
      liquidaciones: LIQS,
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
      explicar: true,
    });
    const v = e.empleados[0]?.valores;
    expect(v?.cesantias.toString()).toBe('83300');
    expect(v?.interes_cesantias.toString()).toBe('9996');
    expect(v?.prima_servicios.toString()).toBe('83300');
    expect(v?.provision_vacaciones.toString()).toBe('37530');
    expect(v?.pension.toString()).toBe('108000');
    expect(v?.caja_compensacion.toString()).toBe('36000');
    expect(v?.salud.toString()).toBe('0'); // exonerada: gana menos de 10 SMMLV
    expect(v?.total.toString()).toBe('214126');
    expect(e.guardar.total_neto.toString()).toBe('1000000');
    const x = e.empleados[0]?.explicacion;
    expect(x?.cesantias?.formula).toBe(
      'Cesantías = Base prestaciones $1.000.000 × 8,33% = $83.300',
    );
    expect(x?.salud?.motivo_codigo).toBe('EXONERADO_114_1');
    expect(x?.salud?.sin_exoneracion?.toString()).toBe('76500');
    expect(x?.riesgos_laborales?.formula).toBe('ARL = Clase I 0,522% × $900.000 = $4.698');
    expect(x?.riesgos_laborales?.motivo_codigo).toBeNull();
    expect(hayMovimiento(e)).toBe(true);
  });

  it('prima del semestre pagada con egreso: $0 con su explicación (primaSemestrePagadaConEgreso)', () => {
    const e = esperadoMes({
      filas: [fila({ primaPagadaConEgreso: true }), fila({})],
      liquidaciones: LIQS,
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
      explicar: true,
    });
    const [a, b] = e.empleados;
    expect(a?.valores.prima_servicios.toString()).toBe('0');
    expect(a?.explicacion?.prima_servicios?.motivo_codigo).toBe('PRIMA_PAGADA');
    expect(a?.explicacion?.prima_servicios?.motivo_texto).toBe(
      'La prima del semestre ya se pagó completa con egreso: no se provisiona.',
    );
    // La base de prestaciones no cambia (la prima no se pagó en esta nómina)
    expect(a?.base_prestaciones.toString()).toBe(b?.base_prestaciones.toString());
    expect(b?.valores.prima_servicios.mayorQue(d(0))).toBe(true);
  });

  it('primaPagadaConEgreso: solo nóminas que terminan el día del pago o después', () => {
    expect(semestrePrimaDeNomina('2026-06-30')).toEqual({ anio: 2026, semestre: 1 });
    expect(semestrePrimaDeNomina('2026-07-01 00:00:00')).toEqual({ anio: 2026, semestre: 2 });
    expect(semestrePrimaDeNomina('')).toBeNull();
    expect(primaPagadaConEgreso('2026-12-01', '2026-12-15', '2026-12-10')).toBe(true);
    expect(primaPagadaConEgreso('2026-12-01', '2026-12-15', '2026-12-15')).toBe(true);
    expect(primaPagadaConEgreso('2026-11-16', '2026-11-30', '2026-12-10')).toBe(false);
    expect(primaPagadaConEgreso('2026-12-01', '', '2026-12-01')).toBe(true);
    expect(primaPagadaConEgreso('2026-12-01', '2026-12-15', null)).toBe(false);
  });

  it('prima e intereses pagados no se provisionan; menos de $1 de intereses no cuenta', () => {
    const e = esperadoMes({
      filas: [
        fila({ primaPagada: d(500000), totalDevengado: d(1500000) }),
        fila({ interesesPagados: d(120000) }),
        fila({ interesesPagados: d('0.5') }),
      ],
      liquidaciones: LIQS,
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
      explicar: true,
    });
    const [a, b, c] = e.empleados;
    expect(a?.valores.prima_servicios.toString()).toBe('0');
    expect(a?.explicacion?.prima_servicios?.motivo_codigo).toBe('PRIMA_PAGADA');
    expect(a?.base_prestaciones.toString()).toBe('1000000');
    expect(b?.valores.interes_cesantias.toString()).toBe('0');
    expect(b?.explicacion?.interes_cesantias?.motivo_codigo).toBe('INTERESES_PAGADOS');
    // (int) 0.5 = 0 en PHP: sí se provisiona
    expect(c?.valores.interes_cesantias.toString()).toBe('9996');
  });

  it('vacaciones: disfrutadas bajan la base; compensadas salen del IBC y van a la caja', () => {
    const e = esperadoMes({
      filas: [
        fila({
          totalDevengado: d(1300000),
          vacacionesPagadas: d(300000),
          vacacionesCompensadas: d(100000),
        }),
      ],
      liquidaciones: LIQS,
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
      explicar: true,
    });
    const emp = e.empleados[0];
    expect(emp?.base_aportes.toString()).toBe('1100000'); // 1.3M − 100k aux − 100k compensadas
    // base vacaciones = 1.1M − 200k disfrutadas
    expect(emp?.valores.provision_vacaciones.toString()).toBe('37530');
    expect(emp?.valores.caja_compensacion.toString()).toBe('48000'); // (1.1M + 100k) × 4 %
    expect(emp?.explicacion?.provision_vacaciones?.motivo_codigo).toBe('VACACIONES_DISFRUTADAS');
    expect(emp?.explicacion?.pension?.motivo_codigo).toBe('VACACIONES_COMPENSADAS');
  });

  it('liquidaciones de contrato suman sus aportes; avisos de retirados con nómina', () => {
    const lc: LiquidacionContratoFila = {
      idUsuario: 9,
      nombre: 'Luis',
      fechaRetiro: '2026-12-10',
      idNotaContable: 4,
      ibc: d(500000),
      incapacidades: d(100000),
      vacaciones: d(50000),
      pensionEmpleador: d(60000),
      arl: d(2610),
      cajaNota: d(18000),
      pagado: { prima: d(1), cesantias: d(1), intereses: d(1), vacaciones: d(50000) },
      provisionado: { prima: d(0), cesantias: d(0), intereses: d(0), vacaciones: d(0) },
    };
    const e = esperadoMes({
      filas: [],
      liquidaciones: [],
      liquidacionesContrato: [lc],
      retiradosAntes: [{ nombre: 'Luis', fechaRetiro: '2026-11-30' }],
      config: cfg,
    });
    expect(e.totales.pension.toString()).toBe('60000');
    expect(e.totales.caja_compensacion.toString()).toBe('18000'); // (500k − 100k + 50k) × 4 %
    expect(e.guardar.riesgos_laborales.toString()).toBe('2610');
    expect(hayMovimiento(e)).toBe(true);
    expect(e.avisos[0]).toBe(
      'Luis fue liquidado el 2026-11-30 y tiene nómina en este mes: se le está provisionando después del retiro.',
    );
  });

  it('mes sin nóminas ni liquidaciones: sin movimiento', () => {
    const e = esperadoMes({
      filas: [],
      liquidaciones: [],
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
    });
    expect(hayMovimiento(e)).toBe(false);
  });
});

describe('Provisiones: auditoría y detalle', () => {
  it('auditoría: alerta si lo guardado o lo contabilizado difiere más que la tolerancia', () => {
    const tot = totalesVacios();
    tot.cesantias = d(1000);
    const cont = { ...totalesVacios(), salud: null, sena: null, icbf: null, total_neto: null };
    cont.cesantias = d(1000);
    const ok = auditoriaConceptos({ id: 1, cesantias: d(1050) }, tot, cont, d(100));
    expect(ok.alertaGuardado).toBe(false);
    expect(ok.alertaContable).toBe(false);
    expect(ok.conceptos.find((c) => c.concepto === 'salud')?.dif_contable).toBeNull();
    const mal = auditoriaConceptos({ id: 1, cesantias: d(1200) }, tot, cont, d(100));
    expect(mal.alertaGuardado).toBe(true);
    // sin fila guardada todo cuenta como 0
    expect(auditoriaConceptos(null, tot, cont, d(100)).alertaGuardado).toBe(true);
  });

  it('detalle: fórmula por liquidación en el mes completo, motivo y bloques', () => {
    const e = esperadoMes({
      filas: [fila(), fila({ idUsuario: 4, idLiquidacion: 11 })],
      liquidaciones: LIQS,
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
      explicar: true,
    });
    const c = conceptosDetalle(e, e.empleados, null, cfg);
    expect(c.cesantias?.formula).toBe('LIQ-2026-12-I $83.300 + LIQ-2026-12-II $83.300 = $166.600');
    expect(c.salud?.motivo_codigo).toBe('EXONERADO_114_1');
    expect(c.salud?.motivo_texto).toBe(
      'Exonerada (Art. 114-1 E.T.): los 2 empleado(s) ganan menos de 10 SMMLV ($13.000.000). Sin exoneración sería $153.000 (8,5% del IBC del período $1.800.000).',
    );
    expect(c.riesgos_laborales?.nota).toBe('Clase I 0,522%: $9.396 (2 empl.)');
    expect(c.caja_compensacion?.nota).toBe('4 %: no tiene exoneración.');
    expect(c.total_seguridad_social?.formula).toBe(
      'Salud $0 + Pensión $216.000 + ARL $9.396 = $225.396',
    );
    // Una liquidación: por empleados
    const una = e.empleados.filter((x) => x.fk_liquidacion === 10);
    expect(conceptosDetalle(e, una, 10, cfg).cesantias?.formula).toBe(
      'Suma de 1 fila(s) de empleados = $83.300',
    );
    expect(conceptosDetalle(e, [], null, cfg).cesantias?.motivo_codigo).toBe('SIN_NOMINAS');
  });
});

describe('Pago a entidades (lectura)', () => {
  const cuentas = cuentasEntidades(
    [
      { code: 'EPS', cuenta: '237005' },
      { code: 'AFP', cuenta: '238030' },
      { code: 'ARL', cuenta: '238030' },
      { code: 'CESANTIAS', cuenta: '251010' },
    ],
    ['238095'],
    ['251010'],
  );

  it('cuentas: compartidas entre tipos quedan sin tipo; cesantías fuera', () => {
    expect(cuentas.get('237005')).toBe('EPS');
    expect(cuentas.get('238030')).toBeNull();
    expect(cuentas.get('238095')).toBe('LIBRANZA');
    expect(cuentas.has('251010')).toBe(false);
  });

  it('causado, pagado y pendiente por entidad, ordenadas por tipo', () => {
    const ents = entidadesMes({
      cuentas,
      tiposPorTercero: new Map([[7, 'AFP']]),
      causado: [
        { fkSoc: 7, cuenta: '238030', centroCostos: null, valor: d('300000.004') },
        { fkSoc: 5, cuenta: '237005', centroCostos: 2, valor: d(200000) },
        { fkSoc: 5, cuenta: '237005', centroCostos: 3, valor: d('0.001') },
      ],
      pagado: [
        { fkSoc: 5, cuenta: '237005', centroCostos: 2, valor: d(200000) },
        { fkSoc: 8, cuenta: '238095', centroCostos: null, valor: d(5000) },
      ],
      terceros: new Map([[5, { nombre: 'EPS Sura', nit: '800' }]]),
    });
    expect(ents.map((e) => [e.fk_soc, e.tipo])).toEqual([
      [5, 'EPS'],
      [7, 'AFP'],
      [8, 'LIBRANZA'],
    ]);
    expect(ents[0]?.lineas).toHaveLength(1); // la línea de $0,001 se descarta
    expect(ents[0]?.pendiente.toString()).toBe('0');
    expect(ents[1]?.nombre).toBe('Tercero 7');
    expect(ents[1]?.causado.toString()).toBe('300000');
    // pago de una línea que ya no está causada: saldo a favor
    expect(ents[2]?.pendiente.toString()).toBe('-5000');
    const r = resumenMes(ents);
    expect(r.pendiente.toString()).toBe('300000');
    expect(r.pendientes).toBe(1);
    expect(r.entidades).toBe(3);
  });

  it('consolidado: primero las que deben, con el detalle de cada mes', () => {
    const mes = (anio: number, m: number, pend: number) => ({
      anio,
      mes: m,
      entidades: entidadesMes({
        cuentas,
        tiposPorTercero: new Map(),
        causado: [{ fkSoc: 5, cuenta: '237005', centroCostos: null, valor: d(1000) }],
        pagado: [{ fkSoc: 5, cuenta: '237005', centroCostos: null, valor: d(1000 - pend) }],
        terceros: new Map(),
      }),
    });
    const r = porPagar([mes(2026, 12, 400), mes(2026, 11, 0)]);
    expect(r[0]?.pendiente.toString()).toBe('400');
    expect(r[0]?.meses_pendientes).toBe(1);
    expect(r[0]?.meses.map((m) => m.mes_label)).toEqual(['Diciembre 2026', 'Noviembre 2026']);
    expect(etiquetaMes(2026, 1)).toBe('Enero 2026');
  });
});
