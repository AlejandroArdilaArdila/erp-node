import { inicialProductoXml } from './producto-desde-xml';

describe('inicialProductoXml', () => {
  it('código válido como referencia; EAN también como código de barras', () => {
    expect(inicialProductoXml({ codigo: ' 7701234567890 ', descripcion: ' Jugo caja ' }, false)).toEqual({
      tipo: 0,
      ref: '7701234567890',
      nombre: 'Jugo caja',
      codigosBarras: ['7701234567890'],
      enCompra: true,
    });
    expect(inicialProductoXml({ codigo: 'G400', descripcion: 'Gaseosa' }, false)).toMatchObject({
      ref: 'G400',
      codigosBarras: [],
    });
  });

  it('código con espacios o vacío: sin referencia (la escribe el usuario); servicio sin barras', () => {
    expect(inicialProductoXml({ codigo: 'AB 12', descripcion: 'x' }, false).ref).toBe('');
    expect(inicialProductoXml({ codigo: '', descripcion: 'x' }, false).ref).toBe('');
    expect(inicialProductoXml({ codigo: '7701234567890', descripcion: 'Flete' }, true)).toMatchObject({
      tipo: 1,
      codigosBarras: [],
    });
  });
});
