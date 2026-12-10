import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { leerDuracion, type ProductoFicha } from './ficha-producto.repositorio.js';
import {
  FichaProductoService,
  diferencias,
  ivaDePlantilla,
  textoDuracion,
  precioDesdeConIva,
  redondearPrecioConIva,
} from './ficha-producto.service.js';

const actor = { id: 4, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
/** Con todos los permisos (produit.* y service.*). */
const TODO = () => true;
const arg = (fn: { mock: { calls: unknown[][] } }, i: number, k = 0): unknown =>
  fn.mock.calls[k]?.[i];

const BASE: ProductoFicha = {
  id: 10,
  ref: '25154',
  nombre: 'Aceite La Garza 900 ml',
  descripcion: null,
  tipo: 0,
  duracion: null,
  enVenta: true,
  enCompra: true,
  url: null,
  idPlantilla: 15,
  plantilla: 'RESPONSABLE DE IVA (19%)',
  iva: '19.00',
  codigosBarras: ['7702109009535'],
  idsCategorias: [3],
  idsCategoriasProveedor: [40],
  idBodega: null,
  stockAlerta: null,
  stockDeseado: null,
  publicado: true,
  ecommerce: true,
  ventaGramos: false,
  ventaPrecio: false,
  ventaCantidad: false,
  productoPuntos: false,
  cantidadPuntos: null,
  descuentoGlobal: '100.00',
  aplicaFlete: false,
  consignacion: false,
  retiro: false,
  resumenCierreCaja: false,
  precioVenta: '9950.00',
  precioSinIva: '8361.34',
  precioMinimo: '0.00',
  costo: '8955.00',
  stock: '84.00',
  stockPorBodega: [],
  creado: null,
  modificado: null,
};
const {
  id: _i,
  plantilla: _p,
  iva: _v,
  precioVenta: _pv,
  precioSinIva: _ps,
  precioMinimo: _pm,
  costo: _c,
  stock: _s,
  stockPorBodega: _sb,
  creado: _cr,
  modificado: _m,
  ...DATOS
} = BASE;

function crear(
  o: {
    producto?: ProductoFicha;
    usos?: string[];
    enTienda?: boolean;
    codigoUsado?: boolean;
    consts?: Record<string, string>;
    existencias?: Array<{ bodega: string; cantidad: string }>;
  } = {},
) {
  const producto = o.producto ?? BASE;
  const repo = {
    ejecutorLectura: () => 'DB',
    ficha: vi.fn(async () => ({ ...producto })),
    bloquear: vi.fn(),
    refEnUso: vi.fn(async () => false),
    codigosEnUso: vi.fn(async () =>
      o.codigoUsado ? [{ codigo: '7702109009535', ref: '999' }] : [],
    ),
    crear: vi.fn(async () => 11),
    actualizar: vi.fn(),
    guardarExtras: vi.fn(),
    guardarCodigos: vi.fn(),
    guardarCategorias: vi.fn(),
    guardarCategoriasProveedor: vi.fn(),
    fijarPrecio: vi.fn(),
    marcarEcommerce: vi.fn(),
    enEcommerce: vi.fn(async () => o.enTienda ?? false),
    registrarEvento: vi.fn(async () => 7),
    registrarCambios: vi.fn(),
    eliminar: vi.fn(),
    existenciasDistintasDeCero: vi.fn(async () => o.existencias ?? []),
    baseMargen: vi.fn(async () => ({ compra: '8955.0000', deProveedor: false, margen: null })),
    historialPrecios: vi.fn(async () => ({ total: 0, historial: [] })),
    registrosDe: vi.fn(async () => ({ tablas: o.usos ?? [], sinRevisar: [] })),
    catalogos: vi.fn(async () => ({
      plantillas: [
        { id: 15, texto: 'RESPONSABLE DE IVA (19%)', porcentaje: '0.19000' },
        { id: 16, texto: 'RESPONSABLE DE IVA (5%)', porcentaje: '0.05000' },
        { id: 17, texto: 'RESPONSABLE DE IVA EXENTOS', porcentaje: null },
      ],
      categorias: [{ id: 3, texto: 'Aceite', idPadre: null, codigo: null }],
      categoriasProveedor: [
        { id: 40, texto: 'Licores', idPadre: null, codigo: 'LIC' },
        { id: 41, texto: 'Aseo', idPadre: null, codigo: null },
      ],
      bodegas: [{ id: 2, texto: 'Bodega Principal' }],
    })),
  };
  const avisos = { avisar: vi.fn() };
  const consts: Record<string, string> = {
    MAIN_MODULE_AGENDA: '1',
    MAIN_AGENDA_ACTIONAUTO_PRODUCT_CREATE: '1',
    MAIN_AGENDA_ACTIONAUTO_PRODUCT_MODIFY: '1',
    MAIN_AGENDA_ACTIONAUTO_PRODUCT_DELETE: '1',
    VENTAS_SIN_STOCK: '1',
    ...o.consts,
  };
  const servicio = new FichaProductoService(
    repo as never,
    {
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    { valores: async (n: string[]) => new Map(n.map((k) => [k, consts[k] ?? ''])) } as never,
    avisos as never,
    { ahora: () => new Date(2026, 11, 1, 12, 0, 0) },
  );
  return { servicio, repo, avisos };
}

describe('precios e IVA', () => {
  it('IVA de la plantilla en decimal exacto (sin 19,000000000000004)', () => {
    expect(ivaDePlantilla('0.19000')).toBe('19');
    expect(ivaDePlantilla('0.05000')).toBe('5');
    expect(ivaDePlantilla(null)).toBe('0');
  });

  it('precio con IVA → sin IVA (8 decimales, como Dolibarr)', () => {
    expect(precioDesdeConIva('9950', '5000', '19')).toEqual({
      precioVenta: '9950.00000000',
      precioSinIva: '8361.34453782',
      minimo: '5000.00000000',
      minimoSinIva: '4201.68067227',
      iva: '19.0000',
    });
    expect(precioDesdeConIva('1000', null, '0').precioSinIva).toBe('1000.00000000');
  });
});

describe('FichaProductoService', () => {
  it('crear: el IVA sale de la plantilla (no del navegador), con historial de precio y aviso', async () => {
    const { servicio, repo, avisos } = crear();
    await servicio.crear(
      actor,
      { ...DATOS, ref: '25200', codigosBarras: [], precioVenta: '3500' },
      TODO,
    );
    expect(arg(repo.crear, 2)).toMatchObject({ iva: '19.0000', precioVenta: '3500.00000000' });
    expect(repo.fijarPrecio).toHaveBeenCalledOnce();
    expect(arg(repo.marcarEcommerce, 3)).toEqual({ datos: true, precio: true, imagen: true });
    expect(arg(repo.registrarEvento, 1)).toMatchObject({ codigo: 'AC_PRODUCT_CREATE' });
    expect(avisos.avisar).toHaveBeenCalledOnce();
    // El navegador no puede mandar el IVA.
    await expect(
      servicio.crear(actor, { ...DATOS, precioVenta: '1', iva: '0' }, TODO),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('valida plantilla, códigos y precio mínimo; códigos repetidos en otro producto: 409', async () => {
    const { servicio } = crear();
    for (const malo of [
      { idPlantilla: 99 },
      { codigosBarras: ['77 02'] },
      { codigosBarras: ['1', '1'] },
      { idsCategorias: [99] },
      { idsCategoriasProveedor: [3] },
      { precioMinimo: '99999' },
      { ref: 'con espacio' },
    ]) {
      await expect(
        servicio.crear(actor, { ...DATOS, precioVenta: '1000', ...malo }, TODO),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      crear({ codigoUsado: true }).servicio.crear(actor, { ...DATOS, precioVenta: '1' }, TODO),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('editar sin cambios no escribe ni avisa', async () => {
    const { servicio, repo, avisos } = crear();
    await servicio.actualizar(actor, 10, DATOS, TODO);
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(avisos.avisar).not.toHaveBeenCalled();
  });

  it('corrige integros: otra plantilla con otro IVA conserva el precio con IVA y deja historial', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, { ...DATOS, idPlantilla: 16 }, TODO);
    expect(arg(repo.fijarPrecio, 1)).toMatchObject({
      anterior: '9950.00',
      precio: { precioVenta: '9950.00000000', precioSinIva: '9476.19047619', iva: '5.0000' },
    });
    expect(arg(repo.marcarEcommerce, 3)).toEqual({ datos: true, precio: true });
    const cambios = (arg(repo.registrarCambios, 1) as { cambios: Array<{ campo: string }> })
      .cambios;
    expect(cambios.map((c) => c.campo)).toEqual(['idPlantilla', 'tva_tx']);
  });

  it('categorías de proveedor: se guardan si cambian, con auditoría; sin enviarlas se conservan', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, { ...DATOS, idsCategoriasProveedor: [41, 40, 41] }, TODO);
    expect(repo.guardarCategoriasProveedor).toHaveBeenCalledWith('TX', 10, [40, 41]);
    expect(repo.guardarCategorias).not.toHaveBeenCalled();
    const cambios = (arg(repo.registrarCambios, 1) as { cambios: unknown[] }).cambios;
    expect(cambios).toEqual([
      {
        campo: 'idsCategoriasProveedor',
        etiqueta: 'Categorías de proveedor',
        antes: 'Licores',
        despues: 'Licores, Aseo',
      },
    ]);
    const otro = crear();
    await otro.servicio.actualizar(actor, 10, { ...DATOS, idsCategoriasProveedor: null }, TODO);
    await otro.servicio.actualizar(
      actor,
      10,
      { ...DATOS, idsCategoriasProveedor: undefined },
      TODO,
    );
    expect(otro.repo.guardarCategoriasProveedor).not.toHaveBeenCalled();
    expect(otro.repo.actualizar).not.toHaveBeenCalled();
    // Al crear sin enviarlas: ninguna.
    await otro.servicio.crear(
      actor,
      {
        ...DATOS,
        ref: '25201',
        codigosBarras: [],
        idsCategoriasProveedor: undefined,
        precioVenta: '1000',
      },
      TODO,
    );
    expect(otro.repo.guardarCategoriasProveedor).toHaveBeenCalledWith('TX', 11, []);
  });

  it('editar códigos de barras: solo se reescriben si cambian', async () => {
    const { servicio, repo } = crear();
    await servicio.actualizar(actor, 10, { ...DATOS, ventaGramos: true }, TODO);
    expect(repo.guardarCodigos).not.toHaveBeenCalled();
    await servicio.actualizar(
      actor,
      10,
      { ...DATOS, codigosBarras: ['7702109009535', '123'] },
      TODO,
    );
    expect(repo.guardarCodigos).toHaveBeenCalledWith(
      'TX',
      10,
      ['7702109009535', '123'],
      '2026-12-01 12:00:00',
    );
  });

  it('eliminar: con usos o en la tienda en línea es 409; sin usos se borra', async () => {
    const usado = crear({ usos: ['facturedet', 'stock_mouvement'] });
    expect(await usado.servicio.eliminable(actor, 10, TODO)).toEqual({
      eliminable: false,
      motivos: ['facturas de venta', 'movimientos de inventario'],
    });
    await expect(usado.servicio.eliminar(actor, 10, TODO)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      crear({ enTienda: true }).servicio.eliminar(actor, 10, TODO),
    ).rejects.toBeInstanceOf(ConflictException);
    const { servicio, repo } = crear();
    await servicio.eliminar(actor, 10, TODO);
    expect(repo.eliminar).toHaveBeenCalledWith('TX', 10);
  });
});

describe('pestaña Precios', () => {
  /** Ejecuta el aviso diferido y devuelve el mensaje que recibiría el POS. */
  const mensaje = async (avisos: { avisar: ReturnType<typeof vi.fn> }) => {
    const fn = arg(avisos.avisar, 0) as () => Promise<{ datos: { mensaje: string } } | null>;
    return (await fn())?.datos.mensaje;
  };

  it('redondeo de integros: al entero o solo dentro de PRECIOS_REDONDEO_TTC_MARGEN', () => {
    expect(redondearPrecioConIva('10950.5', null)).toBe('10951');
    expect(redondearPrecioConIva('10949.49', null)).toBe('10949');
    expect(redondearPrecioConIva('10950.2', '0.3')).toBe('10950');
    expect(redondearPrecioConIva('10950.5', '0.3')).toBe('10950.5');
  });

  it('cambiar precio: historial con anterior y margen, auditoría, tienda y aviso con el texto del POS', async () => {
    const { servicio, repo, avisos } = crear();
    await servicio.cambiarPrecio(actor, 10, { precioVenta: '10950.4', margen: '18.5' }, TODO);
    expect(arg(repo.fijarPrecio, 1)).toMatchObject({
      anterior: '9950.00',
      margen: '18.5',
      // Sin mínimo, el mínimo es el mismo precio (price.php de integros).
      precio: { precioVenta: '10950.00000000', minimo: '10950.00000000', iva: '19.0000' },
    });
    expect(arg(repo.registrarCambios, 1)).toMatchObject({
      card: '/custom/precios/product/price.php',
      cambios: [
        { campo: 'price_ttc', antes: '9950.00', despues: '10950.00' },
        { campo: 'price_min_ttc', antes: '0.00', despues: '10950.00' },
      ],
    });
    expect(arg(repo.marcarEcommerce, 3)).toEqual({ precio: true });
    expect(await mensaje(avisos)).toBe(
      'Precio actualizado: <b>25154</b> Aceite La Garza 900 ml — $9.950',
    );
  });

  it('el nombre va escapado en el aviso (integros lo concatenaba sin escapar)', async () => {
    const { servicio, avisos } = crear({
      producto: { ...BASE, nombre: 'Vino <b>tinto</b> & queso' },
    });
    await servicio.cambiarPrecio(actor, 10, { precioVenta: '12000' }, TODO);
    expect(await mensaje(avisos)).toContain('Vino &lt;b&gt;tinto&lt;/b&gt; &amp; queso');
  });

  /** Texto `{ error }` de la excepción HTTP. */
  const errorDe = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { response?: { error?: string } }) => e.response?.error ?? null,
    );

  it('corrige integros: mínimo mayor que el precio o margen sobre el máximo se rechazan (no se recortan)', async () => {
    const { servicio, repo } = crear({ consts: { PRECIOS_MARGEN_MAXIMO: '30' } });
    expect(
      await errorDe(
        servicio.cambiarPrecio(actor, 10, { precioVenta: '1000', precioMinimo: '1200' }, TODO),
      ),
    ).toBe('El precio mínimo ($ 1.200) no puede superar el precio de venta ($ 1.000).');
    expect(
      await errorDe(servicio.cambiarPrecio(actor, 10, { precioVenta: '1000', margen: '35' }, TODO)),
    ).toBe('El margen máximo permitido es 30 %.');
    await expect(
      servicio.cambiarPrecio(actor, 10, { precioVenta: '0' }, TODO),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.fijarPrecio).not.toHaveBeenCalled();
  });

  it('mismo precio y mínimo: no escribe ni avisa; multiprecios o precio por almacén: 409', async () => {
    const igual = crear({ producto: { ...BASE, precioMinimo: '9950.00' } });
    await igual.servicio.cambiarPrecio(actor, 10, { precioVenta: '9950' }, TODO);
    expect(igual.repo.fijarPrecio).not.toHaveBeenCalled();
    expect(igual.avisos.avisar).not.toHaveBeenCalled();
    for (const c of ['PRODUIT_MULTIPRICES', 'PRECIOS_VENTA_POR_ALMACEN']) {
      const { servicio } = crear({ consts: { [c]: '1' } });
      await expect(
        servicio.cambiarPrecio(actor, 10, { precioVenta: '1' }, TODO),
      ).rejects.toBeInstanceOf(ConflictException);
      const vista = await servicio.precios(actor, 10, {}, TODO);
      expect(vista.editable).toBe(false);
      expect(vista.noSoportado).toMatch(/ERP clásico/);
    }
  });
});

describe('servicios (Product Manager, fase 1)', () => {
  const SERVICIO: ProductoFicha = { ...BASE, tipo: 1, duracion: '8h', stock: '-120.00' };
  const DATOS_SERVICIO = { ...DATOS, tipo: 1 as const, duracion: '8h' };
  const errorDe = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { response?: { error?: string } }) => e.response?.error ?? null,
    );
  /** Con produit.* pero sin los permisos de servicios indicados. */
  const sin =
    (...faltan: string[]) =>
    (p: string) =>
      !faltan.includes(p);

  it('duración: se lee en el formato del ERP clásico; sin número o en cero es "sin duración"', () => {
    expect(leerDuracion('8h')).toBe('8h');
    expect(leerDuracion('30mn')).toBe('30mn');
    expect(leerDuracion('2d')).toBe('2d');
    for (const v of [null, '', '0', '0s', 'h', 'abc']) expect(leerDuracion(v)).toBeNull();
    expect(textoDuracion('8h')).toBe('8 horas');
    expect(textoDuracion('1d')).toBe('1 día');
    expect(textoDuracion('30mn')).toBe('30 minutos');
  });

  it('crear un servicio guarda la duración; en un producto se ignora', async () => {
    const a = crear();
    await a.servicio.crear(
      actor,
      { ...DATOS_SERVICIO, duracion: ' 30MN ', precioVenta: '1000' },
      TODO,
    );
    expect(arg(a.repo.crear, 1)).toMatchObject({ tipo: 1, duracion: '30mn' });
    const b = crear();
    await b.servicio.crear(actor, { ...DATOS, duracion: '8h', precioVenta: '1000' }, TODO);
    expect(arg(b.repo.crear, 1)).toMatchObject({ tipo: 0, duracion: null });
  });

  it('duración inválida: 400 con el motivo', async () => {
    const { servicio } = crear({ producto: SERVICIO });
    for (const duracion of ['8', '0h', '1.5h', '8 horas', '8x', '-2d']) {
      expect(
        await errorDe(servicio.actualizar(actor, 10, { ...DATOS_SERVICIO, duracion }, TODO)),
      ).toMatch(/^Duración inválida/);
    }
  });

  it('editar un servicio: sin enviar la duración se conserva; null la borra; queda en la auditoría', async () => {
    const a = crear({ producto: SERVICIO });
    await a.servicio.actualizar(
      actor,
      10,
      { ...DATOS_SERVICIO, duracion: undefined, ventaGramos: true },
      TODO,
    );
    expect(arg(a.repo.actualizar, 2)).toMatchObject({ duracion: '8h' });
    const b = crear({ producto: SERVICIO });
    await b.servicio.actualizar(actor, 10, { ...DATOS_SERVICIO, duracion: '2d' }, TODO);
    expect(arg(b.repo.actualizar, 2)).toMatchObject({ duracion: '2d' });
    expect(arg(b.repo.registrarCambios, 1)).toMatchObject({
      cambios: [{ campo: 'duracion', etiqueta: 'Duración', antes: '8 horas', despues: '2 días' }],
    });
    const c = crear({ producto: SERVICIO });
    await c.servicio.actualizar(actor, 10, { ...DATOS_SERVICIO, duracion: null }, TODO);
    expect(arg(c.repo.actualizar, 2)).toMatchObject({ duracion: null });
  });

  it('corrige el ERP clásico: no se convierte en servicio un producto con existencias (409)', async () => {
    const { servicio, repo } = crear({
      existencias: [
        { bodega: 'Bodega Principal', cantidad: '84.0000' },
        { bodega: 'Sala', cantidad: '-0.5000' },
      ],
    });
    expect(await errorDe(servicio.actualizar(actor, 10, DATOS_SERVICIO, TODO))).toBe(
      'No se puede convertir en servicio: tiene existencias en Bodega Principal (84), Sala (-0.5). Lleve el inventario a cero antes de cambiar el tipo.',
    );
    expect(repo.existenciasDistintasDeCero).toHaveBeenCalledWith('TX', 10);
    expect(repo.actualizar).not.toHaveBeenCalled();
    // Sin existencias sí se convierte (y la duración se guarda).
    const libre = crear();
    await libre.servicio.actualizar(actor, 10, DATOS_SERVICIO, TODO);
    expect(arg(libre.repo.actualizar, 2)).toMatchObject({ tipo: 1, duracion: '8h' });
    // Un servicio que sigue siendo servicio (con stock negativo de la venta POS) no se revisa.
    const yaServicio = crear({ producto: SERVICIO });
    await yaServicio.servicio.actualizar(actor, 10, { ...DATOS_SERVICIO, nombre: 'Otro' }, TODO);
    expect(yaServicio.repo.existenciasDistintasDeCero).not.toHaveBeenCalled();
    expect(yaServicio.repo.actualizar).toHaveBeenCalledOnce();
  });

  it('pasar de servicio a producto: la duración no se toca ni sale en la auditoría', async () => {
    const { servicio, repo } = crear({ producto: SERVICIO });
    await servicio.actualizar(actor, 10, { ...DATOS, tipo: 0 }, TODO);
    expect(arg(repo.actualizar, 2)).toMatchObject({ tipo: 0, duracion: null });
    const cambios = (arg(repo.registrarCambios, 1) as { cambios: Array<{ campo: string }> })
      .cambios;
    expect(cambios.map((c) => c.campo)).toEqual(['tipo']);
  });

  it('permisos del ERP clásico: un servicio exige service.lire / creer / supprimer', async () => {
    const { servicio, repo } = crear({ producto: SERVICIO });
    await expect(servicio.ficha(actor, 10, sin('service.lire'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(
      await errorDe(servicio.actualizar(actor, 10, DATOS_SERVICIO, sin('service.creer'))),
    ).toBe('No tiene permiso para crear o modificar servicios.');
    expect(
      await errorDe(servicio.cambiarPrecio(actor, 10, { precioVenta: '1' }, sin('service.creer'))),
    ).toBe('No tiene permiso para crear o modificar servicios.');
    expect(await errorDe(servicio.eliminar(actor, 10, sin('service.supprimer')))).toBe(
      'No tiene permiso para eliminar servicios.',
    );
    expect(repo.actualizar).not.toHaveBeenCalled();
    expect(repo.fijarPrecio).not.toHaveBeenCalled();
    expect(repo.eliminar).not.toHaveBeenCalled();
    const vista = await servicio.precios(actor, 10, {}, sin('service.creer'));
    expect(vista.editable).toBe(false);
    // Crear un servicio o convertir un producto en servicio también exige service.creer.
    const p = crear();
    expect(
      await errorDe(
        p.servicio.crear(actor, { ...DATOS_SERVICIO, precioVenta: '1' }, sin('service.creer')),
      ),
    ).toBe('No tiene permiso para crear o modificar servicios.');
    expect(
      await errorDe(p.servicio.actualizar(actor, 10, DATOS_SERVICIO, sin('service.creer'))),
    ).toBe('No tiene permiso para crear o modificar servicios.');
    // Un producto no pide permisos de servicios.
    await p.servicio.actualizar(actor, 10, { ...DATOS, nombre: 'Otro' }, sin('service.creer'));
    expect(p.repo.actualizar).toHaveBeenCalledOnce();
    expect(await p.servicio.ficha(actor, 10, sin('service.lire'))).toMatchObject({ id: 10 });
  });

  it('diferencias: la duración de un servicio en texto legible', () => {
    const etiquetas = {
      plantillas: new Map<number, string>(),
      categorias: new Map<number, string>(),
      categoriasProveedor: new Map<number, string>(),
      bodegas: new Map<number, string>(),
    };
    expect(
      diferencias(
        { ...SERVICIO, duracion: null },
        { ...SERVICIO, duracion: '1h' },
        etiquetas as never,
      ).filter((c) => c.campo === 'duracion'),
    ).toEqual([{ campo: 'duracion', etiqueta: 'Duración', antes: '', despues: '1 hora' }]);
  });
});
