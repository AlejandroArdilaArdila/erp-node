import { describe, expect, it } from 'vitest';
import {
  armarConciliacion,
  clavePeriodo,
  estadoAutomatico,
  type Periodicidad,
  periodoCertificado,
  periodoValido,
  type Registrado,
  textoPeriodo,
} from './retenciones-recibidas.reglas.js';

const BIM: Periodicidad = { iva: 'bimestral', ica: 'bimestral' };
const CUA: Periodicidad = { iva: 'cuatrimestral', ica: 'anual' };

describe('periodos', () => {
  it('clave según tipo, periodicidad y agrupación', () => {
    expect(clavePeriodo('renta', '2026-07-15', 'periodo', BIM)).toBe('2026');
    expect(clavePeriodo('iva', '2026-07-15', 'periodo', BIM)).toBe('2026-B4');
    expect(clavePeriodo('iva', '2026-07-15', 'periodo', CUA)).toBe('2026-C2');
    expect(clavePeriodo('ica', '2026-12-31', 'periodo', BIM)).toBe('2026-B6');
    expect(clavePeriodo('ica', '2026-12-31', 'periodo', CUA)).toBe('2026');
    expect(clavePeriodo('iva', '2026-07-15', 'anio', BIM)).toBe('2026');
  });

  it('certificado del saldo inicial', () => {
    expect(periodoCertificado('iva', '2025-12-31', 'periodo', 2026, '2026-03-01', BIM)).toBe(
      'SI-2026',
    );
    expect(periodoCertificado('iva', '2026-04-30', 'periodo', 2026, '2026-03-01', BIM)).toBe(
      '2026-B2',
    );
    expect(periodoCertificado('iva', '2024-12-31', 'periodo', 2026, '2026-03-01', BIM)).toBe(
      '2024-B6',
    );
  });

  it('texto y validación estricta (corrige integros)', () => {
    expect(textoPeriodo('SI-2026')).toBe('Saldo inicial');
    expect(textoPeriodo('2026-B3')).toBe('Bimestre 3 de 2026');
    expect(textoPeriodo('2026-C1')).toBe('Cuatrimestre 1 de 2026');
    expect(textoPeriodo('2026')).toBe('Año 2026');
    expect(periodoValido('iva', '2026-B6', BIM)).toBe(true);
    expect(periodoValido('iva', '2026-B7', BIM)).toBe(false);
    expect(periodoValido('iva', '2026-B2', CUA)).toBe(false);
    expect(periodoValido('ica', '2026-C1', BIM)).toBe(false);
    expect(periodoValido('renta', '2026-B1', BIM)).toBe(false);
    expect(periodoValido('renta', '2026', BIM)).toBe(true);
  });
});

describe('estadoAutomatico', () => {
  it('sin certificado, sin registrar, conciliada (±1) y diferencia', () => {
    expect(estadoAutomatico('100.00', '0.00')).toBe('sin_certificado');
    expect(estadoAutomatico('0.30', '100.00')).toBe('certificada_sin_registrar');
    expect(estadoAutomatico('100.00', '101.00')).toBe('conciliada');
    expect(estadoAutomatico('100.00', '101.01')).toBe('diferencia');
  });
});

describe('armarConciliacion', () => {
  const reg = (r: Partial<Registrado>): Registrado => ({
    idTercero: 5,
    cuenta: '135515',
    grupo: 11,
    docType: 'customer_invoice',
    fecha: '2026-03-10',
    idCiudadDocumento: 0,
    valor: '0.1',
    base: '10',
    ...r,
  });
  const base = {
    anio: 2026,
    periodicidad: BIM,
    fechaSaldoInicial: '',
    municipiosPorCuenta: new Map([['135518', 77]]),
    consolidado: [] as never[],
    manuales: new Map(),
    solicitado: { porClave: new Map(), porAgente: new Map() },
    terceros: new Map([[5, { nombre: 'Cliente', nit: '900' }]]),
    ciudades: new Map([[77, 'Medellín (Antioquia)']]),
  };

  it('suma exacta, cruza con certificados, municipio por cuenta y estados', () => {
    const filas = armarConciliacion({
      ...base,
      agrupar: 'periodo',
      registrado: [
        // 100.1 + 100.2 exacto (en float daría 200.29999999999998)
        reg({ valor: '100.1' }),
        reg({ valor: '100.2', fecha: '2026-11-02' }),
        reg({ grupo: 9, cuenta: '135518', valor: '50', fecha: '2026-05-04' }),
        reg({ grupo: 10, valor: '80', fecha: '2026-01-20' }),
      ],
      certificados: [
        {
          idTercero: 5,
          tipo: 'renta',
          idCiudad: 0,
          fechaHasta: '2026-12-31',
          valor: '200.30',
          base: '20',
        },
        {
          idTercero: 5,
          tipo: 'ica',
          idCiudad: 77,
          fechaHasta: '2026-06-30',
          valor: '45',
          base: '0',
        },
      ],
      manuales: new Map([
        ['5|ica|77|2026-B3', { clave: '5|ica|77|2026-B3', estado: 'reclamada', nota: 'Correo' }],
      ]),
      consolidado: [
        { idTercero: 5, tipo: 'iva', idCiudad: 0, periodoOrigen: '2026-B1', valor: '30' },
      ] as never[],
    });
    const por = Object.fromEntries(filas.map((f) => [f.clave, f]));
    expect(por['5|renta|0|2026']).toMatchObject({
      registrado: '200.30',
      certificado: '200.30',
      estado: 'conciliada',
      certificados: 1,
    });
    expect(por['5|ica|77|2026-B3']).toMatchObject({
      municipio: 'Medellín (Antioquia)',
      diferencia: '5.00',
      estadoAuto: 'diferencia',
      estado: 'reclamada',
      nota: 'Correo',
    });
    expect(por['5|iva|0|2026-B1']).toMatchObject({
      estado: 'sin_certificado',
      consolidado: '30.00',
      disponible: '50.00',
      marcable: true,
    });
  });

  it('vista por año: solo se marcan filas con la misma clave que por periodo', () => {
    const filas = armarConciliacion({
      ...base,
      agrupar: 'anio',
      registrado: [reg({ grupo: 10, valor: '80' }), reg({ valor: '10' })],
      certificados: [],
    });
    const por = Object.fromEntries(filas.map((f) => [f.clave, f]));
    expect(por['5|iva|0|2026']?.marcable).toBe(false);
    expect(por['5|renta|0|2026']?.marcable).toBe(true);
  });

  it('omite filas por debajo de medio peso', () => {
    const filas = armarConciliacion({
      ...base,
      agrupar: 'periodo',
      registrado: [reg({ valor: '0.4' })],
      certificados: [],
    });
    expect(filas).toEqual([]);
  });
});
