import { describe, expect, it } from 'vitest';
import { CERO, dec } from '../prestaciones/redondeo.js';
import { ANCHOS_DETALLE, LARGO_DETALLE, LARGO_ENCABEZADO } from './pila-formato.js';
import {
  claseRiesgo,
  dias30,
  type EmpleadoPila,
  type EntradaPila,
  type FilaNominaPila,
  generarPila,
  numeroDocumento,
  pesoSuperior,
  redondeoAporte,
  tasasFsp,
  tipoLicencia,
} from './pila.js';

const SMMLV = dec('1750905');

/** Campo `n` (desde 1, como la Resolución 2388) de una línea de detalle. */
function campo(linea: string, n: number): string {
  const desde = ANCHOS_DETALLE.slice(0, n - 1).reduce((a, b) => a + b, 0);
  return linea.slice(desde, desde + ANCHOS_DETALLE[n - 1]);
}

const empleado = (cambios: Partial<EmpleadoPila> = {}): EmpleadoPila => ({
  id: 78,
  nombres: 'Alexandra',
  apellidos: 'Alvarez Peña',
  salarioFicha: dec('1759905'),
  cedula: '1010203041',
  tipoDocumento: 13,
  tipoContrato: 104,
  departamento: '11',
  ciudad: '11001',
  pensionado: false,
  fechaIngreso: '2024-03-01',
  fechaRetiro: '',
  idAfp: 97,
  idEps: 54,
  idCaja: 37,
  idArl: 7,
  codigoAfp: '230301',
  codigoEps: 'EPS037',
  codigoCaja: 'CCF22',
  codigoArl: '14-28',
  tarifaArlPct: dec('0.522'),
  ...cambios,
});

const quincena = (cambios: Partial<FilaNominaPila> = {}): FilaNominaPila => ({
  idUsuario: 78,
  totalDevengado: dec('1004500'),
  auxilioTransporte: dec('124547'),
  primaPagada: CERO,
  vacacionesPagadas: CERO,
  vacacionesCompensadas: CERO,
  interesesPagados: CERO,
  incapacidades: CERO,
  licencias: CERO,
  bonoOcasional: CERO,
  auxiliosNs: CERO,
  diasDescansoVacaciones: 0,
  basico: dec('1759905'),
  ...cambios,
});

const entrada = (cambios: Partial<EntradaPila> = {}): EntradaPila => ({
  anio: 2026,
  mes: 2,
  status: 2,
  config: { actividadArl: '1471101', horasDia: 7, tipoAportante: '01', centroTrabajo: 1 },
  smmlv: SMMLV,
  empresaExonerada: true,
  tasas: { caja: dec('0.04'), sena: dec('0.02'), icbf: dec('0.03') },
  razonSocial: 'JOSE MARIA S.A.S.',
  siren: '830075637',
  filas: [quincena(), quincena()],
  liquidaciones: [],
  empleados: [empleado()],
  novedades: [],
  entidades: [],
  ...cambios,
});

describe('reglas de la planilla', () => {
  it('días en base 30: el 31 no cuenta y el fin de febrero completa a 30', () => {
    expect(dias30('2026-01-01', '2026-01-31', '2026-01-31')).toBe(30);
    expect(dias30('2026-01-16', '2026-01-31', '2026-01-31')).toBe(15);
    expect(dias30('2026-02-01', '2026-02-28', '2026-02-28')).toBe(30);
    expect(dias30('2026-02-03', '2026-02-06', '2026-02-28')).toBe(4);
    expect(dias30('2026-01-31', '2026-01-31', '2026-01-31')).toBe(1);
  });

  it('IBC al peso superior y aportes a la centena superior', () => {
    expect(pesoSuperior(dec('1759905.001')).toString()).toBe('1759905');
    expect(pesoSuperior(dec('1759905.01')).toString()).toBe('1759906');
    expect(redondeoAporte(dec('281584.8')).toString()).toBe('281600');
    expect(redondeoAporte(dec('281600')).toString()).toBe('281600');
    expect(redondeoAporte(dec('-5')).toString()).toBe('0');
  });

  it('fondo de solidaridad desde 4 SMMLV; 2 % desde 20', () => {
    expect(tasasFsp(dec('7000000'), SMMLV).map(String)).toEqual(['0', '0']);
    expect(tasasFsp(dec('7003620'), SMMLV).map(String)).toEqual(['0.005', '0.005']);
    expect(tasasFsp(dec('36000000'), SMMLV).map(String)).toEqual(['0.005', '0.015']);
  });

  it('clase de riesgo por la tarifa ARL', () => {
    expect(claseRiesgo(dec('0.522'))).toBe(1);
    expect(claseRiesgo(dec('1.044'))).toBe(2);
    expect(claseRiesgo(dec('2.436'))).toBe(3);
    expect(claseRiesgo(dec('4.35'))).toBe(4);
    expect(claseRiesgo(dec('6.96'))).toBe(5);
    expect(claseRiesgo(CERO)).toBe(1);
  });

  it('tipo de licencia por su nombre', () => {
    expect(tipoLicencia('Licencia no remunerada')).toBe('SLN');
    expect(tipoLicencia('Licencia por MATERNIDAD')).toBe('LMA');
    expect(tipoLicencia('Licencia por paternidad')).toBe('LMA');
    expect(tipoLicencia('Licencia por luto')).toBe('LR');
  });

  it('documento como (int) del PHP', () => {
    expect(numeroDocumento('1010203041')).toBe('1010203041');
    expect(numeroDocumento('1010203041.0')).toBe('1010203041');
    expect(numeroDocumento('')).toBe('');
    expect(numeroDocumento('0')).toBe('');
  });
});

describe('generarPila', () => {
  it('sin nómina en el mes no hay planilla', () => {
    expect(generarPila(entrada({ status: 0 }))).toEqual({
      ok: false,
      avisos: ['No hay nómina en ese mes.'],
      resumen: null,
    });
  });

  it('un mes normal: encabezado de 359, una línea de 693 con IBC, tarifas y aportes', () => {
    const r = generarPila(entrada());
    const [enc, linea, ...resto] = (r.txt ?? '').split('\n');
    expect(resto).toEqual([]);
    expect(enc).toHaveLength(LARGO_ENCABEZADO);
    expect(linea).toHaveLength(LARGO_DETALLE);
    expect(enc.slice(0, 7)).toBe('0110001');
    expect(enc).toContain('NI830075637       4E');
    expect(enc).toContain('2026-022026-03');
    expect(campo(linea, 3)).toBe('CC');
    expect(campo(linea, 11)).toBe('ALVAREZ             ');
    expect(campo(linea, 12).trim()).toBe('PENA');
    expect(campo(linea, 36)).toBe('30');
    expect(campo(linea, 40)).toBe('001759905');
    expect(campo(linea, 41)).toBe('F');
    // IBC = devengado − auxilio de las dos quincenas = 1.759.906
    expect(campo(linea, 42)).toBe('001759906');
    expect(campo(linea, 46)).toBe('0.16000');
    expect(campo(linea, 47)).toBe('000281600');
    // Exonerado (Art. 114-1): salud 4 %, sin SENA ni ICBF
    expect(campo(linea, 54)).toBe('0.04000');
    expect(campo(linea, 55)).toBe('000070400');
    expect(campo(linea, 61)).toBe('0.0052200');
    expect(campo(linea, 66)).toBe('0000000');
    expect(campo(linea, 76)).toBe('S');
    expect(campo(linea, 96)).toBe('210');
    expect(r.resumen).toEqual({
      cotizantes: 1,
      lineas: 1,
      total_ibc: 1759906,
      periodo_pension: '2026-02',
      periodo_salud: '2026-03',
    });
    expect(r.avisos).toEqual([]);
    expect(r.nombre_archivo).toBe('Febrero_2026_JOSEMARIASAS_Pila.txt');
    // Valor por entidad para "Pagar según PILA": los mismos aportes redondeados del archivo
    expect(r.por_entidad?.entidades.map((x) => [x.code, x.id, x.valor.toString()])).toEqual([
      ['AFP', 97, '281600'],
      ['EPS', 54, '70400'],
      ['ARL', 7, '9200'],
      ['CAJA', 37, '70400'],
    ]);
    expect(r.por_entidad?.parafiscales.toString()).toBe('0');
  });

  it('una incapacidad común sale en su propia línea, sin ARL ni caja, y el ingreso solo en la primera', () => {
    const r = generarPila(
      entrada({
        empleados: [empleado({ fechaIngreso: '2026-02-01' })],
        novedades: [{ idUsuario: 78, tipo: 'IGE', desde: '2026-02-03', hasta: '2026-02-06' }],
        filas: [quincena({ incapacidades: dec('234652') }), quincena()],
      }),
    );
    const [, normal, ige] = (r.txt ?? '').split('\n');
    expect(campo(normal, 15)).toBe('X');
    expect(campo(ige, 15)).toBe(' ');
    expect(campo(normal, 36)).toBe('26');
    expect(campo(ige, 25)).toBe('X');
    expect(campo(ige, 36)).toBe('04');
    expect(campo(ige, 85)).toBe('2026-02-03');
    expect(campo(ige, 86)).toBe('2026-02-06');
    // IBC de la incapacidad: salario proporcional (4 días); sin IBC de ARL ni de caja
    expect(campo(ige, 42)).toBe('000234654');
    expect(campo(ige, 44)).toBe('000000000');
    expect(campo(ige, 45)).toBe('000000000');
    expect(campo(ige, 96)).toBe('000');
    expect(r.aportes_por_empleado?.[78].novedades).toEqual({ IGE: 4 });
  });

  it('el IBC de días normales no baja del salario mínimo proporcional', () => {
    const r = generarPila(
      entrada({ filas: [quincena({ totalDevengado: dec('500000'), auxilioTransporte: CERO })] }),
    );
    const linea = (r.txt ?? '').split('\n')[1];
    expect(campo(linea, 42)).toBe('001750905');
  });

  it('Corrige Dolibarr: el salario es el básico de la nómina del mes, no el de la ficha de hoy', () => {
    const r = generarPila(
      entrada({
        empleados: [empleado({ salarioFicha: dec('4000000') })],
        filas: [
          quincena({
            basico: dec('3200000'),
            totalDevengado: dec('1700000'),
            auxilioTransporte: CERO,
          }),
          quincena({
            basico: dec('3200000'),
            totalDevengado: dec('1700000'),
            auxilioTransporte: CERO,
          }),
        ],
      }),
    );
    const linea = (r.txt ?? '').split('\n')[1];
    expect(campo(linea, 40)).toBe('003200000');
    // 3.400.000 devengado sobre un básico de 3.200.000: salario variable
    expect(campo(linea, 41)).toBe('V');
    expect(campo(linea, 23)).toBe('X');
  });

  it('sin nómina en el mes (solo la liquidación de contrato) usa el salario de la ficha', () => {
    const r = generarPila(
      entrada({
        mes: 7,
        filas: [],
        empleados: [empleado({ fechaRetiro: '2026-07-10' })],
        liquidaciones: [
          {
            idUsuario: 78,
            fechaRetiro: '2026-07-10',
            ibc: dec('586968'),
            vacaciones: CERO,
            licencias: CERO,
            incapacidades: CERO,
            pensionEmpleador: dec('70436'),
            caja: dec('23479'),
            arl: dec('3064'),
            salud: dec('23479'),
            pension: dec('23479'),
          },
        ],
      }),
    );
    const linea = (r.txt ?? '').split('\n')[1];
    expect(campo(linea, 16)).toBe('X');
    expect(campo(linea, 36)).toBe('10');
    expect(campo(linea, 40)).toBe('001759905');
    expect(campo(linea, 81)).toBe('2026-07-10');
    expect(r.avisos).toEqual([]);
  });

  it('salario alto: sin exoneración (salud 12,5 %, SENA e ICBF) y con fondo de solidaridad', () => {
    const r = generarPila(
      entrada({
        filas: [
          quincena({
            basico: dec('36000000'),
            totalDevengado: dec('18000000'),
            auxilioTransporte: CERO,
          }),
          quincena({
            basico: dec('36000000'),
            totalDevengado: dec('18000000'),
            auxilioTransporte: CERO,
          }),
        ],
      }),
    );
    const linea = (r.txt ?? '').split('\n')[1];
    expect(campo(linea, 54)).toBe('0.12500');
    expect(campo(linea, 66)).toBe('0.02000');
    expect(campo(linea, 68)).toBe('0.03000');
    expect(campo(linea, 76)).toBe('N');
    expect(campo(linea, 51)).toBe('000180000');
    expect(campo(linea, 52)).toBe('000540000');
  });

  it('avisa lo que falta: códigos PILA, actividad ARL y NIT', () => {
    const r = generarPila(
      entrada({
        config: { actividadArl: '', horasDia: 7, tipoAportante: '01', centroTrabajo: 1 },
        siren: '',
        empleados: [empleado({ codigoEps: '' })],
        entidades: [{ id: 54, tipo: 'EPS', descripcion: 'Nueva EPS' }],
      }),
    );
    expect(r.avisos).toEqual([
      'Falta el código PILA de Nueva EPS (EPS).',
      'Falta el código de actividad económica para la ARL (7 dígitos).',
      'La empresa no tiene NIT configurado.',
    ]);
    expect(r.faltan_codigos).toEqual([54]);
  });

  it('Corrige Dolibarr: el aviso de la caja sale con su tilde ("COMPENSACIóN" en el PHP)', () => {
    const r = generarPila(entrada({ empleados: [empleado({ idCaja: 0, codigoCaja: '' })] }));
    expect(r.avisos).toContain('Alexandra Alvarez Peña no tiene CAJA DE COMPENSACIÓN asignada.');
  });
});
