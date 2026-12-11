import type { UsuarioAutenticado } from '@erp/domain/auth';
import { leerLotes, RemisionesBodegaService } from './remisiones-bodega.service.js';
import type { LineaRemisionFila, RemisionFila } from './remisiones.repositorio.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const con =
  (...claves: string[]) =>
  (p: string) =>
    claves.some((c) => p === `integrosewm.integrosewm.${c}`);

const rem = (o: Partial<RemisionFila>): RemisionFila => ({
  id: 1,
  ref: 'RM2612-0001',
  refTercero: 'OC-9',
  idTercero: 2,
  idFactura: null,
  fecha: '2026-12-05',
  fechaLimite: '2026-12-05',
  creada: '2026-12-05 09:00:00',
  modificada: '2026-12-05 09:10:00',
  validada: '2026-12-05',
  fkStatut: 1,
  despachada: false,
  totalSinIva: '100000.00000000',
  iva: '19000.00000000',
  impoconsumo: '0.00000000',
  total: '119000.00000000',
  idAutor: 7,
  idValidador: null,
  notaPublica: '',
  notaPrivada: '',
  idCondicion: 1,
  idModo: null,
  ...o,
});

const LINEA: LineaRemisionFila = {
  id: 5,
  refExterna: '',
  idProducto: 101,
  etiqueta: 'Arroz',
  descripcion: '',
  cantidad: '3.00000000',
  precio: '1000.50000000',
  descuento: '0.00000000',
  iva: '19.00000000',
  totalSinIva: '3001.50000000',
  total: '3571.79000000',
  esServicio: false,
  lotes: '[{"loteId":9,"cantidad":2},{"loteId":"x","cantidad":1},{"loteId":4,"cantidad":"1"}]',
};

function crear(filas: RemisionFila[] = [rem({})]) {
  const repo = {
    listado: vi.fn().mockResolvedValue(filas),
    cabecera: vi.fn().mockResolvedValue(filas[0] ?? null),
    lineas: vi.fn().mockResolvedValue([LINEA]),
  };
  const venta = { refsPorIds: vi.fn().mockResolvedValue(new Map([[30, 'FV-30']])) };
  const compra = {
    refsPorIds: vi
      .fn()
      .mockResolvedValue(new Map([[40, { ref: 'FC-40', refProveedor: 'P', proveedor: 'X' }]])),
  };
  const s = new RemisionesBodegaService(
    repo as never,
    { nombresPorIds: vi.fn().mockResolvedValue(new Map([[2, 'CONSUMIDOR FINAL']])) } as never,
    {
      nombresPorIds: vi
        .fn()
        .mockResolvedValue(new Map([[7, { id: 7, login: 'b', nombre: 'Ana', apellido: 'Ruiz' }]])),
    } as never,
    {
      basicosPorIds: vi.fn().mockResolvedValue(new Map([[101, { ref: 'P1', etiqueta: 'Arroz' }]])),
    } as never,
    { lotesPorIds: vi.fn().mockResolvedValue(new Map([[9, 'L-9']])) } as never,
    venta as never,
    compra as never,
    // 1 de diciembre a las 21:00 en Colombia: en UTC ya es 2 de diciembre.
    { ahora: () => new Date(2026, 11, 1, 21, 0, 0) },
  );
  return { s, repo, venta, compra };
}

describe('remisiones de la bodega', () => {
  it('exige el permiso de ver de cada tipo', async () => {
    const { s } = crear();
    await expect(s.listado(USUARIO, con('ver_remisiones_entrada'), 'salida')).rejects.toMatchObject(
      e('remisiones de salida'),
    );
    await expect(
      s.ficha(USUARIO, con('ver_remisiones_salida'), 'entrada', 1),
    ).rejects.toMatchObject(e('remisiones de entrada'));
  });

  it('por defecto consulta el mes en curso en hora local y suma los totales', async () => {
    const { s, repo } = crear([rem({}), rem({ id: 2, total: '1.5', fkStatut: 3 })]);
    const r = await s.listado(USUARIO, con('ver_remisiones_salida'), 'salida');
    expect(repo.listado).toHaveBeenCalledWith('salida', 1, '2026-12-01', '2026-12-01', 5001);
    expect(r.puedeExportar).toBe(false);
    expect(r.totales).toMatchObject({ cantidad: 2, total: '119001.5', iva: '38000' });
    expect(r.remisiones[0]).toMatchObject({
      tercero: 'CONSUMIDOR FINAL',
      estado: 'Pendiente de facturación',
      total: '119000',
      creadoPor: 'Ana Ruiz',
      fecha: '2026-12-05',
    });
    // Corrige integros: la anulada salía como «Estado no seteado».
    expect(r.remisiones[1].estado).toBe('Anulada');
  });

  it('rechaza fechas inválidas o al revés', async () => {
    const { s } = crear();
    const t = con('ver_remisiones_salida');
    await expect(s.listado(USUARIO, t, 'salida', '2026-1-1')).rejects.toMatchObject(
      e('AAAA-MM-DD'),
    );
    await expect(s.listado(USUARIO, t, 'salida', '2026-12-09', '2026-12-01')).rejects.toMatchObject(
      e('posterior'),
    );
  });

  it('busca la factura de venta o la de compra según el tipo', async () => {
    const venta = crear([rem({ idFactura: 30 })]);
    const r1 = await venta.s.listado(USUARIO, con('ver_remisiones_salida'), 'salida');
    expect(r1.remisiones[0].factura).toBe('FV-30');
    expect(venta.compra.refsPorIds).not.toHaveBeenCalled();

    const compra = crear([rem({ idFactura: 40 })]);
    const r2 = await compra.s.listado(USUARIO, con('ver_remisiones_entrada'), 'entrada');
    expect(r2.remisiones[0].factura).toBe('FC-40');
    expect(compra.compra.refsPorIds).toHaveBeenCalledWith([40], 1);
  });

  it('ficha: no existe en la entidad → 404; si existe, trae líneas con producto y lotes', async () => {
    const vacia = crear([]);
    await expect(
      vacia.s.ficha(USUARIO, con('ver_remisiones_salida'), 'salida', 9),
    ).rejects.toMatchObject({ status: 404 });

    const { s } = crear();
    const f = await s.ficha(USUARIO, con('ver_remisiones_salida'), 'salida', 1);
    expect(f.lineas[0]).toMatchObject({
      ref: 'P1',
      producto: 'Arroz',
      cantidad: '3',
      precio: '1000.5',
      lotes: [
        { lote: 'L-9', cantidad: '2' },
        { lote: '#4', cantidad: '1' },
      ],
    });
  });

  it('leerLotes ignora JSON roto o que no es lista', () => {
    expect(leerLotes('')).toEqual([]);
    expect(leerLotes('{roto')).toEqual([]);
    expect(leerLotes('{"loteId":1}')).toEqual([]);
  });
});
