import { phpJsonDecode } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { pdfCierreCaja, pdfInformeCierres } from './cierre-caja-pdf.js';
import {
  agruparPorDia,
  cierreInforme,
  type DatosCierrePdf,
  etiquetaImpuesto,
  franjaFechas,
  pendientesVerificados,
  reportePos,
  resumenCierre,
  resumenesCierre,
  resumenGeneral,
  textoObservacion,
  unirSesiones,
} from './cierre-caja-pdf.reglas.js';

const sesion = (d: Partial<DatosCierrePdf> = {}): DatosCierrePdf => ({
  usuario: 'Ana Pérez',
  fechaApertura: '2026-12-02 08:00:00',
  fechaCierre: '2026-12-02 18:30:00',
  dispositivoApertura: 'CAJA-1',
  dispositivoCierre: 'CAJA-1',
  almacen: null,
  sucursal: null,
  turno: null,
  base: '100000',
  totalVentas: '500000',
  metodos: [
    ['Efectivo', '300000'],
    ['CREDIBANCO', '200000'],
  ],
  entradas: '50000',
  salidas: '20000',
  facturasPos: [{ ref: 'F-1', fecha: '02/12/2026', total: '300000', metodo: 'Efectivo' }],
  facturasElec: [{ ref: 'FE-1', fecha: '02/12/2026', total: '200000', metodo: 'CREDIBANCO' }],
  facturasBorrador: [],
  devoluciones: [{ ref: 'NC-1', fecha: '02/12/2026', total: '-10000', metodo: 'Efectivo' }],
  totalPos: '300000',
  totalElec: '200000',
  totalBorrador: '0',
  totalDev: '10000',
  contado: '620000',
  cuadre: [
    ['Efectivo', '420000'],
    ['CREDIBANCO', '200000'],
  ],
  cuadreCerrado: true,
  cajaAbierta: false,
  sinCuadre: false,
  cuadreSinCerrar: false,
  impuestos: [{ tasa: '19.000', base: '420168.07', valor: '79831.93' }],
  resumenes: { externos: [], categorias: [] },
  movimientos: [
    { entrada: true, monto: '50000', fecha: '02/12/2026 09:00', descripcion: 'Base', metodo: '' },
    {
      entrada: false,
      monto: '20000',
      fecha: '02/12/2026 12:00',
      descripcion: 'Hielo',
      metodo: 'Efectivo',
    },
  ],
  pendientes: { facturas: [], notas: [], movimientos: [] },
  observacion: '',
  ...d,
});

describe('resumen del cierre', () => {
  it('sistema = base + ventas + entradas − salidas − notas; diferencia con el cajero', () => {
    const r = resumenCierre(sesion());
    expect(r.sistema.toString()).toBe('620000');
    expect(r.totalEntradas.toString()).toBe('650000');
    expect(r.totalSalidas.toString()).toBe('30000');
    expect(r.diferencia?.toString()).toBe('0');
    expect(r.motivos).toEqual([]);
  });

  it('cuadre por medio: el efectivo esperado absorbe base, notas y movimientos sin medio', () => {
    const r = resumenCierre(sesion());
    // Efectivo esperado = sistema (620.000) − CREDIBANCO (200.000) = 420.000
    expect(r.metodos).toEqual([
      {
        metodo: 'Efectivo',
        valor: '$300.000',
        cuadre: '$420.000',
        diferencia: '✓',
        colorDiferencia: 'verde',
      },
      {
        metodo: 'CREDIBANCO',
        valor: '$200.000',
        cuadre: '$200.000',
        diferencia: '✓',
        colorDiferencia: 'verde',
      },
    ]);
    const faltante = resumenCierre(sesion({ cuadre: [['CREDIBANCO', '150000']] }));
    expect(faltante.metodos[1]).toMatchObject({ diferencia: '-$50.000', colorDiferencia: 'rojo' });
    // Un medio solo en el cuadre (sin ventas) también sale.
    const extra = resumenCierre(sesion({ cuadre: [['Nequi', '5000']] }));
    expect(extra.metodos.map((m) => [m.metodo, m.valor])).toContainEqual(['Nequi', '—']);
  });

  it('validez: caja abierta, sin cuadre o cuadre sin cerrar', () => {
    expect(
      resumenCierre(sesion({ cajaAbierta: true, cuadre: null, sinCuadre: true })).motivos,
    ).toEqual([
      ['la caja está abierta', 'CAJA ABIERTA'],
      ['no se ha realizado el cuadre de caja', 'SIN CUADRE DE CAJA'],
    ]);
    expect(resumenCierre(sesion({ cuadreSinCerrar: true })).motivos).toEqual([
      ['el cuadre de caja no se ha cerrado', 'CUADRE SIN CERRAR'],
    ]);
  });

  it('lo pendiente del POS suma al sistema (no sincronizado)', () => {
    const r = resumenCierre(
      sesion({
        pendientes: {
          facturas: [{ fecha: null, ref: 'P-1', tipo: 'POS', metodo: 'Efectivo', valor: '15000' }],
          notas: [{ fecha: null, ref: 'N-1', valor: '5000' }],
          movimientos: [{ entrada: false, fecha: null, descripcion: 'x', monto: '7000' }],
        },
      }),
    );
    expect(r.notas.toString()).toBe('15000');
    expect(r.salidasCaja.toString()).toBe('27000');
    expect(r.sistemaNoSincronizado.toString()).toBe('3000');
  });

  it('textos de impuestos, fechas y observaciones', () => {
    expect(etiquetaImpuesto('19.0000')).toBe('IVA 19%');
    expect(etiquetaImpuesto('5.5')).toBe('IVA 5.5%');
    expect(etiquetaImpuesto('0')).toBe('EXENTO');
    expect(franjaFechas('2026-12-02 08:00:00', '2026-12-02 18:30:00')).toBe(
      '02/12/2026  08:00 → 18:30',
    );
    expect(franjaFechas('2026-12-02 08:00:00', '2026-12-03 01:00:00')).toBe(
      '02/12/2026 08:00 → 03/12/2026 01:00',
    );
    expect(franjaFechas('2026-12-02 08:00:00', null)).toBe('02/12/2026  08:00 → en curso');
    expect(textoObservacion('[{"obs": " uno "}, {"obs": ""}, {"obs": "dos"}]')).toBe('uno\ndos');
    expect(textoObservacion('  texto libre ')).toBe('texto libre');
  });
});

describe('lo que reportó el POS', () => {
  const datos = phpJsonDecode(
    JSON.stringify({
      facturas: [
        {
          ref: 'L-1',
          tipo: 'FE',
          fecha: '2026-12-02',
          valor: 1000,
          metodo: 'Efectivo',
          sincronizado: 0,
        },
        { ref: 'L-2', tipo: 'POS', valor: '2000', sincronizado: 0 },
        { ref: 'L-3', tipo: 'POS', valor: 3000, sincronizado: 1 },
      ],
      notas: [
        { ref: 'NL-1', valor: -500, sincronizado: 0 },
        { ref: 'L-2', valor: 100, sincronizado: 0 },
      ],
      entradasalida: [
        { tipo: 'salida', monto: 7000, descripcion: ' Hielo ', sincronizado: 0 },
        { tipo: 'entrada', monto: 900, descripcion: 'Base', sincronizado: 0 },
      ],
    }),
  );

  it('solo lo marcado sin sincronizar, con valores absolutos', () => {
    const r = reportePos(datos);
    expect(r.facturas.map((f) => [f.refLocal, f.valor, f.tipo])).toEqual([
      ['L-1', '1000', 'FE'],
      ['L-2', '2000', 'POS'],
    ]);
    expect(r.notas.map((n) => n.valor)).toEqual(['500', '100']);
    expect(r.movimientos).toHaveLength(2);
    expect(reportePos(null)).toEqual({ facturas: [], notas: [], movimientos: [] });
  });

  it('corrige integros: lo que ya llegó al ERP no es pendiente', () => {
    const p = pendientesVerificados(
      reportePos(datos),
      [
        { refLocal: 'L-1', tipo: 0 },
        // L-2 llegó como factura, no como nota: la nota L-2 sigue pendiente.
        { refLocal: 'L-2', tipo: 0 },
      ],
      [{ entrada: false, monto: '7000.20', fecha: null, descripcion: 'hielo', metodo: '' }],
    );
    expect(p.facturas).toEqual([]);
    expect(p.notas.map((n) => n.ref)).toEqual(['NL-1', 'L-2']);
    expect(p.movimientos.map((m) => m.descripcion)).toEqual(['Base']);
  });
});

describe('resúmenes por producto y categoría', () => {
  it('externos por producto y el resto por categoría principal, por valor vendido', () => {
    const r = resumenesCierre(
      [
        { producto: 1, devolucion: false, cantidad: '2', valor: '1000' },
        { producto: 1, devolucion: true, cantidad: '-1', valor: '-500' },
        { producto: 2, devolucion: false, cantidad: '3', valor: '9000' },
        { producto: 3, devolucion: false, cantidad: '1', valor: '4000' },
        { producto: 0, devolucion: false, cantidad: '1', valor: '100' },
      ],
      new Map([[1, 'Recarga']]),
      new Map([
        [2, 'Bebidas'],
        [3, 'Bebidas'],
      ]),
    );
    expect(r.externos).toEqual([
      {
        etiqueta: 'Recarga',
        cantidadVendida: '2',
        valorVendido: '1000',
        cantidadDevuelta: '1',
        valorDevuelto: '500',
        neto: '500',
      },
    ]);
    expect(r.categorias.map((c) => [c.etiqueta, c.valorVendido])).toEqual([
      ['Bebidas', '13000'],
      ['Sin categoría', '100'],
    ]);
    expect(resumenesCierre([], new Map(), null)).toEqual({ externos: [], categorias: [] });
  });
});

describe('día agrupado', () => {
  it('suma las sesiones y corrige integros (validez, contado vacío, impuestos y observaciones)', () => {
    const a = sesion({ observacion: 'primera' });
    const b = sesion({
      fechaApertura: '2026-12-02 19:00:00',
      fechaCierre: null,
      cajaAbierta: true,
      contado: null,
      cuadre: null,
      sinCuadre: true,
      cuadreCerrado: false,
      metodos: [['Nequi', '1000']],
      impuestos: [
        { tasa: '19', base: '100', valor: '19' },
        { tasa: '5', base: '10', valor: '0.5' },
      ],
      observacion: '[{"obs": "segunda"}]',
    });
    const u = unirSesiones([a, b], { externos: [], categorias: [] });
    expect(u.base).toBe('200000');
    expect(u.metodos).toEqual([
      ['Efectivo', '300000'],
      ['CREDIBANCO', '200000'],
      ['Nequi', '1000'],
    ]);
    expect(u.contado).toBe('620000');
    expect(u.cuadre).toEqual(a.cuadre);
    expect(u.fechaCierre).toBeNull();
    expect([u.cajaAbierta, u.sinCuadre, u.cuadreCerrado]).toEqual([true, true, false]);
    expect(u.impuestos).toEqual([
      { tasa: '19', base: '420268.07', valor: '79850.93' },
      { tasa: '5', base: '10', valor: '0.5' },
    ]);
    expect(u.facturasPos).toHaveLength(2);
    expect(u.observacion).toBe('primera\nsegunda');
    const sinContado = unirSesiones([sesion({ contado: null })], { externos: [], categorias: [] });
    expect(sinContado.contado).toBeNull();
  });
});

describe('PDF', () => {
  const opciones = {
    empresa: 'EMPRESA S.A.S.',
    logo: null,
    sucursales: false,
    generado: '02/12/2026 20:00',
  };

  it('las secciones en el orden de integros, con la columna del cuadre', async () => {
    const registro: string[] = [];
    const pdf = await pdfCierreCaja([sesion({ observacion: 'Faltó cambio' })], 'Ana Pérez', {
      ...opciones,
      registro,
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const orden = [
      'ANA PÉREZ',
      '02/12/2026  08:00 → 18:30',
      'RESUMEN DE CIERRE',
      'CUADRE ✓',
      'ENTRADAS',
      '  Saldo apertura:',
      'TOTAL ENTRADAS:',
      'SALIDAS',
      '  Notas crédito:',
      'SISTEMA (E - S):',
      'CAJERO:',
      'DIFERENCIA:',
      'RESUMEN GENERAL',
      'IMPUESTOS',
      'IVA 19%',
      'OBSERVACIONES',
      'Faltó cambio',
      'POS',
      'FACTURAS ELECTRÓNICAS',
      'DEVOLUCIONES',
      'ENTRADAS Y SALIDAS DE CAJA',
      'NETO (E - S):',
    ];
    const posiciones = orden.map((t) => registro.indexOf(t));
    expect(posiciones.every((p) => p >= 0)).toBe(true);
    expect([...posiciones].sort((x, y) => x - y)).toEqual(posiciones);
    expect(registro).not.toContain('DATOS NO SINCRONIZADOS (pendientes en POS)');
    expect(registro).toContain('Salida Caja - Efectivo');
    expect(registro).toContain('-$20.000');
  });

  it('caja abierta sin cuadre: aviso de no válido y columna «SIN CUADRE»', async () => {
    const registro: string[] = [];
    await pdfCierreCaja(
      [sesion({ cajaAbierta: true, fechaCierre: null, cuadre: null, sinCuadre: true })],
      'Ana',
      { ...opciones, registro },
    );
    expect(registro).toContain(
      '⚠  Documento NO VÁLIDO como cierre: la caja está abierta y no se ha realizado el cuadre de caja.',
    );
    expect(registro).toContain('SIN CUADRE');
    expect(registro).toContain('02/12/2026  08:00 → en curso');
  });

  it('tablas largas siguen en otra hoja con su cabecera', async () => {
    const registro: string[] = [];
    const posiciones: Array<[number, number]> = [];
    const muchas = Array.from({ length: 80 }, (_, i) => ({
      ref: `F-${i}`,
      fecha: '02/12/2026',
      total: '1000',
      metodo: 'Efectivo',
    }));
    await pdfCierreCaja([sesion({ facturasPos: muchas })], 'Ana', {
      ...opciones,
      registro,
      posiciones,
    });
    expect(registro.filter((t) => t === '# FACTURA').length).toBeGreaterThan(2);
    expect(Math.max(...posiciones.map(([p]) => p))).toBeGreaterThan(1);
    // Ninguna celda pasa del margen inferior (279,4 − 14 mm).
    expect(posiciones.every(([, y]) => y <= 265.4)).toBe(true);
  });
});

describe('informe de cierres del rango', () => {
  const tres = () => [
    cierreInforme(
      9,
      sesion({
        fechaApertura: '2026-12-02 14:00:00',
        fechaCierre: null,
        cajaAbierta: true,
        totalVentas: '100000',
        metodos: [['Nequi', '100000']],
        impuestos: [{ tasa: '5', base: '100', valor: '5' }],
      }),
    ),
    cierreInforme(8, sesion()),
    cierreInforme(7, sesion({ usuario: 'Beto', fechaApertura: '2026-12-01 08:00:00' })),
  ];

  it('agrupa por cajero y día: suma y corrige base, estado y cierre de integros', () => {
    const g = agruparPorDia(tres());
    expect(g.map((c) => [c.usuario, c.ids])).toEqual([
      ['Ana Pérez', [9, 8]],
      ['Beto', [7]],
    ]);
    expect(g[0]).toMatchObject({
      base: '200000',
      totalVentas: '600000',
      abierta: true,
      fechaCierre: null,
      transacciones: 4,
      devoluciones: 2,
    });
    // Medios e impuestos en el orden en que aparecen.
    expect(g[0].medios.map(([k]) => k)).toEqual(['Nequi', 'Efectivo', 'CREDIBANCO']);
    expect(g[0].impuestos.map((i) => i.tasa)).toEqual(['5', '19.000']);
  });

  it('resumen general: por cajero (mayor total primero), por día y medios por valor', () => {
    const r = resumenGeneral(tres(), { externos: [], categorias: [] });
    expect(r.desde).toBe('2026-12-01');
    expect(r.hasta).toBe('2026-12-02');
    expect(r.totalVentas).toBe('1100000');
    expect(r.porCajero).toEqual([
      { nombre: 'Ana Pérez', sesiones: 2, total: '600000' },
      { nombre: 'Beto', sesiones: 1, total: '500000' },
    ]);
    expect(r.porDia.map((f) => f.nombre)).toEqual(['2026-12-01', '2026-12-02']);
    expect(r.medios).toEqual([
      ['Efectivo', '600000'],
      ['CREDIBANCO', '400000'],
      ['Nequi', '100000'],
    ]);
    expect(r.impuestos.map((i) => i.tasa)).toEqual(['19', '5']);
  });

  it('PDF comprimido: resumen general y un bloque por cajero y día', async () => {
    const registro: string[] = [];
    const bloques = tres();
    const pdf = await pdfInformeCierres(
      resumenGeneral(bloques, { externos: [], categorias: [] }),
      { modo: 'comprimido', cierres: agruparPorDia(bloques) },
      { empresa: 'X', logo: null, sucursales: false, generado: '08/12/2026 10:00', registro },
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    const secciones = registro.filter((t) => /^[A-ZÍ ]{6,}$/.test(t) && !t.includes('CANT'));
    expect(secciones.slice(0, 6)).toEqual([
      'RESUMEN GENERAL DE VENTAS',
      'PERIODO',
      'TOTAL VENTAS',
      'VENTAS POR CAJERO',
      'CAJERO',
      'CIERRES',
    ]);
    expect(registro).toContain('VENTAS POR DÍA');
    expect(registro).toContain('ANA PÉREZ');
    expect(registro[registro.indexOf('ANA PÉREZ') + 4]).toBe('Abierto');
    expect(registro[registro.indexOf('ANA PÉREZ') + 8]).toBe('—');
  });
});
