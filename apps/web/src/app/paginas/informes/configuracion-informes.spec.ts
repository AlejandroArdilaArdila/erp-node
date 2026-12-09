import { configCosto, configMargen, configMargenCompras } from './comunes-informes';
import { INFORMES_COMPRAS } from './definiciones-compras';
import { INFORMES_INVENTARIO } from './definiciones-inventario';
import { INFORMES_RENTABILIDAD } from './definiciones-rentabilidad';
import { INFORMES_VENTAS } from './definiciones-ventas';

describe('Configuración del costo y el margen de los informes', () => {
  it('la tienen los seis informes con costo, con el permiso que pide Dolibarr', () => {
    const todos = [
      ...INFORMES_VENTAS,
      ...INFORMES_INVENTARIO,
      ...INFORMES_COMPRAS,
      ...INFORMES_RENTABILIDAD,
    ];
    const con = Object.fromEntries(
      todos.filter((d) => d.configuracion).map((d) => [d.clave, d.configuracion!.permiso]),
    );
    expect(Object.keys(con)).toHaveLength(6);
    expect(Object.values(con).filter((p) => p.includes('.export_informe_'))).toEqual([
      'informes.informes.export_informe_ventas_productos',
      'informes.informes.export_informe_inventario',
    ]);
  });

  it('las opciones salen del GET de cada informe', () => {
    const costo = configCosto('/r', 'p', true);
    expect(costo.campos.map((c) => c.clave)).toEqual(['fuente', 'iva', 'almacenes']);
    const datos = { opciones: [{ clave: 'pmp', etiqueta: 'Costo promedio (PMP)' }] };
    expect(costo.campos[0]!.opciones(datos)).toEqual([
      { valor: 'pmp', texto: 'Costo promedio (PMP)', descripcion: undefined },
    ]);
    expect(costo.campos[1]!.opciones({})[1]!.descripcion).toContain('IVA de la ficha');
    expect(configCosto('/r', 'p').campos[1]!.opciones({})[1]!.descripcion).toContain(
      'se vendió cada línea',
    );

    const margen = configMargen('/r', 'p');
    expect(
      margen.campos[1]!.opciones({ opcionesForma: [{ clave: 'valor', etiqueta: 'Pesos' }] }),
    ).toEqual([{ valor: 'valor', texto: 'Pesos', descripcion: undefined }]);

    const compras = configMargenCompras('/r', 'p');
    expect(
      compras.campos[0]!.opciones({
        opcionesPrecio: [{ clave: 'ficha', etiqueta: 'Ficha', descripcion: 'Precio de la ficha' }],
      }),
    ).toEqual([{ valor: 'ficha', texto: 'Ficha', descripcion: 'Precio de la ficha' }]);
    expect(compras.campos[0]!.opciones({})).toEqual([]);
  });

  it('Existencias elige varios productos (la API recibe la lista; vacía = todos)', () => {
    const d = INFORMES_INVENTARIO.find((x) => x.clave === 'inventario-existencias')!;
    const p = d.parametros.find((x) => x.clave === 'productos')!;
    expect(p).toMatchObject({ tipo: 'busqueda', varios: true });
  });
});
