import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DirectorioUsuariosService, UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { ConsultaIaRepositorio } from './consulta-ia.repositorio.js';
import {
  ConsultaIaService,
  extraerSqlYExplicacion,
  tablasDelSql,
  textoEsquema,
} from './consulta-ia.service.js';
import type { DetalleDiccionario, DiccionarioDatosService } from './diccionario-datos.service.js';
import type { GeneradorInformesService } from './generador-informes.service.js';
import { leerSugerencia, pedidoDiccionario } from './sugerir-diccionario.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'a', nombre: 'A', admin: true, entity: 1 };
const ANA: UsuarioAutenticado = { id: 5, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };

const campo = (nombre: string, tipo: string, pk = false) => ({
  nombre,
  tipo,
  pk,
  alias: '',
  descripcion: '',
  visible: true,
  orden: 0,
  formato: '' as const,
  fija: '' as const,
  ancho: 0,
});

const DETALLE = {
  tabla: {
    id: null,
    nombre: 'llx_facture',
    alias: null,
    descripcion: null,
    palabrasClaveIa: null,
    visible: true,
  },
  campos: [campo('rowid', 'int', true), campo('fk_soc', 'int'), campo('total_ttc', 'double')],
} as unknown as DetalleDiccionario;

const CONFIG_CLAUDE: Record<string, string> = {
  CONSULTA_IA_PROVEEDOR: 'claude',
  CONSULTA_IA_CLAUDE_API_KEY: 'k',
};

function crear({
  constantes = CONFIG_CLAUDE,
  respuestas = [
    '-- EXPLICACION: Facturas.\nSELECT `llx_facture`.`ref` FROM `llx_facture` LIMIT 100',
  ],
  cache,
}: {
  constantes?: Record<string, string>;
  respuestas?: string[];
  cache?: { sql: string; explicacion: string; modelo: string } | null;
} = {}) {
  const repo = {
    esquema: vi.fn(async () => [
      {
        nombre: 'llx_facture',
        alias: 'Facturas',
        descripcion: '',
        palabrasClave: '',
        campos: [
          { nombre: 'ref', alias: 'Ref', descripcion: '', tipo: 'varchar(30)' },
          { nombre: 'pass', alias: '', descripcion: '', tipo: 'varchar(30)' },
        ],
      },
      { nombre: 'llx_const', alias: '', descripcion: '', palabrasClave: '', campos: [] },
    ]),
    reglas: vi.fn(async () => ['Usar total_ttc']),
    relaciones: vi.fn(async () => []),
    tablasFisicas: vi.fn(async () => new Set(['llx_facture', 'llx_societe'])),
    ejemplos: vi.fn(async () => [
      {
        id: 1,
        pedido: 'ventas por cliente',
        sql: 'SELECT 1',
        descripcion: 'Ventas',
        etiquetas: 'ventas, clientes',
        activo: true,
        orden: 0,
        idAutor: 1,
      },
      {
        id: 2,
        pedido: 'claves',
        sql: 'SELECT pass FROM llx_user',
        descripcion: '',
        etiquetas: 'ventas',
        activo: true,
        orden: 1,
        idAutor: 1,
      },
    ]),
    hayCache: vi.fn(async () => cache !== undefined),
    buscarCache: vi.fn(async () => cache ?? null),
    guardarCache: vi.fn(async () => undefined),
    limpiarCache: vi.fn(async () => 3),
    historial: vi.fn(async () => [
      {
        id: 9,
        pedido: 'p',
        sql: 'SELECT 1',
        explicacion: '',
        modelo: 'm',
        error: '',
        fecha: '2026-12-11 10:00:00',
        tokensEntrada: 1,
        tokensSalida: 1,
        idAutor: 5,
      },
      {
        id: 10,
        pedido: 'x',
        sql: 'SELECT pass FROM llx_user',
        explicacion: '',
        modelo: '',
        error: '',
        fecha: '',
        tokensEntrada: 0,
        tokensSalida: 0,
        idAutor: 1,
      },
    ]),
    autorHistorial: vi.fn(async () => 5),
    eliminarHistorial: vi.fn(async () => undefined),
    crearHistorial: vi.fn(async () => 11),
    guardarRegla: vi.fn(async () => 4),
  };
  const valores = new Map(Object.entries(constantes));
  const ctes = {
    valores: vi.fn(async () => valores),
    descifrar: vi.fn((v: string) => v),
  };
  let i = 0;
  const cliente = {
    completar: vi.fn(async (_cfg: unknown, _sistema: string, _pedido: string, _max?: number) => ({
      texto: respuestas[Math.min(i++, respuestas.length - 1)] ?? '',
      modelo: 'm',
      tokensEntrada: 10,
      tokensSalida: 5,
    })),
  };
  const generador = {
    vistaPrevia: vi.fn(async (sql: string) => ({
      sql,
      columnas: [],
      filas: [],
      truncado: false,
      limite: 100,
      ocultas: [],
    })),
  };
  const s = new ConsultaIaService(
    repo as unknown as ConsultaIaRepositorio,
    ctes as unknown as ConstantesService,
    cliente,
    generador as unknown as GeneradorInformesService,
    {
      nombresPorIds: vi.fn(
        async () => new Map([[5, { id: 5, login: 'ana', nombre: 'Ana', apellido: 'Gil' }]]),
      ),
    } as unknown as DirectorioUsuariosService,
    { detalle: vi.fn(async () => DETALLE) } as unknown as DiccionarioDatosService,
  );
  return { s, cliente, generador, repo };
}

const estado = async (p: Promise<unknown>) => {
  try {
    await p;
    return 0;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
};

describe('ConsultaIaService', () => {
  it('info nunca devuelve la API key', async () => {
    const { s } = crear();
    const info = await s.info();
    expect(info).toEqual({
      proveedor: 'claude',
      modelo: 'claude-sonnet-4-6',
      configurado: true,
      soloAdmins: false,
    });
    expect(JSON.stringify(info)).not.toContain('"k"');
  });

  it('genera el SELECT con su explicación y la vista previa', async () => {
    const { s, cliente, generador } = crear();
    const r = await s.generar(ANA, { pedido: 'facturas' });
    expect(r.sql).toBe('SELECT `llx_facture`.`ref` FROM `llx_facture` LIMIT 100');
    expect(r.explicacion).toBe('Facturas.');
    expect(r.reintento).toBe(false);
    expect(generador.vistaPrevia).toHaveBeenCalledWith(r.sql, 100);
    const sistema = cliente.completar.mock.calls[0]?.[1] ?? '';
    expect(sistema).toContain('Usar total_ttc');
    expect(sistema).not.toContain('pass');
    expect(sistema).not.toContain('llx_const');
  });

  it('reintenta una vez si usa tablas que no existen', async () => {
    const { s, cliente } = crear({
      respuestas: [
        'SELECT * FROM llx_facturas LIMIT 10',
        '-- EXPLICACION: ok\nSELECT * FROM llx_facture LIMIT 10',
      ],
    });
    const r = await s.generar(ADMIN, { pedido: 'facturas' });
    expect(cliente.completar).toHaveBeenCalledTimes(2);
    expect(r.reintento).toBe(true);
    expect(r.tokensEntrada).toBe(20);
  });

  it('rechaza lo que no es un SELECT puro o usa datos protegidos', async () => {
    expect(
      await estado(
        crear({ respuestas: ['DELETE FROM llx_facture'] }).s.generar(ADMIN, { pedido: 'x' }),
      ),
    ).toBe(422);
    expect(
      await estado(
        crear({ respuestas: ['SELECT pass FROM llx_facture'] }).s.generar(ADMIN, { pedido: 'x' }),
      ),
    ).toBe(422);
  });

  it('sin API key, pedido vacío o solo administradores', async () => {
    expect(await estado(crear({ constantes: {} }).s.generar(ADMIN, { pedido: 'x' }))).toBe(409);
    expect(await estado(crear().s.generar(ADMIN, { pedido: ' ' }))).toBe(400);
    const solo = crear({
      constantes: {
        CONSULTA_IA_PROVEEDOR: 'claude',
        CONSULTA_IA_CLAUDE_API_KEY: 'k',
        CONSULTA_IA_SOLO_ADMINS: '1',
      },
    });
    expect(await estado(solo.s.generar(ANA, { pedido: 'x' }))).toBe(403);
    expect(solo.s).toBeDefined();
  });
});

describe('ConsultaIaService: caché, ejemplos y configuración', () => {
  it('envía los ejemplos relevantes al modelo, nunca los que tienen datos protegidos', async () => {
    const { s, cliente } = crear();
    await s.generar(ANA, { pedido: 'ventas del mes por cliente' });
    const sistema = cliente.completar.mock.calls[0]?.[1] ?? '';
    expect(sistema).toContain('Pedido: ventas por cliente');
    expect(sistema).not.toContain('SELECT pass');
  });

  it('con caché: devuelve lo guardado sin llamar al modelo; sinCache la salta y guarda', async () => {
    const guardado = { sql: 'SELECT 2', explicacion: 'e', modelo: 'viejo' };
    const a = crear({ cache: guardado });
    const r = await a.s.generar(ANA, { pedido: '¿Facturas?' });
    expect(r.desdeCache).toBe(true);
    expect(r.sql).toBe('SELECT 2');
    expect(a.cliente.completar).not.toHaveBeenCalled();

    const b = crear({ cache: guardado });
    const r2 = await b.s.generar(ANA, { pedido: 'Facturas', sinCache: true });
    expect(r2.desdeCache).toBe(false);
    expect(b.cliente.completar).toHaveBeenCalledTimes(1);
    expect(b.repo.guardarCache).toHaveBeenCalledWith(
      expect.stringMatching(/^[0-9a-f]{40}$/),
      'facturas',
      r2.sql,
      'Facturas.',
      'm',
      5,
    );
  });

  it('reglas, ejemplos, relaciones y caché: solo administradores o quien actualiza todas', async () => {
    const { s } = crear({ cache: null });
    expect(await estado(s.guardarRegla(ANA, null, { texto: 'x' }, false))).toBe(403);
    expect(await estado(s.guardarRegla(ANA, null, { texto: 'x' }, true))).toBe(0);
    expect(await estado(s.guardarRegla(ADMIN, null, { texto: '' }, false))).toBe(400);
    expect(await estado(s.limpiarCache(ANA, false))).toBe(403);
    expect(await s.limpiarCache(ADMIN, false)).toEqual({ borradas: 3 });
    expect(
      await estado(s.guardarEjemplo(ADMIN, null, { pedido: 'a', sql: 'DELETE FROM x' }, false)),
    ).toBe(400);
  });

  it('historial: con autor, sin SQL protegido; borra solo el autor o un administrador', async () => {
    const { s } = crear();
    const h = await s.historial(ANA);
    expect(h.map((x) => [x.id, x.autor, x.propia])).toEqual([[9, 'Ana Gil', true]]);
    expect(await estado(s.eliminarHistorial({ ...ANA, id: 8 }, 9))).toBe(403);
    expect(await estado(s.eliminarHistorial(ANA, 9))).toBe(0);
    expect(await estado(s.guardarHistorial(ANA, { pedido: 'p', sql: 'UPDATE x SET a=1' }))).toBe(
      400,
    );
  });

  it('probar SQL editado es solo de administradores', async () => {
    const { s } = crear();
    expect(await estado(s.probar(ANA, { sql: 'SELECT 1' }))).toBe(403);
    expect((await s.probar(ADMIN, { sql: 'SELECT 1' })).errorVistaPrevia).toBeNull();
  });
});

describe('ayudas de la consulta IA', () => {
  it('extraerSqlYExplicacion quita markdown y el punto y coma', () => {
    expect(extraerSqlYExplicacion('```sql\n-- EXPLICACION: a\n-- b\nSELECT 1;\n```')).toEqual({
      sql: 'SELECT 1',
      explicacion: 'a b',
    });
  });

  it('tablasDelSql lee FROM, JOIN y comas', () => {
    expect(
      tablasDelSql('SELECT * FROM `llx_a` LEFT JOIN llx_b ON 1, llx_c WHERE x IN (1,2)'),
    ).toEqual(['llx_a', 'llx_b', 'llx_c']);
  });

  it('textoEsquema omite tablas y columnas protegidas', () => {
    const t = textoEsquema([
      {
        nombre: 'llx_user',
        alias: 'Usuarios',
        descripcion: '',
        palabrasClave: '',
        campos: [
          { nombre: 'login', alias: '', descripcion: '', tipo: 'varchar(50)' },
          { nombre: 'pass_crypted', alias: '', descripcion: '', tipo: 'varchar(128)' },
        ],
      },
    ]);
    expect(t).toContain('`login`');
    expect(t).not.toContain('pass_crypted');
  });
});

describe('Completar con IA (diccionario)', () => {
  const RESPUESTA = JSON.stringify({
    tabla: {
      alias: 'Facturas',
      descripcion: 'Facturas de venta',
      palabras_clave: 'ventas, facturas',
    },
    columnas: [
      { nombre: 'rowid', alias: 'ID', descripcion: 'Identificador' },
      { nombre: 'fk_soc', alias: 'Cliente', descripcion: 'Tercero de la factura' },
      { nombre: 'pass_crypted', alias: 'Clave', descripcion: 'no existe en la tabla' },
      { nombre: 'rowid', alias: 'Repetida', descripcion: '' },
    ],
  });

  it('propone la tabla y solo columnas que existen, sin repetir', async () => {
    const { s, cliente } = crear({ respuestas: [`Aquí va:\n${RESPUESTA}`] });
    const r = await s.sugerirDiccionario(ADMIN, 'llx_facture', false);
    expect(r.tabla).toEqual({
      alias: 'Facturas',
      descripcion: 'Facturas de venta',
      palabrasClaveIa: 'ventas, facturas',
    });
    expect(r.campos.map((c) => [c.nombre, c.alias])).toEqual([
      ['rowid', 'ID'],
      ['fk_soc', 'Cliente'],
    ]);
    expect(cliente.completar.mock.calls[0]?.[3]).toBe(8000);
  });

  it('solo un administrador o quien pueda actualizar todas las consultas', async () => {
    const { s, cliente } = crear({ respuestas: [RESPUESTA] });
    expect(await estado(s.sugerirDiccionario(ANA, 'llx_facture', false))).toBe(403);
    expect(cliente.completar).not.toHaveBeenCalled();
    expect(await estado(s.sugerirDiccionario(ANA, 'llx_facture', true))).toBe(0);
  });

  it('sin API key no llama al modelo (503) y una respuesta sin JSON es 502', async () => {
    const sinClave = crear({ constantes: { CONSULTA_IA_PROVEEDOR: 'claude' } });
    expect(await estado(sinClave.s.sugerirDiccionario(ADMIN, 'llx_facture', false))).toBe(503);
    expect(sinClave.cliente.completar).not.toHaveBeenCalled();
    const { s } = crear({ respuestas: ['No sé.'] });
    expect(await estado(s.sugerirDiccionario(ADMIN, 'llx_facture', false))).toBe(502);
  });

  it('el pedido lleva nombres y tipos de las columnas, y lee JSON con texto alrededor', () => {
    const p = pedidoDiccionario(DETALLE);
    expect(p).toContain('Tabla MySQL: `llx_facture`');
    expect(p).toContain('- rowid (int; clave primaria)');
    expect(p).toContain('- total_ttc (double)');
    expect(leerSugerencia('```json\n{"tabla":{},"columnas":[]}\n```', DETALLE)).toEqual({
      tabla: { alias: '', descripcion: '', palabrasClaveIa: '' },
      campos: [],
    });
    expect(leerSugerencia('{"tabla": roto', DETALLE)).toBeNull();
    expect(leerSugerencia('{"columnas": []}', DETALLE)).toBeNull();
  });
});
