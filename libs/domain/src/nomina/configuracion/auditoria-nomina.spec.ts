import {
  diferencias,
  dineroNomina,
  fechaNomina,
  type Foto,
  numeroAuditoria,
  poner,
} from './auditoria-nomina.js';

describe('formatos de la auditoría de nómina (como el PHP)', () => {
  it.each([
    ['1234567', '$ 1.234.567'],
    ['1234567.00', '$ 1.234.567'],
    ['175000.50', '$ 175.000,50'],
    ['0.005', '$ 0,01'],
    ['abc', '$ 0'],
    [null, ''],
    ['', ''],
  ])('nominaViaticosDinero(%j)', (v, esperado) => {
    expect(dineroNomina(v)).toBe(esperado);
  });

  it.each([
    ['150000.00', '150000'],
    ['8.330', '8.33'],
    ['-0', '0'],
    [null, ''],
  ])('integrosAuditoriaNumero(%j)', (v, esperado) => {
    expect(numeroAuditoria(v)).toBe(esperado);
  });

  it('nominaViaticosFecha', () => {
    expect(fechaNomina('2026-03-01')).toBe('01/03/2026');
    expect(fechaNomina('0000-00-00')).toBe('');
    expect(fechaNomina(null)).toBe('');
  });

  it('diferencias: recorta, ignora lo igual y lo que falta vale vacío', () => {
    const antes: Foto = new Map();
    const despues: Foto = new Map();
    poner(antes, 'a', 'A', ' 1 ');
    poner(despues, 'a', 'A', '1');
    poner(antes, 'b', 'B', 'x');
    poner(despues, 'c', 'C', 'nuevo');
    expect(diferencias(antes, despues)).toEqual([
      { campo: 'b', etiqueta: 'B', antes: 'x', despues: '' },
      { campo: 'c', etiqueta: 'C', antes: '', despues: 'nuevo' },
    ]);
  });
});
