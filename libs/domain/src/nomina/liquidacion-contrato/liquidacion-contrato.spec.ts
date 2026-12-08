import { Decimal } from '@erp/shared';
import { CATEGORIAS, type Categoria } from '../recargos/tipos.js';
import {
  ajustesEfectivos,
  type DatosLiquidacion,
  diferenciaCalendario,
  inicioCesantias,
  leerAjustes,
  leerEntrada,
  liquidar,
  periodoSinPagar,
} from './liquidacion-contrato.js';
import { cruce, novedadesRetiro, valorIncapacidadComun } from './novedades-retiro.js';

const D = (v: string | number) => Decimal.desdeTexto(String(v));
const sinHoras = () =>
  Object.fromEntries(CATEGORIAS.map((c) => [c, Decimal.CERO])) as Record<Categoria, Decimal>;

function datos(sobre: Partial<DatosLiquidacion> = {}): DatosLiquidacion {
  return {
    hoy: '2026-03-20',
    empleado: {
      id: 3,
      nombre: 'Ana Pérez',
      salario: D(2_000_000),
      cargo: 'Cajera',
      cedula: '123',
      fechaIngreso: '2025-07-01',
      tipoContrato: 104,
      viveCerca: false,
      pensionado: false,
      esRotativo: false,
    },
    tipoNomina: 3,
    horasMes: 240,
    smmlv: D(1_500_000),
    auxilioTransporte: D(200_000),
    porcentajes: {},
    fin: '2026-03-15',
    inicioSocialesExplicito: false,
    inicioCalculo: '2025-07-01',
    primeraFechaPago: '2025-07-01',
    ultimaFechaPago: '2026-02-28',
    ajustes: leerAjustes(null),
    promedioVariable: null,
    variable: {
      totalHoras: Decimal.CERO,
      totalComision: Decimal.CERO,
      totalDias: Decimal.CERO,
      nominas: 0,
      desde: null,
      hasta: null,
    },
    promedioSeisMeses: null,
    periodo: periodoSinPagar('2026-03-15', 3),
    novedades: {
      diasDescuento: Decimal.CERO,
      valorIncapacidades: Decimal.CERO,
      valorLicencias: Decimal.CERO,
      diasSln: Decimal.CERO,
      detalle: [],
    },
    turnos: {
      horas: sinHoras(),
      manual: null,
      manualDetalle: [],
      diasSinConfirmar: 0,
      dominicalDefecto: false,
      dominicalFuente: '',
      esRotativo: false,
    },
    nominaPagada: { salario: Decimal.CERO, auxilio: Decimal.CERO, licencia: Decimal.CERO },
    ultimoAnioCesantias: 2025,
    noComputables: [],
    vacacionesTomadas: Decimal.CERO,
    vacacionesPagadasNomina: Decimal.CERO,
    prima: { registrada: null, pagadaNomina: Decimal.CERO, anticipada: Decimal.CERO },
    fechaUltimaPrima: null,
    pendientes: Decimal.CERO,
    bono: Decimal.CERO,
    ...sobre,
  };
}

describe('Liquidación de contrato: reglas', () => {
  it('período sin pagar según TIPO_NOMINA (mes comercial)', () => {
    expect(periodoSinPagar('2026-03-15', 3)).toEqual({
      inicio: '2026-03-01',
      fin: '2026-03-15',
      dias: 15,
    });
    expect(periodoSinPagar('2026-03-31', 3).dias).toBe(30);
    expect(periodoSinPagar('2026-02-28', 2)).toEqual({
      inicio: '2026-02-16',
      fin: '2026-02-28',
      dias: 15,
    });
    expect(periodoSinPagar('2026-03-10', 2)).toEqual({
      inicio: '2026-03-01',
      fin: '2026-03-10',
      dias: 10,
    });
  });

  it('inicio de cesantías por el año del retiro, no el de hoy', () => {
    // Cesantías 2025 ya liquidadas: desde el 1 de enero de 2026
    expect(
      inicioCesantias({
        inicioCalculo: '2024-03-01',
        retiro: '2026-03-15',
        ultimoAnioLiquidado: 2025,
      }),
    ).toBe('2026-01-01');
    // Sin registro: a lo sumo desde el 1 de enero del año anterior al retiro
    expect(
      inicioCesantias({
        inicioCalculo: '2020-03-01',
        retiro: '2026-03-15',
        ultimoAnioLiquidado: null,
      }),
    ).toBe('2025-01-01');
    // Ingreso posterior
    expect(
      inicioCesantias({
        inicioCalculo: '2026-02-10',
        retiro: '2026-03-15',
        ultimoAnioLiquidado: null,
      }),
    ).toBe('2026-02-10');
    // Fecha elegida a mano
    expect(
      inicioCesantias({
        inicioCalculo: '2025-01-01',
        retiro: '2026-03-15',
        ultimoAnioLiquidado: 2025,
        manual: '2025-06-01',
      }),
    ).toBe('2025-06-01');
  });

  it('parámetros: fechas imposibles se ignoran, montos inválidos 400, horas digitadas', () => {
    const e = leerEntrada({
      finContrato: '2026-02-30',
      desdePrima: '2026-01-01',
      desdeVacaciones: 'x',
      horasExtras: { diurna: '2', nocturna: '1.5', otra: 9 },
      bono: '1500.5',
    });
    expect(e.finContrato).toBeNull();
    expect(e.fechas).toEqual({ prima: '2026-01-01' });
    expect(e.horasExtras).toEqual({ diurna: 2, nocturna: 1.5 });
    expect(e.bono?.toString()).toBe('1500.5');
    expect(leerEntrada({ horasExtras: 'turnos' }).horasExtras).toBeNull();
    expect(leerEntrada({ finContrato: '1765843200' }).finContrato).toBe('1765843200');
    expect(() => leerEntrada({ pendientes: '-5' })).toThrow();
    expect(() => leerEntrada({ sinJustaCausa: 'quizá' })).toThrow();
  });

  it('ajustes: lo de la consulta reemplaza lo guardado', () => {
    const g = leerAjustes(
      JSON.stringify({
        horas_extras: { diurna: 3 },
        fechas: { prima: '2026-01-05', cesantias: 'mal' },
        retiro: { sin_justa_causa: true },
      }),
    );
    expect(g).toEqual({
      horas_extras: { diurna: 3 },
      fechas: { prima: '2026-01-05' },
      retiro: { sin_justa_causa: true, fin_pactado: null },
    });
    expect(leerAjustes('{roto').horas_extras).toBeNull();
    const a = ajustesEfectivos(
      g,
      leerEntrada({ horasExtras: 'turnos', desdeVacaciones: '2025-08-01' }),
    );
    expect(a.horas_extras).toBeNull();
    expect(a.fechas).toEqual({ prima: '2026-01-05', vacaciones: '2025-08-01' });
    expect(a.retiro.sin_justa_causa).toBe(true);
  });

  it('diferencia calendario', () => {
    expect(diferenciaCalendario('2025-07-01', '2026-03-15')).toEqual({ y: 0, m: 8, d: 14 });
    expect(diferenciaCalendario('2024-01-31', '2026-03-01')).toEqual({ y: 2, m: 1, d: 1 });
  });
});

describe('Liquidación de contrato: novedades del período', () => {
  it('cruce con fecha de regreso exclusiva', () => {
    expect(cruce('2026-02-25', '2026-03-05', '2026-03-01', '2026-03-15')).toMatchObject({
      inicio: '2026-03-01',
      fin: '2026-03-04',
      dias: 4,
      diasNovedad: 8,
      completa: false,
    });
    expect(cruce('2026-02-01', '2026-03-01', '2026-03-01', '2026-03-15')).toBeNull();
  });

  it('incapacidad común: 2 días empresa y el resto EPS al 66,67 %', () => {
    const n = novedadesRetiro({
      inicio: '2026-03-01',
      fin: '2026-03-15',
      salario: D(2_000_000),
      smmlv: D(1_500_000),
      incapacidades: [
        { dias: 5, desde: '2026-03-02', regreso: '2026-03-07', origen: 1, pagoCompleto: false },
      ],
      licencias: [],
      inasistencias: [],
      vacaciones: [],
    });
    expect(n.diasDescuento.toString()).toBe('5');
    expect(n.valorIncapacidades.redondear(0).toString()).toBe('266673');
    expect(n.detalle[0]).toMatchObject({
      tipo: 'Incapacidad · enfermedad común',
      efecto: 'paga',
      valor: '266673',
    });
  });

  it('incapacidad larga: desde el día 91 al 50 %; salario mínimo al 100 %', () => {
    const vd = D(1000);
    expect(valorIncapacidadComun(D(10), D(85), vd, D('0.6667')).toString()).toBe('5833.5');
    const n = novedadesRetiro({
      inicio: '2026-03-01',
      fin: '2026-03-15',
      salario: D(1_500_000),
      smmlv: D(1_500_000),
      incapacidades: [
        { dias: 4, desde: '2026-03-01', regreso: '2026-03-05', origen: 1, pagoCompleto: false },
      ],
      licencias: [],
      inasistencias: [],
      vacaciones: [],
    });
    expect(n.valorIncapacidades.redondear(0).toString()).toBe('200000');
  });

  it('licencias, inasistencias, suspensión, permiso y vacaciones', () => {
    const n = novedadesRetiro({
      inicio: '2026-03-01',
      fin: '2026-03-15',
      salario: D(3_000_000),
      smmlv: D(1_500_000),
      incapacidades: [],
      licencias: [
        { diasTomados: 2, desde: '2026-03-02', regreso: '2026-03-04', tipo: 3, etiqueta: 'Luto' },
        { diasTomados: 1, desde: '2026-03-05', regreso: '2026-03-06', tipo: 100, etiqueta: null },
      ],
      inasistencias: [
        {
          dias: 1,
          desde: '2026-03-09',
          regreso: '2026-03-10',
          remunerado: false,
          suspendido: true,
          concepto: 'Sanción',
        },
        {
          dias: 1,
          desde: '2026-03-11',
          regreso: '2026-03-12',
          remunerado: true,
          suspendido: false,
          concepto: null,
        },
      ],
      vacaciones: [{ dias: D(3), desde: '2026-03-12', regreso: '2026-03-15' }],
    });
    // 2 luto + 1 no remunerada + 1 suspensión + 3 vacaciones (el permiso no descuenta)
    expect(n.diasDescuento.toString()).toBe('7');
    expect(n.valorLicencias.toString()).toBe('200000');
    expect(n.diasSln.toString()).toBe('2');
    expect(n.detalle.map((x) => x.efecto)).toEqual([
      'paga',
      'descuenta',
      'descuenta',
      'informativo',
      'descuenta',
    ]);
  });
});

describe('Liquidación de contrato: liquidar', () => {
  it('ejemplo completo: sueldo, auxilio, cesantías, intereses, prima, vacaciones y descuentos', () => {
    const r = liquidar(datos());
    expect(r.resumen_liquidacion.devengos).toEqual({
      sueldo: '1000000',
      auxilio_transporte: '100000',
      horas_extras: '0',
      incapacidades: '0',
      licencias: '0',
      vacaciones: '708333',
      prima: '458333',
      cesantias: '458333',
      intereses_cesantias: '11458',
      indemnizacion: '0',
      bono: '0',
    });
    expect(r.resumen_liquidacion.deducciones).toEqual({
      salud: '40000',
      pension: '40000',
      fondo_solidaridad: '0',
      pendientes: '0',
    });
    expect(r.resumen_liquidacion.neto).toBe('2656457');
    expect(r.inicio_cesantia).toBe('2026-01-01');
    expect(r.dias_trabajados_cesantias).toBe(75);
    expect(r.total_dias_restantes_vacaciones).toBe('10.625');
    expect(r.base_prestaciones).toBe('2200000');
    expect(r.base_vacaciones).toBe('2000000');
    expect(r.total_dias_trabajados).toEqual({ y: 0, m: 8, d: 14, totaldays: 255 });
    expect(r.dias_desde_ultima_liq).toBe(20);
  });

  it('despido sin justa causa, término indefinido: 30 días el primer año', () => {
    const d = datos();
    const r = liquidar({
      ...d,
      ajustes: { ...d.ajustes, retiro: { sin_justa_causa: true, fin_pactado: null } },
    });
    expect(r.indemnizacion_total).toBe('2000000');
    expect(r.resumen_liquidacion.devengos.indemnizacion).toBe('2000000');
  });

  it('Corrige Dolibarr: prestación de servicios sin prestaciones ni indemnización', () => {
    const d = datos();
    const r = liquidar({
      ...d,
      empleado: { ...d.empleado, tipoContrato: 106 },
      ajustes: { ...d.ajustes, retiro: { sin_justa_causa: true, fin_pactado: null } },
    });
    const dev = r.resumen_liquidacion.devengos;
    expect([
      dev.cesantias,
      dev.prima,
      dev.vacaciones,
      dev.indemnizacion,
      dev.auxilio_transporte,
    ]).toEqual(['0', '0', '0', '0', '0']);
    expect(r.resumen_liquidacion.deducciones.salud).toBe('0');
  });

  it('prima ya pagada en nómina: 0; registrada sin pagar: su valor menos lo anticipado', () => {
    expect(
      liquidar(datos({ prima: { registrada: null, pagadaNomina: D(1), anticipada: Decimal.CERO } }))
        .valor_prima,
    ).toBe('0');
    const r = liquidar(
      datos({
        prima: {
          registrada: { valor: D(500_000), idEgreso: null, estadoEgreso: null },
          pagadaNomina: Decimal.CERO,
          anticipada: D(100_000),
        },
      }),
    );
    expect(r.valor_prima).toBe('400000');
  });

  it('lo pagado en nómina del período se descuenta del sueldo y lo que sobra de las incapacidades', () => {
    const r = liquidar(
      datos({
        nominaPagada: { salario: D(1_100_000), auxilio: D(100_000), licencia: Decimal.CERO },
        novedades: {
          diasDescuento: Decimal.CERO,
          valorIncapacidades: D(300_000),
          valorLicencias: Decimal.CERO,
          diasSln: Decimal.CERO,
          detalle: [],
        },
      }),
    );
    expect(r.resumen_liquidacion.devengos.sueldo).toBe('0');
    expect(r.resumen_liquidacion.devengos.auxilio_transporte).toBe('0');
    expect(r.valor_incapacidades).toBe('200000');
  });

  it('horas extra digitadas con los porcentajes configurados', () => {
    const d = datos();
    const r = liquidar({
      ...d,
      porcentajes: { diurna: D(25), nocturna: D(35) },
      ajustes: { ...d.ajustes, horas_extras: { diurna: 2, nocturna: 4 } },
    });
    const he = r.horas_extras as { tipos: Record<string, { valor: string }>; origen: string };
    // valor hora 2.000.000 / 240 = 8.333,33: extra diurna 2 × 1,25; recargo nocturno 4 × 0,35
    expect(he.tipos.diurna?.valor).toBe('20833');
    expect(he.tipos.nocturna?.valor).toBe('11667');
    expect(he.origen).toBe('manual');
    expect(r.valor_horas_extras).toBe('32500');
  });

  it('días de turno sin fichaje descuentan del sueldo', () => {
    const d = datos();
    const r = liquidar({ ...d, turnos: { ...d.turnos, diasSinConfirmar: 2 } });
    expect(r.dias_sueldo_pendiente).toBe('13');
    expect(r.resumen_liquidacion.devengos.sueldo).toBe('866667');
  });
});
