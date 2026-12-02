import { NotFoundException } from '@nestjs/common';
import { camposPromocion } from './promociones-web.repositorio.js';
import { filasHistorial, PromocionesWebService } from './promociones-web.service.js';

describe('promociones web: funciones', () => {
  it('historial como getAuditoriaPromo: el más reciente primero, una fila por campo', () => {
    const json = JSON.stringify([
      { fecha: 'f1', usuario: 'Ana', accion: 'Creada', cambios: [] },
      {
        fecha: 'f2',
        usuario: 'Ana',
        accion: 'Modificada',
        cambios: [
          { campo: 'Descuento', antes: '5', despues: 10 },
          { campo: 'Prioridad', antes: null, despues: '2' },
        ],
      },
    ]);
    expect(filasHistorial(json)).toEqual([
      {
        grupo: 2,
        fecha: 'f2',
        usuario: 'Ana',
        accion: 'Modificada',
        campo: 'Descuento',
        antes: '5',
        despues: '10',
      },
      {
        grupo: 2,
        fecha: 'f2',
        usuario: 'Ana',
        accion: 'Modificada',
        campo: 'Prioridad',
        antes: '',
        despues: '2',
      },
      {
        grupo: 1,
        fecha: 'f1',
        usuario: 'Ana',
        accion: 'Creada',
        campo: '',
        antes: '',
        despues: '',
      },
    ]);
    expect(filasHistorial(null)).toEqual([]);
    expect(filasHistorial('{dañado')).toEqual([]);
  });

  it('estado: "expirada" por fecha final con la hora local; la hora se valida antes de ir al SQL', () => {
    const sql = camposPromocion('2026-12-01 22:10:00').estado.sql;
    expect(sql).toContain("p.date_end < '2026-12-01 22:10:00'");
    expect(() => camposPromocion("2026-12-01' OR 1=1 --")).toThrow();
  });
});

describe('PromocionesWebService', () => {
  const reloj = { ahora: () => new Date(2026, 11, 1, 22, 10, 0) };

  it('ficha inexistente → 404', async () => {
    const s = new PromocionesWebService(
      { ficha: vi.fn(async () => null) } as never,
      {} as never,
      reloj,
    );
    await expect(s.ficha(1, 9)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ventas y utilidad por producto en decimal exacto, con la ventana guardada', async () => {
    const repo = {
      ficha: vi.fn(async () => ({ id: 3, almacenes: 1, clientes: 1, proveedores: 1 })),
      productos: vi.fn(async () => [
        { idProducto: 5, costo: '1000.10', regalos: [{ idProducto: 6, cantidad: 1 }] },
      ]),
      productosDescuento: vi.fn(async () => [{ idProducto: 7, costo: '0' }]),
      ventana: vi.fn(async () => ({ desde: '2026-11-01 08:00:00', hasta: '2026-11-30 20:00:00' })),
    };
    const ventas = {
      resumen: vi.fn(
        async () =>
          new Map([
            [
              5,
              {
                idProducto: 5,
                unidades: '3',
                totalSinImpuestos: '4500.30',
                facturas: 2,
                regaladas: '0',
              },
            ],
            [
              6,
              { idProducto: 6, unidades: '0', totalSinImpuestos: '0', facturas: 0, regaladas: '2' },
            ],
          ]),
      ),
      compradores: vi.fn(async () => new Map([[3, 4]])),
    };
    const s = new PromocionesWebService(repo as never, ventas as never, reloj);
    const f = await s.ficha(1, 3);
    expect(ventas.resumen).toHaveBeenCalledWith(
      [5, 6, 7],
      { desde: '2026-11-01 08:00:00', hasta: '2026-11-30 20:00:00' },
      1,
    );
    expect(f.lineas[0]?.ventas).toEqual({
      unidades: '3',
      totalSinImpuestos: '4500.3',
      facturas: 2,
      regaladas: '0',
      precioPromedio: '1500.1',
      utilidad: '1500',
    });
    expect(f.lineas[0]?.regalos[0]).toMatchObject({ idProducto: 6, regaladas: '2' });
    expect(f.lineasDescuento[0]?.ventas.unidades).toBe('0');
    expect(f.compradores).toBe(4);
  });
});
