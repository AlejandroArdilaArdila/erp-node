import {
  type ColumnasCosto,
  costoUnitarioSql,
  costoVistaSql,
  impuestosEspecialesSql,
  impuestosFichaSql,
  joinsCostoSql,
  margenPctSql,
  tipoMargen,
} from './costos-sql.js';

const todas: ColumnasCosto = {
  producto: new Set([
    'pct_participacion',
    'icui',
    'icui_estado',
    'ibua',
    'al_consumo',
    'al_consumo_estado',
  ]),
  lineaCompra: new Set(['icui', 'impuesto_consumo', 'flete_linea']),
  precioProveedor: new Set(['adv']),
};
const ninguna: ColumnasCosto = {
  producto: new Set(),
  lineaCompra: new Set(),
  precioProveedor: new Set(),
};

describe('costos de los informes (costo_fuentes.lib.php)', () => {
  it('impuestos especiales: solo las columnas que existen; sin ninguna, 0', () => {
    expect(
      impuestosEspecialesSql('e', new Set(['icui', 'impuesto_consumo']), 'impuesto_consumo'),
    ).toBe('(COALESCE(ABS(e.icui), 0) + COALESCE(ABS(e.impuesto_consumo), 0))');
    expect(impuestosEspecialesSql('e', new Set())).toBe('0');
  });

  it('impuestos de la ficha: solo los que tienen columna _estado, y si está en 1', () => {
    expect(impuestosFichaSql('pe', todas.producto)).toBe(
      '(IF(COALESCE(pe.icui_estado, 0) = 1, COALESCE(ABS(pe.icui), 0), 0) + IF(COALESCE(pe.al_consumo_estado, 0) = 1, COALESCE(ABS(pe.al_consumo), 0), 0))',
    );
  });

  it('cadena de respaldo: la fuente elegida primero y luego las demás en orden', () => {
    const sql = joinsCostoSql('p', 'ultimo_proveedor', ninguna);
    expect(sql).toContain(
      'MAX(COALESCE(NULLIF(cpl.precio, 0), NULLIF(pc.pmp, 0), NULLIF(cuf.precio, 0), NULLIF(cpm.precio, 0), NULLIF((NULLIF(pc.cost_price, 0) + 0), 0)))',
    );
    expect(joinsCostoSql('p', 'venta', ninguna)).toContain(
      'COALESCE(NULLIF(pc.pmp, 0), NULLIF(cuf.precio, 0)',
    );
  });

  it('limitado a unos productos: cada subconsulta y el producto filtran por esos ids', () => {
    expect(joinsCostoSql('p', 'pmp', ninguna)).not.toContain('IN (7, 9)');
    const sql = joinsCostoSql('p', 'pmp', ninguna, 'IN (7, 9)');
    for (const col of ['fd2.fk_product', 'fk_product', 'pfp_m.fk_product']) {
      expect(sql).toContain(`AND ${col} IN (7, 9)`);
    }
    expect(sql).toContain('WHERE pc.rowid IN (7, 9)');
  });

  it("'venta' usa el costo de la línea y respalda con cprod; las demás, solo cprod", () => {
    expect(costoUnitarioSql('venta', ninguna).expr).toBe(
      'COALESCE(NULLIF(fd.buy_price_ht, 0), cprod.costo, 0)',
    );
    expect(costoUnitarioSql('pmp', ninguna).expr).toBe('COALESCE(cprod.costo, 0)');
  });

  it('participación del almacén: si la columna existe, costo = venta neta − %', () => {
    const c = costoUnitarioSql('pmp', todas);
    expect(c.expr).toContain('WHEN ppart.pct_participacion > 0');
    expect(c.join).toContain('product_extrafields ppart ON ppart.fk_object = p.rowid');
    expect(costoUnitarioSql('pmp', ninguna).join).not.toContain('ppart');
  });

  it('costo con IVA solo para mostrar', () => {
    expect(costoVistaSql('c', true, 'fd.tva_tx')).toBe(
      '((c) * (1 + COALESCE(fd.tva_tx, 0) / 100))',
    );
    expect(costoVistaSql('c', false, 'fd.tva_tx')).toBe('c');
  });

  it('margen %: rentabilidad sobre venta, utilidad (por defecto) sobre costo; divisor 0 → NULL', () => {
    expect(margenPctSql('v', 'c', 'rentabilidad')).toBe(
      'ROUND(((v) - (c)) / NULLIF(v, 0) * 100, 2)',
    );
    expect(margenPctSql('v', 'c', 'utilidad')).toBe('ROUND(((v) - (c)) / NULLIF(c, 0) * 100, 2)');
    expect(tipoMargen('rentabilidad')).toBe('rentabilidad');
    expect(tipoMargen(undefined)).toBe('utilidad');
    expect(tipoMargen('pct_venta')).toBe('utilidad');
  });
});
