import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import {
  type CampoGrilla,
  condicionesGrilla,
  ordenGrilla,
  validarConsulta,
} from './consulta-grilla.js';

const CAMPOS = {
  ref: { sql: 'p.ref', tipo: 'texto' },
  precio: { sql: 'p.price_ttc', tipo: 'numero' },
  creado: { sql: 'p.datec', tipo: 'fecha' },
  tipo: { sql: 'p.fk_product_type', tipo: 'lista', valores: ['0', '1'] },
  venta: {
    sql: '',
    tipo: 'lista',
    valores: ['si', 'no'],
    ordenable: false,
    condicion: (v: string) => (v === 'si' ? sql`p.tosell = 1` : sql`p.tosell = 0`),
  },
} satisfies Record<string, CampoGrilla>;
const dialecto = new MySqlDialect();
const aSql = (q: Parameters<typeof condicionesGrilla<keyof typeof CAMPOS>>[1]) =>
  dialecto.sqlToQuery(condicionesGrilla(CAMPOS, q));

describe('consulta de grilla genérica', () => {
  it('listas: valor permitido, OR entre valores y condición propia', () => {
    const q = aSql([
      { campo: 'tipo', operador: 'igual', valores: ['0', '1'] },
      { campo: 'venta', operador: 'igual', valores: ['si'] },
    ]);
    expect(q.sql).toBe('(p.fk_product_type = ? OR p.fk_product_type = ?) AND (p.tosell = 1)');
    expect(q.params).toEqual(['0', '1']);
  });

  it('valida campos, operadores y valores por tipo', () => {
    expect(validarConsulta(CAMPOS, { filtros: [] })).toMatchObject({ desde: 0, cantidad: 50 });
    for (const malo of [
      { filtros: [{ campo: 'tipo', operador: 'igual', valores: ['9'] }] },
      { filtros: [{ campo: 'tipo', operador: 'contiene', valores: ['0'] }] },
      { filtros: [{ campo: 'precio', operador: 'mayor', valores: ['x'] }] },
      { filtros: [{ campo: 'creado', operador: 'igual', valores: ['30/11/2026'] }] },
      { filtros: [{ campo: 'nada', operador: 'igual', valores: ['1'] }] },
      { orden: { campo: 'venta', descendente: false } },
      { cantidad: 5000 },
    ]) {
      expect(() => validarConsulta(CAMPOS, malo)).toThrow(BadRequestException);
    }
  });

  it('orden: columna fija con desempate, o el predeterminado', () => {
    const o = ordenGrilla(
      CAMPOS,
      { campo: 'precio', descendente: true },
      sql`p.tms DESC`,
      'p.rowid',
    );
    expect(dialecto.sqlToQuery(o).sql).toBe('p.price_ttc DESC, p.rowid');
    expect(dialecto.sqlToQuery(ordenGrilla(CAMPOS, null, sql`p.tms DESC`, 'p.rowid')).sql).toBe(
      'p.tms DESC',
    );
  });
});
