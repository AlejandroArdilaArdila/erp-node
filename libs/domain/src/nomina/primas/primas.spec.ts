import { Decimal } from '@erp/shared';
import {
  basePrima,
  calcularPrima,
  corteAnticipo,
  decimalDe,
  type EntradaPrima,
  fechaRegistroPrima,
  type FilaNominaPrima,
  liquidarAnticipo,
  miles,
  notasPrima,
  periodoPrima,
  primaConBase,
  refAnticipo,
  refPrima,
  sinPrima,
} from './primas.js';

const d = (v: string | number) => Decimal.desdeTexto(String(v));

/** Quincena liquidada: días, devengado salarial, básico; con auxilio, vacaciones y prima aparte. */
function quincena(
  inicio: string,
  o: {
    dias?: number;
    salarial?: number;
    basico?: number;
    aux?: number;
    vac?: number;
    prima?: number;
  } = {},
): FilaNominaPrima {
  const aux = o.aux ?? 100_000;
  const vac = o.vac ?? 0;
  const prima = o.prima ?? 0;
  return {
    inicio,
    fin: inicio,
    dias: o.dias ?? 15,
    devengado: d((o.salarial ?? 1_000_000) + aux + vac + prima),
    vacaciones: d(vac),
    prima: d(prima),
    auxilio: d(aux),
    basico: d(o.basico ?? 2_000_000),
  };
}

const QUINCENAS_S1 = ['01', '02', '03', '04', '05', '06'].flatMap((m) => [
  `2026-${m}-01`,
  `2026-${m}-16`,
]);

function entrada(sobre: Partial<EntradaPrima> = {}): EntradaPrima {
  return {
    anio: 2026,
    semestre: 1,
    ingreso: '2020-01-01',
    salario: d(2_000_000),
    tipoContrato: 104,
    bonosRecurrentes: d(0),
    auxilioMensual: d(200_000),
    nominas: QUINCENAS_S1.map((q) => quincena(q)),
    inasistencias: [],
    licencias: [],
    anticipado: d(0),
    ...sobre,
  };
}

describe('Primas: base del semestre (promedio de lo liquidado)', () => {
  it('semestre completo: promedio sin auxilio + auxilio mensual; prima = base × 180 / 360', () => {
    const c = calcularPrima(entrada());
    expect(c.base.salario.toString()).toBe('2000000');
    expect(c.base.auxilio.toString()).toBe('200000');
    expect(c.base.base.toString()).toBe('2200000');
    expect(c.base.diasLiquidados).toBe(180);
    expect(c.base.diasProyectados).toBe(0);
    expect(c.prima.dias).toBe(180);
    expect(c.prima.valor.toString()).toBe('1100000');
  });

  it('el pago de vacaciones, la prima pagada y el auxilio no entran al promedio', () => {
    const nominas = QUINCENAS_S1.map((q, i) =>
      quincena(q, i === 3 ? { vac: 900_000, prima: 500_000 } : {}),
    );
    expect(calcularPrima(entrada({ nominas })).base.salario.toString()).toBe('2000000');
  });

  it('proyecta los días sin liquidar con la tasa de las nóminas al salario vigente', () => {
    // 3 quincenas a 1.800.000 (900.000) y 3 al salario vigente 2.000.000 (1.000.000): 90 días
    // liquidados; los 90 restantes a 1.000.000 / 15 por día
    const nominas = QUINCENAS_S1.slice(0, 6).map((q, i) =>
      i < 3 ? quincena(q, { basico: 1_800_000, salarial: 900_000 }) : quincena(q),
    );
    const b = basePrima({
      salario: d(2_000_000),
      bonosRecurrentes: d(0),
      auxilioMensual: d(0),
      nominas,
      diasTramo: 180,
    });
    expect(b.diasLiquidados).toBe(90);
    expect(b.diasProyectados).toBe(90);
    // (5.700.000 + 6.000.000) × 30 / 180
    expect(b.salario.toString()).toBe('1950000');
  });

  it('sin nóminas al salario vigente, proyecta con (salario + bonos) / 30', () => {
    const nominas = [quincena('2026-01-01', { basico: 1_500_000, salarial: 750_000 })];
    const b = basePrima({
      salario: d(1_800_000),
      bonosRecurrentes: d(0),
      auxilioMensual: d(0),
      nominas,
      diasTramo: 30,
    });
    // (750.000 + 1.800.000 × 15 / 30) × 30 / 30
    expect(b.salario.toString()).toBe('1650000');
  });

  it('sin nóminas: salario + bonos recurrentes + auxilio (Corrige Dolibarr: sin auxilio)', () => {
    const c = calcularPrima(entrada({ nominas: [], bonosRecurrentes: d(100_000) }));
    expect(c.base.base.toString()).toBe('2300000');
    expect(c.prima.valor.toString()).toBe('1150000');
  });
});

describe('Primas: días del semestre', () => {
  it('ingreso a mitad de semestre y una suspensión: 105 − 5 días', () => {
    const c = calcularPrima(
      entrada({
        ingreso: '2026-03-16',
        nominas: [],
        auxilioMensual: d(0),
        inasistencias: [{ desde: '2026-04-01', hasta: '2026-04-05', suspension: true }],
      }),
    );
    expect(c.prima.dias360).toBe(105);
    expect(c.prima.noComputables.porTipo.suspension).toBe(5);
    expect(c.prima.dias).toBe(100);
    // 2.000.000 × 100 / 360 = 555.555,56
    expect(c.prima.valor.toString()).toBe('555556');
  });

  it('una novedad antes del ingreso no descuenta días', () => {
    const c = calcularPrima(
      entrada({
        ingreso: '2026-03-01',
        licencias: [{ desde: '2026-02-01', hasta: '2026-02-10' }],
      }),
    );
    expect(c.prima.noComputables.total).toBe(0);
  });

  it('con corte (anticipo) cuenta hasta el corte y resta lo anticipado', () => {
    const c = calcularPrima(entrada({ corte: '2026-03-31', anticipado: d(100_000) }));
    expect(c.prima.dias).toBe(90);
    expect(c.prima.valor.toString()).toBe('550000');
    expect(c.prima.saldo.toString()).toBe('450000');
  });

  it('base digitada a mano: mismos días, otra base', () => {
    const e = entrada();
    const c = calcularPrima(e);
    expect(primaConBase(c, d(3_000_000), e).valor.toString()).toBe('1500000');
  });

  it('contratos civiles y sin fecha de ingreso no causan prima', () => {
    expect(sinPrima({ ingreso: '2020-01-01', tipoContrato: 106 })).toMatch(/prestación/);
    expect(sinPrima({ ingreso: '2020-01-01', tipoContrato: 109 })).toMatch(/honorarios/);
    expect(sinPrima({ ingreso: null, tipoContrato: 104 })).toMatch(/fecha de ingreso/);
    expect(sinPrima({ ingreso: '2020-01-01', tipoContrato: null })).toBeNull();
    expect(sinPrima({ ingreso: '2020-01-01', tipoContrato: 107 })).toBeNull();
  });
});

describe('Primas: notas de la grilla', () => {
  it('variación salarial, descuentos con fechas y quincenas', () => {
    const nominas = [
      quincena('2026-01-01', { basico: 1_800_000 }),
      quincena('2026-01-16', { basico: 1_800_000, dias: 10 }),
      quincena('2026-02-01'),
    ];
    const n = notasPrima({
      anio: 2026,
      semestre: 1,
      inicio: '2026-01-01',
      nominas,
      inasistencias: [{ desde: '2026-01-20', hasta: '2026-01-21', suspension: false }],
      licencias: [],
      vacaciones: [{ desde: '2026-01-26', hasta: '2026-01-28' }],
    });
    expect(n.variacion).toBe(true);
    expect(n.notas).toContain('Salario de $1.800.000 desde 2026-01-01 (25 días). ');
    expect(n.notas).toContain('Salario de $2.000.000 desde 2026-02-01 (15 días). ');
    expect(n.notas).toContain('Inasistencia: 2 día(s) (20/01–21/01). ');
    expect(n.notas).toContain('Quincenas sin liquidar: Feb 16-28, Mar 1-15');
    expect(n.notas).toContain('Ene 16-30: 10/15 días (faltan 5 — 3d vacaciones, 2d inasistencias)');
  });

  it('sin variación ni novedades: sin notas de salario; quincenas antes del ingreso no cuentan', () => {
    const n = notasPrima({
      anio: 2026,
      semestre: 2,
      inicio: '2026-12-10',
      nominas: [quincena('2026-12-01', { dias: 6 }), quincena('2026-12-16')],
      inasistencias: [],
      licencias: [],
      vacaciones: [],
    });
    expect(n.variacion).toBe(false);
    // Ingresó el 10: esperados 15 − 10 + 1 = 6
    expect(n.notas).toBe('');
  });

  it('faltan días sin justificación', () => {
    const n = notasPrima({
      anio: 2024,
      semestre: 1,
      inicio: '2024-06-16',
      nominas: [quincena('2024-06-16', { dias: 12 })],
      inasistencias: [],
      licencias: [],
      vacaciones: [],
    });
    expect(n.notas).toBe('Jun 16-30: 12/15 días (faltan 3, sin justificación). ');
  });
});

describe('Primas: fecha de registro, anticipos y formatos', () => {
  it('la prima se registra con una fecha dentro de su semestre (Corrige Dolibarr)', () => {
    expect(fechaRegistroPrima(2026, 2, '2027-01-10')).toBe('2026-12-31');
    expect(fechaRegistroPrima(2026, 1, '2026-06-20')).toBe('2026-06-20');
    expect(fechaRegistroPrima(2026, 2, '2026-06-20')).toBe('2026-07-01');
  });

  it('corte del anticipo', () => {
    expect(corteAnticipo('2026-05-10', null)).toEqual({ corte: '2026-05-10' });
    expect(corteAnticipo('2026-08-10', { anio: 2026, semestre: 1 })).toEqual({
      corte: '2026-06-30',
    });
    expect(corteAnticipo('2025-12-31', { anio: 2026, semestre: 1 })).toEqual({
      error: 'La fecha del pago es anterior al semestre.',
    });
  });

  it('liquidar un anticipo: tope, provisión y gasto', () => {
    const r = liquidarAnticipo({
      causado: d(1_000_000),
      anticipado: d(300_000),
      valor: null,
      retencion: d(50_000),
      saldoProvision: d(500_000),
    });
    expect(r).not.toHaveProperty('error');
    if ('error' in r) return;
    expect(r.valor.toString()).toBe('700000');
    expect(r.neto.toString()).toBe('650000');
    expect(r.provisionUsada.toString()).toBe('500000');
    expect(r.gasto.toString()).toBe('200000');
  });

  it('errores del anticipo', () => {
    const base = { causado: d(1_000_000), anticipado: d(300_000), saldoProvision: d(0) };
    expect(liquidarAnticipo({ ...base, valor: d(800_000), retencion: d(0) })).toMatchObject({
      error: 'Solo se puede anticipar lo ya causado: máximo $700.000.',
    });
    expect(liquidarAnticipo({ ...base, valor: d(0), retencion: d(0) })).toMatchObject({
      error: 'El valor a anticipar debe ser mayor que cero.',
    });
    expect(liquidarAnticipo({ ...base, valor: d(100), retencion: d(100) })).toMatchObject({
      error: 'La retención en la fuente debe ser menor que el valor a pagar.',
    });
    expect(
      liquidarAnticipo({ ...base, anticipado: d(1_000_000), valor: null, retencion: d(0) }),
    ).toMatchObject({ error: 'No hay prima causada pendiente por anticipar en este semestre.' });
  });

  it('formatos', () => {
    expect(miles(d('1234567.5'))).toBe('1.234.568');
    expect(miles(d(999))).toBe('999');
    expect(periodoPrima(2026, 2)).toBe('Julio - Diciembre 2026');
    expect(refPrima(12)).toBe('PRI-00012');
    expect(refAnticipo(3)).toBe('APR-00003');
    expect(decimalDe(1500.5)?.toString()).toBe('1500.5');
    expect(decimalDe('2000000')?.toString()).toBe('2000000');
    expect(decimalDe('1.500.000')).toBeNull();
    expect(decimalDe({})).toBeNull();
  });
});
