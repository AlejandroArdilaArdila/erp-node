import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { CambioPrecioParaEditar } from './cambios-precio.repositorio.js';
import { CambiosPrecioService } from './cambios-precio.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const FILA: CambioPrecioParaEditar = {
  id: 5,
  idProducto: 40,
  estado: 1,
  precioVenta: '12500.00',
  precioMinimo: null,
  impuestosExtra: false,
  nivel: 0,
};

type Opciones = {
  antes?: (tx: unknown) => Promise<void>;
  despues?: (tx: unknown, p: string, m: string) => Promise<void>;
  historial?: boolean;
  minimoActual?: boolean;
};

function crear(fila: CambioPrecioParaEditar | null = FILA) {
  const repo = {
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0 }),
    paraEditar: vi.fn().mockResolvedValue(fila),
    confirmar: vi.fn(),
    descartar: vi.fn(),
    etiquetado: vi.fn(),
  };
  const fichas = {
    reglasPrecio: vi.fn().mockResolvedValue({ tipoMargen: 'rentabilidad', noSoportado: null }),
    // Como aplicarPrecio: corre antes y después en la transacción (redondeo: el mismo valor).
    aplicarPrecio: vi.fn(
      async (
        _a: unknown,
        _id: number,
        d: { precioVenta: string; precioMinimo: string | null },
        o: Opciones,
      ) => {
        await o.antes?.('TX');
        await o.despues?.('TX', d.precioVenta, d.precioMinimo ?? '11000.00');
        return { cambio: true };
      },
    ),
  };
  const s = new CambiosPrecioService(
    repo as never,
    fichas as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn('TX') } as never,
  );
  return { s, repo, fichas };
}

describe('CambiosPrecioService', () => {
  it('consulta validada por la empresa del usuario', async () => {
    const { s, repo } = crear();
    await s.consultar(USUARIO, {
      desde: 0,
      cantidad: 50,
      orden: null,
      filtros: [{ campo: 'etiquetado', operador: 'igual', valores: ['0'] }],
    });
    expect(repo.consultar.mock.calls[0]?.[1]).toBe(1);
    await expect(
      s.consultar(USUARIO, { orden: { campo: 'x;DROP', descendente: false } }),
    ).rejects.toMatchObject(error(/Consulta inválida/));
  });

  it('confirmar con el precio propuesto: sin historial nuevo y la fila queda confirmada', async () => {
    const { s, repo, fichas } = crear();
    expect(await s.confirmar(USUARIO, 5, {})).toEqual({
      id: 5,
      precio: '12500.00',
      minimo: '11000.00',
      cambio: true,
    });
    const [, idProducto, datos, o] = fichas.aplicarPrecio.mock.calls[0] ?? [];
    expect(idProducto).toBe(40);
    expect(datos).toEqual({ precioVenta: '12500.00', precioMinimo: null, margen: null });
    expect(o).toMatchObject({ historial: false, minimoActual: true });
    expect(repo.confirmar).toHaveBeenCalledWith('TX', 5, '12500.00', '11000.00');
  });

  it('confirmar con el precio corregido (coma decimal) y el mínimo de la fila solo sin corrección', async () => {
    const { s, fichas } = crear({ ...FILA, precioMinimo: '12000.00' });
    await s.confirmar(USUARIO, 5, {});
    expect(fichas.aplicarPrecio.mock.calls[0]?.[2]).toMatchObject({ precioMinimo: '12000.00' });
    await s.confirmar(USUARIO, 5, { precioVenta: '13000,5' });
    expect(fichas.aplicarPrecio.mock.calls[1]?.[2]).toEqual({
      precioVenta: '13000.5',
      precioMinimo: null,
      margen: null,
    });
  });

  it('ya confirmado, descartado, de otra empresa, con impuestos editados o precio 0: no aplica', async () => {
    for (const [fila, patron] of [
      [{ ...FILA, estado: 3 }, /ya fue confirmado/],
      [{ ...FILA, estado: 4 }, /descartado/],
      [null, /no existe/],
      [{ ...FILA, impuestosExtra: true }, /impuestos especiales/],
      [{ ...FILA, precioVenta: '0.00' }, /no es válido/],
    ] as const) {
      const { s, repo, fichas } = crear(fila);
      await expect(s.confirmar(USUARIO, 5, {})).rejects.toMatchObject(error(patron));
      expect(fichas.aplicarPrecio).not.toHaveBeenCalled();
      expect(repo.confirmar).not.toHaveBeenCalled();
    }
    const { s } = crear();
    await expect(s.confirmar(USUARIO, 5, { precioVenta: '-1' })).rejects.toMatchObject(
      error(/número no válido/),
    );
  });

  it('la fila cambió de producto entre la lectura y el bloqueo: no confirma', async () => {
    const { s, repo } = crear();
    repo.paraEditar.mockResolvedValueOnce(FILA).mockResolvedValueOnce({ ...FILA, idProducto: 41 });
    await expect(s.confirmar(USUARIO, 5, {})).rejects.toMatchObject(error(/vuelva a cargar/));
    expect(repo.confirmar).not.toHaveBeenCalled();
  });

  it('descartar y etiquetado solo sobre filas vigentes', async () => {
    const { s, repo } = crear();
    expect(await s.descartar(USUARIO, 5)).toEqual({ id: 5 });
    expect(repo.descartar).toHaveBeenCalledWith('TX', 5);
    expect(await s.etiquetado(USUARIO, 5, { etiquetado: true })).toEqual({
      id: 5,
      etiquetado: true,
    });
    expect(repo.etiquetado).toHaveBeenCalledWith('TX', 5, true);
    await expect(s.etiquetado(USUARIO, 5, { etiquetado: 'si' })).rejects.toMatchObject(
      error(/no válidos/),
    );
    const otro = crear({ ...FILA, estado: 4 });
    await expect(otro.s.descartar(USUARIO, 5)).rejects.toMatchObject(error(/descartado/));
    expect(otro.repo.descartar).not.toHaveBeenCalled();
  });
});
