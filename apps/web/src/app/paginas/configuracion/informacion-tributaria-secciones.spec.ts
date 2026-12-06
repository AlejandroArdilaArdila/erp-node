import { describe, expect, it } from 'vitest';
import {
  datosDeFormulario,
  faltante,
  filtrar,
  SECCIONES_TRIBUTARIAS,
} from './informacion-tributaria-secciones';

const def = (clave: string) => SECCIONES_TRIBUTARIAS.find((s) => s.clave === clave)!;

describe('formularios de información tributaria', () => {
  it('ReteICA: números con coma, opcionales vacíos como null', () => {
    const d = def('reteica');
    expect(
      datosDeFormulario(d.campos, {
        idCiudad: '169',
        agrupacion: '0',
        tarifa: '9,66',
        baseUvt: '',
        cuentaVenta: '',
        cuentaCompra: '2368',
      }),
    ).toEqual({
      idCiudad: 169,
      agrupacion: 0,
      tarifa: 9.66,
      baseUvt: null,
      cuentaVenta: null,
      cuentaCompra: '2368',
    });
  });

  it('avisa el primer obligatorio vacío', () => {
    const d = def('uvt');
    expect(faltante(d.campos, { anio: '2026', valor: '' })?.etiqueta).toBe('Valor');
    expect(faltante(d.campos, { anio: '2026', valor: '52000' })).toBeNull();
  });

  it('busca en las columnas visibles', () => {
    const d = def('ciiu');
    const filas = [
      { id: 1, codigo: '4711', descripcion: 'Comercio al por menor', agrupacion: 2 },
      { id: 2, codigo: '0081', descripcion: 'Personas naturales', agrupacion: 201 },
    ];
    expect(filtrar(d, filas, 'COMERCIO').map((f) => f.id)).toEqual([1]);
    expect(filtrar(d, filas, '0081').map((f) => f.id)).toEqual([2]);
    expect(filtrar(d, filas, '  ')).toHaveLength(2);
  });

  it('el formulario de una fila muestra decimales con coma', () => {
    const d = def('ica');
    const v = d.formulario({ id: 1, tarifa: '4.14', actividad: 'Industrial' }, {} as never);
    expect(v['tarifa']).toBe('4,14');
  });
});
