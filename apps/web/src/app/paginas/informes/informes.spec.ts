import { aplanarComparativo, aplanarMeses } from './definiciones-compras';
import { columnasComparativo, conNuevo } from './definiciones-ventas';
import { formatear } from './formato-informe';

describe('formato de los informes', () => {
  it('pesos: sin centavos los omite y con centavos muestra siempre dos', () => {
    expect(formatear('moneda', '1234.00')).toMatch(/^\$\s1\.234$/);
    expect(formatear('moneda', '6976769.2')).toMatch(/^\$\s6\.976\.769,20$/);
    expect(formatear('moneda', null)).toBe('');
  });

  it('año sin separador de miles y porcentaje con dos decimales', () => {
    expect(formatear('anio', 2026)).toBe('2026');
    expect(formatear('porcentaje', '12.5')).toBe('12,50 %');
    expect(formatear('porcentaje', 'Nuevo')).toBe('Nuevo');
  });
});

describe('comparativos año vs año', () => {
  it('compras: aplana años, meses y variación a los campos de filtro', () => {
    const r = aplanarComparativo({
      filas: [
        {
          id: 1,
          nombre: 'A',
          anios: { '2026': '10', '2025': '5' },
          meses: { '2026-3': '4', '2026-11': '6' },
          variacionPorcentual: null,
        },
      ],
      total: 1,
      totales: { anios: { '2026': '10' }, meses: {}, variacionPorcentual: '100.0' },
      anios: [2026, 2025],
      meses: [3, 11],
    });
    expect(r.filas[0]).toEqual({
      id: 1,
      nombre: 'A',
      anio2026: '10',
      anio2025: '5',
      anio2026mes3: '4',
      anio2026mes11: '6',
      variacion: 'Nuevo',
    });
    expect(r.totales).toEqual({ anio2026: '10', variacion: '100.0' });
  });

  it('compras mensuales: los meses anidados pasan a claves planas', () => {
    const r = aplanarMeses({
      filas: [{ proveedor: 'P', meses: { ene: '1', feb: '2' }, totalAnual: '3' }],
      total: 1,
      totales: { meses: { ene: '1', feb: '2' }, totalAnual: '3' },
    });
    expect(r.filas[0]).toEqual({ proveedor: 'P', ene: '1', feb: '2', totalAnual: '3' });
    expect(r.totales).toEqual({ ene: '1', feb: '2', totalAnual: '3' });
  });

  it('columnas: años de mayor a menor, meses si hay más de uno y variación con dos años', () => {
    const campos = columnasComparativo(
      { anios: [2026, 2025], meses: [3, 11] },
      'Mes',
      'variacion',
      'moneda',
    ).map((c) => c.campo);
    expect(campos).toEqual([
      'anio2026',
      'anio2026Mes3',
      'anio2026Mes11',
      'anio2025',
      'anio2025Mes3',
      'anio2025Mes11',
      'variacion',
    ]);
    expect(
      columnasComparativo({ anios: [2026], meses: [11] }, 'Mes', 'variacion', 'moneda').map(
        (c) => c.campo,
      ),
    ).toEqual(['anio2026']);
  });

  it('con un solo año no marca "Nuevo"', () => {
    const r = { filas: [{ variacion: null }], total: 1, anios: [2026] };
    expect(conNuevo(r, 'variacion')).toBe(r);
  });
});
