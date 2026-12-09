import { NotFoundException, BadRequestException } from '@nestjs/common';
import { Reloj } from '@erp/shared';
import { describe, expect, it, vi } from 'vitest';
import { CierreCajaPdfService } from './cierre-caja-pdf.service.js';

const informe = (id: number, d: Record<string, unknown> = {}) => ({
  rowid: id,
  usuario: 'Ana',
  estado: 2,
  fecha_apertura: '2026-12-02 08:00:00',
  fecha_cierre: '2026-12-02 18:00:00',
  almacen: null,
  sucursal: null,
  turno: null,
  device_ape: 'CAJA',
  device_cierre: 'CAJA',
  base: 0,
  totalVentas: 1000,
  metodosPago: new Map([['Efectivo', 1000]]),
  mEntradas: 0,
  mSalidas: 0,
  facturasPos: [{ ref: 'F-1', fecha_fmt: '02/12/2026', total_ttc: 1000, metodo: 'Efectivo' }],
  facturasElec: [],
  facturasBorrador: [],
  devoluciones: [],
  totalPos: 1000,
  totalElec: 0,
  totalBorrador: 0,
  totalDev: 0,
  monto_contado_cajero: 1000,
  datos: null,
  entradasSalidas: [],
  observacion: '',
  ...d,
});

function crear(
  o: {
    informes?: Record<number, ReturnType<typeof informe>>;
    cuadre?: string | null;
    ids?: number[];
  } = {},
) {
  const informes = o.informes ?? { 7: informe(7) };
  const facturas = {
    todasLasCuentas: vi.fn(async () => [{ id: 3, nombre: 'Efectivo' }]),
    impuestosDeAperturas: vi.fn(async () => []),
    porRefLocal: vi.fn(async () => []),
    ventasPorProductoDeAperturas: vi.fn(async () => []),
  };
  const productos = { externos: vi.fn(async () => new Map()), categoriaPrincipal: vi.fn() };
  const servicio = new CierreCajaPdfService(
    {
      informe: vi.fn(async (id: number, op: unknown) => {
        expect(op).toEqual({ marcarEditados: true });
        return informes[id] ?? null;
      }),
    } as never,
    {
      sesion: vi.fn(async () => ({ cuadreJson: o.cuadre ?? null, cerrado: true })),
    } as never,
    {
      sesionesDelDia: vi.fn(async () => o.ids ?? []),
      sesionesDelRango: vi.fn(
        async (_d: string, _h: string, ids: number[] | null) => ids ?? o.ids ?? [],
      ),
    } as never,
    facturas as never,
    productos as never,
    { valores: async () => new Map([['MAIN_INFO_SOCIETE_NOM', 'EMPRESA']]) } as never,
    { dolibarrDocumentsRoot: '' } as never,
    new Reloj(),
  );
  return { servicio, facturas, productos };
}

describe('CierreCajaPdfService', () => {
  it('sesión: PDF con el nombre de integros; el cuadre con el nombre de la cuenta', async () => {
    const { servicio, productos, facturas } = crear({
      cuadre: '[{"id": 3, "label": "Caja", "valor": 600}, {"id": 3, "label": "x", "valor": 400}]',
    });
    const registro = { textos: [] as string[], posiciones: [] as Array<[number, number]> };
    const r = await servicio.sesion(7, registro);
    expect(r.nombre).toBe('cierre_db_7.pdf');
    expect(r.contenido.subarray(0, 4).toString()).toBe('%PDF');
    // Los dos medios del cuadre son la misma cuenta: un solo «Efectivo» de $1.000 que cuadra.
    expect(registro.textos).toContain('CUADRE ✓');
    expect(registro.textos.filter((t) => t === '$1.000').length).toBeGreaterThan(2);
    expect(registro.textos).toContain('✓');
    // Sin productos externos ni categoría configurada no consulta las ventas por producto.
    expect(productos.externos).toHaveBeenCalled();
    expect(facturas.ventasPorProductoDeAperturas).not.toHaveBeenCalled();
  });

  it('sesión inexistente: 404 como integros', async () => {
    await expect(crear().servicio.sesion(99)).rejects.toThrow(NotFoundException);
  });

  it('día: cajero y día válidos; sin sesiones, 404', async () => {
    const { servicio } = crear();
    await expect(servicio.dia(0, '2026-12-02', 'agrupado')).rejects.toThrow(BadRequestException);
    await expect(servicio.dia(1, '2026-02-30', 'agrupado')).rejects.toThrow(BadRequestException);
    await expect(servicio.dia(1, '2026-12-02', 'agrupado')).rejects.toMatchObject({
      response: { error: 'No se encontraron sesiones para esa fecha' },
    });
  });

  it('día detallado: una hoja por sesión; agrupado: una sola', async () => {
    const { servicio } = crear({ informes: { 7: informe(7), 8: informe(8) }, ids: [7, 8] });
    const det = { textos: [] as string[], posiciones: [] as Array<[number, number]> };
    const r = await servicio.dia(4, '2026-12-02', undefined, det);
    expect(r.nombre).toBe('cierre_db_dia_4_2026-12-02.pdf');
    expect(new Set(det.posiciones.map(([p]) => p))).toEqual(new Set([1, 2]));
    const agr = { textos: [] as string[], posiciones: [] as Array<[number, number]> };
    await servicio.dia(4, '2026-12-02', 'agrupado', agr);
    expect(agr.textos.filter((t) => t === 'RESUMEN DE CIERRE')).toHaveLength(1);
    expect(agr.textos).toContain('$2.000');
  });

  it('informe del rango: comprimido agrupa por cajero y día; detallado, una hoja por sesión', async () => {
    const { servicio } = crear({
      informes: {
        9: informe(9, { fecha_apertura: '2026-12-02 14:00:00', base: 500 }),
        8: informe(8, { base: 300 }),
        7: informe(7, { usuario: 'Beto', fecha_apertura: '2026-12-01 08:00:00' }),
      },
      ids: [9, 8, 7],
    });
    const registro = { textos: [] as string[], posiciones: [] as Array<[number, number]> };
    const r = await servicio.rango({ desde: '2026-12-01', hasta: '2026-12-02' }, registro);
    expect(r.nombre).toBe('informe_cierres_2026-12-01_2026-12-02.pdf');
    const t = registro.textos;
    expect(t.slice(0, 6)).toEqual([
      'RESUMEN GENERAL DE VENTAS',
      'PERIODO',
      '01/12/2026 al 02/12/2026',
      'TOTAL VENTAS',
      '$3.000',
      'VENTAS POR CAJERO',
    ]);
    // Ana tiene dos sesiones el 2 de diciembre: un bloque con la base sumada.
    const ana = t.indexOf('ANA');
    expect(t.slice(ana, ana + 5)).toEqual(['ANA', 'BASE', '$800', 'ESTADO', 'Cerrado']);
    expect(t.filter((x) => x === 'ANA')).toHaveLength(1);
    expect(t).toContain('BETO');

    const det = { textos: [] as string[], posiciones: [] as Array<[number, number]> };
    const d = await servicio.rango(
      { desde: '2026-12-01', hasta: '2026-12-02', modo: 'detallado', ids: [7] },
      det,
    );
    expect(d.nombre).toBe('cierres_detallado_2026-12-01_2026-12-02.pdf');
    expect(det.textos[0]).toBe('RESUMEN GENERAL DE VENTAS');
    // Resumen en la hoja 1 y la sesión en la 2.
    expect(det.posiciones[det.posiciones.length - 1][0]).toBe(2);
  });

  it('informe del rango: valida fechas, modo y sesiones', async () => {
    const { servicio } = crear({ ids: [] });
    const error = (e: string) => ({ response: { error: e } });
    await expect(
      servicio.rango({ desde: '2026-13-01', hasta: '2026-12-02' }),
    ).rejects.toMatchObject(error('Fechas inválidas.'));
    await expect(
      servicio.rango({ desde: '2026-12-03', hasta: '2026-12-02' }),
    ).rejects.toMatchObject(error('La fecha final es anterior a la inicial.'));
    await expect(
      servicio.rango({ desde: '2025-12-01', hasta: '2026-12-02' }),
    ).rejects.toMatchObject(error('Elija un rango de hasta un año.'));
    await expect(
      servicio.rango({ desde: '2026-12-01', hasta: '2026-12-02', modo: 'otro' }),
    ).rejects.toMatchObject(error('Modo inválido.'));
    await expect(
      servicio.rango({ desde: '2026-12-01', hasta: '2026-12-02', ids: ['1 OR 1'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.rango({ desde: '2026-12-01', hasta: '2026-12-02' }),
    ).rejects.toMatchObject(error('No hay cierres en ese rango.'));
  });
});
