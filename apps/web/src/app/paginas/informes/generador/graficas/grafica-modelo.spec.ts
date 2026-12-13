import {
  aNumero,
  claseGrafica,
  columnasNumericas,
  datosGrafica,
  type Grafica,
  graficaNueva,
  normalizarGraficas,
} from './grafica-modelo';

const base: Grafica = {
  titulo: 'Ventas',
  tipo: 'column',
  categoria: 'vendedor',
  series: ['total'],
  mostrarValores: false,
  mostrarEnInforme: false,
};

const filas = [
  { vendedor: 'Ana', total: '1.000,50', cant: 2 },
  { vendedor: 'Luis', total: 300, cant: 1 },
  { vendedor: 'Ana', total: '200', cant: 5 },
  { vendedor: null, total: 10, cant: 'x' },
];

describe('Gráficas del generador', () => {
  it('lee números con formato local', () => {
    expect(aNumero('1.234,56')).toBe(1234.56);
    expect(aNumero('1,234.56')).toBe(1234.56);
    expect(aNumero('1,234')).toBe(1234);
    expect(aNumero('12,5')).toBe(12.5);
    expect(aNumero('$ 1.000.000')).toBe(1000000);
    expect(aNumero('abc')).toBeNull();
    expect(aNumero('')).toBeNull();
  });

  it('detecta las columnas numéricas (80 %)', () => {
    expect(columnasNumericas(['vendedor', 'total', 'cant'], filas)).toEqual(['total']);
  });

  it('agrupa por categoría y suma (sin repetir categorías)', () => {
    const d = datosGrafica(base, filas);
    expect(d.series[0].puntos).toEqual([
      { x: 'Ana', y: 1200.5 },
      { x: 'Luis', y: 300 },
      { x: '(vacío)', y: 10 },
    ]);
  });

  it('torta usa una sola serie; sin categoría, un punto por fila', () => {
    const d = datosGrafica(
      { ...base, tipo: 'pie', categoria: '', series: ['total', 'cant'] },
      filas,
    );
    expect(d.series).toHaveLength(1);
    expect(d.series[0].puntos[1]).toEqual({ x: 'total #2', y: 300 });
  });

  it('dispersión: pares X/Y sin agrupar', () => {
    const d = datosGrafica({ ...base, tipo: 'scatter', categoria: 'cant' }, filas);
    expect(d.series[0].puntos.slice(0, 2)).toEqual([
      { x: 2, y: 1000.5 },
      { x: 1, y: 300 },
    ]);
    expect(d.series[0].puntos[3]).toEqual({ x: 3, y: 10 });
  });

  it('clases: 3D solo en columnas, barras, torta y dona', () => {
    expect(claseGrafica('column3d')).toMatchObject({ tresD: true, serie: 'Column' });
    expect(claseGrafica('area3d')).toMatchObject({ tresD: false, serie: 'Area' });
    expect(claseGrafica('pie-donut3d')).toMatchObject({ circular: true, dona: true, tresD: true });
  });

  it('normaliza lo guardado y arma una nueva con columnas sugeridas', () => {
    expect(normalizarGraficas([{ tipo: 'raro', series: ['a', 1] }, null])).toEqual([
      { ...base, titulo: 'Gráfica 1', categoria: '', series: ['a'] },
    ]);
    expect(graficaNueva(2, ['vendedor', 'total', 'cant'], filas)).toMatchObject({
      titulo: 'Gráfica 2',
      categoria: 'vendedor',
      series: ['total'],
    });
  });
});
