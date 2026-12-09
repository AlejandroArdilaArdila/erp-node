import { describe, expect, it } from 'vitest';
import { CERO, dec } from '../prestaciones/redondeo.js';
import {
  aMiles,
  aplicarCasillas,
  calcularCasillas,
  casillasJson,
  casillasVacias,
  type InsumosCertificado,
  type NominaAnio,
  periodoCertificado,
  recalcularTotales,
} from './certificado220.js';
import { certificado220Pdf } from './certificado220-pdf.js';
import { documento } from './certificado220.service.js';

const nominaVacia = (): NominaAnio => ({
  desde: '2026-01-01',
  hasta: '2026-06-30',
  salario: CERO,
  extras: CERO,
  vacaciones: CERO,
  licencias: CERO,
  comision: CERO,
  prima: CERO,
  auxilio: CERO,
  bonos: CERO,
  intereses: CERO,
  salud: CERO,
  pension: CERO,
  retencion: CERO,
});

const insumos = (cambios: Partial<InsumosCertificado> = {}): InsumosCertificado => ({
  nomina: null,
  primaEgreso: CERO,
  vacacionesEgreso: CERO,
  cesantiasEgreso: CERO,
  anticipoVacaciones: { descanso: CERO, salud: CERO, pension: CERO, retencion: CERO },
  anticipoPrima: { valor: CERO, retencion: CERO },
  liquidacion: null,
  promedioSeisMeses: () => Promise.resolve(CERO),
  ...cambios,
});

describe('Certificado 220', () => {
  it('redondea a miles como round($v, -3) de PHP', () => {
    // Vectores de php83 -r 'echo round((float)$v, -3);'
    const casos: Array<[string, string]> = [
      ['1500', '2000'],
      ['2500', '3000'],
      ['1499.99', '1000'],
      ['499.5', '0'],
      ['500', '1000'],
      ['1234567.89', '1235000'],
      ['999499.99', '999000'],
      ['999500', '1000000'],
    ];
    for (const [v, r] of casos) expect(aMiles(dec(v)).toString()).toBe(r);
  });

  it('recalcula los totales con las casillas ya redondeadas (vector de Certificado220::recalcularTotales)', () => {
    const c = casillasVacias();
    c.set(36, dec('12345678.4'));
    c.set(42, dec('1500'));
    c.set(46, dec('2499.5'));
    c.set(60, dec('345678'));
    c.set(61, dec('1000'));
    c.set(68, dec('600'));
    c.set(52, dec('99'));
    const r = casillasJson(recalcularTotales(c));
    expect(r).toMatchObject({
      36: 12346000,
      42: 2000,
      46: 2000,
      52: 12350000,
      60: 346000,
      61: 1000,
      67: 1000,
      68: 1000,
      74: 1000,
      75: 347000,
    });
    expect(Object.keys(r)).toHaveLength(40);
  });

  it('arma cada casilla con nómina, egresos, anticipos y liquidación de contrato', async () => {
    const nomina = {
      ...nominaVacia(),
      salario: dec('10000000'),
      extras: dec('500000'),
      licencias: dec('100000'),
      comision: dec('200000'),
      prima: dec('300000'),
      vacaciones: dec('400000'),
      auxilio: dec('1200000'),
      bonos: dec('50000'),
      intereses: dec('90000'),
      salud: dec('424000'),
      pension: dec('530000'),
      retencion: dec('12000'),
    };
    let pedido = '';
    const c = casillasJson(
      await calcularCasillas(
        insumos({
          nomina,
          primaEgreso: dec('700000'),
          vacacionesEgreso: dec('800000'),
          cesantiasEgreso: dec('1300000'),
          anticipoVacaciones: {
            descanso: dec('60000'),
            salud: dec('4000'),
            pension: dec('5000'),
            retencion: dec('1000'),
          },
          anticipoPrima: { valor: dec('250000'), retencion: dec('2000') },
          liquidacion: {
            fechaRetiro: '2026-06-30',
            sueldo: dec('900000'),
            auxilio: dec('100000'),
            prima: dec('150000'),
            vacaciones: dec('160000'),
            cesantias: dec('170000'),
            intereses: dec('10000'),
            bono: dec('20000'),
            salud: dec('36000'),
            pension: dec('37000'),
          },
          promedioSeisMeses: (hasta) => {
            pedido = hasta;
            return Promise.resolve(dec('1666666.67'));
          },
        }),
      ),
    );
    expect(c[36]).toBe(10000000 + 500000 + 100000 + 60000 + 900000);
    expect(c[41]).toBe(200000);
    expect(c[42]).toBe(300000 + 400000 + 700000 + 800000 + 250000 + 150000 + 160000);
    expect(c[46]).toBe(1200000 + 50000 + 100000 + 20000);
    expect(c[47]).toBe(90000 + 170000 + 10000);
    expect(c[49]).toBe(1300000);
    expect(c[53]).toBe(424000 + 4000 + 36000);
    expect(c[54]).toBe(530000 + 5000 + 37000);
    expect(c[59]).toBe(1667000);
    expect(pedido).toBe('2026-06-30');
    expect(c[60]).toBe(12000 + 1000 + 2000);
    expect(c[75]).toBe(15000);
  });

  it('el promedio de seis meses (59) solo va si hubo cesantías', async () => {
    const c = await calcularCasillas(
      insumos({
        nomina: { ...nominaVacia(), salario: dec('1000000') },
        promedioSeisMeses: () => Promise.resolve(dec('1000000')),
      }),
    );
    expect(c.get(59)?.toString()).toBe('0');
  });

  it('el período va de la primera a la última nómina del año, o hasta el retiro', () => {
    expect(periodoCertificado(2026, nominaVacia(), null)).toEqual({
      desde: '2026-01-01',
      hasta: '2026-06-30',
    });
    expect(
      periodoCertificado(
        2026,
        { ...nominaVacia(), desde: '2025-12-16', hasta: '2026-03-15' },
        null,
      ),
    ).toEqual({ desde: '2026-01-01', hasta: '2026-03-15' });
    expect(periodoCertificado(2026, null, null)).toEqual({
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
    const liq = { fechaRetiro: '2026-04-10' } as Parameters<typeof periodoCertificado>[2];
    expect(periodoCertificado(2026, nominaVacia(), liq).hasta).toBe('2026-04-10');
  });

  it('las casillas de pantalla van al peso y los totales se recalculan', () => {
    const base = casillasVacias();
    base.set(36, dec('5000000'));
    const r = aplicarCasillas(base, { '37': 120400.6, '52': 1, '99': 5, '55': '250000' });
    expect(r).not.toBeNull();
    const c = casillasJson(r!);
    expect(c[37]).toBe(120000);
    expect(c[55]).toBe(250000);
    expect(c[52]).toBe(5120000);
    expect(c[99]).toBeUndefined();
  });

  it('rechaza casillas negativas o que no son números (Dolibarr las tomaba como 0 sin avisar)', () => {
    expect(aplicarCasillas(casillasVacias(), { '37': -1000 })).toBeNull();
    expect(aplicarCasillas(casillasVacias(), { '37': 'abc' })).toBeNull();
    expect(aplicarCasillas(casillasVacias(), [1, 2])).toBeNull();
    expect(aplicarCasillas(casillasVacias(), undefined)).not.toBeNull();
  });

  it('documento: la cédula (columna double) sin decimales', () => {
    expect(documento('1032456789')).toBe('1032456789');
    expect(documento('1032456789.0')).toBe('1032456789');
    expect(documento('')).toBe('');
  });

  it('genera un PDF carta', async () => {
    const pdf = await certificado220Pdf({
      anio: 2026,
      numeroFormulario: '123',
      retenedor: { nit: '830075637', dv: '4', razon_social: 'JOSÉ MARÍA S.A.S.' },
      trabajador: {
        tipo_documento: '13',
        documento: '1032456789',
        primer_apellido: 'PÉREZ',
        segundo_apellido: 'GÓMEZ',
        primer_nombre: 'ANA',
        otros_nombres: 'MARÍA',
      },
      periodo: {
        desde: '2026-01-01',
        hasta: '2026-12-31',
        fecha_expedicion: '2026-12-09',
        lugar: 'Bogotá, D.C.',
        cod_dpto: '11',
        cod_ciudad: '001',
      },
      casillas: recalcularTotales(casillasVacias()),
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('/MediaBox [0 0 612 792]');
  });
});
