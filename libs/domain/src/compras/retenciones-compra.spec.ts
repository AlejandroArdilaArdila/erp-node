import { calcularRetenciones, type EntradaRetenciones } from './retenciones-compra.js';

const linea = (id: number, idProducto: number | null, ht: string, iva = '0', regalo = false) => {
  const ttc = (Number(ht) + Number(iva)).toFixed(2);
  return { id, idProducto, totalSinIva: ht, totalIva: iva, totalConIva: ttc, regalo };
};

const base = (e: Partial<EntradaRetenciones> = {}): EntradaRetenciones => ({
  sinDecimales: false,
  totalSinIva: '0',
  totalIva: '0',
  lineas: [],
  grupos: [],
  aplica: { retefuente: true, reteica: true, reteiva: true },
  retefuente: new Map(),
  reteiva: null,
  reteica: {
    ciudadEmpresa: 169,
    ciudadTercero: 169,
    omitirMismaCiudad: false,
    actividad: { ok: true, valor: { id: 5, tarifa: '4.14', base: '0' } },
    ciudad: null,
  },
  ...e,
});

describe('retenciones de la factura de proveedor (calcularRetencionesFactura de integros)', () => {
  it('retefuente: base mínima por cuenta y cada línea con su tarifa; total neto', () => {
    const r = calcularRetenciones(
      base({
        totalSinIva: '700000',
        lineas: [
          linea(1, 10, '300000', '57000'),
          linea(2, 11, '300000', '57000'),
          linea(3, 12, '100000'),
        ],
        grupos: [{ grupo: 11, productos: new Set([10, 11, 12]) }],
        retefuente: new Map([
          [10, { tipo: 'ok', cuenta: '23654001', porcentaje: '0.025', base: '520000' }],
          [11, { tipo: 'ok', cuenta: '23654001', porcentaje: '0.035', base: '520000' }],
          // Otra cuenta sin llegar a su base: no retiene.
          [12, { tipo: 'ok', cuenta: '23651502', porcentaje: '0.11', base: '200000' }],
        ]),
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.lineas.get(1)).toMatchObject({
      retefuente: '7500',
      cuentaRetefuente: '23654001',
    });
    expect(r.valor.lineas.get(2)).toMatchObject({ retefuente: '10500' });
    expect(r.valor.lineas.get(3)).toMatchObject({ retefuente: '0', cuentaRetefuente: null });
    expect(r.valor.cabecera.retefuente).toBe('18000');
    expect(r.valor.totalConIva).toBe('796000');
    expect([...r.valor.calculados]).toEqual([11]);
  });

  it('retefuente: sin el "Aplica" del proveedor no se calcula; regalos fuera de la base', () => {
    const entrada = base({
      totalSinIva: '600000',
      lineas: [linea(1, 10, '500000'), linea(2, 10, '100000', '0', true)],
      grupos: [{ grupo: 11, productos: new Set([10]) }],
      retefuente: new Map([[10, { tipo: 'ok', cuenta: 'C', porcentaje: '0.025', base: '520000' }]]),
    });
    const r = calcularRetenciones(entrada);
    // El regalo no suma: 500.000 < 520.000.
    expect(r.ok && r.valor.cabecera.retefuente).toBe('0');
    const sin = calcularRetenciones({
      ...entrada,
      aplica: { ...entrada.aplica, retefuente: false },
    });
    expect(sin.ok && [...sin.valor.calculados]).toEqual([]);
  });

  it('el error de la tarifa de un producto detiene el cálculo', () => {
    const r = calcularRetenciones(
      base({
        lineas: [linea(1, 10, '1')],
        grupos: [{ grupo: 11, productos: new Set([10]) }],
        retefuente: new Map([[10, { tipo: 'error', mensaje: 'Sin UVT' }]]),
      }),
    );
    expect(r).toEqual({ ok: false, mensaje: 'Sin UVT' });
  });

  it('reteIVA: % del IVA por línea con producto y de la cabecera, redondeado (corrige integros)', () => {
    const r = calcularRetenciones(
      base({
        totalSinIva: '2000000',
        totalIva: '380000.33',
        lineas: [linea(1, 10, '1000000', '190000.33'), linea(2, null, '1000000', '190000')],
        grupos: [{ grupo: 10, productos: new Set([10]) }],
        reteiva: { ok: true, valor: { id: 3, porcentaje: '15', base: '1404000' } },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.valor.lineas.get(1)).toMatchObject({ reteiva: '28500.05', conceptoReteiva: 3 });
    expect(r.valor.lineas.get(2)).toMatchObject({ reteiva: '0', conceptoReteiva: null });
    // 380.000,33 × 15 % = 57.000,0495 → 57.000,05.
    expect(r.valor.cabecera.reteiva).toBe('57000.05');
  });

  it('reteIVA bajo la base: la cabecera en 0 pero se calculó', () => {
    const r = calcularRetenciones(
      base({
        totalSinIva: '100',
        lineas: [linea(1, 10, '100', '19')],
        grupos: [{ grupo: 10, productos: new Set([10]) }],
        reteiva: { ok: true, valor: { id: 3, porcentaje: '15', base: '1404000' } },
      }),
    );
    expect(r.ok && r.valor.cabecera.reteiva).toBe('0');
    expect(r.ok && [...r.valor.calculados]).toEqual([10]);
  });

  it('reteICA: misma ciudad, tarifa por mil; otra ciudad no retiene', () => {
    const entrada = base({
      totalSinIva: '1000000',
      lineas: [linea(1, 10, '1000000')],
      grupos: [{ grupo: 9, productos: new Set([10]) }],
    });
    const r = calcularRetenciones(entrada);
    expect(r.ok && r.valor.cabecera.reteica).toBe('4140');
    expect(r.ok && r.valor.lineas.get(1)).toMatchObject({ ica: '4140', actividadIca: 5 });
    const otra = calcularRetenciones({
      ...entrada,
      reteica: { ...entrada.reteica, ciudadTercero: 200 },
    });
    expect(otra.ok && otra.valor.cabecera).toMatchObject({ reteica: '0', reteicaCiudad: null });
    expect(otra.ok && [...otra.valor.calculados]).toEqual([9]);
  });

  it('reteICA: con la tarifa de la ciudad del proveedor, aunque sea otra ciudad', () => {
    const r = calcularRetenciones(
      base({
        totalSinIva: '1000000',
        lineas: [linea(1, 10, '1000000')],
        grupos: [{ grupo: 9, productos: new Set([10]) }],
        reteica: {
          ciudadEmpresa: 169,
          ciudadTercero: 200,
          omitirMismaCiudad: false,
          actividad: { ok: true, valor: { id: 5, tarifa: '4.14', base: '0' } },
          ciudad: { ok: true, valor: { id: 8, tarifa: '7', base: null } },
        },
      }),
    );
    expect(r.ok && r.valor.cabecera).toMatchObject({ reteica: '7000', reteicaCiudad: 8 });
  });

  it('reteICA: el mensaje dice a quién le falta la ciudad (corrige integros)', () => {
    const e = base({
      lineas: [linea(1, 10, '1')],
      grupos: [{ grupo: 9, productos: new Set([10]) }],
    });
    expect(calcularRetenciones({ ...e, reteica: { ...e.reteica, ciudadTercero: 0 } })).toEqual({
      ok: false,
      mensaje: 'El tercero no tiene una ciudad asignada.',
    });
    expect(calcularRetenciones({ ...e, reteica: { ...e.reteica, ciudadEmpresa: -1 } })).toEqual({
      ok: false,
      mensaje: 'La empresa no tiene una ciudad asignada.',
    });
  });

  it('sin decimales: retenciones y total en pesos enteros', () => {
    const r = calcularRetenciones(
      base({
        sinDecimales: true,
        totalSinIva: '1000001',
        lineas: [linea(1, 10, '1000001', '190000.19')],
        grupos: [{ grupo: 11, productos: new Set([10]) }],
        retefuente: new Map([[10, { tipo: 'ok', cuenta: 'C', porcentaje: '0.025', base: '0' }]]),
      }),
    );
    expect(r.ok && r.valor.cabecera.retefuente).toBe('25000');
    expect(r.ok && r.valor.totalConIva).toBe('1165001');
  });

  describe('nota crédito (tipo de documento 5)', () => {
    const nota = (notaCredito: EntradaRetenciones['notaCredito'], ht = '-300000') =>
      base({
        totalSinIva: ht,
        totalIva: '-57000',
        lineas: [linea(1, 10, ht, '-57000')],
        grupos: [
          { grupo: 11, productos: new Set([10]) },
          { grupo: 10, productos: new Set([10]) },
          { grupo: 9, productos: new Set([10]) },
        ],
        retefuente: new Map([
          [10, { tipo: 'ok', cuenta: 'C', porcentaje: '0.025', base: '520000' }],
        ]),
        reteiva: { ok: true, valor: { id: 3, porcentaje: '15', base: '0' } },
        notaCredito,
      });

    it('con factura de origen: practica (en negativo) las retenciones que la factura practicó', () => {
      const r = calcularRetenciones(
        nota({ origen: { retefuente: true, reteiva: false, reteica: true } }),
      );
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      // Bajo la base mínima, pero la factura retuvo.
      expect(r.valor.cabecera.retefuente).toBe('-7500');
      expect(r.valor.lineas.get(1)).toMatchObject({ retefuente: '-7500', cuentaRetefuente: 'C' });
      // La factura no retuvo IVA: la nota tampoco, aunque la base mínima sea 0.
      expect(r.valor.cabecera.reteiva).toBe('0');
      expect(r.valor.cabecera.reteica).toBe('-1242');
      // -357.000 menos retenciones negativas.
      expect(r.valor.totalConIva).toBe('-348258');
    });

    it('sin factura de origen: el valor absoluto contra la base mínima', () => {
      const bajo = calcularRetenciones(nota({ origen: null }));
      expect(bajo.ok && bajo.valor.cabecera.retefuente).toBe('0');
      // La base de reteIVA es 0: |−300.000| la alcanza.
      expect(bajo.ok && bajo.valor.cabecera.reteiva).toBe('-8550');
      const alto = calcularRetenciones(nota({ origen: null }, '-600000'));
      expect(alto.ok && alto.valor.cabecera.retefuente).toBe('-15000');
    });

    it('una factura (sin nota crédito) con totales negativos no retiene', () => {
      const r = calcularRetenciones(nota(undefined));
      expect(r.ok && r.valor.cabecera.retefuente).toBe('0');
      expect(r.ok && r.valor.cabecera.reteiva).toBe('0');
    });
  });
});
