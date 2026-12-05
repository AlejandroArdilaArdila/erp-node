import type { HttpException } from '@nestjs/common';
import type { FilaPaso5, PromocionProductos } from './promociones-productos.repositorio.js';
import {
  numeroEsCo,
  PromocionesProductosService,
  textoDescuentoPaso5,
} from './promociones-productos.service.js';

const AHORA = new Date(2026, 11, 2, 10, 0, 0);
const actor = { id: 7, login: 'ana', nombre: 'Ana Gómez', admin: false, entity: 1 };

async function errorDe(p: Promise<unknown>): Promise<{ status: number; error: string }> {
  try {
    await p;
  } catch (e) {
    const h = e as HttpException;
    return { status: h.getStatus(), error: (h.getResponse() as { error: string }).error };
  }
  return { status: 0, error: '(no lanzó)' };
}

const fila5 = (d: Partial<FilaPaso5> & { idProducto: number }): FilaPaso5 => ({
  ref: `P${d.idProducto}`,
  precio: '10000',
  idFila: null,
  tipoDescuento: null,
  descuento: null,
  cantidadMaxima: null,
  cantidadMinima: null,
  aplicaPack: false,
  ...d,
});

function crear(promo: Partial<PromocionProductos> | null = {}) {
  const p: PromocionProductos | null = promo
    ? { id: 5, status: 3, tipo: 1, tipoDescuento: 1, proveedores: 1, ...promo }
    : null;
  const paso4 = new Map<number, Record<string, string | null>>();
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    promocion: vi.fn(async () => p),
    buscar: vi.fn(async () => []),
    productos: vi.fn(async (_t: unknown, ids: number[]) => {
      return new Map(
        ids
          .filter((i) => i < 900)
          .map((i) => [i, { ref: `P${i}`, nombre: `Producto ${i}`, precio: '10000' }]),
      );
    }),
    enPaso4: vi.fn(async () => new Set(paso4.keys())),
    enPaso5: vi.fn(async () => new Set<number>([30])),
    crucesPaso4: vi.fn(async () => new Map([[20, 'PM1126-0000009']])),
    agregarPaso4: vi.fn(),
    quitarPaso4: vi.fn(),
    valorPaso4: vi.fn(async (_t: unknown, _id: number, prod: number, col: string) =>
      paso4.has(prod) ? (paso4.get(prod)?.[col] ?? null) : undefined,
    ),
    actualizarPaso4: vi.fn(
      async (_t: unknown, _id: number, prod: number, col: string, v: string | number | null) => {
        const f = paso4.get(prod);
        if (f) f[col] = v === null ? null : String(v);
      },
    ),
    filaPaso4: vi.fn(async (_t: unknown, _id: number, prod: number) =>
      paso4.has(prod) ? 100 + prod : null,
    ),
    regalo: vi.fn(async (): Promise<number | null> => null),
    ponerRegalo: vi.fn(),
    cantidadRegalo: vi.fn(),
    quitarRegalo: vi.fn(),
    filasPaso5: vi.fn(async (): Promise<FilaPaso5[]> => []),
    insertarPaso5: vi.fn(),
    actualizarPaso5: vi.fn(),
    quitarPaso5: vi.fn(),
    auditar: vi.fn(),
  };
  const auditoriaGlobal = { antes: vi.fn(async () => 'FOTOS'), registrar: vi.fn() };
  const estado = { avisarGuardada: vi.fn() };
  const servicio = new PromocionesProductosService(
    repo as never,
    { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') } as never,
    auditoriaGlobal as never,
    estado as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo, paso4, auditoriaGlobal, estado };
}

describe('numeroEsCo y textoDescuentoPaso5 (como integros)', () => {
  it('lee números con formato colombiano o con punto decimal', () => {
    expect(numeroEsCo('30.000,5')).toBe('30000.5');
    expect(numeroEsCo('30.000')).toBe('30000');
    expect(numeroEsCo('12,5')).toBe('12.5');
    expect(numeroEsCo('12.5')).toBe('12.5');
    expect(numeroEsCo(' ')).toBeNull();
    expect(numeroEsCo(null)).toBeNull();
    expect(numeroEsCo('abc')).toBe('NaN');
  });

  it('texto del descuento para la auditoría', () => {
    expect(textoDescuentoPaso5(2, '1500.00000000')).toBe('$ 1.500');
    expect(textoDescuentoPaso5(1, '12.50000000')).toBe('12,5 %');
    expect(textoDescuentoPaso5(1, '10.00000000')).toBe('10 %');
    expect(textoDescuentoPaso5(null, null)).toBeNull();
  });
});

describe('PromocionesProductosService: paso 4', () => {
  it('no existe → 404; activa → 409', async () => {
    expect((await errorDe(crear(null).servicio.agregar(actor, 5, { ids: [1] }))).status).toBe(404);
    const activa = await errorDe(crear({ status: 2 }).servicio.agregar(actor, 5, { ids: [1] }));
    expect(activa).toEqual({
      status: 409,
      error: 'No se puede editar una promoción activa. Suspéndala primero.',
    });
  });

  it('agrega, omite cruces, los que ya están y los que no existen; audita y deja la global', async () => {
    const { servicio, repo, paso4, auditoriaGlobal, estado } = crear();
    paso4.set(10, {});
    const r = await servicio.agregar(actor, 5, { ids: [11, 10, 20, 999, 11] });
    expect(r).toEqual({
      cambios: 1,
      avisos: [
        'P20: ya está asignado a la promoción PM1126-0000009, activa con fechas que se cruzan.',
      ],
    });
    expect(repo.agregarPaso4).toHaveBeenCalledWith('TX', 5, [11]);
    expect(repo.auditar).toHaveBeenCalledWith('TX', 5, 7, '2026-12-02 10:00:00', [
      [11, 'Agregado', null, null, null],
    ]);
    expect(auditoriaGlobal.antes).toHaveBeenCalledWith('TX', 5, ['productos']);
    expect(auditoriaGlobal.registrar).toHaveBeenCalledWith('TX', 'FOTOS', 7, '2026-12-02 10:00:00');
    expect(estado.avisarGuardada).not.toHaveBeenCalled();
  });

  it('tipo 4: no agrega al paso 4 un producto del paso 5 y avisa a los POS', async () => {
    const { servicio, estado } = crear({ tipo: 4 });
    const r = await servicio.agregar(actor, 5, { ids: [30, 31] });
    expect(r).toEqual({
      cambios: 1,
      avisos: ['P30: ya está en los productos con descuento (paso 5).'],
    });
    expect(estado.avisarGuardada).toHaveBeenCalledWith(5, 'modify');
  });

  it('quitar solo los que están', async () => {
    const { servicio, repo, paso4 } = crear();
    paso4.set(10, {});
    expect(await servicio.quitar(actor, 5, { ids: [10, 11] })).toEqual({ cambios: 1, avisos: [] });
    expect(repo.quitarPaso4).toHaveBeenCalledWith('TX', 5, [10]);
    expect(repo.auditar.mock.calls[0]?.[4]).toEqual([[10, 'Retirado', null, null, null]]);
  });

  it('valida la entrada', async () => {
    const { servicio } = crear();
    expect((await errorDe(servicio.agregar(actor, 5, { ids: [] }))).error).toBe(
      'Dato inválido (ids).',
    );
    expect((await errorDe(servicio.agregar(actor, 5, { ids: [1], x: 1 }))).error).toBe(
      'Dato inválido (x).',
    );
  });

  it('cantidades: entero; máxima a regalar 0 → sin límite (NULL); audita antes/después', async () => {
    const { servicio, repo, paso4 } = crear({ tipo: 3 });
    paso4.set(10, { cantidad_compra: '1', cantidad_maxima_regalo: '4' });
    await servicio.actualizar(actor, 5, 10, { campo: 'cantidadCompra', valor: '3' });
    await servicio.actualizar(actor, 5, 10, { campo: 'cantidadMaximaRegalo', valor: 0 });
    expect(repo.auditar.mock.calls.map((c): unknown => c[4] as unknown)).toEqual([
      [[10, 'Modificado', 'Qty a comprar', '1', '3']],
      [[10, 'Modificado', 'Qty máxima a regalar', '4', null]],
    ]);
    expect(
      (await errorDe(servicio.actualizar(actor, 5, 10, { campo: 'cantidadCompra', valor: '1.5' })))
        .error,
    ).toBe('La cantidad debe ser un número entero mayor o igual a cero.');
    expect(
      (await errorDe(servicio.actualizar(actor, 5, 11, { campo: 'cantidadCompra', valor: 1 })))
        .status,
    ).toBe(404);
  });

  it('sin cambio no audita', async () => {
    const { servicio, repo, paso4 } = crear();
    paso4.set(10, { cantidad_compra: '2' });
    const r = await servicio.actualizar(actor, 5, 10, { campo: 'cantidadCompra', valor: 2 });
    expect(r.cambios).toBe(0);
    expect(repo.auditar.mock.calls[0]?.[4]).toEqual([]);
  });

  it('descuento propio (monto variable): menor al precio; 0 lo quita', async () => {
    const { servicio, repo, paso4 } = crear();
    paso4.set(10, { descuento: null });
    expect(
      (await errorDe(servicio.actualizar(actor, 5, 10, { campo: 'descuento', valor: '10.000' })))
        .error,
    ).toBe('El descuento debe ser menor al precio del producto.');
    await servicio.actualizar(actor, 5, 10, { campo: 'descuento', valor: '1.500' });
    expect(paso4.get(10)?.descuento).toBe('1500');
    await servicio.actualizar(actor, 5, 10, { campo: 'descuento', valor: '0' });
    expect(paso4.get(10)?.descuento).toBeNull();
    expect(repo.auditar.mock.calls.map((c): unknown => c[4] as unknown)).toEqual([
      [[10, 'Modificado', 'Descuento ($)', null, '1500']],
      [[10, 'Modificado', 'Descuento ($)', '1500', null]],
    ]);
  });

  it('regalos: agregar (mínimo 1), cambiar cantidad y quitar', async () => {
    const { servicio, repo, paso4 } = crear({ tipo: 3 });
    paso4.set(10, {});
    await servicio.regalo(actor, 5, 10, { accion: 'agregar', idRegalo: 40, cantidad: 0 });
    expect(repo.ponerRegalo).toHaveBeenCalledWith('TX', 110, 40, 1);
    repo.regalo.mockResolvedValue(1);
    await servicio.regalo(actor, 5, 10, { accion: 'cantidad', idRegalo: 40, cantidad: 3 });
    await servicio.regalo(actor, 5, 10, { accion: 'quitar', idRegalo: 40 });
    expect(repo.auditar.mock.calls.map((c): unknown => c[4] as unknown)).toEqual([
      [[10, 'Modificado', 'Regalo agregado', null, 'P40 - Producto 40 (x1)']],
      [[10, 'Modificado', 'Cantidad regalo: P40 - Producto 40', '1', '3']],
      [[10, 'Modificado', 'Regalo retirado', 'P40 - Producto 40', null]],
    ]);
    expect(
      (await errorDe(servicio.regalo(actor, 5, 11, { accion: 'agregar', idRegalo: 40 }))).error,
    ).toBe('El producto no está en la promoción.');
  });
});

describe('PromocionesProductosService: paso 5 (tipo 4)', () => {
  it('solo para tipo 4, sin auditoría global', async () => {
    const otro = crear({ tipo: 1 });
    expect(
      (await errorDe(otro.servicio.paso5(actor, 5, { accion: 'quitar', ids: [1] }))).error,
    ).toBe('Los productos con descuento solo aplican a "Compra X lleva Y con descuento".');
    const { servicio, repo, auditoriaGlobal, estado } = crear({ tipo: 4 });
    repo.filasPaso5.mockResolvedValue([
      fila5({ idProducto: 1, idFila: 50, tipoDescuento: 1, descuento: '10.00000000' }),
    ]);
    await servicio.paso5(actor, 5, { accion: 'quitar', ids: [1] });
    expect(repo.quitarPaso5).toHaveBeenCalledWith('TX', 50);
    expect(repo.auditar.mock.calls[0]?.[4]).toEqual([
      [1, 'Retirado', 'Producto con descuento', '10 %', null],
    ]);
    expect(auditoriaGlobal.antes).not.toHaveBeenCalled();
    expect(estado.avisarGuardada).toHaveBeenCalledWith(5, 'modify');
  });

  it('seleccionar omite los del paso 4 y los que ya están', async () => {
    const { servicio, repo, paso4 } = crear({ tipo: 4 });
    paso4.set(2, {});
    repo.filasPaso5.mockResolvedValue([
      fila5({ idProducto: 1 }),
      fila5({ idProducto: 2 }),
      fila5({ idProducto: 3, idFila: 9 }),
    ]);
    const r = await servicio.paso5(actor, 5, { accion: 'seleccionar', ids: [1, 2, 3] });
    expect(r).toEqual({
      cambios: 1,
      avisos: ['1 producto(s) se omitieron porque ya están en el paso 4.'],
    });
    expect(repo.insertarPaso5).toHaveBeenCalledTimes(1);
  });

  it('aplicar: validaciones con los mensajes de integros', async () => {
    const { servicio, repo } = crear({ tipo: 4, tipoDescuento: 1 });
    repo.filasPaso5.mockResolvedValue([fila5({ idProducto: 1, idFila: 9 })]);
    const err = async (e: Record<string, unknown>) =>
      (await errorDe(servicio.paso5(actor, 5, { accion: 'aplicar', ids: [1], ...e }))).error;
    expect(await err({})).toBe(
      'Escribe el descuento, la cantidad máxima, la cantidad mínima o el pack a aplicar.',
    );
    expect(await err({ descuento: '0' })).toBe('El descuento debe ser mayor a cero.');
    expect(await err({ descuento: '101' })).toBe('El porcentaje no puede ser mayor a 100.');
    expect(await err({ cantidadMaxima: '-1' })).toBe(
      'La cantidad máxima no es válida (0 = sin límite).',
    );
    expect(await err({ cantidadMinima: 'x' })).toBe(
      'La cantidad mínima no es válida (0 = sin mínimo).',
    );
  });

  it('aplicar en monto: salta los de precio menor o igual y audita cada campo', async () => {
    const { servicio, repo } = crear({ tipo: 4, tipoDescuento: 3 });
    repo.filasPaso5.mockResolvedValue([
      fila5({ idProducto: 1, idFila: 9, cantidadMaxima: '2.00000000' }),
      fila5({ idProducto: 2, precio: '1000' }),
    ]);
    const r = await servicio.paso5(actor, 5, {
      accion: 'aplicar',
      ids: [1, 2],
      descuento: '1.500',
      cantidadMaxima: '0',
      aplicaPack: true,
    });
    expect(r).toEqual({
      cambios: 1,
      avisos: [
        '1 producto(s) no se actualizaron porque el monto de descuento es igual o mayor a su precio.',
      ],
    });
    expect(repo.actualizarPaso5).toHaveBeenCalledWith('TX', 9, {
      tipo: 2,
      descuento: '1500',
      maxima: null,
      pack: 1,
    });
    expect(repo.auditar.mock.calls[0]?.[4]).toEqual([
      [1, 'Modificado', 'Descuento', null, '$ 1.500'],
      [1, 'Modificado', 'Cantidad máxima con descuento', '2', 'Sin límite'],
      [1, 'Modificado', 'Aplica en pack', 'No', 'Sí'],
    ]);
  });

  it('limpiar descuento', async () => {
    const { servicio, repo } = crear({ tipo: 4 });
    repo.filasPaso5.mockResolvedValue([
      fila5({ idProducto: 1, idFila: 9, tipoDescuento: 2, descuento: '2000' }),
      fila5({ idProducto: 2, idFila: 10 }),
    ]);
    const r = await servicio.paso5(actor, 5, { accion: 'limpiarDescuento', ids: [1, 2] });
    expect(r.cambios).toBe(1);
    expect(repo.actualizarPaso5).toHaveBeenCalledWith('TX', 9, { tipo: null, descuento: null });
    expect(repo.auditar.mock.calls[0]?.[4]).toEqual([
      [1, 'Modificado', 'Descuento', '$ 2.000', null],
    ]);
  });
});
