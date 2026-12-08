import {
  aplicaEnPeriodo,
  bonosVigentes,
  deduccionesVigentes,
  fechaPeriodoIso,
  periodoDeNomina,
  rangoVigencia,
  valorConcepto,
  valorMoneda,
} from './conceptos.js';
import type { DeduccionFila } from './conceptos.repositorio.js';

describe('Conceptos de nómina: reglas', () => {
  it('período de la nómina en dd/mm/aaaa (_periodoVigenciaRequest)', () => {
    expect(fechaPeriodoIso('1/12/2026')).toBe('2026-12-01');
    expect(fechaPeriodoIso('31/02/2026')).toBeNull();
    expect(fechaPeriodoIso('2026-12-01')).toBeNull();
    expect(periodoDeNomina({ inicioPeriodo: '01/12/2026', finPeriodo: '15/12/2026' })).toEqual([
      '2026-12-01',
      '2026-12-15',
    ]);
    // Si falta uno se usa el otro
    expect(periodoDeNomina({ finPeriodo: '15/12/2026' })).toEqual(['2026-12-15', '2026-12-15']);
    expect(periodoDeNomina({})).toBeNull();
  });

  it('rango de vigencia: ordenado; sin período, hoy (Liquidador::rangoVigencia)', () => {
    expect(rangoVigencia(null, '2026-12-08')).toEqual(['2026-12-08', '2026-12-08']);
    expect(rangoVigencia(['2026-12-31', '2026-12-01'], 'x')).toEqual(['2026-12-01', '2026-12-31']);
  });

  it('la vigencia se solapa con el período (_aplicaEnPeriodo)', () => {
    const p: [string, string] = ['2026-12-01', '2026-12-31'];
    expect(aplicaEnPeriodo(null, null, p)).toBe(true);
    expect(aplicaEnPeriodo('2026-12-31', null, p)).toBe(true);
    expect(aplicaEnPeriodo('2027-01-01', null, p)).toBe(false);
    expect(aplicaEnPeriodo(null, '2026-11-30', p)).toBe(false);
    expect(aplicaEnPeriodo('2027-01-01', null, null)).toBe(true);
  });

  it('valores: decimales no negativos a 2 decimales; pesos con puntos de miles', () => {
    expect(valorConcepto('150000.555')?.toString()).toBe('150000.56');
    expect(valorConcepto(0)?.toString()).toBe('0');
    expect(valorConcepto('-1')).toBeNull();
    expect(valorConcepto('abc')).toBeNull();
    expect(valorConcepto(null)).toBeNull();
    expect(valorMoneda('$ 1.234.567,50')?.toString()).toBe('1234567.5');
    expect(valorMoneda('120000')?.toString()).toBe('120000');
    // Corrige Dolibarr: un número de JSON no se lee como pesos con puntos de miles
    expect(valorMoneda(1500.5)?.toString()).toBe('1500.5');
    expect(valorMoneda('')?.toString()).toBe('0');
  });

  it('bonos vigentes: dos vigencias del mismo bono se suman (getListBonuses)', () => {
    const r = bonosVigentes([
      { id: 5, label: 'Rodamiento', cuenta: null, valor: '100000.00' },
      { id: 6, label: 'Alimentación', cuenta: '510527', valor: '50000.50' },
      { id: 5, label: 'Rodamiento', cuenta: null, valor: '20000.00' },
    ]);
    expect(r.suma.toString()).toBe('170000.5');
    expect(r.lista['5']).toEqual({
      rowid: 5,
      label: 'Rodamiento',
      value: '120000',
      valueSet: '120000',
      cuenta_contable: '',
    });
    expect(r.lista['6']?.cuenta_contable).toBe('510527');
  });

  it('deducciones vigentes: asignadas, globales y antiguas (getRetListAdditional)', () => {
    const fila = (o: Partial<DeduccionFila>): DeduccionFila => ({
      id: 1,
      global: '0',
      idUsuario: null,
      label: 'x',
      cuenta: null,
      valor: '0',
      valorAsignado: null,
      fechaInicio: null,
      fechaFin: null,
      ...o,
    });
    const r = deduccionesVigentes(
      [
        fila({ id: 4, valor: '30000', valorAsignado: '25000.00', fechaInicio: '2026-12-01' }),
        fila({ id: 4, valor: '30000', valorAsignado: '5000.00' }),
        fila({ id: 9, valor: '1', valorAsignado: '10000.00', cuenta: '237030' }),
      ],
      // value del catálogo es texto: se toma como (float) de PHP
      [fila({ id: 2, global: '1', valor: '12000abc', fechaInicio: '2026-01-01' })],
      [fila({ id: 9, valor: '99' }), fila({ id: 3, idUsuario: '3', valor: '1000' })],
      new Map([[9, 'Cobro del saldo del viático V-1']]),
      new Map([['237030', 'Retenciones']]),
    );
    expect(r.sum).toBe('53000');
    expect(r.aResult['4']).toMatchObject({
      value: '30000',
      valueSet: '30000',
      fecha_inicio: '2026-12-01',
      bloqueo: '',
    });
    expect(r.aResult['9']).toMatchObject({
      valueSet: '10000',
      bloqueo: 'Cobro del saldo del viático V-1',
      cuenta_nombre: 'Retenciones',
    });
    expect(r.aResult['2']).toMatchObject({ valueSet: '12000', fecha_inicio: null });
    expect(r.aResult['2']).not.toHaveProperty('bloqueo');
    expect(r.aResult['3']?.valueSet).toBe('1000');
  });
});
