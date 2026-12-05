import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  cambiosCreacion,
  cambiosEdicion,
  columnasDesdeFormulario,
  type DatosPromocion,
  PromocionesParametrosService,
  valorLegible,
} from './promociones-parametros.service.js';

const AHORA = new Date(2026, 11, 2, 10, 0, 0);
const admin = { id: 1, login: 'admin', nombre: 'Ana Gómez', admin: true, entity: 1 };
const base: DatosPromocion = {
  descripcion: '  Arroz   10 % ',
  tipo: 1,
  prioridad: 1,
  inicio: '2026-12-10 08:00',
  fin: '2026-12-31 23:59',
  aplicaA: 1,
  proveedores: 1,
  tipoDescuento: 1,
  descuento: '10',
  nivelesPrecio: [1],
};
// columnasDesdeFormulario recibe la entrada ya validada (con valores por defecto).
const validada = (d: Partial<DatosPromocion> = {}) =>
  ({
    soloPromocion: false,
    descuentoNoSumaMinimo: false,
    validarCosto: true,
    descuentoConIva: true,
    nivelesPrecio: [],
    ...base,
    descripcion: 'Arroz 10 %',
    ...d,
  }) as Parameters<typeof columnasDesdeFormulario>[0];

/** El { error } de la BadRequestException que lanza fn. */
function errorDe(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return ((e as BadRequestException).getResponse() as { error: string }).error;
  }
  return '(no lanzó)';
}

describe('columnasDesdeFormulario (reglas de savePromotion)', () => {
  it('comercial en porcentaje: hasta 100 y con 2 decimales', () => {
    const c = columnasDesdeFormulario(validada({ descuento: '12.345' }), [1, 2]);
    expect(c).toMatchObject({
      discount_type_promotion: 1,
      discount: '12.35',
      buy_quantity: null,
      price_levels: '1',
      all_price_levels: 0,
    });
    expect(errorDe(() => columnasDesdeFormulario(validada({ descuento: '101' }), [1]))).toMatch(
      'Escribe el porcentaje de descuento.',
    );
    expect(columnasDesdeFormulario(validada({ tipoDescuento: 4 }), [1]).discount).toBe('0');
  });

  it('siguiente unidad: en especie con descuento 1 y exige la cantidad a comprar', () => {
    expect(errorDe(() => columnasDesdeFormulario(validada({ tipo: 2 }), [1]))).toMatch(
      /cantidad de productos que se deberán comprar/,
    );
    expect(columnasDesdeFormulario(validada({ tipo: 2, cantidadCompra: 3 }), [1])).toMatchObject({
      discount_type_promotion: 2,
      discount: '1',
      buy_quantity: 3,
    });
  });

  it('compra X lleva Y: sin tipo de descuento ni monto escondido', () => {
    expect(
      columnasDesdeFormulario(validada({ tipo: 3, tipoDescuento: 3, descuento: '500' }), [1]),
    ).toMatchObject({ discount_type_promotion: null, discount: '0', discount_with_tax: 1 });
  });

  it('tipo 4: una sola condición mínima, máximo opcional y mensaje recortado', () => {
    expect(errorDe(() => columnasDesdeFormulario(validada({ tipo: 4 }), [1]))).toMatch(
      'Escribe el valor mínimo de compra o la cantidad mínima de productos.',
    );
    expect(
      errorDe(() =>
        columnasDesdeFormulario(
          validada({ tipo: 4, valorMinimoCompra: '1000', cantidadMinimaProductos: 2 }),
          [1],
        ),
      ),
    ).toMatch(/Usa solo una condición/);
    const c = columnasDesdeFormulario(
      validada({
        tipo: 4,
        tipoDescuento: 3,
        valorMinimoCompra: '30000.555',
        soloPromocion: true,
        mensajeTirilla: ` Ahorraste\n $_descuento ${'x'.repeat(400)}`,
        nivelesPrecio: [2, 1, 9],
      }),
      [1, 2],
    );
    expect(c).toMatchObject({
      discount_type_promotion: 3,
      discount: '0',
      min_purchase_value: '30000.56',
      min_product_qty: null,
      only_promotion: 1,
      price_levels: '1,2',
      all_price_levels: 1,
    });
    expect([...(c.receipt_message ?? '')]).toHaveLength(300);
    expect(c.receipt_message?.startsWith('Ahorraste $_descuento x')).toBe(true);
  });
});

describe('historial de la promoción', () => {
  it('valorLegible como integros', () => {
    expect(valorLegible('discount', '10.00')).toBe('10');
    expect(valorLegible('discount', '12.50')).toBe('12.5');
    expect(valorLegible('min_purchase_value', '30000.50000000')).toBe('30.000,5');
    expect(valorLegible('price_levels', '1,3')).toBe('Precio 1, Precio 3');
    expect(valorLegible('validate_cost', 0)).toBe('No');
    expect(valorLegible('buy_quantity', null)).toBe('—');
  });

  it('creación: de "—" a cada valor, con el código; edición: solo lo que se ve distinto', () => {
    const c = { ...columnasDesdeFormulario(validada(), [1]), applies_to_almacenes: 1 };
    const creacion = cambiosCreacion(c, 'PM1226-0000001');
    expect(creacion[1]).toEqual({ campo: 'Código', antes: '—', despues: 'PM1226-0000001' });
    expect(creacion.some((x) => x.campo === 'Cantidad a comprar')).toBe(false);
    expect(
      cambiosEdicion({ discount: '10.00', priority: 1 }, { discount: '10', priority: 2 }),
    ).toEqual([{ campo: 'Prioridad', antes: '1', despues: '2' }]);
  });
});

function crear(guardada: Record<string, string | null> | null) {
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    promocion: vi.fn(async () =>
      guardada ? { auditoria: null, almacenes: null, ...guardada } : null,
    ),
    codigos: vi.fn(async () => ['PM1126-0000001', 'PM1226-0000004']),
    crear: vi.fn(async () => 9),
    actualizar: vi.fn(),
    almacenes: vi.fn(async () => []),
    reemplazarAlmacenes: vi.fn(),
    paso5EnMonto: vi.fn(async () => false),
    limpiarDescuentosPaso5: vi.fn(async () => 2),
  };
  const auditoriaGlobal = {
    nivelesSistema: vi.fn(async () => [1, 2]),
    antes: vi.fn(async () => 'FOTOS'),
    registrar: vi.fn(),
  };
  const estado = { avisarGuardada: vi.fn() };
  const constantes = { valores: vi.fn(async () => new Map<string, string>()) };
  const servicio = new PromocionesParametrosService(
    repo as never,
    {
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    constantes as never,
    { sucursales: vi.fn(), sucursalDeUsuario: vi.fn() } as never,
    auditoriaGlobal as never,
    estado as never,
    { ahora: () => AHORA },
  );
  return { servicio, repo, auditoriaGlobal, estado };
}

const guardada = {
  rowid: '5',
  code: 'PM1226-0000004',
  description: 'Arroz 10 %',
  status: '3',
  discount_type: '1',
  priority: '1',
  date_start: '2026-11-01 08:00:00',
  date_end: '2026-12-31 23:59:00',
  applies_to: '1',
  selected_suppliers: '1',
  buy_quantity: null,
  discount_type_promotion: '1',
  discount: '10.00',
  applies_to_almacenes: '1',
  min_purchase_value: null,
  min_product_qty: null,
  max_product_qty: null,
  only_promotion: '0',
  all_price_levels: '0',
  price_levels: '1',
  discount_not_in_min: '0',
  validate_cost: '1',
  discount_with_tax: '1',
  receipt_message: null,
};

describe('PromocionesParametrosService', () => {
  it('crear: siguiente código de la máscara por defecto, historial, auditoría global y aviso', async () => {
    const { servicio, repo, auditoriaGlobal, estado } = crear(null);
    const r = await servicio.crear(admin, false, base);
    expect(r.id).toBe(9);
    expect(repo.codigos).toHaveBeenCalledWith('TX', 'PM____-%');
    const [, columnas, codigo, entity, historial] = repo.crear.mock.calls[0] as unknown as [
      unknown,
      { description: string },
      string,
      number,
      string,
    ];
    expect([columnas.description, codigo, entity]).toEqual(['Arroz 10 %', 'PM1226-0000005', 1]);
    expect(JSON.parse(historial)[0]).toMatchObject({
      accion: 'Creación',
      usuario: 'Ana Gómez (admin)',
    });
    expect(auditoriaGlobal.antes).toHaveBeenCalledWith(
      'TX',
      0,
      ['parametros', 'clientes', 'proveedores', 'productos'],
      true,
    );
    expect(auditoriaGlobal.registrar).toHaveBeenCalledWith(
      'TX',
      'FOTOS',
      1,
      '2026-12-02 10:00:00',
      9,
    );
    expect(estado.avisarGuardada).toHaveBeenCalledWith(9, 'create');
  });

  it('crear: fechas pasadas o al revés, y datos inválidos, con 400', async () => {
    const { servicio, repo } = crear(null);
    await expect(
      servicio.crear(admin, false, { ...base, inicio: '2026-12-01 08:00' }),
    ).rejects.toMatchObject({
      response: { error: 'La fecha de inicio no puede ser anterior a hoy.' },
    });
    await expect(
      servicio.crear(admin, false, { ...base, fin: '2026-12-09 08:00' }),
    ).rejects.toMatchObject({
      response: { error: 'La fecha final debe ser posterior a la fecha de inicio.' },
    });
    await expect(servicio.crear(admin, false, { ...base, prioridad: 9 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      servicio.crear(admin, false, { ...base, descripcion: '   ' }),
    ).rejects.toMatchObject({
      response: { error: 'Escribe una breve descripción para identificar la promoción.' },
    });
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('editar: activa no; sin cambios no escribe; la fecha original pasada se conserva', async () => {
    await expect(
      crear({ ...guardada, status: '2' }).servicio.editar(admin, false, 5, base),
    ).rejects.toBeInstanceOf(ConflictException);
    const igual = crear(guardada);
    const r = await igual.servicio.editar(admin, false, 5, {
      ...base,
      inicio: '2026-11-01 08:00',
    });
    expect(r).toEqual({ id: 5, sinCambios: true, cambios: 0 });
    expect(igual.repo.actualizar).not.toHaveBeenCalled();
    expect(igual.estado.avisarGuardada).not.toHaveBeenCalled();
  });

  it('editar: historial "Edición" con lo que cambió y aviso modify', async () => {
    const { servicio, repo, estado } = crear(guardada);
    const r = await servicio.editar(admin, false, 5, {
      ...base,
      inicio: '2026-11-01 08:00',
      prioridad: 2,
      descuento: '15',
    });
    expect(r).toEqual({ id: 5, cambios: 2 });
    const historial = JSON.parse((repo.actualizar.mock.calls[0] as unknown as string[])[3]);
    expect(historial[0]).toMatchObject({
      accion: 'Edición',
      cambios: [
        { campo: 'Prioridad', antes: '1', despues: '2' },
        { campo: 'Descuento', antes: '10', despues: '15' },
      ],
    });
    expect(estado.avisarGuardada).toHaveBeenCalledWith(5, 'modify');
  });

  it('editar tipo 4: pasar de porcentaje a monto borra los descuentos del paso 5', async () => {
    const t4 = {
      ...guardada,
      discount_type: '4',
      discount_type_promotion: '1',
      discount: '0.00',
      min_product_qty: '2',
    };
    const { servicio, repo } = crear(t4);
    await servicio.editar(admin, false, 5, {
      ...base,
      inicio: '2026-11-01 08:00',
      tipo: 4,
      tipoDescuento: 3,
      descuento: null,
      cantidadMinimaProductos: 2,
    });
    expect(repo.limpiarDescuentosPaso5).toHaveBeenCalledWith('TX', 5);
    const historial = JSON.parse(
      (repo.actualizar.mock.calls[0] as unknown as string[])[3],
    ) as Array<{
      cambios: unknown[];
    }>;
    expect(historial[0].cambios.at(-1)).toEqual({
      campo: 'Descuentos de productos (paso 5)',
      antes: '2 producto(s) con descuento',
      despues: 'Borrados por cambio de tipo de descuento',
    });
  });
});
