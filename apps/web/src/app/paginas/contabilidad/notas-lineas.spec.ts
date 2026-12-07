import { describe, expect, it } from 'vitest';
import { aEntrada, centavos, deCentavos, lineaVacia, totalesLineas } from './notas-lineas';

describe('notas-lineas', () => {
  it('suma en centavos exactos', () => {
    expect(centavos('100.5')).toBe(10050n);
    expect(centavos('')).toBe(0n);
    expect(deCentavos(-1230n)).toBe('-12.30');
    const t = totalesLineas([
      { debito: '0.1', credito: '' },
      { debito: '0.2', credito: '' },
      { debito: '', credito: '0.3' },
    ]);
    expect(t).toEqual({ debito: '0.30', credito: '0.30', diferencia: '0.00', cuadra: true });
    expect(totalesLineas([{ debito: '', credito: '' }]).cuadra).toBe(false);
  });

  it('arma la entrada sin filas vacías y con la empresa sin tercero', () => {
    const vacia = lineaVacia('Empresa');
    const llena = { ...lineaVacia('Empresa'), cuenta: '510506', detalle: 'x', debito: '5' };
    const e = aEntrada('2026-10-15', '', [llena, vacia]);
    expect(e.lineas).toEqual([
      {
        cuenta: '510506',
        tipoTercero: 0,
        idTercero: 0,
        idCentroCostos: null,
        base: '0',
        detalle: 'x',
        descripcion: '',
        debito: '5',
        credito: '0',
        idBanco: null,
      },
    ]);
    const conBanco = { ...llena, cuenta: '11050501', idBanco: '9' };
    expect(aEntrada('2026-10-15', '', [conBanco]).lineas[0]?.idBanco).toBe(9);
  });
});
