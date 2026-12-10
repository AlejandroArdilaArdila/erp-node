import { nombreDeArchivo } from './descargar-archivo';

describe('nombreDeArchivo', () => {
  it('lee filename="…"', () => {
    expect(nombreDeArchivo('attachment; filename="nominas.zip"')).toBe('nominas.zip');
  });
  it("lee filename*=UTF-8''… (con tildes)", () => {
    expect(nombreDeArchivo("attachment; filename*=UTF-8''n%C3%B3mina%20junio.pdf")).toBe(
      'nómina junio.pdf',
    );
  });
  it('sin nombre: archivo', () => {
    expect(nombreDeArchivo(null)).toBe('archivo');
    expect(nombreDeArchivo('attachment')).toBe('archivo');
  });
});
