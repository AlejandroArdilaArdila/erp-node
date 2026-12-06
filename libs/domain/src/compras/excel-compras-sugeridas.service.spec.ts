import type { UsuarioAutenticado } from '@erp/domain/auth';
import { leerPrimeraHojaXlsx } from '@erp/shared';
import { ExcelComprasSugeridasService } from './excel-compras-sugeridas.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const TODOS = () => true;
const error = (patron: RegExp) => ({ response: { error: expect.stringMatching(patron) } });

const fila = (o: Record<string, unknown>) => ({
  ref: 'P1',
  producto: 'Producto 1',
  promedioMensual: '9',
  promedioPeriodo: '3',
  proyeccion: '14',
  stock: '2.5',
  enCamino: '4',
  sugerencia: '7.5',
  precioMostrado: '1190.00',
  precioVenta: '1500.00',
  margen: '20.67',
  urgencia: 'critico',
  ...o,
});

function crear() {
  const sugeridas = {
    opciones: vi.fn().mockResolvedValue({
      fuente: { conIva: true },
      tipoMargen: 'rentabilidad',
    }),
    consultar: vi.fn(async () => ({
      filas: [fila({}), fila({ ref: 'P2', producto: 'Producto 2', margen: null, urgencia: 'ok' })],
      total: 2,
      almacenRequerido: false,
    })),
  };
  const repositorio = {
    proveedoresConFormula: vi.fn().mockResolvedValue([
      { id: 137, nombre: 'Prov: A/B', codigo: null, formula: 'x1.5', productos: 2 },
      { id: 139, nombre: 'Prov B', codigo: null, formula: '', productos: 2 },
    ]),
  };
  const servicio = new ExcelComprasSugeridasService(sugeridas as never, repositorio as never, {
    ahora: () => new Date(2026, 11, 6, 9, 0, 0),
  });
  return { servicio, sugeridas };
}

describe('ExcelComprasSugeridasService (exportarAnalisisPorProveedores)', () => {
  it('una hoja por proveedor con el diseño de integros, más En camino', async () => {
    const { servicio, sugeridas } = crear();
    const a = await servicio.generar(
      USUARIO,
      { proveedores: [137, 139], parametros: { periodo: '15d', almacenes: [2] } },
      TODOS,
    );
    expect(a.nombre).toBe('analisis_compras_20261206.xlsx');
    expect(sugeridas.consultar).toHaveBeenCalledWith(
      USUARIO,
      {
        desde: 0,
        cantidad: 500,
        orden: { campo: 'producto', descendente: false },
        filtros: [{ campo: 'idProveedor', operador: 'igual', valores: [137] }],
        parametros: { periodo: '15d', almacenes: [2] },
      },
      TODOS,
    );
    const hoja = leerPrimeraHojaXlsx(a.contenido);
    expect(hoja[0]?.slice(0, 7)).toEqual([
      'FECHA:',
      null,
      '06/12/2026',
      null,
      'PROVEEDOR:',
      null,
      'Prov: A/B',
    ]);
    expect(hoja[1]?.[2]).toBe('Mes y medio: 1,5 meses de rotación');
    expect(hoja[1]?.[6]).toBe('Proyección = Rot. mensual × 1,5  −  Inventario  −  En camino');
    expect(hoja[3]?.[2]).toBe('ANÁLISIS QUINCENAL');
    expect(hoja[3]?.[8]).toBe('PRECIOS');
    expect(hoja[4]).toEqual([
      'ÍTEM',
      'PRODUCTO',
      'Mensual',
      'Quincenal',
      'Proyección',
      'Inv. Real',
      'En camino',
      'PEDIDO',
      'Costo c/IVA',
      'Venta',
      'Rentab.%',
    ]);
    expect(hoja[5]).toEqual([1, 'Producto 1', 9, 3, 14, 2.5, 4, 7.5, 1190, 1500, 0.2067]);
    expect(hoja[6]?.[10]).toBeNull();
    expect(hoja[7]?.[1]).toBe('TOTAL PRODUCTOS: 2');
  });

  it('proveedores: al menos uno, hasta 20 y con precios de proveedor', async () => {
    const { servicio } = crear();
    await expect(servicio.generar(USUARIO, { proveedores: [] }, TODOS)).rejects.toMatchObject(
      error(/No se especificaron/),
    );
    await expect(
      servicio.generar(
        USUARIO,
        { proveedores: Array.from({ length: 21 }, (_, i) => i + 1) },
        TODOS,
      ),
    ).rejects.toMatchObject(error(/Máximo 20/));
    await expect(servicio.generar(USUARIO, { proveedores: [5] }, TODOS)).rejects.toMatchObject(
      error(/#5 no es un proveedor/),
    );
  });
});
