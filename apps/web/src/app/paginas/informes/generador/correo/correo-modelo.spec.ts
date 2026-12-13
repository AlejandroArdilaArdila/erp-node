import {
  columnasCorreo,
  correosDeColumna,
  esCorreo,
  normalizarCorreo,
  separarCorreos,
} from './correo-modelo';

describe('correo-modelo', () => {
  it('normaliza lo guardado: PDF por defecto, correos válidos sin repetir y cuerpo HTML a texto', () => {
    expect(normalizarCorreo(undefined)).toEqual({
      asunto: '',
      cuerpo: '',
      enviarPdf: true,
      principal: [],
      cc: '',
    });
    const c = normalizarCorreo({
      asunto: 'Ventas',
      cuerpo: '<p>Hola&nbsp;equipo</p><p>Total: $_total</p>',
      enviarPdf: false,
      principal: ['a@b.co', 'a@b.co', 'malo', 3],
      cc: 'x@y.co',
    });
    expect(c.cuerpo).toBe('Hola equipo\nTotal: $_total');
    expect(c.principal).toEqual(['a@b.co']);
    expect(c.enviarPdf).toBe(false);
  });

  it('separa lo escrito en válidos e inválidos', () => {
    expect(separarCorreos('a@b.co; c@d.co , nada')).toEqual({
      validos: ['a@b.co', 'c@d.co'],
      invalidos: ['nada'],
    });
    expect(esCorreo('sin@punto')).toBe(false);
  });

  it('detecta columnas de correo por nombre o por contenido y saca los distintos', () => {
    const filas = [
      { cliente: 'A', email: 'a@b.co', contacto: 'x@y.co' },
      { cliente: 'B', email: 'A@b.co; c@d.co', contacto: 'n/a' },
      { cliente: 'C', email: '', contacto: 'z@y.co' },
    ];
    expect(columnasCorreo(['cliente', 'email', 'contacto'], filas)).toEqual([
      { nombre: 'email', cantidad: 2 },
      { nombre: 'contacto', cantidad: 2 },
    ]);
    expect(correosDeColumna(filas, 'email')).toEqual(['a@b.co', 'c@d.co']);
  });
});
