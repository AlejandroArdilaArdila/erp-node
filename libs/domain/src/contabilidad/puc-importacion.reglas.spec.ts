import { describe, expect, it } from 'vitest';
import {
  ancestros,
  type CuentaBasePuc,
  errorPadresCrear,
  filasAuxiliares,
  filasCompletas,
  fraccionTarifa,
  revisarAuxiliares,
  revisarCompleto,
  textoCelda,
} from './puc-importacion.reglas.js';

const cuenta = (codigo: string, extra: Partial<CuentaBasePuc> = {}): CuentaBasePuc => ({
  id: Number(codigo),
  codigo,
  nombre: `CUENTA ${codigo}`,
  idTipo: 1,
  idGrupo: 5,
  idClasificacion: 2,
  tipo: 'Detalle',
  grupo: 'Normal',
  manejaTercero: 1,
  inflacion: 0,
  monedaExtranjera: 0,
  impuesto: null,
  idTercero: null,
  base: 27,
  porcentaje: 0.025,
  oculto: 0,
  estado: 1,
  conceptoAutorretencion: null,
  ...extra,
});
const mapa = (...c: CuentaBasePuc[]) => new Map(c.map((x) => [x.codigo, x]));

describe('celdas y niveles', () => {
  it('trim de PHP: conserva el espacio duro', () => {
    expect(textoCelda('  CAJA  ')).toBe('CAJA ');
    expect(textoCelda(11050501)).toBe('11050501');
    expect(textoCelda(null)).toBe('');
  });
  it('ancestros del más cercano al más lejano', () => {
    expect(ancestros('1105050101')).toEqual(['11050501', '110505', '1105', '11', '1']);
    expect(ancestros('1')).toEqual([]);
  });
  it('tarifa en porcentaje a fracción', () => {
    expect(fraccionTarifa(2.5)).toBe(0.025);
    expect(fraccionTarifa(11)).toBe(0.11);
  });
  it('filas de auxiliares: desde la 2, salta las vacías', () => {
    expect(
      filasAuxiliares([
        ['Código', 'Nombre'],
        ['11050501', 'CAJA'],
        [null, null],
        [11050502, ' OTRA '],
      ]),
    ).toEqual([
      { fila: 2, codigo: '11050501', nombre: 'CAJA' },
      { fila: 4, codigo: '11050502', nombre: 'OTRA' },
    ]);
  });
  it('plantilla completa: sin las 15 columnas no corresponde', () => {
    expect(filasCompletas([['a', 'b']])).toBeNull();
  });
});

describe('revisarAuxiliares (vista previa de puc_conf.php)', () => {
  const base = mapa(
    cuenta('1'),
    cuenta('11'),
    cuenta('1105'),
    cuenta('110505'),
    cuenta('11050501'),
  );

  it('nueva: hereda de su padre; existente: trae lo del sistema', () => {
    const [nueva, existe] = revisarAuxiliares(
      [
        { fila: 2, codigo: '11050502', nombre: 'NUEVA' },
        { fila: 3, codigo: '11050501', nombre: 'OTRO NOMBRE' },
      ],
      base,
      new Map(),
    );
    expect(nueva).toMatchObject({ estado: 'nueva', padre: '110505', base: 27, porcentaje: 2.5 });
    expect(existe).toMatchObject({
      estado: 'existe',
      nombreSistema: 'CUENTA 11050501',
      porcentajeSistema: 2.5,
    });
  });

  it('sin padre: la cadena que falta y el nombre sugerido del archivo', () => {
    const [r] = revisarAuxiliares(
      [
        { fila: 2, codigo: '11109901', nombre: 'HIJA' },
        { fila: 3, codigo: '111099', nombre: 'PADRE DEL ARCHIVO' },
      ],
      base,
      new Map(),
    );
    expect(r).toMatchObject({
      estado: 'sin_padre',
      padre: '111099',
      ancestro: '11',
      padresFaltantes: [
        { codigo: '1110', sugerido: 'HIJA' },
        { codigo: '111099', sugerido: 'PADRE DEL ARCHIVO' },
      ],
    });
  });

  it('con los padres a crear queda nueva', () => {
    const [r] = revisarAuxiliares(
      [{ fila: 2, codigo: '11109901', nombre: 'HIJA' }],
      base,
      new Map([
        ['1110', { codigo: '1110', nombre: 'A' }],
        ['111099', { codigo: '111099', nombre: 'B' }],
      ]),
    );
    expect(r).toMatchObject({
      estado: 'nueva',
      padreNuevo: true,
      padre: '111099',
      nombrePadre: 'B',
    });
  });

  it('Corrige integros: repetida en el archivo, nivel inválido y nombre largo', () => {
    const r = revisarAuxiliares(
      [
        { fila: 2, codigo: '11050502', nombre: 'UNA' },
        { fila: 3, codigo: '11050502', nombre: 'DOS' },
        { fila: 4, codigo: '123', nombre: 'TRES' },
        { fila: 5, codigo: '11050503', nombre: 'X'.repeat(101) },
      ],
      base,
      new Map(),
    );
    expect(r.map((x) => x.estado)).toEqual(['nueva', 'invalida', 'invalida', 'invalida']);
  });

  it('Corrige integros: una de 2 dígitos cuelga de su clase', () => {
    const [r] = revisarAuxiliares(
      [{ fila: 2, codigo: '12', nombre: 'INVERSIONES' }],
      base,
      new Map(),
    );
    expect(r).toMatchObject({ estado: 'nueva', padre: '1' });
  });
});

describe('errorPadresCrear', () => {
  const base = mapa(cuenta('11'));
  it('acepta la cadena desde el ancestro existente', () => {
    expect(
      errorPadresCrear(
        [
          { codigo: '1110', nombre: 'A' },
          { codigo: '111099', nombre: 'B' },
        ],
        base,
      ),
    ).toBeNull();
  });
  it('Corrige integros: el padre tiene que ser el inmediato', () => {
    expect(errorPadresCrear([{ codigo: '111099', nombre: 'B' }], base)).toMatch(
      /no tiene de dónde/,
    );
    expect(errorPadresCrear([{ codigo: '1110', nombre: '' }], base)).toMatch(/nombre/);
  });
});

describe('revisarCompleto', () => {
  const fila = (codigo: string, extra: Record<string, string> = {}) => ({
    fila: 2,
    puc: 'Integros365',
    codigo,
    nombre: `C ${codigo}`,
    padre: '',
    grupo: '5',
    tipo: '1',
    clasificacion: '2',
    oculto: '0',
    manejaTercero: '1',
    inflacion: '-1',
    monedaExtranjera: '0',
    impuesto: '',
    tercero: '',
    base: '0',
    porcentaje: '0.11',
    ...extra,
  });
  const validos = {
    tipos: new Set([1]),
    grupos: new Set([5]),
    clasificaciones: new Set([2]),
    terceros: new Set<number>(),
  };

  it('deduce el padre y conserva estado y concepto de los códigos que siguen', () => {
    const [clase, grupo] = revisarCompleto(
      [fila('1'), fila('11')],
      validos,
      mapa(cuenta('11', { estado: 0, conceptoAutorretencion: 2 })),
    );
    expect(clase?.cuenta).toMatchObject({ fk_cuenta_padre: null, inflacion: -1, porcentaje: 0.11 });
    expect(grupo?.cuenta).toMatchObject({
      fk_cuenta_padre: '1',
      estado: 0,
      concepto_autorretencion: 2,
    });
  });

  it('errores detienen; el padre y los catálogos solo avisan', () => {
    const [a, b] = revisarCompleto(
      [fila('11', { padre: '9', grupo: '77' }), fila('11', { porcentaje: '11', oculto: 'x' })],
      validos,
      new Map(),
    );
    expect(a?.advertencias).toEqual([
      'La cuenta padre 9 no está en el archivo.',
      'El grupo de cuentas 77 no existe.',
    ]);
    expect(b?.errores).toEqual(
      expect.arrayContaining([
        'El código está repetido en el archivo.',
        'Es oculto va con 1 (sí) o 0 (no).',
        'El porcentaje va como fracción entre 0 y 1 (0,11 = 11 %).',
      ]),
    );
    expect(b?.cuenta).toBeNull();
  });
});
