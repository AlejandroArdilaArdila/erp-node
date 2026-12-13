import { colisiones, normalizarNivel, valoresPadre, variablePadre } from './subconsulta-modelo';

describe('Subconsulta (modelo)', () => {
  it('normaliza los niveles anidados', () => {
    expect(normalizarNivel({ columnas: ['a', 1], sql: 'S', subconsulta: { sql: 'T' } })).toEqual({
      columnas: ['a'],
      sql: 'S',
      subconsulta: { columnas: [], sql: 'T', subconsulta: null },
    });
    expect(normalizarNivel(null)).toBeNull();
  });

  it('variables $_PADRE_ y colisiones', () => {
    expect(variablePadre('Código cliente')).toBe('CODIGO_CLIENTE');
    expect(colisiones(['Total (%)', 'Total #', 'ref'])).toEqual([['Total (%)', 'Total #']]);
  });

  it('valores de la fila: columna, referencia oculta y fechas', () => {
    expect(
      valoresPadre(['ref', 's.rowid', 'fecha', 'nada'], {
        ref: 'FA1',
        __cdp_s_rowid: 7,
        fecha: new Date(2026, 11, 1),
      }),
    ).toEqual({ REF: 'FA1', S_ROWID: '7', FECHA: '2026-12-01', NADA: null });
  });
});
