import * as schema from '@erp/database';
import { type LegacyDb, validarConsulta } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import {
  CAMPOS_VENTAS_MENSUALES_CLIENTE,
  VentasMensualesClienteRepositorio,
} from './ventas-mensuales-cliente.repositorio.js';
import { VentasMensualesClienteService } from './ventas-mensuales-cliente.service.js';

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
  return { repo: new VentasMensualesClienteRepositorio(db), consultas };
}
const periodo = {
  fechaDesde: '2026-01-01',
  fechaHasta: '2026-12-31',
  categorias: [],
  tipoCliente: null,
  centrosCosto: [],
};
const opciones = { centroCostoActivo: false, columnaAlmacenVenta: false };

describe('VentasMensualesClienteRepositorio', () => {
  it('fila por cliente con los 12 meses, %, ponderado y totales como texto decimal', async () => {
    const { repo, consultas } = crearRepo([
      {
        id_tercero: 4,
        nit: '900',
        cliente: 'Tienda',
        nov: '300.00',
        dic: '100.00',
        total: '400.00',
        participacion: '80.000000',
        ponderado: '320.00',
        pct_ponderado: '94.117647',
        cnt: 2,
        sum_nov: '350.00',
        sum_dic: '150.00',
        sum_total: '500.00',
        sum_ponderado: '340.00',
      },
    ]);
    const r = await repo.consultar(
      validarConsulta(CAMPOS_VENTAS_MENSUALES_CLIENTE, {}),
      3,
      periodo,
      opciones,
    );
    expect(r.total).toBe(2);
    expect(r.filas[0]).toMatchObject({
      idTercero: 4,
      nit: '900',
      cliente: 'Tienda',
      ene: '0.00',
      nov: '300.00',
      dic: '100.00',
      total: '400.00',
      porcentajeParticipacion: '80.000000',
      valorPonderado: '320.00',
      porcentajePonderado: '94.117647',
    });
    expect(r.totales).toMatchObject({
      ene: '0.00',
      nov: '350.00',
      total: '500.00',
      valorPonderado: '340.00',
    });
    const { sql, params } = consultas[0];
    // Corrige Dolibarr: no filtraba por entidad.
    expect(sql).toContain('f.entity = ?');
    expect(params).toContain(3);
    // Día final incluido y rango usable por índice (no YEAR(f.datef) = ?).
    expect(sql).toContain('f.datef < DATE_ADD(CAST(? AS DATE), INTERVAL 1 DAY)');
    expect(sql).not.toContain('YEAR(f.datef)');
    // Notas crédito siempre restan.
    expect(sql).toContain('CASE WHEN f.type = 2 THEN -ABS(fd.total_ttc) ELSE fd.total_ttc END');
    // Regresión: sin JOIN obligatorio a societe_extrafields (dejaba por fuera terceros sin fila).
    expect(sql).not.toContain('societe_extrafields');
    expect(sql).toContain('ORDER BY d.total DESC, d.id_tercero ASC');
  });

  it('filtros en su momento: NIT en las líneas, total en las sumas, % sobre las filas calculadas', async () => {
    const { repo, consultas } = crearRepo([]);
    await repo.consultar(
      validarConsulta(CAMPOS_VENTAS_MENSUALES_CLIENTE, {
        orden: { campo: 'porcentajePonderado', descendente: false },
        filtros: [
          { campo: 'nit', operador: 'contiene', valores: ['90'] },
          { campo: 'total', operador: 'mayor', valores: [1000] },
          { campo: 'porcentajeParticipacion', operador: 'mayor', valores: [1] },
        ],
      }),
      1,
      { ...periodo, tipoCliente: 'accionista' },
      opciones,
    );
    const { sql } = consultas[0];
    expect(sql).toContain('s.siren LIKE ?');
    expect(sql).toContain('b.total > ?');
    expect(sql).toContain('d.participacion > ?');
    expect(sql).toContain('setc.accionista = 1');
    // Los % ordenan por el total, como el original.
    expect(sql).toContain('ORDER BY d.total ASC, d.id_tercero ASC');
    // Página vacía: segunda consulta con el conteo.
    expect(consultas).toHaveLength(2);
  });
});

describe('VentasMensualesClienteService', () => {
  const crear = () => {
    const repositorio = {
      consultar: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
      categoriasProducto: vi.fn(async () => []),
    };
    const config = {
      centroCostoActivo: vi.fn(async () => true),
      columnas: vi.fn(async () => new Set(['fk_almacen_venta'])),
    };
    return {
      servicio: new VentasMensualesClienteService(repositorio as never, config as never),
      repositorio,
    };
  };

  it('modo año: del 1 de enero al 31 de diciembre de ese año', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(2, { parametros: { anio: 2025, centrosCosto: [3] } });
    expect(repositorio.consultar).toHaveBeenCalledWith(
      expect.anything(),
      2,
      { ...periodo, fechaDesde: '2025-01-01', fechaHasta: '2025-12-31', centrosCosto: [3] },
      { centroCostoActivo: true, columnaAlmacenVenta: true },
    );
  });

  it('modo rango: las dos fechas (incluidas); incompleto o invertido → 400', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(1, {
      parametros: { modo: 'rango', fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' },
    });
    expect(repositorio.consultar).toHaveBeenCalledWith(
      expect.anything(),
      1,
      expect.objectContaining({ fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' }),
      expect.anything(),
    );
    await expect(
      servicio.consultar(1, { parametros: { modo: 'rango', fechaDesde: '2026-11-01' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, {
        parametros: { modo: 'rango', fechaDesde: '2026-12-01', fechaHasta: '2026-11-01' },
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('regresión: tipo de cliente fuera de la lista (Dolibarr lo pegaba como columna) → 400', async () => {
    const { servicio } = crear();
    await expect(
      servicio.consultar(1, { parametros: { tipoCliente: 'rowid = rowid OR 1' } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.consultar(1, { filtros: [{ campo: 'f.rowid', operador: 'igual', valores: [1] }] }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
