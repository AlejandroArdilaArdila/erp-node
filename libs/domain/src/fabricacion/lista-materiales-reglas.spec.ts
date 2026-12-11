import {
  ancestros,
  cambiosLista,
  type DatosFotoLista,
  esRefProvisional,
  eventoModificacion,
  fotoListaMateriales,
  movimientosAlCambiarPosicion,
  movimientosAlEliminar,
  posicionAlAgregar,
  refProvisional,
  siguienteRefLista,
  TRANSICIONES,
} from './lista-materiales-reglas.js';

const LINEAS = [
  { id: 10, posicion: 1 },
  { id: 11, posicion: 2 },
  { id: 12, posicion: 3 },
  { id: 13, posicion: 4 },
];

/** Como la lista 3 de mercavil031126 (BOM2612-0001), con una línea de producto y una de servicio. */
const FOTO: DatosFotoLista = {
  ref: 'BOM2612-0001',
  etiqueta: 'Canasta de regalo navideña',
  tipo: 0,
  producto: 'FAB-CANASTA-REG - Canasta de regalo navideña',
  cantidad: '1.00000000',
  eficiencia: '1.00000000',
  duracion: '900.00000000',
  bodega: 'SEDE 1 - Almacén Principal',
  descripcion: null,
  estado: 1,
  notaPublica: null,
  notaPrivada: '<p>Revisar <b>precios</b></p>',
  lineas: [
    {
      id: 7,
      producto: 'FAB-MP-CANASTA - Canasta de mimbre mediana',
      cantidad: '1.00000000',
      congelada: 0,
      sinStock: 0,
      eficiencia: '1.00000000',
      unidad: 'Piece',
      sublista: '',
      idSublista: null,
      puesto: 'EST-ENSAMBLE',
      idPuesto: 2,
      idUnidad: 28,
      descripcion: null,
    },
    {
      id: 13,
      producto: 'FAB-SRV-ENSAMBLE - Mano de obra de ensamble (hora)',
      cantidad: '0.25000000',
      congelada: 1,
      sinStock: 1,
      eficiencia: '0.80000000',
      unidad: 'hour',
      sublista: 'BOM2612-0002',
      idSublista: 4,
      puesto: '',
      idPuesto: 0,
      idUnidad: 32,
      descripcion: 'Con <i>cinta</i>',
    },
  ],
};

describe('reglas de las listas de materiales', () => {
  it('transiciones de la ficha del clásico: estado de origen, destino y trigger', () => {
    expect(TRANSICIONES.validar).toMatchObject({ desde: 0, hasta: 1, codigo: 'BOM_VALIDATE' });
    expect(TRANSICIONES.borrador).toMatchObject({ desde: 1, hasta: 0, codigo: 'BOM_UNVALIDATE' });
    expect(TRANSICIONES.desactivar).toMatchObject({ desde: 1, hasta: 9, codigo: 'BOM_CLOSE' });
    expect(TRANSICIONES.reabrir).toMatchObject({ desde: 9, hasta: 1, codigo: 'BOM_REOPEN' });
  });

  it('ref provisional (PROV<id>) y cuándo Bom::validate numera', () => {
    expect(refProvisional(9)).toBe('(PROV9)');
    expect(esRefProvisional('(PROV9)')).toBe(true);
    expect(esRefProvisional('PROV12')).toBe(true);
    expect(esRefProvisional('(prov)')).toBe(true);
    expect(esRefProvisional('')).toBe(true);
    expect(esRefProvisional(null)).toBe(true);
    expect(esRefProvisional('BOM2612-0001')).toBe(false);
    expect(esRefProvisional('LISTA-PROV')).toBe(false);
  });

  it('mod_bom_standard: aamm de la fecha de creación, contador único a 4 dígitos', () => {
    expect(siguienteRefLista(6, '2026-12-10 14:04:50')).toBe('BOM2612-0007');
    // El contador no se reinicia por mes: el aamm sale de la creación, no del día de validar.
    expect(siguienteRefLista(6, '2027-01-02 08:00:00')).toBe('BOM2701-0007');
    expect(siguienteRefLista(0, '2026-12-10 00:00:00')).toBe('BOM2612-0001');
    expect(siguienteRefLista(9998, '2026-12-10 00:00:00')).toBe('BOM2612-9999');
    // Desde 9999 sin relleno: el número tal cual.
    expect(siguienteRefLista(9999, '2026-12-10 00:00:00')).toBe('BOM2612-10000');
    expect(() => siguienteRefLista(1, '')).toThrow();
  });

  it('agregar línea: al final si no se pide posición o se sale del rango; si no, corre las demás', () => {
    expect(posicionAlAgregar(LINEAS, null)).toEqual({ posicion: 5, movimientos: [] });
    expect(posicionAlAgregar(LINEAS, -1)).toEqual({ posicion: 5, movimientos: [] });
    expect(posicionAlAgregar(LINEAS, 9)).toEqual({ posicion: 5, movimientos: [] });
    expect(posicionAlAgregar([], null)).toEqual({ posicion: 1, movimientos: [] });
    expect(posicionAlAgregar(LINEAS, 3)).toEqual({
      posicion: 3,
      movimientos: [
        { id: 12, posicion: 4 },
        { id: 13, posicion: 5 },
      ],
    });
  });

  it('mover línea: sube (las de en medio bajan) o baja (las de en medio suben)', () => {
    expect(movimientosAlCambiarPosicion(LINEAS, 13, 2)).toEqual([
      { id: 11, posicion: 3 },
      { id: 12, posicion: 4 },
    ]);
    expect(movimientosAlCambiarPosicion(LINEAS, 10, 3)).toEqual([
      { id: 11, posicion: 1 },
      { id: 12, posicion: 2 },
    ]);
    expect(movimientosAlCambiarPosicion(LINEAS, 11, 2)).toEqual([]);
    expect(movimientosAlCambiarPosicion(LINEAS, 99, 1)).toEqual([]);
  });

  it('eliminar línea: las siguientes suben un puesto', () => {
    expect(movimientosAlEliminar(LINEAS, 11)).toEqual([
      { id: 12, posicion: 2 },
      { id: 13, posicion: 3 },
    ]);
    expect(movimientosAlEliminar(LINEAS, 13)).toEqual([]);
  });

  it('ancestros: listas que usan a otra como hija, a cualquier nivel y sin ciclos infinitos', async () => {
    // 5 usa a 4, 6 usa a 5, 4 usa a 6 (ciclo en los datos).
    const usos: Record<number, number[]> = { 4: [5], 5: [6], 6: [4] };
    const padres = (ids: number[]) => Promise.resolve(ids.flatMap((i) => usos[i] ?? []));
    expect([...(await ancestros(4, padres))].sort()).toEqual([5, 6]);
    expect([...(await ancestros(9, padres))]).toEqual([]);
  });

  it('foto de la auditoría como coreDocsFotoBom: números sin ceros, textos sin HTML, una entrada por línea', () => {
    const f = fotoListaMateriales(FOTO);
    expect(Object.fromEntries([...f].map(([k, v]) => [k, `${v.etiqueta}=${v.valor}`]))).toEqual({
      ref: 'Referencia=BOM2612-0001',
      label: 'Etiqueta=Canasta de regalo navideña',
      bomtype: 'Tipo=Fabricación',
      fk_product: 'Producto=FAB-CANASTA-REG - Canasta de regalo navideña',
      qty: 'Cantidad=1',
      efficiency: 'Eficiencia=1',
      duration: 'Duración estimada=900',
      fk_warehouse: 'Almacén=SEDE 1 - Almacén Principal',
      description: 'Descripción=',
      status: 'Estado=Validada',
      note_public: 'Nota pública=',
      note_private: 'Nota privada=Revisar precios',
      linea_7:
        'Línea: FAB-MP-CANASTA - Canasta de mimbre mediana=Cantidad: 1; Unidad: Piece; Estación: EST-ENSAMBLE',
      linea_13:
        'Línea: FAB-SRV-ENSAMBLE - Mano de obra de ensamble (hora)=Cantidad: 0.25; Cantidad fija; Sin movimiento de stock; Eficiencia: 0.8; Unidad: hour; BOM hija: BOM2612-0002; Con cinta',
    });
    expect(fotoListaMateriales(null).size).toBe(0);
    expect(fotoListaMateriales({ ...FOTO, tipo: 1, estado: 9 }).get('bomtype')?.valor).toBe(
      'Desmontaje',
    );
    expect(fotoListaMateriales({ ...FOTO, estado: 9 }).get('status')?.valor).toBe('Cerrada');
  });

  it('cambios: lo que cambió entre dos fotos; lista nueva y borrada con todo', () => {
    const despues: DatosFotoLista = {
      ...FOTO,
      ref: '(PROV3)',
      estado: 0,
      lineas: [FOTO.lineas[0]],
    };
    expect(cambiosLista(FOTO, despues)).toEqual([
      { campo: 'ref', etiqueta: 'Referencia', antes: 'BOM2612-0001', despues: '(PROV3)' },
      { campo: 'status', etiqueta: 'Estado', antes: 'Validada', despues: 'Borrador' },
      {
        campo: 'linea_13',
        etiqueta: 'Línea: FAB-SRV-ENSAMBLE - Mano de obra de ensamble (hora)',
        antes:
          'Cantidad: 0.25; Cantidad fija; Sin movimiento de stock; Eficiencia: 0.8; Unidad: hour; BOM hija: BOM2612-0002; Con cinta',
        despues: '',
      },
    ]);
    expect(cambiosLista(FOTO, FOTO)).toEqual([]);
    // Nueva: los vacíos no cuentan.
    const nueva = cambiosLista(null, FOTO).map((c) => c.campo);
    expect(nueva).toContain('ref');
    expect(nueva).not.toContain('description');
    expect(cambiosLista(FOTO, null).every((c) => c.despues === '')).toBe(true);
  });

  it('evento "modificada" de integros: título con la ref y detalle recortado', () => {
    const e = eventoModificacion({ ref: 'BOM2612-0001', etiqueta: 'Canasta' }, false, [
      { campo: 'qty', etiqueta: 'Cantidad', antes: '1', despues: '2' },
      { campo: 'description', etiqueta: 'Descripción', antes: '', despues: 'x'.repeat(90) },
    ]);
    expect(e.titulo).toBe('Lista de materiales BOM2612-0001 modificada (Lista de materiales)');
    expect(e.nota.split('\n')).toEqual([
      'Lista de materiales BOM2612-0001 - Canasta',
      'Pestaña: Lista de materiales',
      'Cantidad: 1 -> 2',
      `Descripción: (vacío) -> ${'x'.repeat(80)}…`,
    ]);
    expect(eventoModificacion({ ref: '(PROV9)', etiqueta: null }, true, []).titulo).toBe(
      'Lista de materiales (PROV9) creada (Lista de materiales)',
    );
  });
});
