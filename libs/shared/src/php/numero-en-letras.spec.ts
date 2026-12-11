import { phpNumeroEnLetras } from './numero-en-letras.js';

/**
 * Vectores de PHP real: ucfirst((new NumberFormatter('es', NumberFormatter::SPELLOUT))->format($v)),
 * sin el guion suave que ICU pone en «nove\u00ADcientos» delante de «mil».
 */
const VECTORES: Array<[string, string]> = [
  ['0', 'Cero'],
  ['1', 'Uno'],
  ['15', 'Quince'],
  ['16', 'Dieciséis'],
  ['21', 'Veintiuno'],
  ['22', 'Veintidós'],
  ['31', 'Treinta y uno'],
  ['41', 'Cuarenta y uno'],
  ['71', 'Setenta y uno'],
  ['81', 'Ochenta y uno'],
  ['91', 'Noventa y uno'],
  ['100', 'Cien'],
  ['101', 'Ciento uno'],
  ['121', 'Ciento veintiuno'],
  ['200', 'Doscientos'],
  ['345', 'Trescientos cuarenta y cinco'],
  ['500', 'Quinientos'],
  ['700', 'Setecientos'],
  ['701', 'Setecientos uno'],
  ['900', 'Novecientos'],
  ['909', 'Novecientos nueve'],
  ['999', 'Novecientos noventa y nueve'],
  ['1000', 'Mil'],
  ['1001', 'Mil uno'],
  ['1100', 'Mil cien'],
  ['1900', 'Mil novecientos'],
  ['21000', 'Veintiún mil'],
  ['31000', 'Treinta y un mil'],
  ['41000', 'Cuarenta y un mil'],
  ['100000', 'Cien mil'],
  ['101000', 'Ciento un mil'],
  ['121000', 'Ciento veintiún mil'],
  ['500000', 'Quinientos mil'],
  ['900000', 'Novecientos mil'],
  ['900900', 'Novecientos mil novecientos'],
  ['901000', 'Novecientos un mil'],
  ['999999', 'Novecientos noventa y nueve mil novecientos noventa y nueve'],
  ['1000000', 'Un millón'],
  ['1000001', 'Un millón uno'],
  ['1250000', 'Un millón doscientos cincuenta mil'],
  ['2000000', 'Dos millones'],
  ['2001000', 'Dos millones mil'],
  ['21000000', 'Veintiún millones'],
  ['31000000', 'Treinta y un millones'],
  ['101000000', 'Ciento un millones'],
  ['500000000', 'Quinientos millones'],
  ['1000000000', 'Mil millones'],
  ['3000000000', 'Tres mil millones'],
  ['21000000000', 'Veintiún mil millones'],
  ['1000000000000', 'Un billón'],
  ['2500000000000', 'Dos billones quinientos mil millones'],
  ['1250000.5', 'Un millón doscientos cincuenta mil coma cinco'],
  ['150000.00000000', 'Ciento cincuenta mil'],
  ['999999.99', 'Novecientos noventa y nueve mil novecientos noventa y nueve coma nueve nueve'],
  ['1.05', 'Uno coma cero cinco'],
  ['12.30', 'Doce coma tres'],
  ['0.5', 'Cero coma cinco'],
  ['-5', 'Menos cinco'],
  [
    '45678912.34',
    'Cuarenta y cinco millones seiscientos setenta y ocho mil novecientos doce coma tres cuatro',
  ],
  ['350000.00', 'Trescientos cincuenta mil'],
  ['1234567', 'Un millón doscientos treinta y cuatro mil quinientos sesenta y siete'],
];

describe('phpNumeroEnLetras (NumberFormatter SPELLOUT es)', () => {
  it.each(VECTORES)('%s', (valor, esperado) => {
    expect(phpNumeroEnLetras(valor)).toBe(esperado);
  });

  it('acepta número y texto no numérico', () => {
    expect(phpNumeroEnLetras(1250000)).toBe('Un millón doscientos cincuenta mil');
    expect(phpNumeroEnLetras('abc')).toBe('');
  });
});
