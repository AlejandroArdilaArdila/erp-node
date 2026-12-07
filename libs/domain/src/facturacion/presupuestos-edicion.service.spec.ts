import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import {
  descuentoDeMonto,
  pesosMinimo,
  precioLineaNueva,
  PresupuestosEdicionService,
  revisarPrecioMinimo,
  sumarDias,
  valoresLinea,
} from './presupuestos-edicion.service.js';

const D = (v: string) => Decimal.desdeTexto(v);
const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const PRODUCTO_TTC = {
  precio: '7150',
  precioConIva: '7150',
  base: 'TTC' as const,
  precioMinimo: '0',
  precioMinimoConIva: '0',
  iva: '0',
};

// Valores tomados de la ficha de integros (sql/diagnostico/comparar-presupuestos.mts).
describe('precio de una línea nueva (action=addline de integros)', () => {
  it('sin precio digitado: el del producto, en la base del producto', () => {
    const p = precioLineaNueva(PRODUCTO_TTC, { precio: null, incluyeIva: false, iva: '0' });
    expect([p.sinIva.toString(), p.conIva.toString(), p.base]).toEqual(['7150', '7150', 'TTC']);
  });

  it('con IVA digitado: el sin IVA con todos sus decimales, la base sigue siendo la del producto', () => {
    const p = precioLineaNueva(PRODUCTO_TTC, { precio: '11900', incluyeIva: true, iva: '19' });
    expect([p.sinIva.toString(), p.conIva.toString(), p.base]).toEqual(['10000', '11900', 'TTC']);
  });

  it('sin IVA digitado: el con IVA redondeado a 5', () => {
    const p = precioLineaNueva(PRODUCTO_TTC, { precio: '1000', incluyeIva: false, iva: '19' });
    expect([p.sinIva.toString(), p.conIva.toString()]).toEqual(['1000', '1190']);
  });

  it('sin precio y otro IVA: recalcula el sin IVA desde el con IVA del producto', () => {
    const p = precioLineaNueva(PRODUCTO_TTC, { precio: null, incluyeIva: false, iva: '19' });
    expect(p.sinIva.toString()).toBe('6008.40336');
  });
});

describe('precio mínimo', () => {
  const conMinimo = { precioMinimo: '2950', precioMinimoConIva: '2950' };

  it('un descuento que lo deja bajo el mínimo con IVA se rechaza con el texto de Dolibarr', () => {
    expect(
      revisarPrecioMinimo(conMinimo, {
        sinIva: D('2950'),
        conIva: D('2950'),
        base: 'TTC',
        descuento: D('10'),
      }),
    ).toBe(
      'El precio de venta no puede ser inferior al mínimo permitido para este producto ($2.950 impuestos incluidos). Este mensaje también puede aparecer si escribes un descuento demasiado importante.',
    );
  });

  it('en el mínimo exacto pasa', () => {
    expect(
      revisarPrecioMinimo(conMinimo, {
        sinIva: D('2950'),
        conIva: D('2950'),
        base: 'TTC',
        descuento: D('0'),
      }),
    ).toBeNull();
  });

  it('formato del mínimo como price() en es_CO', () => {
    expect(pesosMinimo(D('2950'))).toBe('$2.950');
    expect(pesosMinimo(D('1234567.5'))).toBe('$1.234.567,5');
  });
});

describe('cálculos de la línea', () => {
  it('descuento en pesos sobre precio sin IVA × cantidad', () => {
    expect(descuentoDeMonto('100', D('1000'), '1')).toBe('10');
    expect(descuentoDeMonto('100', D('1000'), '0')).toBe('10');
    expect(descuentoDeMonto('100', D('0'), '1')).toBe('0');
  });

  it('línea con IVA: guarda subprice_ttc; cantidad 0 queda como opción (special_code 3)', () => {
    const v = valoresLinea({
      cantidad: '2',
      precio: D('5000'),
      base: 'TTC',
      descuento: '2',
      iva: '19',
    });
    expect(v).toMatchObject({
      precioSinIva: '4201.68067',
      precioConIva: '5000',
      totalConIva: '9800',
      codigoEspecial: 0,
    });
    expect(
      valoresLinea({ cantidad: '0', precio: D('1'), base: 'HT', descuento: '0', iva: '0' }),
    ).toMatchObject({ codigoEspecial: 3, precioConIva: '0' });
  });

  it('vencimiento: fecha + días a las 12:00', () => {
    expect(sumarDias('2026-12-07', 15)).toBe('2026-12-22 12:00:00');
    expect(sumarDias('2026-12-20', 15)).toBe('2027-01-04 12:00:00');
  });
});

function servicio(opciones: { estado?: number; lineas?: unknown[]; posteriores?: number } = {}) {
  const repo = {
    bloquear: vi.fn().mockResolvedValue({
      id: 5,
      ref: '(PROV5)',
      estado: opciones.estado ?? 0,
      idTercero: 2,
      refCliente: null,
      finValidez: '2026-12-22 12:00:00',
    }),
    lineas: vi.fn().mockResolvedValue(opciones.lineas ?? []),
    documentosPosteriores: vi.fn().mockResolvedValue(opciones.posteriores ?? 0),
    producto: vi.fn().mockResolvedValue({
      id: 9,
      ref: '13',
      tipo: 0,
      seVende: true,
      descripcion: '',
      precio: '2950',
      precioConIva: '2950',
      base: 'TTC',
      precioMinimo: '2950',
      precioMinimoConIva: '2950',
      iva: '0',
      unidad: null,
      codigoAduanero: null,
      pais: null,
    }),
    actualizarLinea: vi.fn(),
    borrar: vi.fn(),
    notaPrivada: vi.fn().mockResolvedValue('priv'),
    cerrar: vi.fn().mockResolvedValue(true),
    marcarCliente: vi.fn(),
    origenPedido: vi.fn().mockResolvedValue({ id: 5, ref: 'PR2612-0001', lineas: [] }),
    clasificarFacturado: vi.fn().mockResolvedValue(true),
    reabrir: vi.fn().mockResolvedValue(true),
    definicionesExtras: vi.fn().mockResolvedValue({ cabecera: [], linea: [], listas: new Map() }),
    datosFoto: vi.fn().mockResolvedValue(null),
    registrarAuditoria: vi.fn(),
  };
  const constantes = {
    valores: vi.fn(
      async (claves: string[]) =>
        new Map(claves.map((k) => [k, k === 'PROPALE_ADDON' ? 'mod_propale_marbre' : ''])),
    ),
  };
  const s = new PresupuestosEdicionService(
    repo as never,
    { ficha: vi.fn().mockResolvedValue({ id: 5 }) } as never,
    {
      ejecutar: (fn: (tx: unknown) => unknown) => fn({}),
      ejecutarConBloqueo: (_: string, fn: (tx: unknown) => unknown) => fn({}),
    } as never,
    constantes as never,
    {} as never,
    { ahora: () => new Date(2026, 11, 7, 10, 0, 0) },
  );
  return { s, repo };
}
const todo = () => true;

describe('PresupuestosEdicionService', () => {
  it('Corrige integros: no valida un presupuesto sin líneas', async () => {
    const { s } = servicio({ lineas: [] });
    await expect(s.validar(USUARIO, 5, todo)).rejects.toMatchObject({
      response: {
        error: 'El presupuesto no tiene líneas: agregue al menos una antes de validarlo.',
      },
    });
  });

  it('Corrige integros: no elimina un presupuesto del que salieron facturas o pedidos', async () => {
    const { s, repo } = servicio({ posteriores: 1 });
    await expect(s.borrar(USUARIO, 5, todo)).rejects.toMatchObject({ status: 409 });
    expect(repo.borrar).not.toHaveBeenCalled();
  });

  it('Corrige integros: revisa el precio mínimo al editar la línea', async () => {
    const { s, repo } = servicio({
      lineas: [
        {
          id: 3,
          idProducto: 9,
          ref: '13',
          tipo: 0,
          descripcion: '',
          cantidad: '1',
          iva: '0',
          descuento: '0',
          precioSinIva: '2950',
          precioConIva: '2950',
          totalSinIva: '2950',
          totalIva: '0',
          totalConIva: '2950',
          codigoEspecial: 0,
          unidad: null,
          seVende: true,
        },
      ],
    });
    await expect(
      s.editarLinea(USUARIO, 5, 3, { precio: '2000', precioIncluyeIva: true }, todo),
    ).rejects.toMatchObject({ status: 400 });
    expect(repo.actualizarLinea).not.toHaveBeenCalled();
  });

  it('las líneas solo se cambian en borrador; validado solo ref. del cliente y notas', async () => {
    const { s } = servicio({ estado: 1 });
    await expect(s.borrarLinea(USUARIO, 5, 3, todo)).rejects.toMatchObject({ status: 409 });
    await expect(s.editarCabecera(USUARIO, 5, { fecha: '2026-12-08' }, todo)).rejects.toMatchObject(
      { status: 409 },
    );
  });

  it('sin permiso de crear presupuestos: prohibido', async () => {
    const { s } = servicio();
    await expect(
      s.crear(USUARIO, { idCliente: 2, fecha: '2026-12-07' }, () => false),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('acciones según el estado', async () => {
    const { s } = servicio();
    const ninguna = { cerrar: false, clasificarFacturado: false, reabrir: false, facturar: false };
    expect(await s.acciones(USUARIO, { estado: 'borrador', lineas: [] }, todo)).toEqual({
      editar: true,
      editarNotas: true,
      validar: false,
      aBorrador: false,
      borrar: true,
      ...ninguna,
    });
    expect(
      await s.acciones(USUARIO, { estado: 'validado', lineas: [{}] }, (p) => p === 'propale.creer'),
    ).toEqual({
      editar: false,
      editarNotas: true,
      validar: false,
      aBorrador: true,
      borrar: false,
      ...ninguna,
      cerrar: true,
    });
    expect(await s.acciones(USUARIO, { estado: 'firmado', lineas: [{}] }, todo)).toMatchObject({
      cerrar: false,
      clasificarFacturado: true,
      reabrir: true,
      facturar: true,
    });
    expect(
      await s.acciones(USUARIO, { estado: 'firmado', lineas: [{}] }, (p) => p !== 'facture.creer'),
    ).toMatchObject({ facturar: false });
    expect(await s.acciones(USUARIO, { estado: 'facturado', lineas: [{}] }, todo)).toMatchObject({
      clasificarFacturado: false,
      reabrir: true,
    });
  });

  it('firmar: suma la nota, marca al cliente y crea el pedido una sola vez', async () => {
    const { s, repo } = servicio({ estado: 1 });
    const auditarPedido = vi.fn();
    const pedidos = {
      pedidoDelPresupuesto: vi.fn().mockResolvedValue(null),
      crear: vi.fn().mockResolvedValue({ id: 8, ref: '(PROV8)', auditar: auditarPedido }),
    };
    const r = await s.cerrar(USUARIO, 5, { estado: 'firmado', nota: 'Aprobada' }, todo, pedidos);
    expect(r).toMatchObject({ estado: 'firmado', pedido: { id: 8, ref: '(PROV8)' } });
    expect(repo.cerrar).toHaveBeenCalledWith(
      expect.anything(),
      5,
      expect.objectContaining({ estado: 2, notaPrivada: 'priv\nAprobada' }),
    );
    expect(repo.marcarCliente).toHaveBeenCalledWith(expect.anything(), 2, true);
    expect(auditarPedido).toHaveBeenCalled();

    pedidos.pedidoDelPresupuesto.mockResolvedValue(8);
    pedidos.crear.mockClear();
    const { s: s2 } = servicio({ estado: 1 });
    expect(await s2.cerrar(USUARIO, 5, { estado: 'firmado' }, todo, pedidos)).not.toHaveProperty(
      'pedido',
    );
    expect(pedidos.crear).not.toHaveBeenCalled();
  });

  it('Corrige integros: si el pedido no se crea, el cierre falla entero (no queda firmado con un aviso)', async () => {
    const { s } = servicio({ estado: 1 });
    const pedidos = {
      pedidoDelPresupuesto: vi.fn().mockResolvedValue(null),
      crear: vi.fn().mockRejectedValue(new Error('sin permiso')),
    };
    await expect(s.cerrar(USUARIO, 5, { estado: 'firmado' }, todo, pedidos)).rejects.toThrow(
      'sin permiso',
    );
  });

  it('no firmado no crea pedido ni toca el tercero; solo se cierra un validado', async () => {
    const { s, repo } = servicio({ estado: 1 });
    const pedidos = { pedidoDelPresupuesto: vi.fn(), crear: vi.fn() };
    expect(await s.cerrar(USUARIO, 5, { estado: 'no_firmado' }, todo, pedidos)).toMatchObject({
      estado: 'no_firmado',
    });
    expect(repo.marcarCliente).not.toHaveBeenCalled();
    expect(pedidos.crear).not.toHaveBeenCalled();
    await expect(s.cerrar(USUARIO, 5, { estado: 'otro' }, todo, pedidos)).rejects.toMatchObject({
      status: 400,
    });
    const { s: borrador } = servicio({ estado: 0 });
    await expect(
      borrador.cerrar(USUARIO, 5, { estado: 'firmado' }, todo, pedidos),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('facturado solo desde firmado; reabrir desde firmado, no firmado o facturado', async () => {
    await expect(
      servicio({ estado: 1 }).s.clasificarFacturado(USUARIO, 5, todo),
    ).rejects.toMatchObject({ status: 409 });
    expect(await servicio({ estado: 2 }).s.clasificarFacturado(USUARIO, 5, todo)).toMatchObject({
      estado: 'facturado',
    });
    await expect(servicio({ estado: 1 }).s.reabrir(USUARIO, 5, todo)).rejects.toMatchObject({
      status: 409,
    });
    expect(await servicio({ estado: 4 }).s.reabrir(USUARIO, 5, todo)).toMatchObject({
      estado: 'validado',
    });
  });
});
