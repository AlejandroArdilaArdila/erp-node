import * as schema from '@erp/database';
import { type LegacyDb, validarConsulta } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import {
  camposComparativo,
  ComparativoVentasRepositorio,
  type ParametrosConsultaComparativo,
} from './comparativo-ventas.repositorio.js';
import { ComparativoVentasService } from './comparativo-ventas.service.js';

/** Cliente mysql2 falso: no se conecta a nada, guarda el SQL y responde las filas dadas. */
function crearRepo(filas: Record<string, unknown>[]) {
  const consultas: Array<{ sql: string; params: unknown[] }> = [];
  const responder = async (q: { sql: string } | string, params: unknown[]) => {
    consultas.push({ sql: typeof q === 'string' ? q : q.sql, params });
    return [filas, []];
  };
  const db = drizzle({
    client: { query: responder, execute: responder } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { repo: new ComparativoVentasRepositorio(db), consultas };
}

const base: ParametrosConsultaComparativo = {
  modo: 'cliente',
  metrica: 'monto',
  anios: [2026, 2025],
  meses: [11],
  categorias: [],
  tipoCliente: null,
};

describe('ComparativoVentasRepositorio', () => {
  it('filas con columnas dinámicas por año y año-mes, variación y totales de todas las filas', async () => {
    const { repo, consultas } = crearRepo([
      {
        fila_id: 7,
        nombre_fila: 'Cliente A',
        a_2026: '150.00',
        a_2026_11: '150.00',
        a_2025: '100.00',
        a_2025_11: '100.00',
        variacion: '50.0',
        cnt: 2,
        sum_a_2026: '150.00',
        sum_a_2026_11: '150.00',
        sum_a_2025: '100.00',
        sum_a_2025_11: '100.00',
        sum_variacion: '50.0',
      },
    ]);
    const r = await repo.consultar(
      validarConsulta(camposComparativo(base.anios, base.meses), {}),
      3,
      base,
    );
    expect(r).toEqual({
      total: 2,
      filas: [
        {
          id: 7,
          nombre: 'Cliente A',
          anio2026: '150.00',
          anio2026Mes11: '150.00',
          anio2025: '100.00',
          anio2025Mes11: '100.00',
          variacion: '50.0',
        },
      ],
      totales: {
        anio2026: '150.00',
        anio2026Mes11: '150.00',
        anio2025: '100.00',
        anio2025Mes11: '100.00',
        variacion: '50.0',
      },
    });
    const { sql, params } = consultas[0];
    // Corrige Dolibarr: entidad del usuario (no 1 fija) y solo clientes (client 1 o 3).
    expect(sql).toContain('f.entity = ?');
    expect(params).toContain(3);
    expect(sql).toContain('s.client IN (1, 3)');
    expect(sql).toContain('HAVING a_2026 <> 0 OR a_2025 <> 0');
    expect(sql).toContain('ORDER BY g.nombre_fila ASC, g.fila_id ASC');
  });

  it('"Nuevo" (sin año anterior) es null, y la variación ordena con los nuevos al final', async () => {
    const { repo, consultas } = crearRepo([
      {
        fila_id: 1,
        nombre_fila: 'X',
        a_2026: '5.00',
        a_2026_11: '5.00',
        a_2025: '0.00',
        a_2025_11: '0.00',
        variacion: null,
        cnt: 1,
      },
    ]);
    const r = await repo.consultar(
      validarConsulta(camposComparativo(base.anios, base.meses), {
        orden: { campo: 'variacion', descendente: false },
      }),
      1,
      base,
    );
    expect(r.filas[0].variacion).toBeNull();
    expect(consultas[0].sql).toContain('WHEN x.a_2026 > 0 THEN 1e30');
    expect(consultas[0].sql).toContain('ORDER BY g.orden_variacion ASC, g.nombre_fila ASC');
  });

  it('regresión: en la métrica cantidad las notas crédito restan (en Dolibarr sumaban fd.qty)', async () => {
    const { repo, consultas } = crearRepo([]);
    await repo.consultar(validarConsulta(camposComparativo([2026], [1]), {}), 1, {
      ...base,
      metrica: 'cantidad',
      modo: 'producto',
      anios: [2026],
      meses: [1],
    });
    const { sql } = consultas[0];
    expect(sql).toContain('CASE WHEN f.type = 2 THEN -ABS(fd.qty) ELSE fd.qty END');
    expect(sql).not.toContain('s.client IN');
    // Sin variación con un solo año.
    expect(sql).not.toContain('orden_variacion');
  });

  it('tipo de cliente y categorías de cliente como EXISTS con parámetros', async () => {
    const { repo, consultas } = crearRepo([]);
    await repo.consultar(validarConsulta(camposComparativo([2026], [1]), {}), 1, {
      ...base,
      anios: [2026],
      meses: [1],
      tipoCliente: 'asociado_accionista',
      categorias: [4, 9],
    });
    const { sql, params } = consultas[0];
    expect(sql).toContain('setc.asociado = 1 AND setc.accionista = 1');
    expect(sql).toContain('csc.fk_categorie IN (?, ?)');
    expect(params).toEqual(expect.arrayContaining([4, 9]));
  });
});

describe('ComparativoVentasService', () => {
  const crear = () => {
    const repositorio = {
      consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
      categoriasCliente: vi.fn(async () => []),
    };
    return { servicio: new ComparativoVentasService(repositorio as never), repositorio };
  };

  it('normaliza años (sin repetir, de mayor a menor) y meses (de menor a mayor)', async () => {
    const { servicio, repositorio } = crear();
    const r = await servicio.consultar(2, {
      orden: { campo: 'anio2026Mes3', descendente: true },
      parametros: { anios: [2025, 2026, 2025], meses: [3, 1] },
    });
    expect(r).toMatchObject({
      anios: [2026, 2025],
      meses: [1, 3],
      modo: 'cliente',
      metrica: 'monto',
    });
    expect(repositorio.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ orden: { campo: 'anio2026Mes3', descendente: true } }),
      2,
      {
        modo: 'cliente',
        metrica: 'monto',
        anios: [2026, 2025],
        meses: [1, 3],
        categorias: [],
        tipoCliente: null,
      },
    );
  });

  it('sin años ni meses: el año y el mes actuales (hora local)', async () => {
    const { servicio } = crear();
    const hoy = new Date();
    const r = await servicio.consultar(1, {});
    expect(r.anios).toEqual([hoy.getFullYear()]);
    expect(r.meses).toEqual([hoy.getMonth() + 1]);
  });

  it('columna de un año no consultado, variación con un solo año o tipo de cliente desconocido → 400', async () => {
    const { servicio } = crear();
    await expect(
      servicio.consultar(1, { orden: { campo: 'anio2024' }, parametros: { anios: [2026] } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, {
        filtros: [{ campo: 'variacion', operador: 'mayor', valores: [0] }],
        parametros: { anios: [2026] },
      }),
    ).rejects.toMatchObject({ status: 400 });
    // Regresión: Dolibarr pegaba tipo_cliente en el SQL (`se.{tipo} = 1`).
    await expect(
      servicio.consultar(1, { parametros: { tipoCliente: 'asociado = 1 OR 1' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(servicio.consultar(1, { parametros: { meses: [13] } })).rejects.toMatchObject({
      status: 400,
    });
  });
});
