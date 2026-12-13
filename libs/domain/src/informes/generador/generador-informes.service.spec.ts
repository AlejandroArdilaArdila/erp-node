import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DirectorioUsuariosService, UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { ConsultasDinamicasService } from '../consultas-dinamicas.service.js';
import type {
  ConsultaGuardada,
  GeneradorInformesRepositorio,
} from './generador-informes.repositorio.js';
import { formatoPorTipo, GeneradorInformesService } from './generador-informes.service.js';

const ADMIN: UsuarioAutenticado = {
  id: 1,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
};
const ANA: UsuarioAutenticado = { id: 5, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

const DINAMICA = {
  tablasVisibles: ['llx_facture'],
  campos: [
    { tabla: 'llx_facture', campo: 'ref', alias: 'Factura', formato: 'texto', activo: true },
  ],
  joins: [],
  where: [],
  groupBy: [],
  orderBy: [],
  limit: 100,
};
const SQL = { tipoConsulta: 'sql', sqlAvanzado: 'SELECT ref FROM llx_facture' };

function guardada(o: Partial<ConsultaGuardada> = {}): ConsultaGuardada {
  return {
    id: 7,
    nombre: 'Facturas',
    descripcion: null,
    payload: JSON.stringify(DINAMICA),
    menuNombre: null,
    idAutor: 5,
    fechaCreacion: '2026-12-01 10:00:00',
    tms: '2026-12-02 10:00:00',
    ...o,
  };
}

function crear({
  consulta = guardada(),
  filas = [{ Factura: 'FA2612-0001' }],
  columnas = ['Factura'],
  falla = null,
}: {
  consulta?: ConsultaGuardada | null;
  filas?: Array<Record<string, unknown>>;
  columnas?: string[];
  falla?: Error | null;
} = {}) {
  const ejecutadas: string[] = [];
  const repo = {
    tablas: vi.fn(async () => [
      { nombre: 'llx_facture', alias: 'Facturas', descripcion: null, filas: 10 },
      { nombre: 'llx_const', alias: null, descripcion: null, filas: 900 },
    ]),
    existeTabla: vi.fn(async () => true),
    columnas: vi.fn(async () => [
      {
        nombre: 'login',
        tipo: 'varchar(50)',
        tipoBase: 'varchar',
        pk: false,
        alias: null,
        descripcion: null,
        formato: null,
        ancho: null,
      },
      {
        nombre: 'pass_crypted',
        tipo: 'varchar(128)',
        tipoBase: 'varchar',
        pk: false,
        alias: null,
        descripcion: null,
        formato: null,
        ancho: null,
      },
    ]),
    relaciones: vi.fn(async () => []),
    relacionesDe: vi.fn(async () => [
      {
        tablaA: 'llx_facture',
        campoA: 'fk_soc',
        tablaB: 'llx_societe',
        campoB: 'rowid',
        origen: 'fk' as const,
      },
      {
        tablaA: 'llx_facture',
        campoA: 'fk_soc',
        tablaB: 'llx_societe',
        campoB: 'rowid',
        origen: 'diccionario' as const,
      },
      {
        tablaA: 'llx_const',
        campoA: 'fk_user',
        tablaB: 'llx_societe',
        campoB: 'rowid',
        origen: 'fk' as const,
      },
    ]),
    listarConsultas: vi.fn(async () => (consulta ? [consulta] : [])),
    consulta: vi.fn(async () => consulta),
    crearConsulta: vi.fn(async () => 99),
    actualizarConsulta: vi.fn(async () => undefined),
    eliminarConsulta: vi.fn(async () => undefined),
    soloLectura: vi.fn(async (trabajo: (c: unknown) => Promise<unknown>) =>
      trabajo({
        filasYColumnas: async (sql: string) => {
          ejecutadas.push(sql);
          if (falla) throw falla;
          return {
            filas: filas.map((f) => ({ ...f })),
            columnas,
            tipos: columnas.map((c) => (c === 'Total' ? 'decimal' : 'string')),
          };
        },
      }),
    ),
  };
  const dinamicas = {
    opcionesDeSql: vi.fn(async () => [{ valor: '5', etiqueta: 'Ana Pérez' }]),
    sqlSubconsulta: vi.fn((_p: unknown, sql: string, _e: unknown, padre: Record<string, string>) =>
      sql.includes('DELETE')
        ? { error: 'La subconsulta solo puede contener un SELECT' }
        : { sql: sql.replace('$_PADRE_ID', `'${padre.ID ?? ''}'`) },
    ),
    sqlDePayload: vi.fn(async (p: Record<string, unknown>) =>
      p.tipoConsulta === 'sql'
        ? { sql: String(p.sqlAvanzado) }
        : { sql: 'SELECT `llx_facture`.`ref` AS `Factura` FROM `llx_facture`' },
    ),
  };
  const usuarios = {
    nombresPorIds: vi.fn(
      async () => new Map([[5, { id: 5, login: 'ana', nombre: 'Ana', apellido: 'Pérez' }]]),
    ),
  };
  const servicio = new GeneradorInformesService(
    repo as unknown as GeneradorInformesRepositorio,
    dinamicas as unknown as ConsultasDinamicasService,
    usuarios as unknown as DirectorioUsuariosService,
    {
      valores: vi.fn(
        async () =>
          new Map([
            ['MAIN_INFO_SOCIETE_NOM', 'Mercaboy SAS'],
            ['MAIN_INFO_SOCIETE_ADDRESS', 'Calle 1\nLocal 2'],
            ['MAIN_INFO_SOCIETE_TOWN', 'Tunja'],
          ]),
      ),
    } as unknown as ConstantesService,
  );
  return { servicio, repo, dinamicas, ejecutadas };
}

async function rechazo(promesa: Promise<unknown>) {
  try {
    await promesa;
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException);
    const h = e as HttpException;
    return { status: h.getStatus(), cuerpo: h.getResponse() as { error: string } };
  }
  throw new Error('Se esperaba un error');
}

describe('GeneradorInformesService', () => {
  it('no lista tablas ni columnas protegidas', async () => {
    const { servicio } = crear();
    expect((await servicio.tablas()).map((t) => t.nombre)).toEqual(['llx_facture']);
    const { columnas } = await servicio.columnas('llx_user');
    expect(columnas.map((c) => c.nombre)).toEqual(['login']);
    expect(columnas[0]?.formato).toBe('texto');
    expect((await rechazo(servicio.columnas('llx_const'))).status).toBe(404);
    expect((await rechazo(servicio.columnas('x; DROP'))).status).toBe(404);
  });

  it('ejecuta la consulta de la pantalla con el límite pedido, sin pasar de 5000', async () => {
    const { servicio, ejecutadas } = crear();
    const r = await servicio.ejecutar(ANA, { payload: DINAMICA });
    expect(ejecutadas[0]).toBe(
      'SELECT * FROM (SELECT `llx_facture`.`ref` AS `Factura` FROM `llx_facture`\n) AS _generador LIMIT 101',
    );
    expect(r).toMatchObject({
      columnas: [{ nombre: 'Factura', formato: 'texto', ancho: 0 }],
      filas: [{ Factura: 'FA2612-0001' }],
      truncado: false,
      limite: 100,
    });
    await servicio.ejecutar(ANA, { payload: DINAMICA, limite: 999_999 });
    expect(ejecutadas[1]).toMatch(/LIMIT 5001$/);
  });

  it('SQL a mano: tipo de MySQL por columna y formato/ancho de «Columnas del resultado»', async () => {
    const { servicio } = crear({
      filas: [{ Factura: 'FA1', Total: '10.50' }],
      columnas: ['Factura', 'Total'],
    });
    const r = await servicio.ejecutar(ADMIN, {
      payload: {
        ...SQL,
        sqlColumnas: { Total: { titulo: 'Valor', formato: 'moneda', ancho: 30 } },
      },
    });
    expect(r.columnas).toEqual([
      { nombre: 'Factura', formato: '', ancho: 0, tipo: 'string' },
      { nombre: 'Total', formato: 'moneda', ancho: 30, tipo: 'decimal' },
    ]);
  });

  it('opciones de una lista de Entrada: manuales, por SQL y sin datos protegidos', async () => {
    const { servicio } = crear();
    const where = [
      { esEntrada: true, entradaOpciones: { tipo: 'manual', manual: [{ valor: '1' }] } },
      {
        esEntrada: true,
        entradaOpciones: { tipo: 'consulta', consulta: 'SELECT rowid, lastname FROM llx_user' },
      },
      {
        esEntrada: true,
        entradaOpciones: { tipo: 'consulta', consulta: 'SELECT pass_crypted, login FROM llx_user' },
      },
    ];
    const payload = { ...SQL, where };
    expect(await servicio.opcionesEntrada(ADMIN, { payload, indice: 0 })).toEqual([
      { valor: '1', etiqueta: '1' },
    ]);
    expect(await servicio.opcionesEntrada(ADMIN, { payload, indice: 1 })).toEqual([
      { valor: '5', etiqueta: 'Ana Pérez' },
    ]);
    await expect(servicio.opcionesEntrada(ADMIN, { payload, indice: 2 })).rejects.toThrow();
    await expect(servicio.opcionesEntrada(ANA, { payload, indice: 1 })).rejects.toThrow();
  });

  it('subconsulta: nivel anidado, solo la guardada para quien no es administrador', async () => {
    const payload = {
      ...SQL,
      subconsulta: {
        columnas: ['ID'],
        sql: 'SELECT 1 FROM llx_facture WHERE fk_soc = $_PADRE_ID',
        subconsulta: {
          columnas: ['ref'],
          sql: 'SELECT 2 FROM llx_facturedet WHERE x = $_PADRE_ID',
        },
      },
    };
    const { servicio, ejecutadas } = crear({
      consulta: guardada({ payload: JSON.stringify(payload) }),
    });
    const r = await servicio.subconsulta(ADMIN, { payload, nivel: 1, padre: { ID: '7' } });
    expect(r.limite).toBe(2000);
    expect(ejecutadas.at(-1)).toContain("SELECT 2 FROM llx_facturedet WHERE x = '7'");
    expect((await rechazo(servicio.subconsulta(ANA, { payload, padre: { ID: '7' } }))).status).toBe(
      403,
    );
    await servicio.subconsulta(ANA, {
      id: 3,
      payload: { ...payload, subconsulta: { sql: 'SELECT pass FROM llx_user' } },
      padre: { ID: '8' },
    });
    expect(ejecutadas.at(-1)).toContain("fk_soc = '8'");
    expect((await rechazo(servicio.subconsulta(ADMIN, { payload: SQL, padre: {} }))).status).toBe(
      400,
    );
  });

  it('SQL con referencias tabla.columna de la subconsulta: columna oculta __cdp_', async () => {
    const { inyectarReferencias } = await import('./generador-informes.service.js');
    expect(
      inyectarReferencias('SELECT DISTINCT s.nom FROM llx_societe s', ['s.rowid', 'nom']),
    ).toBe('SELECT DISTINCT s.rowid AS `__cdp_s_rowid`, s.nom FROM llx_societe s');
    expect(inyectarReferencias('WITH x AS (SELECT 1) SELECT 1', ['s.rowid'])).toBe(
      'WITH x AS (SELECT 1) SELECT 1',
    );
    const { servicio } = crear({
      filas: [{ nom: 'A', __cdp_s_rowid: 4 }],
      columnas: ['nom', '__cdp_s_rowid'],
    });
    const r = await servicio.ejecutar(ADMIN, {
      payload: {
        tipoConsulta: 'sql',
        sqlAvanzado: 'SELECT s.nom FROM llx_societe s',
        subconsulta: { columnas: ['s.rowid'], sql: 'SELECT 1' },
      },
    });
    expect(r.sql).toContain('s.rowid AS `__cdp_s_rowid`');
    expect(r.columnas.map((c) => c.nombre)).toEqual(['nom']);
    expect(r.filas[0]).toEqual({ nom: 'A', __cdp_s_rowid: 4 });
  });

  it('datos de la empresa para el encabezado del informe', async () => {
    const { servicio } = crear();
    expect(await servicio.empresa()).toEqual({
      nombre: 'Mercaboy SAS',
      nit: '',
      direccion: 'Calle 1, Local 2',
      ciudad: 'Tunja',
      telefono: '',
      correo: '',
    });
  });

  it('marca truncado cuando hay más filas que el límite', async () => {
    const { servicio } = crear({ filas: [{ Factura: 'A' }, { Factura: 'B' }, { Factura: 'C' }] });
    const r = await servicio.ejecutar(ADMIN, { payload: { ...DINAMICA, limit: 2 } });
    expect(r.filas).toHaveLength(2);
    expect(r.truncado).toBe(true);
  });

  it('solo un administrador ejecuta SQL escrito a mano sin guardar', async () => {
    const { servicio } = crear();
    expect((await rechazo(servicio.ejecutar(ANA, { payload: SQL }))).status).toBe(403);
    await expect(servicio.ejecutar(ADMIN, { payload: SQL })).resolves.toBeDefined();
  });

  it('un usuario sin permiso de SQL ejecuta lo guardado, no lo que mande', async () => {
    const { servicio, ejecutadas } = crear({
      consulta: guardada({ payload: JSON.stringify(SQL) }),
    });
    await servicio.ejecutar(ANA, {
      id: 7,
      payload: { tipoConsulta: 'sql', sqlAvanzado: 'SELECT login FROM llx_user' },
    });
    expect(ejecutadas[0]).toContain('SELECT ref FROM llx_facture');
  });

  it('Ver SQL arma el SQL sin ejecutarlo, con las mismas reglas', async () => {
    const { servicio, ejecutadas } = crear();
    expect(await servicio.sql(ANA, { payload: DINAMICA })).toEqual({
      sql: 'SELECT `llx_facture`.`ref` AS `Factura` FROM `llx_facture`',
    });
    expect(ejecutadas).toHaveLength(0);
    expect((await rechazo(servicio.sql(ANA, { payload: SQL }))).status).toBe(403);
  });

  it('relaciones de una tabla: sin repetir y sin tablas protegidas', async () => {
    const { servicio } = crear();
    expect(await servicio.relacionesDe('llx_societe')).toEqual([
      {
        tablaA: 'llx_facture',
        campoA: 'fk_soc',
        tablaB: 'llx_societe',
        campoB: 'rowid',
        origen: 'fk',
      },
    ]);
    expect((await rechazo(servicio.relacionesDe('llx_const'))).status).toBe(404);
  });

  it('rechaza consultas que nombran datos protegidos', async () => {
    const { servicio, ejecutadas } = crear();
    const r = await rechazo(
      servicio.ejecutar(ADMIN, {
        payload: { tipoConsulta: 'sql', sqlAvanzado: 'SELECT login, pass_crypted FROM llx_user' },
      }),
    );
    expect(r.status).toBe(400);
    expect(r.cuerpo.error).toContain('pass_crypted');
    const r2 = await rechazo(
      servicio.ejecutar(ANA, {
        payload: { ...DINAMICA, tablasVisibles: ['llx_const'] },
      }),
    );
    expect(r2.cuerpo.error).toContain('llx_const');
    expect(ejecutadas).toHaveLength(0);
  });

  it('quita del resultado las columnas protegidas que trae un SELECT *', async () => {
    const { servicio } = crear({
      filas: [{ login: 'ana', pass_crypted: 'x' }],
      columnas: ['login', 'pass_crypted'],
    });
    const r = await servicio.ejecutar(ADMIN, {
      payload: { tipoConsulta: 'sql', sqlAvanzado: 'SELECT * FROM llx_user' },
    });
    expect(r.columnas.map((c) => c.nombre)).toEqual(['login']);
    expect(r.filas).toEqual([{ login: 'ana' }]);
    expect(r.ocultas).toEqual(['pass_crypted']);
  });

  it('devuelve el error de MySQL para que el usuario corrija su consulta', async () => {
    const { servicio } = crear({
      falla: Object.assign(new Error('x'), {
        code: 'ER_BAD_FIELD_ERROR',
        sqlMessage: "Unknown column 'reff' in 'field list'",
      }),
    });
    const r = await rechazo(servicio.ejecutar(ADMIN, { payload: DINAMICA }));
    expect(r).toEqual({
      status: 400,
      cuerpo: { error: "No se pudo ejecutar la consulta: Unknown column 'reff' in 'field list'" },
    });
  });

  it('lista las consultas con autor, tipo y si son propias', async () => {
    const { servicio } = crear();
    expect(await servicio.listar(ANA)).toEqual([
      {
        id: 7,
        nombre: 'Facturas',
        descripcion: null,
        tipo: 'dinamica',
        autor: 'Ana Pérez',
        propia: true,
        conMenu: false,
        modificada: '2026-12-02 10:00:00',
      },
    ]);
  });

  it('guarda: crea, actualiza la propia y rechaza la ajena sin permiso', async () => {
    const { servicio, repo } = crear({ consulta: guardada({ idAutor: 3 }) });
    expect(await servicio.guardar(ANA, { nombre: ' Nueva ', payload: DINAMICA }, false)).toEqual({
      id: 99,
      creada: true,
    });
    expect(repo.crearConsulta).toHaveBeenCalledWith(
      { nombre: 'Nueva', descripcion: null, payload: JSON.stringify(DINAMICA) },
      5,
    );
    expect(
      (await rechazo(servicio.guardar(ANA, { id: 7, nombre: 'X', payload: DINAMICA }, false)))
        .status,
    ).toBe(403);
    expect(await servicio.guardar(ANA, { id: 7, nombre: 'X', payload: DINAMICA }, true)).toEqual({
      id: 7,
      creada: false,
    });
    expect(
      (await rechazo(servicio.guardar(ANA, { nombre: '', payload: DINAMICA }, true))).status,
    ).toBe(400);
    expect((await rechazo(servicio.guardar(ANA, { nombre: 'S', payload: SQL }, true))).status).toBe(
      403,
    );
  });

  it('elimina solo el autor o un administrador, y no una consulta con opción de menú', async () => {
    const { servicio, repo } = crear({ consulta: guardada({ idAutor: 3 }) });
    expect((await rechazo(servicio.eliminar(ANA, 7))).status).toBe(403);
    await servicio.eliminar(ADMIN, 7);
    expect(repo.eliminarConsulta).toHaveBeenCalledWith(7);

    const conMenu = crear({ consulta: guardada({ menuNombre: 'Ventas del día' }) });
    expect((await rechazo(conMenu.servicio.eliminar(ANA, 7))).status).toBe(409);
  });

  it('deduce el formato por el tipo de MySQL', () => {
    expect(formatoPorTipo('total_ttc', 'decimal')).toBe('moneda');
    expect(formatoPorTipo('qty', 'double')).toBe('decimales');
    expect(formatoPorTipo('fk_soc', 'int')).toBe('entero');
    expect(formatoPorTipo('statut', 'smallint')).toBe('');
    expect(formatoPorTipo('datef', 'date')).toBe('fecha');
    expect(formatoPorTipo('tms', 'timestamp')).toBe('fecha_hora');
  });
});
