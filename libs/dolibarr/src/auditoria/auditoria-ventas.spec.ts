import {
  diferenciasAuditoria,
  fotoExtrasAuditoria,
  opcionesSelectExtra,
  tituloVentas,
} from './auditoria-ventas.js';

// Vectores de la base real (llx_extrafields.param) y del motor de integros (ventas_tabs_cambios.lib.php).
describe('opciones de un campo adicional select', () => {
  it('lee el param serializado de PHP por largo en bytes', () => {
    expect(
      opcionesSelectExtra(
        'a:1:{s:7:"options";a:3:{i:1;s:17:"Productos basicos";i:2;s:18:"Eventos especiales";i:3;s:27:"Bolsa Nacional Agropecuaria";}}',
      ),
    ).toEqual({
      1: 'Productos basicos',
      2: 'Eventos especiales',
      3: 'Bolsa Nacional Agropecuaria',
    });
    expect(opcionesSelectExtra('a:1:{s:7:"options";a:1:{s:2:"x;";s:6:"a";bñ";}}')).toEqual({
      'x;': 'a";bñ',
    });
    expect(opcionesSelectExtra(null)).toBeUndefined();
  });

  it('la foto muestra la etiqueta de la opción (Tipo de orden del pedido)', () => {
    const f = new Map();
    fotoExtrasAuditoria(
      f,
      [
        {
          nombre: 'tipo',
          etiqueta: 'Tipo de orden',
          tipo: 'select',
          visible: true,
          calculado: false,
          opciones: { 1: 'Productos basicos' },
        },
      ],
      { valores: { tipo: '1', contact_id: '0' }, etiquetas: {} },
      'options_',
    );
    expect([...f.entries()]).toEqual([
      ['options_tipo', { etiqueta: 'Tipo de orden', valor: 'Productos basicos' }],
      ['options_contact_id', { etiqueta: 'Contact id', valor: '0' }],
    ]);
  });
});

describe('título del evento', () => {
  const pedido = { titulos: { Validado: 'validado' }, femenino: false };
  it('documento vinculado y estado', () => {
    const vinculo = diferenciasAuditoria(
      new Map([['ref', { etiqueta: 'Referencia', valor: '(PROV)' }]]),
      new Map([
        ['ref', { etiqueta: 'Referencia', valor: '(PROV1)' }],
        ['vinculo_2', { etiqueta: 'Documento vinculado', valor: 'Cotización PR2612-0001' }],
      ]),
    );
    expect(tituloVentas(vinculo, pedido)).toBe('documento vinculado (Cotización PR2612-0001)');
    expect(
      tituloVentas(
        [{ campo: 'facturado', etiqueta: 'Facturado', antes: 'No', despues: 'Sí' }],
        pedido,
      ),
    ).toBe('clasificado como facturado');
    expect(
      tituloVentas([{ campo: 'correo_9', etiqueta: 'Correo', antes: '', despues: 'x' }], {
        titulos: {},
        femenino: true,
      }),
    ).toBe('enviada por correo');
  });
});
