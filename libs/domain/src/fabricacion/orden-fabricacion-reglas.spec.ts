import {
  cambiosOrden,
  type DatosFotoOrden,
  ErrorGenerarLineas,
  escalarCantidades,
  estadoAlReabrir,
  esRefProvisional,
  eventoModificacionOrden,
  fechaFoto,
  generarLineasOrden,
  type LineaListaParaOrden,
  type ListaParaOrden,
  siguienteRefOrden,
  TRANSICIONES,
} from './orden-fabricacion-reglas.js';

/** Línea de lista con los valores por defecto de la base. */
const l = (
  id: number,
  idProducto: number,
  cantidad: string,
  x: Partial<LineaListaParaOrden> = {},
): LineaListaParaOrden => ({
  id,
  posicion: id,
  idProducto,
  idSublista: null,
  cantidad,
  eficiencia: '1',
  congelada: false,
  sinStock: false,
  idUnidad: null,
  idPuesto: null,
  ...x,
});
const lista = (
  id: number,
  cantidad: string | null,
  lineas: LineaListaParaOrden[],
  tipo = 0,
): ListaParaOrden => ({ id, ref: `BOM-${id}`, cantidad, tipo, lineas });

/**
 * Listas de sql/diagnostico/generar-vectores-orden-fabricacion.php (las 3, 4 y 6 son las de
 * mercavil031126). Resultados de ese script (processBOM con el price2num real del ERP clásico).
 */
const LISTAS: Record<number, ListaParaOrden> = {
  3: lista(3, '1', [
    l(7, 6834, '1'),
    l(8, 6831, '1'),
    l(9, 6832, '2'),
    l(13, 6856, '0.25', { idUnidad: 32, idPuesto: 2 }),
  ]),
  4: lista(4, '50', [l(14, 6837, '50'), l(16, 6857, '0.5')]),
  6: lista(6, '100', [l(22, 6848, '6'), l(23, 6849, '18')], 1),
  20: lista(20, '1', [
    l(201, 1, '3', { eficiencia: '0.8' }),
    l(202, 2, '1', { eficiencia: '0.3' }),
    l(203, 3, '2', { congelada: true }),
    l(204, 4, '1.5', { eficiencia: '0' }),
  ]),
  21: lista(21, '3', [
    l(211, 1, '1'),
    l(212, 2, '1', { eficiencia: '0.7' }),
    l(213, 3, '0.000015'),
  ]),
  30: lista(30, '1.5', [l(301, 1, '2', { idSublista: 31 }), l(302, 2, '0.75')]),
  31: lista(31, '4', [
    l(311, 5, '1'),
    l(312, 6, '0.5', { eficiencia: '0.9' }),
    l(313, 7, '3', { congelada: true, idSublista: 32 }),
  ]),
  32: lista(32, '2', [l(321, 8, '1')]),
  40: lista(40, '1', [l(401, 1, '0.000001')]),
};
const SUBLISTAS = new Map([31, 32].map((i) => [i, LISTAS[i]]));

const generar = (idLista: number | null, cantidad: string, x: { tipo?: number } = {}) =>
  generarLineasOrden({
    cantidad,
    idProducto: 9999,
    idUnidadProducto: 28,
    idBodega: 6,
    tipo: x.tipo ?? 0,
    lista: idLista === null ? null : LISTAS[idLista],
    sublistas: SUBLISTAS,
    decimalesStock: 5,
  });
/** [id de la línea de la lista, cantidad] de las líneas que salen de la lista. */
const desdeLista = (lineas: ReturnType<typeof generar>) =>
  lineas.slice(1).map((x) => [x.idLineaLista, x.cantidad]);

describe('generarLineasOrden (Mo::createProduction / processBOM, vectores del PHP)', () => {
  it.each([
    [
      3,
      '12',
      [
        [7, '12'],
        [8, '12'],
        [9, '24'],
        [13, '3'],
      ],
    ],
    [
      4,
      '200',
      [
        [14, '200'],
        [16, '2'],
      ],
    ],
    [
      6,
      '300',
      [
        [22, '18'],
        [23, '54'],
      ],
    ],
    [
      20,
      '10',
      [
        [201, '37.5'],
        [202, '33.33333'],
        [203, '2'],
        [204, '15'],
      ],
    ],
    [
      20,
      '1',
      [
        [201, '3.75'],
        [202, '3.33333'],
        [203, '2'],
        [204, '1.5'],
      ],
    ],
    [
      21,
      '7',
      [
        [211, '2.33333'],
        [212, '3.33333'],
        [213, '0.00004'],
      ],
    ],
    [
      21,
      '1',
      [
        [211, '0.33333'],
        [212, '0.47619'],
        [213, '0.00001'],
      ],
    ],
    [
      30,
      '3',
      [
        [311, '1'],
        [312, '0.55556'],
        [321, '1.5'],
        [302, '1.5'],
      ],
    ],
  ])('lista %i, cantidad %s', (idLista, cantidad, esperadas) => {
    expect(desdeLista(generar(idLista, cantidad))).toEqual(esperadas);
  });

  it('cantidad que redondea a 0: no se crea (BadValueForquantityToConsume)', () => {
    expect(() => generar(40, '1')).toThrow(ErrorGenerarLineas);
  });

  it('fabricación: principal a producir con la bodega; componentes a consumir sin bodega', () => {
    const [p, ...resto] = generar(3, '12');
    expect(p).toEqual({
      rol: 'toproduce',
      idProducto: 9999,
      cantidad: '12',
      idBodega: 6,
      posicion: 1,
      congelada: 0,
      sinStock: 0,
      idPuesto: null,
      idUnidad: 28,
      idLineaLista: null,
    });
    expect(resto.every((x) => x.rol === 'toconsume' && x.idBodega === null)).toBe(true);
    // El servicio copia puesto, unidad y posición de la línea de la lista.
    expect(resto[3]).toMatchObject({ idProducto: 6856, idPuesto: 2, idUnidad: 32, posicion: 13 });
  });

  it('desmontaje: principal a consumir; lo obtenido a producir con la bodega de la orden', () => {
    const [p, ...resto] = generar(6, '300');
    expect(p).toMatchObject({ rol: 'toconsume', idBodega: 6, cantidad: '300' });
    expect(resto.every((x) => x.rol === 'toproduce' && x.idBodega === 6)).toBe(true);
  });

  it('sin lista: solo la línea principal (el tipo de la orden decide su rol)', () => {
    expect(generar(null, '2.5')).toHaveLength(1);
    expect(generar(null, '2', { tipo: 1 })[0]).toMatchObject({ rol: 'toconsume' });
  });

  it('copia cantidad fija y sin movimiento de stock', () => {
    LISTAS[50] = lista(50, '1', [l(501, 1, '4', { congelada: true, sinStock: true })]);
    expect(generar(50, '9')[1]).toMatchObject({ cantidad: '4', congelada: 1, sinStock: 1 });
  });

  it('Corrige Dolibarr: lista sin cantidad, sublista inexistente o en ciclo → error claro', () => {
    LISTAS[60] = lista(60, '0', [l(601, 1, '1')]);
    expect(() => generar(60, '1')).toThrow(/no tiene cantidad/);
    LISTAS[61] = lista(61, '1', [l(611, 1, '1', { idSublista: 999 })]);
    expect(() => generar(61, '1')).toThrow(/no existe/);
    LISTAS[62] = lista(62, '1', [l(621, 1, '1', { idSublista: 62 })]);
    SUBLISTAS.set(62, LISTAS[62]);
    expect(() => generar(62, '1')).toThrow(/ciclo/);
    SUBLISTAS.delete(62);
  });
});

describe('escalarCantidades (Mo::updateProduction, vectores del PHP)', () => {
  it.each([
    ['12', '5', '1', '0.41667'],
    ['12', '5', '2', '0.83333'],
    ['200', '7', '0.5', '0.0175'],
    ['3', '10', '0.33333', '1.1111'],
    ['7', '3', '1.2', '0.51429'],
  ])('de %s a %s, línea %s → %s', (vieja, nueva, linea, esperada) => {
    expect(
      escalarCantidades(
        [{ id: 1, rol: 'toconsume', idProducto: 5, cantidad: linea, congelada: false }],
        vieja,
        nueva,
        9999,
        5,
      ),
    ).toEqual([{ id: 1, cantidad: esperada }]);
  });

  it('no toca fijas ni consumidas; la línea principal queda igual a la cantidad', () => {
    const lineas = [
      { id: 1, rol: 'toproduce', idProducto: 9999, cantidad: '12', congelada: false },
      { id: 2, rol: 'toconsume', idProducto: 5, cantidad: '3', congelada: true },
      { id: 3, rol: 'consumed', idProducto: 5, cantidad: '3', congelada: false },
      { id: 4, rol: 'toconsume', idProducto: 6, cantidad: '24', congelada: false },
    ];
    expect(escalarCantidades(lineas, '12', '6', 9999, 5)).toEqual([
      { id: 1, cantidad: '6' },
      { id: 4, cantidad: '12' },
    ]);
    // Misma cantidad: solo realinea la principal si estaba descuadrada (setqty).
    lineas[0].cantidad = '11';
    expect(escalarCantidades(lineas, '12', '12', 9999, 5)).toEqual([{ id: 1, cantidad: '12' }]);
  });
});

describe('estados y numeración', () => {
  it('transiciones como los botones de mo_card.php', () => {
    expect(TRANSICIONES.validar.desde).toEqual([0]);
    expect(TRANSICIONES.borrador.desde).toEqual([1]);
    expect(TRANSICIONES.cancelar.desde).toEqual([1, 2]);
    expect(TRANSICIONES.reabrir.desde).toEqual([3, 9]);
    expect(estadoAlReabrir(0)).toBe(1);
    expect(estadoAlReabrir(3)).toBe(2);
  });

  it('mod_mo_standard: MO + aamm de la creación + consecutivo a 4 dígitos', () => {
    expect(siguienteRefOrden(7, '2026-12-10 14:04:51')).toBe('MO2612-0008');
    expect(siguienteRefOrden(0, '2027-01-02 00:00:00')).toBe('MO2701-0001');
    expect(siguienteRefOrden(9999, '2026-12-10 14:04:51')).toBe('MO2612-10000');
    expect(esRefProvisional('(PROV5)')).toBe(true);
    expect(esRefProvisional('MO2612-0001')).toBe(false);
  });
});

describe('auditoría (coreDocsFotoMo)', () => {
  const foto = (x: Partial<DatosFotoOrden> = {}): DatosFotoOrden => ({
    ref: '(PROV5)',
    etiqueta: 'Combos',
    tipo: 0,
    producto: 'FAB-COMBO - Combo desayuno',
    cantidad: '10',
    lista: 'BOM2612-0003',
    bodega: 'SEDE1',
    tercero: '',
    proyecto: '',
    inicioPrevisto: '2026-12-13 14:04:51',
    finPrevisto: '2026-12-13 00:00:00',
    estado: 0,
    notaPublica: null,
    notaPrivada: null,
    lineas: [
      {
        id: 41,
        rol: 'toproduce',
        producto: 'FAB-COMBO - Combo desayuno',
        cantidad: '10',
        bodega: 'SEDE1',
        idBodega: 6,
        lote: null,
        congelada: 0,
        sinStock: 0,
      },
    ],
    ...x,
  });

  it('fechas como coreDocsFecha y una entrada por línea', () => {
    expect(fechaFoto('2026-12-13 14:04:51')).toBe('2026-12-13 14:04');
    expect(fechaFoto('2026-12-13 00:00:00')).toBe('2026-12-13');
    expect(fechaFoto(null)).toBe('');
    const c = cambiosOrden(null, foto());
    expect(c.find((x) => x.campo === 'linea_41')).toEqual({
      campo: 'linea_41',
      etiqueta: 'A producir: FAB-COMBO - Combo desayuno',
      antes: '',
      despues: 'Cantidad: 10; Almacén: SEDE1',
    });
  });

  it('validar cambia ref y estado', () => {
    expect(
      cambiosOrden(foto(), foto({ ref: 'MO2612-0008', estado: 1 })).map((c) => [
        c.etiqueta,
        c.antes,
        c.despues,
      ]),
    ).toEqual([
      ['Referencia', '(PROV5)', 'MO2612-0008'],
      ['Estado', 'Borrador', 'Validada'],
    ]);
  });

  it('evento de modificación (integrosAuditoriaTabsEvento)', () => {
    const e = eventoModificacionOrden(
      { ref: 'MO2612-0008', etiqueta: 'Combos' },
      false,
      'produccion',
      [{ campo: 'qty', etiqueta: 'Cantidad', antes: '10', despues: '' }],
    );
    expect(e.titulo).toBe('Orden de fabricación MO2612-0008 modificada (Producción)');
    expect(e.nota).toBe(
      'Orden de fabricación MO2612-0008 - Combos\nPestaña: Producción\nCantidad: 10 -> (vacío)',
    );
  });
});
