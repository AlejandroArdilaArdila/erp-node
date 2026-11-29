import { validarCobroBold } from './bold.validacion.js';

// Vectores generados con el Validator de Laravel de apipos (locale en).
describe('validarCobroBold', () => {
  it.each([
    [
      {},
      {
        idSucursal: ['The id sucursal field is required.'],
        monto: ['The monto field is required.'],
      },
    ],
    [
      { idSucursal: 'a', monto: 0.5 },
      {
        idSucursal: ['The id sucursal field must be an integer.'],
        monto: ['The monto field must be at least 1.'],
      },
    ],
    [
      {
        idSucursal: 1.5,
        monto: '10',
        referencia: 5,
        idFactura: 'x',
        metodoPago: 'm'.repeat(31),
        metodosPago: 'a',
        formatoQr: 'png',
        cliente: 3,
        soloBreB: 'yes',
        refLocal: 'r'.repeat(61),
      },
      {
        idSucursal: ['The id sucursal field must be an integer.'],
        referencia: ['The referencia field must be a string.'],
        refLocal: ['The ref local field must not be greater than 60 characters.'],
        idFactura: ['The id factura field must be an integer.'],
        metodoPago: ['The metodo pago field must not be greater than 30 characters.'],
        metodosPago: ['The metodos pago field must be an array.'],
        formatoQr: ['The selected formato qr is invalid.'],
        cliente: ['The cliente field must be an array.'],
        soloBreB: ['The solo bre b field must be true or false.'],
      },
    ],
    [{ idSucursal: '2', monto: 'abc' }, { monto: ['The monto field must be a number.'] }],
  ])('%j', (datos, esperado) => {
    expect(validarCobroBold(datos)).toEqual(esperado);
  });

  it('datos válidos → null', () => {
    expect(
      validarCobroBold({ idSucursal: 0, monto: 25000, formatoQr: 'TEXT', soloBreB: true }),
    ).toBeNull();
  });
});
