import * as schema from '@erp/database';
import { type LegacyDb, validarConsulta } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import {
  camposComparativo,
  ComparativoComprasRepositorio,
  variacion,
} from './comparativo-compras.repositorio.js';
import {
  CAMPOS_COMPRAS_MENSUALES,
  ComprasMensualesRepositorio,
} from './compras-mensuales.repositorio.js';
import {
  CAMPOS_COMPRAS_PROVEEDOR,
  ComprasProveedorRepositorio,
  type ConfigMargenCompras,
} from './compras-proveedor.repositorio.js';
import type { OpcionesCompras, ParametrosComparativoCompras } from './filtros-compras.js';
import {
  CAMPOS_RESUMEN_COMPRAS,
  ResumenComprasRepositorio,
} from './resumen-compras.repositorio.js';

/** Cliente mysql2 falso: no se conecta a nada, guarda el SQL y responde lo que se le dé. */
function fakeDb(responder: (sql: string) => Record<string, unknown>[]) {
  const consultas: Array<{ sql: string; params: unknown[] }> = [];
  const r = async (q: { sql: string } | string, params: unknown[]) => {
    const texto = typeof q === 'string' ? q : q.sql;
    consultas.push({ sql: texto, params });
    return [responder(texto), []];
  };
  const db = drizzle({
    client: { query: r, execute: r } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { db, consultas };
}

const opciones: OpcionesCompras = {
  ocultarDescodificados: false,
  centroCostoActivo: false,
  almacenPorPadre: false,
  columnaAlmacenCompra: true,
  columnasLineaCompra: new Set(['icui', 'ibua', 'impuesto_consumo']),
};

describe('ResumenComprasRepositorio', () => {
  it('agrupa por año y mes con la entidad del usuario, el día final incluido y montos DECIMAL', async () => {
    const { db, consultas } = fakeDb((s) =>
      s.includes('COUNT(*) AS cnt')
        ? [{ cnt: 1, facturas: 3, suma: '1500.00' }]
        : [{ anio: 2026, mes: 11, cantidad_facturas: 3, total: '1500.00', promedio: '500.00' }],
    );
    const r = await new ResumenComprasRepositorio(db).consultar(
      validarConsulta(CAMPOS_RESUMEN_COMPRAS, {}),
      3,
      { fechaDesde: '2026-11-01', fechaHasta: '2026-11-30', tercero: 9 },
    );
    expect(r).toEqual({
      total: 1,
      filas: [
        {
          anio: 2026,
          mes: 11,
          mesNombre: 'Noviembre',
          cantidadFacturas: 3,
          total: '1500.00',
          promedio: '500.00',
        },
      ],
      totales: { cantidadFacturas: 3, total: '1500.00' },
    });
    const q = consultas[1];
    expect(q.sql).toContain('f.entity = ?');
    expect(q.params).toEqual(expect.arrayContaining([3, '2026-11-01', '2026-11-30', 9]));
    // Día final incluido con rango (no `<= 'Y-m-d 23:59:59'`).
    expect(q.sql).toContain('f.datef < DATE_ADD(CAST(? AS DATE), INTERVAL 1 DAY)');
    // Notas crédito de facturas de COMPRA abandonadas.
    expect(q.sql).toContain('llx_facture_fourn nc_ab WHERE nc_ab.fk_statut = 3');
    // Corrige Dolibarr: las notas crédito restan aunque estén guardadas en positivo.
    expect(q.sql).toContain(
      'CASE WHEN f.type = 2 THEN -ABS(f.total_ttc) ELSE ABS(f.total_ttc) END',
    );
    expect(q.sql).toContain('ORDER BY t.anio ASC, t.mes ASC');
  });

  it('selector de proveedores: entidad del usuario y % del texto literal', async () => {
    const { db, consultas } = fakeDb(() => [{ id: 4, nombre: 'Distri 50%' }]);
    const r = await new ResumenComprasRepositorio(db).proveedores(2, ' 50% ');
    expect(r).toEqual([{ id: 4, nombre: 'Distri 50%' }]);
    expect(consultas[0].sql).toContain('s.entity = ?');
    expect(consultas[0].params).toEqual([2, '%50\\%%']);
  });
});

describe('ComprasProveedorRepositorio', () => {
  const margen: ConfigMargenCompras = { precio: 'ficha', tipo: 'pct', tipoMargen: 'utilidad' };
  const fila = {
    id_tercero: 7,
    nit: '900',
    proveedor: 'Distri',
    id_producto: 5,
    referencia: 'R5',
    producto: 'Arroz',
    fk_product_type: 0,
    id_factura: 40,
    ref_factura: 'FF-40',
    ref_proveedor: 'A-1',
    fecha: '2026-11-03',
    cant_compra: '-2.0000',
    compra_bruta: '-200.00',
    descuento: '0.0000',
    compra_neta: '-200.00',
    iva: '-38.00',
    total: '-238.00',
    almacen: 'B1',
    centro_costo: null,
    precio_venta: '150.00',
    margen: '50.00',
    cnt: 1,
    sum_bruta: '-200.00',
    sum_neta: '-200.00',
    sum_iva: '-38.00',
    sum_total: '-238.00',
  };

  it('filtra por la entidad del usuario y arma margen, almacén e impuestos existentes', async () => {
    const { db, consultas } = fakeDb(() => [fila]);
    const r = await new ComprasProveedorRepositorio(db).consultar(
      validarConsulta(CAMPOS_COMPRAS_PROVEEDOR, {}),
      2,
      {
        fechaDesde: '2026-11-01',
        fechaHasta: '2026-11-30',
        categorias: [3],
        categoriasProveedor: [8],
      },
      opciones,
      margen,
    );
    expect(r.filas[0]).toMatchObject({
      idFactura: 40,
      cantCompra: '-2.0000',
      total: '-238.00',
      servicio: false,
      margen: '50.00',
    });
    expect(r.totales).toEqual({
      compraBruta: '-200.00',
      compraNeta: '-200.00',
      iva: '-38.00',
      total: '-238.00',
    });
    const q = consultas[0];
    // Corrige Dolibarr: el original no filtraba por entidad.
    expect(q.sql).toContain('f.entity = ?');
    expect(q.params).toEqual(expect.arrayContaining([2, 3, 8]));
    expect(q.sql).toContain(
      'fd.total_ht + COALESCE(fde.icui, 0) + COALESCE(fde.ibua, 0) + COALESCE(fde.impuesto_consumo, 0)',
    );
    expect(q.sql).not.toContain('fde.icl');
    expect(q.sql).toContain('NULLIF(ffe_u.fk_almacen_compra, 0)');
    expect(q.sql).toContain('llx_categorie_fournisseur cpv');
    expect(q.sql).toContain(
      'ROUND(((NULLIF(l.precio_venta, 0)) - ((l.compra_neta / NULLIF(l.cant_compra, 0))))',
    );
    expect(q.sql).toContain('ORDER BY t.fecha_compra DESC, t.id_factura DESC, t.id_producto ASC');
  });

  it('margen en pesos, último precio vendido, almacén padre y centro de costo', async () => {
    const { db, consultas } = fakeDb(() => [fila]);
    await new ComprasProveedorRepositorio(db).consultar(
      validarConsulta(CAMPOS_COMPRAS_PROVEEDOR, { orden: { campo: 'margen', descendente: true } }),
      1,
      {
        fechaDesde: '2026-11-01',
        fechaHasta: '2026-11-30',
        categorias: [],
        categoriasProveedor: [],
      },
      { ...opciones, almacenPorPadre: true, centroCostoActivo: true, columnaAlmacenCompra: false },
      { precio: 'ultima_venta', tipo: 'valor', tipoMargen: 'rentabilidad' },
    );
    const s = consultas[0].sql;
    expect(s).toContain(
      'ROUND((l.precio_venta - (l.compra_neta / NULLIF(l.cant_compra, 0))) * l.cant_compra, 2)',
    );
    expect(s).toContain('MAX(COALESCE(e_up.ref, e_u.ref))');
    expect(s).toContain('MAX(cc_u.titulo)');
    expect(s).toContain('fv.fk_statut IN (1, 2) AND fv.type = 0');
    expect(s).not.toContain('fk_almacen_compra');
    expect(s).toContain('ORDER BY t.margen DESC, t.id_factura DESC, t.id_producto ASC');
  });

  it('página vacía: conteo y totales con una consulta aparte', async () => {
    const { db, consultas } = fakeDb((s) =>
      s.startsWith('SELECT COUNT(*) AS cnt')
        ? [{ cnt: 3, sum_bruta: '1.00', sum_neta: '1.00', sum_iva: '0.00', sum_total: '1.00' }]
        : [],
    );
    const r = await new ComprasProveedorRepositorio(db).consultar(
      validarConsulta(CAMPOS_COMPRAS_PROVEEDOR, { desde: 500 }),
      1,
      {
        fechaDesde: '2026-11-01',
        fechaHasta: '2026-11-30',
        categorias: [],
        categoriasProveedor: [],
      },
      opciones,
      margen,
    );
    expect(r).toMatchObject({ total: 3, filas: [], totales: { total: '1.00' } });
    expect(consultas).toHaveLength(2);
  });
});

describe('ComprasMensualesRepositorio', () => {
  it('una fila por factura, entidad, LEFT JOIN de extrafields, notas crédito y tipo sin inyección', async () => {
    const meses = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`m${i + 1}`, '0.00']));
    const { db, consultas } = fakeDb(() => [
      {
        id: 3,
        nit: '9',
        proveedor: 'P',
        ...meses,
        m11: '100.00',
        total_anual: '100.00',
        pct_part: '100.0000',
        valor_pond: '100.00',
        pct_pond: '100.0000',
        cnt: 1,
        ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`sum_m${i + 1}`, '0.00'])),
        sum_m11: '100.00',
        sum_total: '100.00',
        sum_pond: '100.00',
      },
    ]);
    const r = await new ComprasMensualesRepositorio(db).consultar(
      validarConsulta(CAMPOS_COMPRAS_MENSUALES, {
        filtros: [
          { campo: 'proveedor', operador: 'contiene', valores: ['p'] },
          { campo: 'totalAnual', operador: 'mayor', valores: [10] },
          { campo: 'porcentajePonderado', operador: 'mayor', valores: [1] },
        ],
      }),
      4,
      { anio: 2026, categorias: [], tipoProveedor: 'asociado_accionista', centrosCosto: [5] },
      opciones,
    );
    expect(r.filas[0]).toMatchObject({
      idProveedor: 3,
      totalAnual: '100.00',
      porcentajeParticipacion: '100.0000',
    });
    expect(r.filas[0].meses.nov).toBe('100.00');
    expect(r.totales.meses.nov).toBe('100.00');
    const q = consultas[0];
    expect(q.params).toEqual(expect.arrayContaining([4, '2026-01-01', '2027-01-01', '%p%', 10, 1]));
    // Corrige Dolibarr: entidad, LEFT JOIN, NC de abandonadas y el tipo de proveedor fijo.
    expect(q.sql).toContain('ff.entity = ?');
    expect(q.sql).toContain('LEFT JOIN llx_societe_extrafields se');
    expect(q.sql).toContain('llx_facture_fourn nc_ab');
    expect(q.sql).toContain('AND se.asociado = 1 AND se.accionista = 1');
    // Filtros en su nivel: proveedor antes de agrupar, totales antes del ponderado, % ponderado al final.
    expect(q.sql).toMatch(/s\.nom LIKE \?[\s\S]*h\.total_anual > \?[\s\S]*z\.pct_pond > \?/);
    // Centros de costo inactivos: no se filtra aunque lleguen.
    expect(q.sql).not.toContain('invoice_supplier');
    expect(q.sql).toContain('ORDER BY z.total_anual DESC, z.id ASC');
  });

  it('centro de costo de la compra (extrafield, movimientos y pedido a proveedor)', async () => {
    const { db, consultas } = fakeDb(() => []);
    await new ComprasMensualesRepositorio(db).consultar(
      validarConsulta(CAMPOS_COMPRAS_MENSUALES, {}),
      1,
      { anio: 2026, categorias: [2], centrosCosto: [5] },
      { ...opciones, centroCostoActivo: true, ocultarDescodificados: true },
    );
    const s = consultas[0].sql;
    expect(s).toContain('fecc.fk_almacen_compra IN');
    expect(s).toContain("smcc.origintype = 'invoice_supplier'");
    expect(s).toContain("elcc.sourcetype = 'order_supplier'");
    expect(s).toContain('pdesc.tosell = 0 AND pdesc.tobuy = 0');
    expect(s).toContain('cpp.fk_product = fd.fk_product');
  });
});

describe('ComparativoComprasRepositorio', () => {
  const p: ParametrosComparativoCompras = {
    modo: 'producto',
    metrica: 'cantidad',
    anios: [2025, 2026, 2026],
    meses: [12, 11],
    categorias: [],
  };

  it('columnas según años y meses, sin repetir y ordenados como el original', () => {
    expect(Object.keys(camposComparativo(p))).toEqual([
      'nombre',
      'anio2026',
      'anio2026mes11',
      'anio2026mes12',
      'anio2025',
      'anio2025mes11',
      'anio2025mes12',
      'variacion',
    ]);
    expect(camposComparativo({ ...p, anios: [2026] })).not.toHaveProperty('variacion');
  });

  it('entidad del usuario, notas crédito restan y variación contra el año anterior', async () => {
    const { db, consultas } = fakeDb(() => [
      {
        id: 9,
        nombre: 'R9 - Arroz',
        a2026: '30.00',
        a2026m11: '10.00',
        a2026m12: '20.00',
        a2025: '0.00',
        a2025m11: '0.00',
        a2025m12: '0.00',
        cnt: 1,
        sum_a2026: '30.00',
        sum_a2026m11: '10.00',
        sum_a2026m12: '20.00',
        sum_a2025: '10.00',
        sum_a2025m11: '5.00',
        sum_a2025m12: '5.00',
      },
    ]);
    const r = await new ComparativoComprasRepositorio(db).consultar(
      validarConsulta(camposComparativo(p), { orden: { campo: 'variacion', descendente: true } }),
      3,
      p,
      opciones,
    );
    expect(r.filas).toEqual([
      {
        id: 9,
        nombre: 'R9 - Arroz',
        anios: { '2026': '30.00', '2025': '0.00' },
        meses: { '2026-11': '10.00', '2026-12': '20.00', '2025-11': '0.00', '2025-12': '0.00' },
        variacionPorcentual: null,
      },
    ]);
    expect(r.totales.variacionPorcentual).toBe('200.0');
    const q = consultas[0];
    // Corrige Dolibarr: entidad 1 fija.
    expect(q.sql).toContain('p.entity = ?');
    expect(q.sql).toContain('f.entity = ?');
    expect(q.params).toEqual(expect.arrayContaining([3, '2025-01-01', '2027-01-01']));
    // Corrige Dolibarr: las notas crédito sumaban como compras.
    expect(q.sql).toContain('IF(f.type = 2, -ABS(fd.qty), fd.qty)');
    expect(q.sql).toContain('YEAR(f.datef) IN (2026, 2025) AND MONTH(f.datef) IN (11, 12)');
    expect(q.sql).toContain('HAVING a2026 <> 0 OR a2025 <> 0');
    expect(q.sql).toContain('ORDER BY (CASE WHEN c.a2025 <> 0');
  });

  it('modo proveedor con monto', async () => {
    const { db, consultas } = fakeDb(() => []);
    await new ComparativoComprasRepositorio(db).consultar(
      validarConsulta(camposComparativo({ ...p, anios: [2026] }), {}),
      1,
      { ...p, anios: [2026], modo: 'proveedor', metrica: 'monto', tipoProveedor: 'accionista' },
      opciones,
    );
    const s = consultas[0].sql;
    expect(s).toContain('s.entity = ? AND s.fournisseur = 1');
    expect(s).toContain('IF(f.type = 2, -ABS(fd.total_ttc), fd.total_ttc)');
    expect(s).toContain('AND se.accionista = 1');
    expect(s).toContain('ORDER BY c.nombre ASC, c.id ASC');
  });
});

describe('variacion', () => {
  it('como el original: % a 1 decimal, "Nuevo" (null) sin año base, 0 si ambos en cero', () => {
    expect(variacion('150.00', '100.00')).toBe('50.0');
    expect(variacion('50.00', '100.00')).toBe('-50.0');
    expect(variacion('100.00', '300.00')).toBe('-66.7');
    expect(variacion('200.00', '300.00')).toBe('-33.3');
    expect(variacion('10.00', '0.00')).toBeNull();
    expect(variacion('0.00', '0.00')).toBe('0.0');
    expect(variacion('-5.00', '0.00')).toBe('0.0');
    expect(variacion('10.00', '-20.00')).toBe('-150.0');
    expect(variacion('100.05', '100.00')).toBe('0.1');
  });
});
