import * as schema from '@erp/database';
import { type LegacyDb, validarConsulta } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { CAMPOS_RESUMEN_VENTAS, ResumenVentasRepositorio } from './resumen-ventas.repositorio.js';

/** Cliente mysql2 falso: no se conecta a nada, guarda el SQL y responde según la consulta. */
function crear(filas: Record<string, unknown>[], total: number) {
  const consultas: Array<{ sql: string; params: unknown }> = [];
  const responder = async (q: { sql: string } | string, params: unknown) => {
    const texto = typeof q === 'string' ? q : q.sql;
    consultas.push({ sql: texto, params });
    return [texto.startsWith('SELECT COUNT(*)') ? [{ total }] : filas, []];
  };
  const db = drizzle({
    client: { query: responder, execute: responder } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { repo: new ResumenVentasRepositorio(db), consultas };
}

describe('ResumenVentasRepositorio', () => {
  it('agrupa por año y mes con la entidad del usuario y montos como texto decimal', async () => {
    const { repo, consultas } = crear(
      [
        {
          anio: 2026,
          mes: 11,
          cantidad_facturas: 57,
          total_facturado: '3125430.50',
          promedio_factura: '54832.11',
        },
      ],
      1,
    );

    const r = await repo.consultar(validarConsulta(CAMPOS_RESUMEN_VENTAS, {}), 3);

    expect(r).toEqual({
      total: 1,
      filas: [
        {
          anio: 2026,
          mes: 11,
          mesNombre: 'Noviembre',
          cantidadFacturas: 57,
          totalFacturado: '3125430.50',
          promedioFactura: '54832.11',
        },
      ],
    });
    const listado = consultas[1];
    // Corrige el original: entity = 1 fijo.
    expect(listado.sql).toContain('f.entity = ?');
    expect(listado.params).toEqual(expect.arrayContaining([3]));
    expect(listado.sql).toContain('f.fk_statut IN (1, 2)');
    expect(listado.sql).toContain('nc_ab.fk_statut = 3');
    expect(listado.sql).toContain('GROUP BY YEAR(f.datef), MONTH(f.datef)');
    expect(listado.sql).toContain('ORDER BY t.anio ASC, t.mes ASC');
  });

  it('filtra y ordena sobre los totales agrupados, con paginación', async () => {
    const { repo, consultas } = crear([], 0);
    const consulta = validarConsulta(CAMPOS_RESUMEN_VENTAS, {
      desde: 10,
      cantidad: 5,
      orden: { campo: 'totalFacturado', descendente: true },
      filtros: [{ campo: 'anio', operador: 'igual', valores: [2025, 2026] }],
    });

    await repo.consultar(consulta, 1);

    const [conteo, listado] = consultas;
    expect(conteo.sql).toContain('(t.anio = ? OR t.anio = ?)');
    expect(listado.sql).toContain('ORDER BY t.total_facturado DESC, t.anio ASC, t.mes ASC');
    expect(listado.sql).toContain('LIMIT ? OFFSET ?');
    expect(listado.params).toEqual(expect.arrayContaining([2025, 2026, 5, 10]));
  });
});
