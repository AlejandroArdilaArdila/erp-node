import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import { planSeparacion, raizCentroCosto } from './separar-centro-costo.js';

const centros = [
  { id: 1, idPadre: 0, titulo: 'Administración' },
  { id: 2, idPadre: 1, titulo: 'Contabilidad' },
  { id: 3, idPadre: 2, titulo: 'Tesorería' },
  { id: 4, idPadre: 0, titulo: 'Ventas' },
  { id: 5, idPadre: 99, titulo: 'Huérfano' },
];
const liquidacion = { id: 9, ref: 'NOM-2026-5-I', status: 1, idCentroCosto: 0 };
const fila = (id: number, cc: number, neto: string, nombre = `E${id}`) => ({
  id,
  idUsuario: 100 + id,
  nombre,
  idCentroCosto: cc,
  neto: Decimal.desdeTexto(neto),
});

describe('separar por centro de costo', () => {
  it('raíz del árbol; un padre que no existe deja el centro como raíz', () => {
    const padres = new Map(centros.map((c) => [c.id, c.idPadre]));
    expect(raizCentroCosto(3, padres)).toBe(1);
    expect(raizCentroCosto(4, padres)).toBe(4);
    expect(raizCentroCosto(5, padres)).toBe(5);
  });

  it('agrupa por centro raíz, ordenado, con la ref -CC y el neto exacto', () => {
    const p = planSeparacion({
      liquidacion,
      filas: [fila(1, 4, '100.10'), fila(2, 3, '200.20'), fila(3, 2, '0.05'), fila(4, 4, '1')],
      centros,
      existentes: new Map(),
    });
    expect(p.puede).toBe(true);
    expect(p.grupos).toEqual([
      {
        fk_cc: 1,
        titulo: 'Administración',
        ref: 'NOM-2026-5-I-CC1',
        empleados: 2,
        neto: '200.25',
        filas: [2, 3],
      },
      {
        fk_cc: 4,
        titulo: 'Ventas',
        ref: 'NOM-2026-5-I-CC4',
        empleados: 2,
        neto: '101.1',
        filas: [1, 4],
      },
    ]);
  });

  it('errores: validada, ya de un centro, empleados sin centro y centro con liquidación propia', () => {
    const base = { filas: [], centros, existentes: new Map() };
    expect(planSeparacion({ ...base, liquidacion: { ...liquidacion, status: 2 } }).errores).toEqual(
      ['La liquidación ya está validada: no se puede separar.'],
    );
    expect(
      planSeparacion({ ...base, liquidacion: { ...liquidacion, idCentroCosto: 4 } }).errores,
    ).toEqual(['La liquidación ya es de un centro de costo.']);
    expect(planSeparacion({ ...base, liquidacion }).errores).toEqual([
      'La liquidación no tiene empleados.',
    ]);
    const p = planSeparacion({
      liquidacion,
      filas: [fila(1, 0, '1', 'Zoe'), fila(2, 77, '1', 'Ana'), fila(3, 4, '1')],
      centros,
      existentes: new Map([[4, { ref: 'NOM-X', status: 2 }]]),
    });
    expect(p.puede).toBe(false);
    expect(p.errores).toEqual([
      '2 empleado(s) sin centro de costo en su perfil (asígneselo y vuelva a intentar): Ana, Zoe',
      'El centro de costo Ventas ya tiene la liquidación NOM-X (validada) en este período.',
    ]);
  });
});
