import { archivoPromocion, libroPromocion } from './excel-promocion';
import type { FichaPromocion } from './promociones-api';

const ventas = {
  unidades: '3',
  totalSinImpuestos: '4500.3',
  facturas: 2,
  regaladas: '0',
  precioPromedio: '1500.1',
  utilidad: '1500',
};
const ficha = {
  id: 3,
  codigo: 'PM1126-0000001',
  descripcion: 'Prueba',
  tipo: 4,
  prioridad: 1,
  inicio: '2026-11-30 01:00',
  fin: '2026-12-31 01:00',
  clientes: 3,
  proveedores: 1,
  productos: 1,
  productosDescuento: 1,
  estado: 'activa',
  compradores: 1,
  tipoDescuento: 1,
  descuento: '12.5',
  cantidadCompra: null,
  almacenes: 1,
  valorMinimoCompra: '30000.00',
  cantidadMinimaProductos: null,
  cantidadMaximaProductos: null,
  soloPromocion: false,
  todosLosPrecios: true,
  nivelesPrecio: [],
  descuentoNoSumaMinimo: false,
  validarCosto: true,
  descuentoConIva: true,
  mensajeTirilla: null,
  almacenesElegidos: [],
  clientesElegidos: [{ id: 9, nombre: 'Ana', documento: '123' }],
  categoriasClientes: [],
  proveedoresElegidos: [],
  categoriasProveedores: [],
  lineas: [
    {
      idProducto: 5,
      ref: 'A1',
      nombre: 'Arroz',
      precio: '1000',
      iva: '19',
      costo: '1000.10',
      cantidadCompra: 2,
      cantidadRegalo: 1,
      cantidadMaximaRegalo: null,
      descuento: null,
      regalos: [{ idProducto: 6, ref: 'B1', nombre: 'Bolsa', cantidad: 1, regaladas: '2' }],
      ventas,
    },
  ],
  lineasDescuento: [
    {
      idProducto: 7,
      ref: 'C1',
      nombre: 'Café',
      precio: '9000',
      costo: '5000',
      tipoDescuento: 1,
      descuento: '5',
      cantidadMinima: '3',
      cantidadMaxima: '2',
      aplicaPack: true,
      ventas,
    },
  ],
} as unknown as FichaPromocion;

describe('Excel de una promoción', () => {
  it('arma un .xlsx válido con todas las pestañas', async () => {
    const libro = libroPromocion(
      ficha,
      {
        completo: true,
        compras: [
          {
            idFactura: 1,
            factura: 'MBOY1',
            fecha: '2026-12-01 10:00:00',
            idTercero: 9,
            tercero: 'Ana',
            documento: '123',
            idProducto: 5,
            ref: 'A1',
            producto: 'Arroz',
            cantidad: '1',
            totalSinImpuestos: '1500.1',
            total: '1785.12',
          },
        ],
      },
      {
        promocion: [
          {
            grupo: 1,
            fecha: 'f',
            usuario: 'u',
            accion: 'Creación',
            campo: 'x',
            antes: '',
            despues: 'y',
          },
        ],
        terceros: [],
        productos: [],
      },
    );
    const r = (await libro.saveAsBlob(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )) as { blobData: Blob };
    const bytes = new Uint8Array(await r.blobData.arrayBuffer());
    // Un .xlsx es un ZIP ("PK") con una hoja por pestaña.
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe('PK');
    const texto = new TextDecoder('latin1').decode(bytes);
    for (let i = 1; i <= 8; i++) expect(texto).toContain(`xl/worksheets/sheet${i}.xml`);
    expect(texto).not.toContain('xl/worksheets/sheet9.xml');
  });

  it('nombre del archivo con el código y la fecha', () => {
    expect(archivoPromocion(ficha, new Date(2026, 11, 2))).toBe(
      'promocion-PM1126-0000001-20261202.xlsx',
    );
  });
});
