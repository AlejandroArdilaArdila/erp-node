import {
  aliasUnico,
  calcularAnchos,
  completarConfigSql,
  completarJoins,
  configInicial,
  cumpleRegla,
  formatoNombrado,
  limpiarAlias,
  mover,
  nuevoPayload,
  quitarTabla,
  tablasConectadas,
  tipoColumna,
  tipoDe,
  titulosDesdeNombre,
} from './generador-modelo';

describe('modelo del Generador de informes', () => {
  it('alias sin caracteres que el servidor rechaza y sin repetir', () => {
    expect(limpiarAlias(" Total `ventas`; 'x'\n")).toBe('Total ventas x');
    const campos = [{ alias: 'Total' }, { alias: 'Total 2' }, { campo: 'ref' }];
    expect(aliasUnico(campos, 'Total')).toBe('Total 3');
    expect(aliasUnico(campos, 'REF')).toBe('REF 2');
    expect(aliasUnico(campos, 'Cliente')).toBe('Cliente');
    expect(aliasUnico(campos, 'Total', campos[0])).toBe('Total');
  });

  it('completa las relaciones de las tablas que no se unen', () => {
    const tablas = ['llx_facture', 'llx_facturedet', 'llx_societe'];
    const conocidas = [
      {
        tablaA: 'llx_facturedet',
        campoA: 'fk_facture',
        tablaB: 'llx_facture',
        campoB: 'rowid',
        origen: 'fk' as const,
      },
      {
        tablaA: 'llx_facture',
        campoA: 'fk_soc',
        tablaB: 'llx_societe',
        campoB: 'rowid',
        origen: 'fk' as const,
      },
      {
        tablaA: 'llx_product',
        campoA: 'rowid',
        tablaB: 'llx_facturedet',
        campoB: 'fk_product',
        origen: 'fk' as const,
      },
    ];
    const joins = completarJoins(tablas, [], conocidas);
    expect(joins).toEqual([
      {
        tabla_a: 'llx_facturedet',
        campo_a: 'fk_facture',
        tabla_b: 'llx_facture',
        campo_b: 'rowid',
      },
      { tabla_a: 'llx_facture', campo_a: 'fk_soc', tabla_b: 'llx_societe', campo_b: 'rowid' },
    ]);
    expect(tablasConectadas(tablas, joins).size).toBe(3);
    // Las que ya existen se conservan y no se duplican.
    expect(completarJoins(tablas, joins, conocidas)).toEqual(joins);
  });

  it('al quitar una tabla quita lo que la usa, no los campos manuales', () => {
    const p = {
      ...nuevoPayload(),
      tablasVisibles: ['llx_facture', 'llx_societe'],
      campos: [
        { tabla: 'llx_facture', campo: 'ref' },
        { tabla: 'llx_societe', campo: 'nom' },
        { manual: true, expresion: 'NOW()', alias: 'Hoy' },
      ],
      joins: [
        { tabla_a: 'llx_facture', campo_a: 'fk_soc', tabla_b: 'llx_societe', campo_b: 'rowid' },
      ],
      where: [{ tabla: 'llx_societe', campo: 'client', operador: '=' as const, valor: '1' }],
      graficas: [{ tipo: 'barras' }],
    };
    const q = quitarTabla(p, 'llx_societe');
    expect(q.tablasVisibles).toEqual(['llx_facture']);
    expect(q.campos).toEqual([
      { tabla: 'llx_facture', campo: 'ref' },
      { manual: true, expresion: 'NOW()', alias: 'Hoy' },
    ]);
    expect(q.joins).toEqual([]);
    expect(q.where).toEqual([]);
    // Lo que la pantalla no conoce se conserva.
    expect(q['graficas']).toEqual([{ tipo: 'barras' }]);
  });

  it('mueve elementos sin salirse de la lista', () => {
    expect(mover(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(mover(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });

  it('tipo de consulta y tipo de columna', () => {
    expect(tipoDe({ tipoConsulta: 'sql' })).toBe('sql');
    expect(tipoDe({ rawSql: 'SELECT 1' })).toBe('sql');
    expect(tipoDe({})).toBe('dinamica');
    expect(tipoColumna('moneda', [])).toBe('moneda');
    expect(tipoColumna('', [1, 2, null])).toBe('entero');
    expect(tipoColumna('', ['10.50', '3.00'])).toBe('numero');
    expect(tipoColumna('', ['2026-12-01'])).toBe('fecha');
    expect(tipoColumna('', ['FA-1', 3])).toBe('texto');
  });
});

describe('Columnas del resultado (modo SQL)', () => {
  it('completa las columnas nuevas según su tipo sin pisar lo elegido', () => {
    const cfg = completarConfigSql(
      { total: { ...configInicial(), alineacion: 'C', titulo: 'Total', ancho: 600 } },
      [
        { nombre: 'total', tipo: 'decimal' },
        { nombre: 'fecha', tipo: 'date' },
        { nombre: 'cliente_id', tipo: 'int' },
      ],
      (n) => (n === 'cliente_id' ? 'Cliente' : ''),
    );
    expect(cfg['total']).toMatchObject({
      alineacion: 'C',
      titulo: 'Total',
      ancho: 50,
      tipoFiltro: 'numero',
    });
    expect(cfg['fecha']).toMatchObject({ alineacion: 'I', tipoFiltro: 'fecha', titulo: '' });
    expect(cfg['cliente_id']).toMatchObject({ alineacion: 'D', titulo: 'Cliente' });
  });

  it('Título = nombre y Calcular anchos', () => {
    const cfg = titulosDesdeNombre({
      dias_mora: configInicial('int'),
      cliente: { ...configInicial('string'), titulo: 'Cliente final' },
    });
    expect(cfg['dias_mora']!.titulo).toBe('Dias mora');
    expect(cfg['cliente']!.titulo).toBe('Cliente final');
    const anchos = calcularAnchos(cfg, [
      { nombre: 'dias_mora', tipo: 'int' },
      { nombre: 'cliente', tipo: 'string' },
    ]);
    expect(anchos['dias_mora']!.ancho + anchos['cliente']!.ancho).toBe(100);
    expect(anchos['cliente']!.ancho).toBeGreaterThan(anchos['dias_mora']!.ancho);
  });

  it('reglas de color contra un valor fijo, otra columna y entre', () => {
    const base = { aplicaA: 'fondo', color: '#ef4444' } as const;
    expect(cumpleRegla({ ...base, operador: '>', compararCon: 'valor', valor: 30 }, '45', {})).toBe(
      true,
    );
    expect(cumpleRegla({ ...base, operador: '>', compararCon: 'valor', valor: 30 }, '', {})).toBe(
      false,
    );
    expect(
      cumpleRegla({ ...base, operador: '<', compararCon: 'campo', campoComparar: 'cupo' }, 5, {
        cupo: 10,
      }),
    ).toBe(true);
    expect(
      cumpleRegla(
        { ...base, operador: 'entre', compararCon: 'valor', valor: 10, valor2: 1 },
        7,
        {},
      ),
    ).toBe(true);
  });

  it('formatos con fecha/hora completa y moneda con centavos', () => {
    expect(formatoNombrado('2026-12-11 08:05:09', 'fecha_hora')).toBe('11/12/2026 08:05');
    expect(formatoNombrado('2026-12-11 08:05:09', 'fecha_hora_seg')).toBe('11/12/2026 08:05:09');
    expect(formatoNombrado('8:05', 'hora_seg')).toBe('08:05:00');
    expect(formatoNombrado('1234.5', 'moneda_2dec')).toMatch(/^\$ 1\.234,50$/);
    expect(formatoNombrado('x', 'moneda')).toBeNull();
  });
});
