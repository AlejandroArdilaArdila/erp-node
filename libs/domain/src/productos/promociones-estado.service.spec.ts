import { ConflictException, NotFoundException } from '@nestjs/common';
import type { PromocionEstado } from './promociones-estado.repositorio.js';
import {
  agregarAuditoria,
  fechaLegible,
  productosParaPos,
  PromocionesEstadoService,
  regalosIncompletos,
  revisarDescuentos,
} from './promociones-estado.service.js';

const AHORA = new Date(2026, 11, 2, 10, 0, 0);
const admin = { id: 1, login: 'admin', nombre: 'Ana Gómez', admin: true, entity: 1 };

const promo = (p: Partial<PromocionEstado> = {}): PromocionEstado => ({
  id: 5,
  codigo: 'PM-5',
  descripcion: 'Prueba',
  status: 1,
  tipo: 1,
  tipoDescuento: 1,
  descuento: '10',
  cantidadCompra: 0,
  prioridad: 1,
  aplicaA: 1,
  clientes: 0,
  proveedores: 1,
  soloPromocion: false,
  valorMinimoCompra: '0',
  cantidadMinimaProductos: 0,
  validarCosto: false,
  descuentoConIva: true,
  inicio: '2026-11-01 00:00:00',
  fin: '2027-06-30 23:59:00',
  auditoria: null,
  ...p,
});

describe('cálculos de la etapa 2', () => {
  it('revisarDescuentos: con "Validar costo" marca los que quedan bajo el costo; monto variable en cero', () => {
    const r = revisarDescuentos(promo({ validarCosto: true, descuento: '50' }), [
      { ref: 'A', nombre: 'Arroz', precio: '1000', iva: '19', descuento: null, costo: '600' },
      { ref: 'B', nombre: 'Frijol', precio: '1000', iva: '19', descuento: null, costo: '300' },
    ]);
    expect(r.bajoCosto).toEqual([
      'A — Arroz: precio 1190, descuento 595, queda en 595 y cuesta 714',
    ]);
    const v = revisarDescuentos(promo({ tipoDescuento: 4 }), [
      { ref: 'C', nombre: 'Café', precio: '1000', iva: '0', descuento: '0', costo: '0' },
    ]);
    expect(v.sinDescuento).toEqual(['C — Café']);
  });

  it('regalosIncompletos: compra X lleva Y exige cantidades y regalos; en especie, la cantidad de regalo', () => {
    const filas = [{ ref: 'A', nombre: 'Arroz', cantidadCompra: 0, cantidadRegalo: 0, regalos: 0 }];
    expect(regalosIncompletos(3, filas)).toEqual([
      'A — Arroz: falta cantidad a comprar, cantidad de regalo, productos de regalo',
    ]);
    expect(regalosIncompletos(2, filas)).toEqual(['A — Arroz: falta cantidad de regalo']);
  });

  it('productosParaPos: porcentaje con IVA y monto sin IVA sobre el precio con IVA', () => {
    const fila = { idProducto: 9, ref: 'A', precioConIva: '1190', iva: '19', descuento: null };
    expect(productosParaPos(promo(), [fila])[0]).toEqual({
      idProducto: 9,
      ref: 'A',
      porcentajeIva: 19,
      tipoDescuento: 'porcentaje',
      descuento: 10,
      descuentoReal: 10,
      descuentoPromocion: 10,
      precioConIva: 1190,
      precioFinal: 1071,
    });
    const monto = productosParaPos(
      promo({ tipoDescuento: 3, descuento: '100', descuentoConIva: false }),
      [fila],
    );
    expect(monto[0]).toMatchObject({ tipoDescuento: 'monto', descuento: 119, precioFinal: 1071 });
    // En especie y las de regalo no llevan productos.
    expect(productosParaPos(promo({ tipo: 2, tipoDescuento: 2 }), [fila])).toEqual([]);
    expect(productosParaPos(promo({ tipo: 3 }), [fila])).toEqual([]);
  });

  it('agregarAuditoria conserva lo que había; un historial dañado empieza de nuevo', () => {
    const previo = JSON.stringify([
      { fecha: 'x', fk_user: 1, usuario: 'u', accion: 'Creada', cambios: [] },
    ]);
    const e = {
      fecha: '2026-12-02 10:00:00',
      fkUser: 1,
      usuario: 'Ana Gómez (admin)',
      accion: 'Lanzada',
    };
    expect(JSON.parse(agregarAuditoria(previo, e))).toHaveLength(2);
    expect(JSON.parse(agregarAuditoria('{dañado', e))).toEqual([
      {
        fecha: '2026-12-02 10:00:00',
        fk_user: 1,
        usuario: 'Ana Gómez (admin)',
        accion: 'Lanzada',
        cambios: [],
      },
    ]);
    expect(fechaLegible('2026-12-15 08:00:00')).toBe('15/12/2026 08:00');
  });
});

function crear(p: PromocionEstado | null, compradores = 0) {
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    promocion: vi.fn(async () => p),
    tiene: vi.fn(async () => true),
    crucesPaso4: vi.fn(async () => ({ productos: [], idOtra: 0 })),
    productosPaso4: vi.fn(async () => []),
    cambiarEstado: vi.fn(),
    eliminar: vi.fn(),
    productosParaPos: vi.fn(async () => ({ productos: [], total: 0 })),
  };
  const avisos = { avisar: vi.fn() };
  const auditoriaGlobal = { antes: vi.fn(async () => 'FOTOS'), registrar: vi.fn() };
  const tx = async (fn: (t: unknown) => unknown) => fn('TX');
  const servicio = new PromocionesEstadoService(
    repo as never,
    {
      productosDe: async () => new Map([[5, [9]]]),
      ventanas: async () => new Map([[5, { desde: 'a', hasta: 'b' }]]),
    } as never,
    { compradores: async () => new Map([[5, compradores]]) } as never,
    {
      ejecutar: tx,
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    avisos as never,
    { ahora: () => AHORA },
    auditoriaGlobal as never,
  );
  return { servicio, repo, avisos, auditoriaGlobal };
}

describe('PromocionesEstadoService', () => {
  it('lanzar: cambia a activa con "Lanzada" en el historial y avisa a los POS', async () => {
    const { servicio, repo, avisos } = crear(promo());
    await servicio.lanzar(admin, 5);
    const [, id, status, auditoria] = repo.cambiarEstado.mock.calls[0] as unknown as [
      unknown,
      number,
      number,
      string,
    ];
    expect([id, status]).toEqual([5, 2]);
    expect(JSON.parse(auditoria)).toEqual([
      {
        fecha: '2026-12-02 10:00:00',
        fk_user: 1,
        usuario: 'Ana Gómez (admin)',
        accion: 'Lanzada',
        cambios: [],
      },
    ]);
    expect(avisos.avisar).toHaveBeenCalledTimes(1);
  });

  it('lanzar y suspender dejan la auditoría global del paso 1 en la misma transacción', async () => {
    const { servicio, auditoriaGlobal } = crear(promo());
    await servicio.lanzar(admin, 5);
    expect(auditoriaGlobal.antes).toHaveBeenCalledWith('TX', 5, ['parametros']);
    expect(auditoriaGlobal.registrar).toHaveBeenCalledWith('TX', 'FOTOS', 1, '2026-12-02 10:00:00');
  });

  it('lanzar una activa o suspender una que no lo está: 409 sin escribir', async () => {
    const activa = crear(promo({ status: 2 }));
    await expect(activa.servicio.lanzar(admin, 5)).rejects.toBeInstanceOf(ConflictException);
    const edicion = crear(promo());
    await expect(edicion.servicio.suspender(admin, 5)).rejects.toBeInstanceOf(ConflictException);
    expect(edicion.repo.cambiarEstado).not.toHaveBeenCalled();
  });

  it('la especial (tipo 4) avisa PromocionEspecialCambiada con activa', async () => {
    const { servicio, avisos } = crear(promo({ status: 2, tipo: 4 }));
    await servicio.suspender(admin, 5);
    expect(avisos.avisar.mock.calls[0][0]).toMatchObject({
      evento: 'PromocionEspecialCambiada',
      datos: {
        type: 'status',
        status: 3,
        activa: false,
        mensaje: 'Promoción especial suspendida.',
      },
    });
  });

  it('eliminar: no si está activa ni si alguien compró; 404 si no existe', async () => {
    await expect(crear(promo({ status: 2 })).servicio.eliminar(admin, 5)).rejects.toMatchObject({
      response: { error: 'Suspenda la promoción antes de eliminarla.' },
    });
    const comprada = crear(promo({ status: 3 }), 4);
    await expect(comprada.servicio.eliminar(admin, 5)).rejects.toMatchObject({
      response: { error: 'Hay clientes que compraron con esta promoción: no se puede eliminar.' },
    });
    expect(comprada.repo.eliminar).not.toHaveBeenCalled();
    await expect(crear(null).servicio.eliminar(admin, 5)).rejects.toBeInstanceOf(NotFoundException);
    const libre = crear(promo({ status: 3 }));
    await libre.servicio.eliminar(admin, 5);
    expect(libre.repo.eliminar).toHaveBeenCalledWith('TX', 5);
    // Auditoría global: foto de los cuatro pasos antes de borrar y la fila después.
    expect(libre.auditoriaGlobal.antes).toHaveBeenCalledWith('TX', 5, [
      'parametros',
      'clientes',
      'proveedores',
      'productos',
    ]);
    expect(libre.auditoriaGlobal.registrar).toHaveBeenCalledWith(
      'TX',
      'FOTOS',
      1,
      '2026-12-02 10:00:00',
    );
    // Las que no son especiales no se avisan al eliminar (no están activas en el POS).
    expect(libre.avisos.avisar).not.toHaveBeenCalled();
  });
});
