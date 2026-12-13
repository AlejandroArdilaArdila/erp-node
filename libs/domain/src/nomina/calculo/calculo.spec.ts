import { describe, expect, it } from 'vitest';
import { calcularEmpleado, type ParametrosCalculo } from './empleado.js';
import { entero, nrnd, js } from './js.js';
import { diasComerciales, diasTrabajados, periodoNomina } from './periodo.js';

const P: ParametrosCalculo = {
  tipoNomina: 2,
  salarioMinimo: 1750905,
  auxilioTransporte: 249095,
  salariosAuxilioTransporte: 2,
  tasaSalud: 0.04,
  tasaPension: 0.04,
};
const n = (d: { toString(): string }) => Number(d.toString());

describe('aritmética de nomina2.js', () => {
  it('nrnd: menor que 10^p vale 0 (también los negativos); si no, Math.round', () => {
    expect(n(nrnd(js(0.4)))).toBe(0);
    expect(n(nrnd(js(-500)))).toBe(0);
    expect(n(nrnd(js(875452.5)))).toBe(875453);
    expect(n(nrnd(js(23359), 1))).toBe(23360);
    expect(n(nrnd(js(9.9), 1))).toBe(0);
  });
  it('nNum: parseInt trunca y toma el prefijo entero', () => {
    expect(n(entero('12abc'))).toBe(12);
    expect(n(entero(1500.9))).toBe(1500);
    expect(n(entero(null))).toBe(0);
  });
});

describe('calcularEmpleado (calcNetPay)', () => {
  it('quincena de salario mínimo: auxilio, salud y pensión del 4 %', () => {
    const r = calcularEmpleado({ salary: 1750905, diasTrabajados: 15 }, P);
    expect(n(r.salarioDevengado)).toBe(875453);
    expect(n(r.auxTransporte)).toBe(124548); // Corrige Dolibarr: 124547,5 exacto (el JS daba 124547)
    expect(n(r.totalDevengado)).toBe(1000001);
    expect(n(r.salud)).toBe(35018);
    expect(n(r.pension)).toBe(35018);
    expect(n(r.pagoNeto)).toBe(929965);
  });
  it('aprendiz SENA: sin auxilio, salud, pensión ni fondo', () => {
    const r = calcularEmpleado({ salary: 1750905, diasTrabajados: 15, id_contrato: '106' }, P);
    expect(n(r.auxTransporte)).toBe(0);
    expect(n(r.salud) + n(r.pension) + n(r.fondoSolidaridad)).toBe(0);
  });
  it('incapacidad: origen 1 (número) paga 2 días la empresa y el resto la EPS; "1" en texto va a ARL', () => {
    const eps = calcularEmpleado(
      { salary: 3000000, diasTrabajados: 10, disability: 5, origenIncapacidad: 1 },
      P,
    );
    expect(n(eps.sueldoIncapacidadEmpresa)).toBe(200000);
    expect(n(eps.sueldoIncapacidadEPS)).toBe(200010); // 3 días × 100.000 × 0,6667
    const arl = calcularEmpleado(
      { salary: 3000000, diasTrabajados: 10, disability: 5, origenIncapacidad: '1' },
      P,
    );
    expect(n(arl.sueldoIncapacidadARL)).toBe(500000);
  });
  it('incapacidad común: los días de la empresa vienen del servidor (prórroga = 0)', () => {
    // calcEarnedSalary (84a8402): diasEmp = min(diasInc, diasIncapacidadEmpresa ?? 2)
    const prorroga = calcularEmpleado(
      {
        salary: 3000000,
        diasTrabajados: 10,
        disability: 5,
        origenIncapacidad: 1,
        diasIncapacidadEmpresa: '0',
      },
      P,
    );
    expect(n(prorroga.sueldoIncapacidadEmpresa)).toBe(0);
    expect(n(prorroga.sueldoIncapacidadEPS)).toBe(333350); // 5 × 100.000 × 0,6667
    const inicio = calcularEmpleado(
      {
        salary: 3000000,
        diasTrabajados: 10,
        disability: 5,
        origenIncapacidad: 1,
        diasIncapacidadEmpresa: '2',
      },
      P,
    );
    expect(n(inicio.sueldoIncapacidadEmpresa)).toBe(200000);
    expect(n(inicio.sueldoIncapacidadEPS)).toBe(200010);
  });
  it('fondo de solidaridad quincenal: la mitad sobre el salario del mes, redondeado a decenas', () => {
    const r = calcularEmpleado({ salary: 8000000, diasTrabajados: 15 }, P);
    expect(n(r.fondoSolidaridad)).toBe(40000);
  });
  it('pensionado: sin pensión ni salud, salvo "Descontar salud"', () => {
    const a = calcularEmpleado({ salary: 2000000, diasTrabajados: 15, pensionado: 1 }, P);
    expect(n(a.salud) + n(a.pension)).toBe(0);
    const b = calcularEmpleado(
      { salary: 2000000, diasTrabajados: 15, pensionado: 1, pensionado_descuenta_salud: 1 },
      P,
    );
    expect(n(b.salud)).toBe(40000);
  });
  it('un neto negativo queda en 0, como nrnd', () => {
    const r = calcularEmpleado(
      { salary: 1000000, diasTrabajados: 1, deduccionOcasional: 900000 },
      P,
    );
    expect(n(r.pagoNeto)).toBe(0);
  });
});

describe('período y días', () => {
  it('quincena 2 de febrero: hasta el último día, paga 15', () => {
    expect(periodoNomina(2, 2026, 2, 2)).toEqual({
      inicio: '2026-02-16',
      fin: '2026-02-28',
      diasComercial: 15,
    });
    expect(periodoNomina(1, 2026, 3, 4)).toEqual({
      inicio: '2026-03-22',
      fin: '2026-03-30',
      diasComercial: 9,
    });
  });
  it('ingreso a mitad: días comerciales; el fin de febrero cuenta como 30', () => {
    const p = periodoNomina(3, 2026, 2, 1);
    expect(diasTrabajados(p, { fechaIngreso: '2026-02-26' })).toBe(5);
    expect(diasComerciales('2026-01-15', '2026-01-31')).toBe(16);
    expect(diasTrabajados(p, { fechaRetiro: '2026-01-31' })).toBe(0);
  });
});
