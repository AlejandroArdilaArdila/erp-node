import {
  asignarCodigos,
  DetectorShift,
  resolverConflictos,
  teclaDeEvento,
  TOQUE_SHIFT_MS,
} from './atajos-logica';

const tecla = (key: string, extra: Partial<KeyboardEventInit & { repeat: boolean }> = {}) => ({
  key,
  repeat: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...extra,
});

describe('atajos de teclado', () => {
  it('un toque de Shift solo abre; Shift+letra, Shift sostenido o Shift+clic no', () => {
    const d = new DetectorShift();
    d.abajo(tecla('Shift'), 0);
    expect(d.arriba(tecla('Shift'), 120)).toBe(true);

    d.abajo(tecla('Shift'), 0);
    d.abajo(tecla('A'), 50);
    expect(d.arriba(tecla('Shift'), 100)).toBe(false);

    d.abajo(tecla('Shift'), 0);
    expect(d.arriba(tecla('Shift'), TOQUE_SHIFT_MS + 1)).toBe(false);

    d.abajo(tecla('Shift'), 0);
    d.clic();
    expect(d.arriba(tecla('Shift'), 100)).toBe(false);

    d.abajo(tecla('Shift', { ctrlKey: true }), 0);
    expect(d.arriba(tecla('Shift'), 100)).toBe(false);
  });

  it('la tecla del evento sale de code (igual con Shift) y solo letras o números', () => {
    expect(teclaDeEvento({ key: 'n', code: 'KeyN' })).toBe('N');
    expect(teclaDeEvento({ key: '!', code: 'Digit1' })).toBe('1');
    expect(teclaDeEvento({ key: 'ñ', code: 'Semicolon' })).toBe('Ñ');
    expect(teclaDeEvento({ key: 'Enter', code: 'Enter' })).toBeNull();
  });

  it('con teclas repetidas gana la capa de arriba y luego el primero registrado', () => {
    const r = resolverConflictos([
      { tecla: 'N', capa: 1, orden: 1, valor: 'nuevo de la grilla' },
      { tecla: 'N', capa: 0, orden: 5, valor: 'nuevo del panel' },
      { tecla: 'R', capa: 1, orden: 2, valor: 'recargar' },
      { tecla: 'R', capa: 1, orden: 3, valor: 'recargar otra' },
    ]);
    expect(r.map((c) => c.valor)).toEqual(['nuevo del panel', 'recargar']);
  });
});

describe('códigos automáticos', () => {
  it('usa la inicial de la etiqueta si está libre; si no, otra letra suya o una libre', () => {
    expect(asignarCodigos(new Set(['G']), ['Guardar', 'Cancelar', 'Correo', 'Ñandú'])).toEqual([
      'U',
      'C',
      'O',
      'N',
    ]);
  });

  it('con más acciones que signos libres, todas llevan dos sin chocar con las de uno', () => {
    const etiquetas = Array.from({ length: 40 }, (_, i) => `Campo ${i}`);
    const c = asignarCodigos(new Set(['A']), etiquetas);
    expect(c.every((x) => x.length === 2 && !x.startsWith('A'))).toBe(true);
    expect(new Set(c).size).toBe(40);
    expect(c[0]).toBe('C0'); // Inicial de la etiqueta y luego la de su otra palabra.
  });
});
