import type { FiltroColumna } from './filtros';
import {
  filtroSegmento,
  mismoFiltro,
  type OpcionRapida,
  opcionActiva,
  rangoSegmento,
  segmentoActivo,
} from './filtros-rapidos';

// Martes 8 de diciembre de 2026, 11:30 p. m. en hora local.
const HOY = new Date(2026, 11, 8, 23, 30);

describe('filtros rápidos de los listados', () => {
  it('segmentos de fecha en hora local, semana de lunes a domingo', () => {
    expect(rangoSegmento('hoy', HOY)).toEqual({ desde: '2026-12-08', hasta: '2026-12-08' });
    expect(rangoSegmento('semana', HOY)).toEqual({ desde: '2026-12-07', hasta: '2026-12-13' });
    expect(rangoSegmento('mes', HOY)).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' });
    expect(rangoSegmento('mes-anterior', HOY)).toEqual({ desde: '2026-11-01', hasta: '2026-11-30' });
    expect(rangoSegmento('trimestre', HOY)).toEqual({ desde: '2026-10-01', hasta: '2026-12-31' });
    expect(rangoSegmento('anio', HOY)).toEqual({ desde: '2026-01-01', hasta: '2026-12-31' });
    expect(rangoSegmento('todo', HOY)).toBeNull();
    // Domingo: la semana es la que termina ese día; enero: el mes anterior es diciembre del año pasado.
    expect(rangoSegmento('semana', new Date(2026, 11, 13))).toEqual({
      desde: '2026-12-07',
      hasta: '2026-12-13',
    });
    expect(rangoSegmento('mes-anterior', new Date(2027, 0, 15))).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-31',
    });
    expect(rangoSegmento('mes', new Date(2028, 1, 10))).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
    });
  });

  it('segmento activo: sin filtro, todo; un rango propio no es ninguno', () => {
    expect(segmentoActivo(undefined, HOY)).toBe('todo');
    expect(segmentoActivo(filtroSegmento('mes', HOY) ?? undefined, HOY)).toBe('mes');
    expect(segmentoActivo({ tipo: 'fecha', desde: '2026-12-02', hasta: null }, HOY)).toBeNull();
  });

  it('opción activa: coinciden todas sus columnas; las listas sin importar el orden', () => {
    const lista = (...valores: string[]): FiltroColumna => ({ tipo: 'lista', valores });
    const opciones: OpcionRapida[] = [
      { etiqueta: 'Todas', filtros: { tipo: null, estado: null } },
      { etiqueta: 'Notas crédito', filtros: { tipo: lista('nota_credito', 'nota_ajuste'), estado: null } },
      { etiqueta: 'Pendientes', filtros: { tipo: null, estado: lista('pendiente', 'parcial') } },
    ];
    expect(opcionActiva(opciones, new Map())?.etiqueta).toBe('Todas');
    expect(
      opcionActiva(opciones, new Map([['tipo', lista('nota_ajuste', 'nota_credito')]]))?.etiqueta,
    ).toBe('Notas crédito');
    expect(
      opcionActiva(opciones, new Map([['estado', lista('parcial', 'pendiente')], ['tercero', { tipo: 'texto', operador: 'contiene', valor: 'x' }]]))
        ?.etiqueta,
    ).toBe('Pendientes');
    expect(opcionActiva(opciones, new Map([['estado', lista('pagada')]]))).toBeNull();
    expect(mismoFiltro(null, undefined)).toBe(true);
  });
});
