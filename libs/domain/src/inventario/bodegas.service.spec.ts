import { diferencias } from './bodegas.service.js';

describe('diferencias de bodega', () => {
  it('valores legibles como la auditoría de integros', () => {
    const d = {
      ref: 'Norte',
      lugar: null,
      descripcion: null,
      idPadre: 2,
      estado: 2 as const,
      direccion: null,
      codigoPostal: null,
      ciudad: 'Cali',
      telefono: null,
    };
    expect(diferencias(null, d, { padre: 'Principal' })).toEqual([
      { campo: 'ref', etiqueta: 'Referencia', antes: '', despues: 'Norte' },
      { campo: 'fk_parent', etiqueta: 'Almacén padre', antes: '', despues: 'Principal' },
      {
        campo: 'statut',
        etiqueta: 'Estado',
        antes: '',
        despues: 'Abierto (solo movimientos internos)',
      },
      { campo: 'town', etiqueta: 'Ciudad', antes: '', despues: 'Cali' },
    ]);
    expect(
      diferencias(d, { ...d, estado: 0 }, { padre: 'Principal', padreAntes: 'Principal' }),
    ).toEqual([
      {
        campo: 'statut',
        etiqueta: 'Estado',
        antes: 'Abierto (solo movimientos internos)',
        despues: 'Cerrado',
      },
    ]);
  });
});
