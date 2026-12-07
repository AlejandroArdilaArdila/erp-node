import {
  dineroAuditoria,
  diferencias,
  fechaAuditoria,
  numeroAuditoria,
  textoEventoAuditoria,
  tituloEvento,
} from './presupuesto-auditoria.js';

// Textos tomados de la ficha de cotizaciones de integros (comparar-presupuestos.mts).
describe('auditoría de cotizaciones (integros)', () => {
  it('formatos de los valores', () => {
    expect(dineroAuditoria('52202.94')).toBe('52.202,94');
    expect(dineroAuditoria('2950')).toBe('2.950,00');
    expect(numeroAuditoria('19.0000')).toBe('19');
    expect(fechaAuditoria('2026-12-22 12:00:00')).toBe('22/12/2026');
  });

  it('diferencias en el orden de las fotos y sin los iguales', () => {
    const antes = new Map([
      ['datep', { etiqueta: 'Fecha de la cotización', valor: '07/12/2026' }],
      ['ref', { etiqueta: 'Referencia', valor: '(PROV1)' }],
    ]);
    const despues = new Map([
      ['datep', { etiqueta: 'Fecha de la cotización', valor: '08/12/2026' }],
      ['ref', { etiqueta: 'Referencia', valor: '(PROV1)' }],
    ]);
    expect(diferencias(antes, despues)).toEqual([
      {
        campo: 'datep',
        etiqueta: 'Fecha de la cotización',
        antes: '07/12/2026',
        despues: '08/12/2026',
      },
    ]);
  });

  it('evento propio: "modificada (Cotización)" o el título de la línea', () => {
    const fecha = [
      {
        campo: 'datep',
        etiqueta: 'Fecha de la cotización',
        antes: '07/12/2026',
        despues: '08/12/2026',
      },
    ];
    expect(
      textoEventoAuditoria({ ref: '(PROV1)', refCliente: null }, fecha, false, 'ficha'),
    ).toEqual({
      etiqueta: 'Cotización (PROV1) modificada (Cotización)',
      nota: 'Cotización (PROV1)\nPestaña: Cotización\nFecha de la cotización: 07/12/2026 -> 08/12/2026',
    });
    const quitada = [
      {
        campo: 'linea_4_producto',
        etiqueta: 'Línea 4 (13) - Producto',
        antes: '13 - Brócoli',
        despues: '',
      },
    ];
    expect(tituloEvento(quitada)).toBe('línea eliminada');
    expect(
      textoEventoAuditoria({ ref: '(PROV1)', refCliente: 'OC-1' }, quitada, false, 'ficha')
        .etiqueta,
    ).toBe('Cotización (PROV1): línea eliminada');
    expect(
      textoEventoAuditoria({ ref: '(PROV1)', refCliente: 'OC-1' }, quitada, false, 'notas').nota,
    ).toContain(
      'Cotización (PROV1) - OC-1\nPestaña: Notas\nLínea 4 (13) - Producto: 13 - Brócoli -> (vacío)',
    );
  });
});
