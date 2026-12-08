import { Decimal } from '@erp/shared';
import { Festivos } from '../comun/calendario.js';
import { reglaDiaLaborable } from '../comun/jornada-laboral.js';
import {
  avisoBorrador,
  diasDescansoVacacion,
  liquidarAnticipo,
  nominasEnBorrador,
  pesosTexto,
  programarDisfrute,
} from './vacaciones.js';

const d = (v: string) => Decimal.desdeTexto(v);
const festivos = new Festivos(new Map([['2026-12-25', 'Navidad']]));
const lunesAViernes = reglaDiaLaborable(
  { semanaHabil: 2, diaDescanso: null, esRotativo: false },
  festivos,
);

describe('Vacaciones: reglas de la pantalla', () => {
  it('fin del disfrute: salta fines de semana y festivos (calcularFinVacacion)', () => {
    const r = programarDisfrute({
      inicio: '2026-12-14',
      dias: 10,
      laborable: lunesAViernes,
      licencias: new Set(),
    });
    // 14-18 (5) + 21-24 (4) + 28 (25 festivo, 26-27 fin de semana)
    expect(r).toEqual({
      ultimoDia: '2026-12-28',
      regreso: '2026-12-29',
      diasCorridosLicencia: 0,
      diasDescanso: 5,
    });
  });

  it('una licencia dentro de las vacaciones corre el fin', () => {
    const r = programarDisfrute({
      inicio: '2026-12-14',
      dias: 10,
      laborable: lunesAViernes,
      licencias: new Set(['2026-12-16', '2026-12-17', '2026-12-19']),
    });
    // el sábado 19 con licencia no era laborable: no corre nada
    expect(r.ultimoDia).toBe('2026-12-30');
    expect(r.diasCorridosLicencia).toBe(2);
    expect(r.diasDescanso).toBe(5);
  });

  it('rotativo: manda el turno de cada día', () => {
    const turnos = new Map([
      ['2026-12-14', false],
      ['2026-12-19', true],
      ['2026-12-20', true],
    ]);
    const regla = reglaDiaLaborable(
      { semanaHabil: 1, diaDescanso: null, esRotativo: true },
      festivos,
      turnos,
    );
    const r = programarDisfrute({
      inicio: '2026-12-14',
      dias: 3,
      laborable: regla,
      licencias: new Set(),
    });
    expect(r.ultimoDia).toBe('2026-12-17');
    expect(r.diasDescanso).toBe(1);
  });

  it('días de descanso de una vacación guardada', () => {
    expect(diasDescansoVacacion('2026-12-14', '2026-12-28', 10)).toBe(5);
    expect(diasDescansoVacacion('2026-12-14', '2026-12-14', 3)).toBe(0);
  });

  it('nóminas en borrador y su aviso', () => {
    const refs = nominasEnBorrador([
      { ref: 'NOM-1', status: 1, dias: '3' },
      { ref: 'NOM-1', status: 1, dias: '2' },
      { ref: 'NOM-2', status: 2, dias: '5' },
      { ref: null, status: 1, dias: '1' },
    ]);
    expect(refs).toEqual(['NOM-1']);
    expect(avisoBorrador(refs, 'la incluía.')).toBe(' La nómina en borrador NOM-1 la incluía.');
    expect(avisoBorrador([], 'x')).toBe('');
  });

  it('pesos como en las tarjetas', () => {
    expect(pesosTexto(d('1234567.5'))).toBe('$1.234.568');
    expect(pesosTexto(d('0'))).toBe('$0');
    expect(pesosTexto(d('999'))).toBe('$999');
  });
});

describe('Vacaciones: liquidación del anticipo', () => {
  const empleado = {
    salario: d('1500000'),
    tipoContrato: 104,
    tipoContratoTexto: 'término indefinido',
    pensionado: false,
    pensionadoDescuentaSalud: false,
  };
  const base = {
    valor: d('500000'),
    diasDescanso: 4,
    retencion: d('0'),
    empleado,
    smmlv: d('1423500'),
    tasas: { salud: '0.04', pension: '0.04' },
  };

  it('valor + domingos/festivos, descuentos, neto y aportes', () => {
    const r = liquidarAnticipo(base);
    if ('error' in r) throw new Error(r.error);
    expect(r.valorDescanso.toString()).toBe('200000');
    expect(r.total.toString()).toBe('700000');
    expect(r.salud.toString()).toBe('28000');
    expect(r.pension.toString()).toBe('28000');
    expect(r.fondoSolidaridad.toString()).toBe('0');
    expect(r.neto.toString()).toBe('644000');
    expect(r.aportePensionEmpresa.toString()).toBe('84000');
    expect(r.aporteCaja.toString()).toBe('28000');
  });

  it('tasas configuradas como porcentaje y retención', () => {
    const r = liquidarAnticipo({
      ...base,
      retencion: d('10000'),
      tasas: { salud: '4', pension: '4' },
    });
    if ('error' in r) throw new Error(r.error);
    expect(r.salud.toString()).toBe('28000');
    expect(r.neto.toString()).toBe('634000');
  });

  it('tiempo parcial sin salud; pensionado sin pensión ni aporte de pensión', () => {
    const parcial = liquidarAnticipo({
      ...base,
      empleado: { ...empleado, tipoContratoTexto: 'tiempo parcial' },
    });
    if ('error' in parcial) throw new Error(parcial.error);
    expect(parcial.salud.toString()).toBe('0');
    const pensionado = liquidarAnticipo({
      ...base,
      empleado: { ...empleado, pensionado: true, pensionadoDescuentaSalud: true },
    });
    if ('error' in pensionado) throw new Error(pensionado.error);
    expect(pensionado.salud.toString()).toBe('28000');
    expect(pensionado.pension.toString()).toBe('0');
    expect(pensionado.aportePensionEmpresa.toString()).toBe('0');
  });

  it('Corrige Dolibarr: el aprendiz (107) no aporta salud ni pensión', () => {
    const r = liquidarAnticipo({ ...base, empleado: { ...empleado, tipoContrato: 107 } });
    if ('error' in r) throw new Error(r.error);
    expect(r.salud.toString()).toBe('0');
    expect(r.pension.toString()).toBe('0');
  });

  it('la retención no puede superar lo que queda', () => {
    expect(liquidarAnticipo({ ...base, retencion: d('700000') })).toEqual({
      error: 'La retención en la fuente no puede ser mayor que el valor a pagar.',
    });
  });
});
