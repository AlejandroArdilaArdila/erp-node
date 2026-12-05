import { celdaDestino } from './navegacion-celdas';

/** Tabla: fila 1 con una sede, fila 2 con reparto en dos sedes, fila 3 con una sede. */
function tabla(): HTMLTableElement {
  const t = document.createElement('table');
  t.innerHTML = `
    <tr id="f1"><td><input class="celda pedir" id="p1"></td><td><input class="celda negociado" id="n1"></td></tr>
    <tr id="f2"><td><input class="celda pedir" id="p2a"><input class="celda pedir" id="p2b"></td>
      <td><input class="celda negociado" id="n2"></td></tr>
    <tr id="f3"><td><input class="celda pedir" id="p3"></td><td><input class="celda negociado" id="n3"></td></tr>`;
  document.body.appendChild(t);
  return t;
}

const $ = (t: ParentNode, id: string) => t.querySelector<HTMLInputElement>(`#${id}`)!;
const ir = (t: HTMLTableElement, desde: string, key: string, shiftKey = false) =>
  celdaDestino($(t, desde), { key, shiftKey }, t)?.id ?? null;

describe('navegación entre casillas de compras sugeridas', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('flechas arriba y abajo recorren la columna Pedir, sede por sede', () => {
    const t = tabla();
    expect(ir(t, 'p1', 'ArrowDown')).toBe('p2a');
    expect(ir(t, 'p2a', 'ArrowDown')).toBe('p2b');
    expect(ir(t, 'p2b', 'ArrowDown')).toBe('p3');
    expect(ir(t, 'p3', 'ArrowUp')).toBe('p2b');
    expect(ir(t, 'p1', 'ArrowUp')).toBeNull();
    expect(ir(t, 'p3', 'ArrowDown')).toBeNull();
  });

  it('flechas arriba y abajo recorren la columna Precio negociado', () => {
    const t = tabla();
    expect(ir(t, 'n1', 'ArrowDown')).toBe('n2');
    expect(ir(t, 'n3', 'ArrowUp')).toBe('n2');
  });

  it('Enter baja por la misma columna y Mayús+Enter sube', () => {
    const t = tabla();
    expect(ir(t, 'p1', 'Enter')).toBe('p2a');
    expect(ir(t, 'n2', 'Enter')).toBe('n3');
    expect(ir(t, 'n2', 'Enter', true)).toBe('n1');
  });

  it('derecha e izquierda pasan entre cantidad y precio negociado de la misma fila', () => {
    const t = tabla();
    expect(ir(t, 'p1', 'ArrowRight')).toBe('n1');
    expect(ir(t, 'p2b', 'ArrowRight')).toBe('n2');
    expect(ir(t, 'n2', 'ArrowLeft')).toBe('p2a');
    expect(ir(t, 'p1', 'ArrowLeft')).toBeNull();
    expect(ir(t, 'n1', 'ArrowRight')).toBeNull();
  });

  it('salta las casillas deshabilitadas y no maneja otras teclas', () => {
    const t = tabla();
    $(t, 'p2a').disabled = true;
    $(t, 'p2b').disabled = true;
    expect(ir(t, 'p1', 'ArrowDown')).toBe('p3');
    expect(ir(t, 'p1', 'Tab')).toBeNull();
  });

  it('en la orden por línea el precio negociado va antes: derecha a la cantidad, izquierda al precio', () => {
    const t = document.createElement('table');
    t.innerHTML = `
      <tr><td><input class="celda negociado" id="n1"></td><td><input class="celda pedir" id="p1"></td></tr>
      <tr><td><input class="celda negociado" id="n2"></td><td><input class="celda pedir" id="p2"></td></tr>`;
    document.body.appendChild(t);
    expect(ir(t, 'n1', 'ArrowRight')).toBe('p1');
    expect(ir(t, 'p1', 'ArrowLeft')).toBe('n1');
    expect(ir(t, 'p1', 'ArrowRight')).toBeNull();
    expect(ir(t, 'n2', 'ArrowLeft')).toBeNull();
    expect(ir(t, 'p1', 'Enter')).toBe('p2');
  });
});
