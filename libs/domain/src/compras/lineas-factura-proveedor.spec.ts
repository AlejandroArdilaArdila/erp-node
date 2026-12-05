import {
  errorIvaPlantilla,
  precioAjustadoATtcEntero,
  precioEditadoATtcEntero,
  price2numFloat,
} from './lineas-factura-proveedor.js';

describe('líneas de la factura de proveedor (ficha de integros)', () => {
  it('price2num de un float: hasta 10 decimales (vectores de php83)', () => {
    const vectores: Array<[number, string]> = [
      [10000 / 1.19, '8403.3613445378'],
      [5000 / 1.05, '4761.9047619048'],
      [12345.67, '12345.67'],
      [100, '100'],
      [0.1 + 0.2, '0.3'],
      [47600 / 0.9 / 1.19, '44444.4444444444'],
    ];
    for (const [x, php] of vectores) expect(price2numFloat(x)).toBe(php);
  });

  it('addline: el precio sin IVA sale del TTC entero cuando queda a menos de 0,006', () => {
    expect(precioAjustadoATtcEntero('8403.36', '19', '0', 0)).toBe('8403.3613445378');
    expect(precioAjustadoATtcEntero('5256', '19', '0', 0)).toBeNull();
    expect(precioAjustadoATtcEntero('100', '0', '0', 0)).toBeNull();
    // Con descuento: el TTC con descuento es el que se lleva al entero.
    expect(precioAjustadoATtcEntero('9337.07', '19', '10', 0)).toBe('9337.0681605976');
  });

  it('updateline: solo con margen configurado', () => {
    expect(precioEditadoATtcEntero('8403.36', '19', '0', 0)).toBe('8403.36');
    expect(precioEditadoATtcEntero('8403.36', '19', '0', 0.01)).toBe('8403.3613445378');
  });

  it('IVA contra la plantilla contable (validarIvaProductoPlantilla)', () => {
    const p = {
      ref: 'P1',
      ivaProducto: '19',
      ivaCuenta: '0.19',
      ivaGravada: '0.19',
      clasificacion: 'Gran contribuyente',
    };
    expect(errorIvaPlantilla(p, '19')).toBeNull();
    expect(errorIvaPlantilla(p, '5')).toBe(
      'El producto [P1] tiene un IVA (5%) que no coincide con el IVA de la cuenta contable de su plantilla para el tipo de contribuyente Gran contribuyente (19%). Corrija el IVA de la línea o la plantilla contable del producto antes de agregarlo.',
    );
    // Sin cuenta de IVA para el contribuyente: al 0 % pasa si la ficha tiene la tarifa de la plantilla.
    expect(errorIvaPlantilla({ ...p, ivaCuenta: null }, '0')).toBeNull();
    expect(errorIvaPlantilla({ ...p, ivaCuenta: null, ivaProducto: '0' }, '0')).toMatch(
      /tiene IVA 0% pero su plantilla contable es de 19%/,
    );
    expect(errorIvaPlantilla({ ...p, ivaCuenta: null }, '19')).toMatch(/no tiene una plantilla/);
  });
});
