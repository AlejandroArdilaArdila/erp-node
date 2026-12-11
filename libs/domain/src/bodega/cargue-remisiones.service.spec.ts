import type { UsuarioAutenticado } from '@erp/domain/auth';
import { crearXlsx, leerPrimeraHojaXlsx, type ValorXlsx } from '@erp/shared';
import { CargueRemisionesService } from './cargue-remisiones.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'b', nombre: 'B', admin: false, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const PUEDE = (p: string) => p === 'integrosewm.integrosewm.cargue_remisiones';

const producto = (id: number, ref: string, porLotes = 0) => ({
  id,
  ref,
  nombre: `Prod ${ref}`,
  descripcion: '',
  servicio: false,
  porLotes,
  base: 'HT',
  iva: '19',
  precio: '0',
  precioConIva: '0',
  stock: '0',
});

function libro(filas: ValorXlsx[][]): Buffer {
  return crearXlsx([
    {
      nombre: 'R',
      filas: filas.map((f) => ({
        celdas: f.map((v) => ({ v: typeof v === 'boolean' ? null : v })),
      })),
    },
  ]);
}

const ARCHIVO = (filas: ValorXlsx[][], nombre = 'r.xlsx') => {
  const buffer = libro(filas);
  return { originalname: nombre, buffer, size: buffer.length };
};

const BASE: ValorXlsx[][] = [
  ['Fecha Rem.', '09/12/2026'],
  ['Emisor:'],
  [],
  ['Receptor:'],
  ['Ana Pérez', 9031092, 'Calle 1', '111141 Bogotá', 3001234567],
  ['Producto', 'Cantidad', 'Valor Bruto', '% Descuento', '% Impuestos'],
  ['A1 ', 10, 90, 10, 19],
  [],
  ['NOEXISTE', 1, 5, 0, 19],
  ['L1', 2, 100, 0, 19],
  ['A1', 0, 100, 0, 19],
];

function crear(o: { terceros?: Array<{ id: number }>; lotesL1?: boolean } = {}) {
  const edicion = { crearConLineas: vi.fn().mockResolvedValue({ id: 9, ref: '(PROV9)' }) };
  const terceros = {
    porDocumentoParaDocumento: vi.fn().mockResolvedValue(
      (o.terceros ?? [{ id: 2 }]).map((t) => ({
        ...t,
        nombre: 'ANA',
        documento: '9031092',
        idCondicion: 3,
        idModo: 4,
      })),
    ),
  };
  const stock = {
    productosPorRefsParaDocumento: vi
      .fn()
      .mockResolvedValue([producto(101, 'A1'), producto(102, 'L1', 1)]),
    lotesDeProducto: vi.fn().mockResolvedValue(o.lotesL1 === false ? [] : [{ id: 5 }]),
  };
  const repo = { opciones: vi.fn().mockResolvedValue({ condiciones: [], modos: [] }) };
  const s = new CargueRemisionesService(
    edicion as never,
    repo as never,
    terceros as never,
    stock as never,
    { ahora: () => new Date(2026, 11, 10, 21, 0, 0) },
  );
  return { s, edicion, terceros, stock };
}

describe('cargar remisiones desde Excel', () => {
  it('exige «Cargue de remisiones»', async () => {
    const { s } = crear();
    await expect(s.leer(USUARIO, () => false, ARCHIVO(BASE))).rejects.toMatchObject(
      e('cargar remisiones'),
    );
  });

  it('solo .xlsx', async () => {
    const { s } = crear();
    await expect(s.leer(USUARIO, PUEDE, ARCHIVO(BASE, 'r.csv'))).rejects.toMatchObject(e('.xlsx'));
  });

  it('lee fecha, cliente por documento y líneas; marca las que no sirven', async () => {
    const { s, terceros, stock } = crear();
    const v = await s.leer(USUARIO, PUEDE, ARCHIVO(BASE));
    expect(v.fecha).toBe('2026-12-09');
    expect(terceros.porDocumentoParaDocumento).toHaveBeenCalledWith('9031092', 'cliente', 1);
    expect(v.tercero).toMatchObject({ id: 2, idCondicion: 3, idModo: 4, mensaje: '' });
    expect(stock.productosPorRefsParaDocumento).toHaveBeenCalledWith(1, [
      'A1',
      'NOEXISTE',
      'L1',
      'A1',
    ]);
    expect(v.lineas.map((l) => [l.fila, l.valida, l.mensaje])).toEqual([
      [7, true, ''],
      [9, false, 'No existe un producto con la referencia NOEXISTE.'],
      [10, false, 'Se maneja por lotes: agréguelo desde la ficha de la remisión.'],
      [11, false, 'La cantidad debe ser un número mayor que cero.'],
    ]);
    // 90 − 10 % = 81 por unidad; IVA 15,39 por unidad; × 10.
    expect(v.lineas[0]).toMatchObject({ totalSinIva: '810', totalIva: '153.9', total: '963.9' });
    expect(v).toMatchObject({ validas: 1, totalSinIva: '810', total: '963.9' });
  });

  it('un producto por lotes sin lotes con existencia sí se carga', async () => {
    const { s } = crear({ lotesL1: false });
    const v = await s.leer(USUARIO, PUEDE, ARCHIVO(BASE));
    expect(v.lineas[2]).toMatchObject({ valida: true });
  });

  it('fecha serial de Excel, futura o ilegible', async () => {
    const { s } = crear();
    const con = (f: ValorXlsx) => ARCHIVO([['Fecha Rem.', f], ...BASE.slice(1)]);
    expect((await s.leer(USUARIO, PUEDE, con(45810))).fecha).toBe('2025-06-02');
    // 11/12 ya es futuro en Colombia (el 10 a las 21:00, aunque en UTC sea 11).
    expect((await s.leer(USUARIO, PUEDE, con('11/12/2026'))).mensajeFecha).toBe(
      'La fecha no puede ser futura.',
    );
    expect((await s.leer(USUARIO, PUEDE, con('31/02/2026'))).fecha).toBeNull();
  });

  it('cliente inexistente o repetido', async () => {
    expect(
      (await crear({ terceros: [] }).s.leer(USUARIO, PUEDE, ARCHIVO(BASE))).tercero.mensaje,
    ).toContain('No hay un cliente activo');
    const v = await crear({ terceros: [{ id: 2 }, { id: 3 }] }).s.leer(
      USUARIO,
      PUEDE,
      ARCHIVO(BASE),
    );
    expect(v.tercero).toMatchObject({
      id: null,
      mensaje: expect.stringContaining('Hay 2 clientes') as string,
    });
  });

  it('guardar crea el borrador solo con las líneas válidas', async () => {
    const { s, edicion } = crear();
    const r = await s.guardar(USUARIO, PUEDE, ARCHIVO(BASE), {
      confirmar: '1',
      idCondicion: '3',
      idModo: '4',
      refTercero: 'OC-9',
    });
    expect(r).toEqual({ id: 9, ref: '(PROV9)', lineas: 1, omitidas: 3 });
    expect(edicion.crearConLineas).toHaveBeenCalledWith(
      USUARIO,
      'salida',
      {
        idTercero: 2,
        fecha: '2026-12-09',
        idCondicion: 3,
        idModo: 4,
        refTercero: 'OC-9',
        notaPublica: null,
      },
      [{ idProducto: 101, cantidad: '10', precio: '90', iva: '19', descuento: '10' }],
    );
  });

  it('guardar sin cliente no crea nada', async () => {
    const { s, edicion } = crear({ terceros: [] });
    await expect(s.guardar(USUARIO, PUEDE, ARCHIVO(BASE), {})).rejects.toMatchObject(
      e('No hay un cliente activo'),
    );
    expect(edicion.crearConLineas).not.toHaveBeenCalled();
  });

  it('la plantilla se lee con el mismo formato', () => {
    const filas = leerPrimeraHojaXlsx(crear().s.plantilla());
    expect(filas[5]?.slice(0, 5)).toEqual([
      'Producto',
      'Cantidad',
      'Valor Bruto',
      '% Descuento',
      '% Impuestos',
    ]);
    expect(filas[6]?.[0]).toBe('REF-001');
  });
});
