import {
  columnasExtra,
  constantesUsadas,
  type DefinicionExtrafield,
  evaluarCondicion,
} from './campos-extra.js';

const ctx = (c: Record<string, string> = {}, permisos: string[] = [], admin = false) => ({
  constante: (k: string) => c[k],
  tienePermiso: (p: string) => permisos.includes(p),
  admin,
});

describe('evaluarCondicion (dol_eval de enabled / list / perms)', () => {
  it('números, comparaciones y lógica', () => {
    expect(evaluarCondicion('1', ctx())).toBe(1);
    expect(evaluarCondicion('-1', ctx())).toBe(-1);
    expect(evaluarCondicion('getDolGlobalInt("FLETES") == 1', ctx({ FLETES: '1' }))).toBe(true);
    expect(evaluarCondicion('getDolGlobalInt("FLETES") == 1', ctx())).toBe(false);
    expect(evaluarCondicion("getDolGlobalString('X', 'a') != 'a'", ctx())).toBe(false);
    expect(evaluarCondicion('!empty_no_soportado()', ctx())).toBeUndefined();
  });

  it('isModEnabled, hasRight y && como en fk_almacen_venta', () => {
    const e =
      'isModEnabled("precios") && getDolGlobalInt("PRECIOS_VENTA_POR_ALMACEN") && $user->hasRight("integros", "almacenes", "cualquiera")';
    expect(evaluarCondicion(e, ctx({ MAIN_MODULE_PRECIOS: '1' }))).toBe(false);
    expect(
      evaluarCondicion(
        e,
        ctx({ MAIN_MODULE_PRECIOS: '1', PRECIOS_VENTA_POR_ALMACEN: '1' }, [
          'integros.almacenes.cualquiera',
        ]),
      ),
    ).toBe(true);
    expect(constantesUsadas([e])).toEqual(['PRECIOS_VENTA_POR_ALMACEN', 'MAIN_MODULE_PRECIOS']);
  });
});

const def = (d: Partial<DefinicionExtrafield>): DefinicionExtrafield => ({
  name: 'x',
  label: 'X',
  type: 'varchar',
  param: null,
  list: '1',
  enabled: '1',
  perms: null,
  pos: 1,
  ...d,
});

describe('columnasExtra', () => {
  it('como Dolibarr: list 0 y ±3 no salen; negativo = oculta por defecto; enabled se cumple', () => {
    const r = columnasExtra(
      [
        def({ name: 'a', list: '0' }),
        def({ name: 'b', list: '3' }),
        def({ name: 'c', list: '-1', type: 'double', pos: 2 }),
        def({ name: 'd', list: '1', enabled: 'getDolGlobalInt("FLETES") == 1' }),
        def({ name: 'e', list: '5', type: 'datetime', pos: 3 }),
        def({ name: 'mal-nombre', list: '1' }),
      ],
      ctx(),
      'llx_',
    );
    expect(r.map((x) => [x.columna.campo, x.columna.tipo, x.columna.visible])).toEqual([
      ['ex_c', 'numero', false],
      ['ex_e', 'fecha', true],
    ]);
  });

  it('select con sus opciones y sellist con la etiqueta del registro', () => {
    const r = columnasExtra(
      [
        def({
          name: 'tipo_fac',
          type: 'select',
          param: 'a:1:{s:7:"options";a:2:{i:1;s:11:"Electronica";i:2;s:3:"POS";}}',
        }),
        def({
          name: 'fk_centro',
          type: 'sellist',
          pos: 2,
          param: 'a:1:{s:7:"options";a:1:{s:36:"integros_centros_costos:titulo:rowid";N;}}',
        }),
        def({
          name: 'inyeccion',
          type: 'sellist',
          pos: 3,
          param: 'a:1:{s:7:"options";a:1:{s:20:"user;drop:login:rowid";N;}}',
        }),
      ],
      ctx(),
      'llx_',
    );
    expect(r[0].columna.opciones).toEqual([
      { valor: '1', texto: 'Electronica' },
      { valor: '2', texto: 'POS' },
    ]);
    expect(r[0].campo).toMatchObject({ tipo: 'lista', valores: ['1', '2', ''] });
    expect(r[1].campo.sql).toBe(
      '(SELECT x.titulo FROM llx_integros_centros_costos x WHERE x.rowid = ef.fk_centro LIMIT 1)',
    );
    // Un param con algo que no es un identificador no arma SQL: se muestra el valor guardado.
    expect(r[2].campo.sql).toBe('ef.inyeccion');
  });
});
