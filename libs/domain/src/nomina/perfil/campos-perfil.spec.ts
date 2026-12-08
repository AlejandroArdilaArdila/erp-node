import { BadRequestException } from '@nestjs/common';
import { CAMPOS_PERFIL, valorCampo } from './campos-perfil.js';

const v = (campo: string, valor: unknown) => valorCampo(campo, CAMPOS_PERFIL[campo], valor);

describe('campos del perfil de nómina', () => {
  it('casillas 1 / 0 como api_perfil', () => {
    expect(v('withholdingaply', true)).toBe('1');
    expect(v('pensionado', '1')).toBe('1');
    expect(v('libranza', 0)).toBe('0');
    expect(v('notlivefar', '')).toBe('0');
    expect(() => v('libranza', 'quizá')).toThrow(BadRequestException);
  });

  it('salario: decimal exacto, nunca negativo', () => {
    expect(v('salary', 3500000)).toBe('3500000');
    expect(v('salary', '3500000.50')).toBe('3500000.5');
    expect(v('salary', null)).toBeNull();
    expect(() => v('salary', '-1')).toThrow(BadRequestException);
    expect(() => v('salary', 'mucho')).toThrow(BadRequestException);
  });

  it('fecha de ingreso desde marca de tiempo, dd/mm/aaaa o aaaa-mm-dd', () => {
    expect(v('fechaingreso', Math.floor(new Date(2019, 9, 12).getTime() / 1000))).toBe(
      '2019-10-12',
    );
    expect(v('fechaingreso', '5/3/2020')).toBe('2020-03-05');
    expect(v('fechaingreso', '2020-03-15')).toBe('2020-03-15');
  });

  it('Corrige Dolibarr: fecha vacía es NULL e inválida es 400 (no "--")', () => {
    expect(v('fechaingreso', '')).toBeNull();
    expect(() => v('fechaingreso', '31/02/2020')).toThrow(BadRequestException);
  });

  it('Corrige Dolibarr: un entero vacío es NULL (no "" en una columna INT)', () => {
    expect(v('semana_habil', '')).toBeNull();
    expect(v('dias_parcial', 15)).toBe('15');
    expect(() => v('semana_habil', '2; DROP')).toThrow(BadRequestException);
  });

  it('Corrige Dolibarr: "ica" se guarda en ica_percent; fk_soc en fk_societe', () => {
    expect(CAMPOS_PERFIL.ica).toMatchObject({ columna: 'ica_percent' });
    expect(CAMPOS_PERFIL.fk_soc).toMatchObject({ columna: 'fk_societe' });
  });

  it('Corrige Dolibarr: solo campos de la lista (antes cualquier columna, inyección SQL)', () => {
    expect(Object.hasOwn(CAMPOS_PERFIL, 'pin_admin')).toBe(false);
    expect(Object.hasOwn(CAMPOS_PERFIL, 'liquidation_status')).toBe(false);
  });

  it('opciones de listas: vacío como "" (igual que api_perfil)', () => {
    expect(v('eps', '')).toBe('');
    expect(v('eps', 41)).toBe('41');
  });
});
