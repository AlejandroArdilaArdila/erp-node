import * as schema from '@erp/database';
import { type LegacyDb, validarConsulta } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { CAMPOS_INGRESOS, IngresosClienteRepositorio } from './ingresos-cliente.repositorio.js';
import { CAMPOS_MARGEN, MargenProductoRepositorio } from './margen-producto.repositorio.js';
import { costoRestringidoSql, formaMargen, listaIds, margenSql } from './margen-sql.js';
import { SelectoresRentabilidadRepositorio } from './selectores-rentabilidad.repositorio.js';
import { CAMPOS_UTILIDAD, UtilidadFacturaRepositorio } from './utilidad-factura.repositorio.js';

const columnas = {
  producto: new Set<string>(),
  lineaCompra: new Set<string>(),
  precioProveedor: new Set<string>(),
};

/** Cliente mysql2 falso: no se conecta a nada, guarda el SQL y responde con `responder(sql)`. */
function db(responder: (sql: string) => Array<Record<string, unknown>> = () => []) {
  const consultas: Array<{ sql: string; params: unknown[] }> = [];
  const r = async (q: { sql: string } | string, params: unknown[]) => {
    const texto = typeof q === 'string' ? q : q.sql;
    consultas.push({ sql: texto, params });
    return [responder(texto), []];
  };
  const d = drizzle({
    client: { query: r, execute: r } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { d, consultas };
}
const plano = (s: string) => s.replace(/\s+/g, ' ');

describe('margen-sql', () => {
  it('forma del margen: solo "valor" es en pesos; lo demás es %', () => {
    expect(formaMargen('valor', 'pct')).toBe('valor');
    expect(formaMargen('margen_viejo', 'valor')).toBe('pct');
    expect(formaMargen(undefined, 'valor')).toBe('valor');
  });

  it('margen en pesos o con la fórmula de la empresa', () => {
    expect(margenSql('v', 'c', 'valor', 'utilidad')).toBe('((v) - (c))');
    expect(margenSql('v', 'c', 'pct', 'utilidad')).toContain('NULLIF(c, 0)');
    expect(margenSql('v', 'c', 'pct', 'rentabilidad')).toContain('NULLIF(v, 0)');
  });

  it('lista de ids: solo enteros positivos, sin repetir; vacía → IN (0)', () => {
    expect(listaIds([3, 1, 3, -2, 1.5, Number.NaN])).toBe('IN (3,1)');
    expect(listaIds([])).toBe('IN (0)');
  });

  it('costo restringido a esos productos, con la fuente primero', () => {
    const c = costoRestringidoSql('venta', columnas, 'pr', 'IN (7,9)');
    expect(c.expr).toBe('COALESCE(NULLIF(fd.buy_price_ht, 0), cprod.costo, 0)');
    expect(plano(c.join)).toContain('WHERE pc.rowid IN (7,9)');
    expect(c.join).toContain('cprod.fk_product = pr.rowid');
    expect(costoRestringidoSql('pmp', columnas, 'p', 'IN (0)').expr).toBe(
      'COALESCE(cprod.costo, 0)',
    );
  });
});

describe('UtilidadFacturaRepositorio', () => {
  const parametros = {
    fechaDesde: '2026-11-01',
    fechaHasta: '2026-11-30',
    agrupacion: 'factura' as const,
    soloConCostos: false,
  };
  const opciones = {
    fuente: 'pmp' as const,
    forma: 'pct' as const,
    tipoMargen: 'utilidad' as const,
    columnas,
  };

  it('costo solo de los productos vendidos, entidad del usuario y montos como texto', async () => {
    const { d, consultas } = db((s) =>
      s.startsWith('SELECT DISTINCT')
        ? [{ id: 7 }, { id: 9 }]
        : [
            {
              id: 15,
              clave: 'FA2611-0001',
              descripcion: 'Cliente',
              fecha_txt: '2026-11-03',
              facturas: 1,
              venta: '1000.00',
              costo_productos: '600.00',
              costos_vinculados: '0.00',
              utilidad: '400.00',
              margen: '66.67',
              cnt: 1,
              sum_venta: '1000.00',
              sum_costo_productos: '600.00',
              sum_costos_vinculados: '0.00',
              sum_utilidad: '400.00',
              sum_margen: '66.67',
            },
          ],
    );
    const r = await new UtilidadFacturaRepositorio(d).consultar(
      validarConsulta(CAMPOS_UTILIDAD, {}),
      4,
      parametros,
      opciones,
    );
    expect(r).toEqual({
      total: 1,
      filas: [
        {
          id: 15,
          clave: 'FA2611-0001',
          descripcion: 'Cliente',
          fecha: '2026-11-03',
          facturas: 1,
          venta: '1000.00',
          costoProductos: '600.00',
          costosVinculados: '0.00',
          utilidad: '400.00',
          margen: '66.67',
        },
      ],
      totales: {
        venta: '1000.00',
        costoProductos: '600.00',
        costosVinculados: '0.00',
        utilidad: '400.00',
        margen: '66.67',
      },
    });
    const [productos, listado] = consultas;
    expect(productos?.params).toEqual(expect.arrayContaining([4, '2026-11-01', '2026-11-30']));
    const s = plano(listado.sql);
    expect(s).toContain('WHERE pc.rowid IN (7,9)');
    expect(s).toContain('f.entity = ?');
    expect(s).toContain('f.datef BETWEEN ? AND ?');
    expect(s).toContain('GROUP BY l.fk_facture');
    expect(s).toContain('ORDER BY t.utilidad DESC, t.clave ASC, t.id ASC');
    expect(s).toContain('informes_productos_servicios_excluidos');
    // Costos vinculados a la factura: proporcionales al total de la línea.
    expect(s).toContain('IF(ft.venta <> 0, fd.total_ht / ft.venta, 1 / ft.nlineas)');
  });

  it('por mes: orden por mes descendente; filtros sobre los totales; página vacía cuenta aparte', async () => {
    const { d, consultas } = db((s) =>
      s.startsWith('SELECT COUNT(*)') ? [{ cnt: 3, sum_venta: '10.00', sum_margen: null }] : [],
    );
    const r = await new UtilidadFacturaRepositorio(d).consultar(
      validarConsulta(CAMPOS_UTILIDAD, {
        desde: 100,
        filtros: [{ campo: 'utilidad', operador: 'mayor', valores: [5000] }],
      }),
      1,
      { ...parametros, agrupacion: 'mes', tercero: 8, soloConCostos: true },
      opciones,
    );
    expect(r.total).toBe(3);
    expect(r.totales).toMatchObject({ venta: '10.00', costoProductos: '0.00', margen: null });
    const listado = plano(consultas[1].sql);
    expect(listado).toContain('GROUP BY l.mes');
    expect(listado).toContain('ORDER BY t.clave DESC, t.clave ASC, t.id ASC');
    expect(listado).toContain('(t.utilidad > ?)');
    expect(listado).toContain('AND f.fk_soc = ?');
    expect(listado).toContain('f.rowid IN (SELECT fk_facture FROM llx_integros_factura_costo)');
    expect(consultas[2].sql).toMatch(/^SELECT COUNT\(\*\)/);
  });
});

describe('MargenProductoRepositorio', () => {
  const parametros = {
    fechaDesde: '2026-11-01',
    fechaHasta: '2026-11-30',
    categorias: [3, 4],
    tipos: [0 as const],
  };
  const opciones = {
    fuente: 'venta' as const,
    forma: 'valor' as const,
    tipoMargen: 'utilidad' as const,
    columnas,
  };
  const fila = {
    id_linea: 10,
    id_factura: 2,
    id_producto: 7,
    id_tercero: 1,
    ref: 'P1',
    label: 'Leche',
    factura: 'FA1',
    tipo: 'Producto',
    fecha: '2026-11-03',
    cliente: 'C',
    cantidad: '2.0000',
    tasa_iva: '19.0000',
    precio_venta: '100.00',
    valor_iva: '19.00',
    precio_venta_iva: '119.00',
    precio_compra: '60.00',
    precio_compra_iva: '71.40',
    margen: '40.00',
  };

  it('camino rápido: conteo y página sin costo; el costo solo de los productos de la página', async () => {
    const { d, consultas } = db((s) =>
      s.startsWith('SELECT COUNT(*)')
        ? [{ cnt: 1 }]
        : s.startsWith('SELECT fd.rowid AS id,')
          ? [{ id: 10, producto: 7 }]
          : [fila],
    );
    const r = await new MargenProductoRepositorio(d).consultar(
      validarConsulta(CAMPOS_MARGEN, {}),
      5,
      parametros,
      opciones,
    );
    expect(r.total).toBe(1);
    expect(r.filas[0]).toMatchObject({ idLinea: 10, producto: 'Leche', margen: '40.00' });
    const [conteo, ids, detalle] = consultas.map((c) => plano(c.sql));
    expect(conteo).not.toContain('cprod');
    expect(ids).toContain('ORDER BY f.datef DESC, fd.rowid DESC');
    expect(detalle).toContain('WHERE pc.rowid IN (7)');
    expect(detalle).toContain('fd.rowid IN (?)');
    // Corrige Dolibarr: categorías con EXISTS, no con un INNER JOIN que repetía líneas.
    expect(conteo).toContain('AND EXISTS (SELECT 1 FROM llx_categorie_product cpf');
    expect(conteo).not.toMatch(/JOIN llx_categorie_product/);
    expect(conteo).toContain('p.fk_product_type IN (?)');
    expect(consultas[0].params).toEqual(expect.arrayContaining([5, 3, 4, 0]));
  });

  it('orden por margen: costo de los productos del periodo y conteo con la ventana', async () => {
    const { d, consultas } = db((s) =>
      s.startsWith('SELECT DISTINCT') ? [{ id: 7 }, { id: 8 }] : [{ ...fila, cnt: 9 }],
    );
    const r = await new MargenProductoRepositorio(d).consultar(
      validarConsulta(CAMPOS_MARGEN, { orden: { campo: 'margen', descendente: false } }),
      1,
      { ...parametros, categorias: [], tipos: [] },
      opciones,
    );
    expect(r.total).toBe(9);
    expect(consultas).toHaveLength(2);
    const pagina = plano(consultas[1].sql);
    expect(pagina).toContain('WHERE pc.rowid IN (7,8)');
    expect(pagina).toContain('COUNT(*) OVER () AS cnt');
    expect(pagina).toContain(
      'ORDER BY ((fd.total_ht) - ((IF(f.type = 2, -1, 1) * fd.qty * COALESCE(NULLIF(fd.buy_price_ht, 0), cprod.costo, 0)))) ASC, fd.rowid DESC',
    );
  });
});

describe('IngresosClienteRepositorio', () => {
  const fila = {
    customer_id: 2,
    customer_name: 'Ana',
    comercial_id: null,
    comercial_name: 'Sin comercial asignado',
    cant_fact: '3',
    income: '119.00',
    income_ht: '100.00',
    cnt: 1,
    sum_income: '119.00',
    sum_income_ht: '100.00',
    sum_cant_fact: '3',
  };

  it('entidad del usuario y total sin IVA (Dolibarr lo dejaba en 0)', async () => {
    const { d, consultas } = db(() => [fila]);
    const r = await new IngresosClienteRepositorio(d).consultar(
      validarConsulta(CAMPOS_INGRESOS, {}),
      6,
      { agrupacion: 'clienteComercial' },
    );
    expect(r).toEqual({
      total: 1,
      filas: [
        {
          idCliente: 2,
          cliente: 'Ana',
          idComercial: null,
          comercial: 'Sin comercial asignado',
          facturas: 3,
          ingreso: '119.00',
          ingresoSinIva: '100.00',
        },
      ],
      totales: { ingreso: '119.00', ingresoSinIva: '100.00', facturas: 3 },
    });
    const s = plano(consultas[0].sql);
    // Corrige Dolibarr: f.entity = 1 fijo.
    expect(s).toContain('f.entity = ?');
    expect(consultas[0].params).toEqual(expect.arrayContaining([6]));
    expect(s).not.toContain('BETWEEN');
    expect(s).toContain('GROUP BY s.rowid, s.nom, u.rowid, u.firstname, u.lastname');
    expect(s).toContain('HAVING SUM(f.total_ttc) > 0');
    expect(s).toContain('ORDER BY t.customer_name ASC, t.customer_id ASC, t.comercial_id ASC');
    // Corrige Dolibarr: un comercial con nombre o apellido NULL no es "sin comercial".
    expect(s).toContain(
      "IF(u.rowid IS NULL, 'Sin comercial asignado', CONCAT_WS(' ', u.firstname, u.lastname))",
    );
  });

  it('por cliente no une con los comerciales (no multiplica el ingreso)', async () => {
    const { d, consultas } = db(() => []);
    await new IngresosClienteRepositorio(d).consultar(validarConsulta(CAMPOS_INGRESOS, {}), 1, {
      agrupacion: 'cliente',
      fechaDesde: '2026-11-01',
      fechaHasta: '2026-11-30',
    });
    const s = plano(consultas[0].sql);
    expect(s).not.toContain('societe_commerciaux');
    expect(s).toContain('f.datef BETWEEN ? AND ?');
    expect(s).toContain('GROUP BY s.rowid, s.nom');
  });

  it('por comercial: ordena por comercial y filtra sobre los totales', async () => {
    const { d, consultas } = db(() => []);
    await new IngresosClienteRepositorio(d).consultar(
      validarConsulta(CAMPOS_INGRESOS, {
        filtros: [{ campo: 'ingreso', operador: 'mayor', valores: [10] }],
      }),
      1,
      { agrupacion: 'comercial' },
    );
    const s = plano(consultas[0].sql);
    expect(s).toContain('GROUP BY u.rowid, u.firstname, u.lastname');
    expect(s).toContain('(t.income > ?)');
    expect(s).toContain('ORDER BY t.comercial_name ASC');
  });
});

describe('SelectoresRentabilidadRepositorio', () => {
  it('clientes 1 y 3 con facturas; la búsqueda es literal', async () => {
    const { d, consultas } = db(() => [{ id: 1, texto: 'Ana' }]);
    const r = await new SelectoresRentabilidadRepositorio(d).terceros(2, '10%_');
    expect(r).toEqual([{ id: 1, texto: 'Ana' }]);
    expect(plano(consultas[0].sql)).toContain('s.client IN (1, 3)');
    expect(consultas[0].params).toEqual([2, '%10\\%\\_%']);
  });

  it('categorías: 50 por nombre más las de PROVEEDORES, sin repetir y en orden natural', async () => {
    const { d } = db((s) =>
      s.includes('cprov')
        ? [
            { id: 3, texto: 'Prov 10' },
            { id: 2, texto: 'prov 2' },
          ]
        : [
            { id: 1, texto: 'Bebidas' },
            { id: 2, texto: 'prov 2' },
          ],
    );
    const r = await new SelectoresRentabilidadRepositorio(d).categorias(1, '');
    expect(r).toEqual([
      { id: 1, texto: 'Bebidas' },
      { id: 2, texto: 'prov 2' },
      { id: 3, texto: 'Prov 10' },
    ]);
  });
});
