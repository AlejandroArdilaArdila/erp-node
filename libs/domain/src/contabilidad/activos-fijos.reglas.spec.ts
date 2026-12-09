import { describe, expect, it } from 'vitest';
import {
  type ActivoFoto,
  errorCronograma,
  fotoFichaActivo,
  generarCronograma,
  mismaBase,
  rangoMes,
} from './activos-fijos.reglas.js';

const fila = (p: ReturnType<typeof generarCronograma>[number]) => [
  p.periodo,
  p.fechaInicio,
  p.fechaFin,
  p.valorLibrosInicio,
  p.depreciacionPeriodo,
  p.depreciacionAcumulada,
  p.valorLibrosFin,
  p.fraccion,
  p.tasa,
];

// Vectores de Depreciacion::generarCronograma de integros (php83, sin base de datos).
describe('generarCronograma', () => {
  it('línea recta: meses desde el de la fecha base; Corrige integros: la última cuota cierra en el salvamento', () => {
    const p = generarCronograma({
      costo: '1000',
      salvamento: '0',
      vidaUtil: 3,
      metodo: 'linea_recta',
      fechaInicio: '2025-11-15',
      capacidad: null,
    }).map(fila);
    expect(p[0]).toEqual([
      1,
      '2025-11-01',
      '2025-11-30',
      '1000.00',
      '333.33',
      '333.33',
      '666.67',
      null,
      null,
    ]);
    expect(p[1]).toEqual([
      2,
      '2025-12-01',
      '2025-12-31',
      '666.67',
      '333.33',
      '666.66',
      '333.34',
      null,
      null,
    ]);
    // integros: 333.33, acumulada 999.99 y en libros 0.01 (un centavo sin depreciar).
    expect(p[2]).toEqual([
      3,
      '2026-01-01',
      '2026-01-31',
      '333.34',
      '333.34',
      '1000.00',
      '0.00',
      null,
      null,
    ]);
  });

  it('suma de dígitos con salvamento (igual a integros)', () => {
    const p = generarCronograma({
      costo: '1000',
      salvamento: '100',
      vidaUtil: 4,
      metodo: 'suma_digitos',
      fechaInicio: '2025-01-10',
      capacidad: null,
    }).map(fila);
    expect(p).toEqual([
      [1, '2025-01-01', '2025-01-31', '1000.00', '360.00', '360.00', '640.00', '0.4', null],
      [2, '2025-02-01', '2025-02-28', '640.00', '270.00', '630.00', '370.00', '0.3', null],
      [3, '2025-03-01', '2025-03-31', '370.00', '180.00', '810.00', '190.00', '0.2', null],
      [4, '2025-04-01', '2025-04-30', '190.00', '90.00', '900.00', '100.00', '0.1', null],
    ]);
  });

  it('saldo decreciente: tasa 2/vida y el último baja al salvamento', () => {
    const p = generarCronograma({
      costo: '1000',
      salvamento: '100',
      vidaUtil: 4,
      metodo: 'saldo_decreciente',
      fechaInicio: '2025-01-10',
      capacidad: null,
    }).map(fila);
    expect(p.map((x) => x.slice(3))).toEqual([
      ['1000.00', '500.00', '500.00', '500.00', null, '0.5'],
      ['500.00', '250.00', '750.00', '250.00', null, '0.5'],
      ['250.00', '125.00', '875.00', '125.00', null, '0.5'],
      ['125.00', '25.00', '900.00', '100.00', null, '0.5'],
    ]);
  });

  it('por producción: sin valores, tasa por unidad', () => {
    const p = generarCronograma({
      costo: '5000',
      salvamento: '500',
      vidaUtil: 2,
      metodo: 'por_produccion',
      fechaInicio: '2025-12-01',
      capacidad: '3000',
    }).map(fila);
    expect(p).toEqual([
      [1, '2025-12-01', '2025-12-31', null, null, null, null, null, '1.5'],
      [2, '2026-01-01', '2026-01-31', null, null, null, null, null, '1.5'],
    ]);
  });

  it('la suma de cuotas es siempre el costo menos el salvamento', () => {
    for (const metodo of ['linea_recta', 'suma_digitos', 'saldo_decreciente']) {
      const p = generarCronograma({
        costo: '12345.67',
        salvamento: '1000.01',
        vidaUtil: 37,
        metodo,
        fechaInicio: '2024-02-29',
        capacidad: null,
      });
      const total = p.reduce((s, x) => s + Math.round(Number(x.depreciacionPeriodo) * 100), 0);
      expect(total).toBe(1134566);
      expect(p.at(-1)?.valorLibrosFin).toBe('1000.01');
    }
  });

  it('errores antes de guardar', () => {
    const b = {
      costo: '100',
      salvamento: '0',
      vidaUtil: 12,
      metodo: 'linea_recta',
      fechaInicio: '2025-01-01',
      capacidad: null,
    };
    expect(errorCronograma(b)).toBeNull();
    expect(errorCronograma({ ...b, costo: '0' })).toMatch(/mayor que cero/);
    expect(errorCronograma({ ...b, salvamento: '101' })).toMatch(/salvamento/);
    expect(errorCronograma({ ...b, metodo: 'por_produccion' })).toMatch(/capacidad/);
  });
});

describe('rangoMes y mismaBase', () => {
  it('cruza de año y respeta febrero bisiesto', () => {
    expect(rangoMes('2023-12-31', 3)).toEqual(['2024-02-01', '2024-02-29']);
  });
  it('mismo mes de inicio y montos con otro formato no cambian el cronograma', () => {
    const b = {
      costo: '100.00',
      salvamento: '0',
      vidaUtil: 12,
      metodo: 'linea_recta',
      fechaInicio: '2025-01-01',
      capacidad: '50',
    };
    expect(mismaBase(b, { ...b, costo: '100', fechaInicio: '2025-01-20', capacidad: null })).toBe(
      true,
    );
    expect(mismaBase(b, { ...b, vidaUtil: 13 })).toBe(false);
    expect(mismaBase(b, { ...b, fechaInicio: '2025-02-01' })).toBe(false);
  });
});

describe('fotoFichaActivo (integrosActivoFijoTabsFoto)', () => {
  it('textos y números como integros', () => {
    const a: ActivoFoto = {
      ref: 'AF0125-0000001',
      label: 'Camión',
      descripcion: '<p>Placa XYZ</p>',
      estado: 1,
      fechaIngreso: '2025-01-15',
      vidaUtil: 60,
      valorVidaUtil: '120000000.50',
      valorSalvamento: '0.00',
      amount: '120000000.50',
      responsable: 'Ana Pérez',
      centroCosto: '',
      ubicacion: '',
      cuentaActivo: '15400501 FLOTA',
      cuentaDepAcumulada: '15922001 DEP FLOTA',
      cuentaGasto: '51602001 GASTO DEP',
      metodo: 'suma_digitos',
      fechaInicioDeprec: null,
      capacidad: '3000.00',
      unidad: null,
      esVehiculo: 1,
      vehiculo: 'XYZ123 Chevrolet',
      esInmueble: 0,
      inmueble: '',
      aplicaPoliza: 0,
      poliza: '',
      esMaquinaria: 0,
      esComputo: 0,
    };
    const f = fotoFichaActivo(a);
    expect(f.get('descripcion')?.valor).toBe('Placa XYZ');
    expect(f.get('vida_util')?.valor).toBe('60');
    expect(f.get('valor_vida_util')?.valor).toBe('120.000.000,50');
    expect(f.get('valor_salvamento')?.valor).toBe('0');
    expect(f.get('metodo_depreciacion')?.valor).toBe('Suma de dígitos');
    expect(f.get('capacidad_produccion')?.valor).toBe('3000');
    expect(f.get('es_vehiculo')?.valor).toBe('Sí');
    expect(f.get('fecha_ingreso')?.valor).toBe('15/01/2025');
  });
});
