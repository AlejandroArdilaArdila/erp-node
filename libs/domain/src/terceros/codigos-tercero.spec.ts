import {
  digitoVerificacion,
  normalizarDocumento,
  siguienteCodigoTercero,
} from './codigos-tercero.js';

describe('digitoVerificacion', () => {
  // Vectores generados con getDV() de integros (lib/dian_invoice.lib.php) en PHP 8.3.
  it.each([
    ['900123456', 8],
    ['860002538', 1],
    ['1015400000', 2],
    ['800197268', 4],
    ['12345', 8],
    ['8', 9],
    ['890903938', 8],
  ])('%s → %i (igual que getDV)', (nit, dv) => {
    expect(digitoVerificacion(nit)).toBe(dv);
  });

  it('corrige getDV: ignora puntos, guiones y espacios', () => {
    expect(digitoVerificacion('900.123.456')).toBe(8);
    expect(digitoVerificacion(' 860-002-538 ')).toBe(1);
  });

  it('sin DV para documentos con letras, vacíos o de más de 15 dígitos', () => {
    expect(digitoVerificacion('AB123')).toBeNull();
    expect(digitoVerificacion('')).toBeNull();
    expect(digitoVerificacion(null)).toBeNull();
    expect(digitoVerificacion('1234567890123456')).toBeNull();
  });
});

describe('normalizarDocumento', () => {
  it('quita espacios y puntos y pasa a mayúsculas', () => {
    expect(normalizarDocumento(' 900.123.456 ')).toBe('900123456');
    expect(normalizarDocumento('ab 123')).toBe('AB123');
    expect(normalizarDocumento('  ')).toBeNull();
    expect(normalizarDocumento(null)).toBeNull();
  });
});

describe('siguienteCodigoTercero (mod_codeclient_monkey)', () => {
  const dic2026 = new Date(2026, 11, 1, 10, 0, 0);
  it('prefijo + yymm local + consecutivo global de 5 dígitos', () => {
    expect(siguienteCodigoTercero('CU', 0, dic2026)).toBe('CU2612-00001');
    expect(siguienteCodigoTercero('SU', 41, dic2026)).toBe('SU2612-00042');
    expect(siguienteCodigoTercero('CU', 7, new Date(2027, 0, 1))).toBe('CU2701-00008');
  });
  it('desde 99999 no rellena', () => {
    expect(siguienteCodigoTercero('CU', 99_999, dic2026)).toBe('CU2612-100000');
  });
});
