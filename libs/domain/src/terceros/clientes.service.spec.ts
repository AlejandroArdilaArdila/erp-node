import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import type { ConstantesService, DiccionariosService } from '@erp/domain/configuracion';
import { drizzle } from 'drizzle-orm/mysql2';
import { type ClienteFila, ClientesRepositorio } from './clientes.repositorio.js';
import { ClientesService } from './clientes.service.js';

const CLIENTE: ClienteFila = {
  id: 3,
  nom: 'Juan Pérez',
  fkTypent: null,
  address: null,
  phone: '300 123 4567',
  email: null,
  siren: '79889591',
  zip: '05001',
  town: '169',
  fkDepartement: 30,
  tvaAssuj: 1,
  siret: 'CC',
  priceLevel: 2,
  remiseClient: 5.5,
  modeReglement: 4,
  condReglement: 0,
  ape: '4711',
  aplicaPuntos: 1,
  venderSinCupon: 0,
  venderConFacturasVencidas: 1,
  clasificacionTributaria: '3',
  retefuente: 1,
  reteica: 1,
  reteiva: 1,
  fkReteiva: 2,
};

interface Opciones {
  filas?: ClienteFila[];
  constantes?: Record<string, string>;
  exclusiones?: Map<number, { ica: boolean; iva: boolean; fuente: boolean }>;
  ahora?: Date;
}

function crear({
  filas = [CLIENTE],
  constantes = { APLICAR_RETENCIONES: '1', MAIN_INFO_SOCIETE_TOWN_ID: '169' },
  exclusiones = new Map(),
  ahora = new Date('2026-11-29T15:00:00Z'),
}: Opciones = {}) {
  const repo = {
    buscar: vi.fn().mockResolvedValue(filas),
    puntosDe: vi.fn().mockResolvedValue(new Map()),
  };
  const puntos = { vencerTodos: vi.fn().mockResolvedValue(undefined) };
  const config = { valores: vi.fn(async () => new Map(Object.entries(constantes))) };
  const diccionarios = {
    ciudadesPorCodigos: vi.fn(
      async () =>
        new Map([
          [
            '05001',
            {
              id: 7,
              zip: '050001',
              depto: 'Antioquia',
              code: '05001',
              codeDepto: '05',
              ciudad: 'Medellín',
            },
          ],
        ]),
    ),
    agrupacionesCiiu: vi.fn(async () => new Map([['4711', 47]])),
    mediosPago: vi.fn(async () => new Map([[4, 'Efectivo']])),
    terminosPago: vi.fn(async () => new Map()),
    clasificacionesTributarias: vi.fn(async () => new Map([[3, 'No responsable IVA']])),
    exclusionesRetencionVentaTercero: vi.fn(async () => exclusiones),
  };
  let reloj = ahora;
  const servicio = new ClientesService(
    repo as unknown as ClientesRepositorio,
    config as unknown as ConstantesService,
    diccionarios as unknown as DiccionariosService,
    { ahora: () => reloj },
    puntos as never,
  );
  return {
    servicio,
    repo,
    puntos,
    avanzar: (ms: number) => (reloj = new Date(reloj.getTime() + ms)),
  };
}

describe('ClientesService.listar (réplica de listarClientes)', () => {
  it('arma el cliente como apipos (incluidos los (int) de phone y zipcode, B11)', async () => {
    const { servicio } = crear();
    const [c] = await servicio.listar({});
    expect(c).toMatchObject({
      rowid: 3,
      typent: 0,
      address: '',
      phone: 300,
      zipcode: 5001,
      fk_departement: 30,
      iva: 1,
      depto: 'Antioquia',
      code: '05001',
      code_depto: '05',
      ciudad: 'Medellín',
      idCiudad: 7,
      ciuu: '4711',
      agrupacion: 47,
      clasificacion: 'No responsable IVA',
      tipoContribuyente: 3,
      aplicaRetefuente: true,
      aplicaReteica: true,
      aplicaReteiva: true,
      fk_reteiva: 2,
      tipoDocumento: 'CC',
      aplicaPuntos: true,
      venderSinCupon: false,
      venderConFacturasVencidas: true,
      tieneResumenPuntos: false,
      descuentoGlobal: 5.5,
      listaPrecios: 2,
      medioPagoId: 4,
      medioPago: 'Efectivo',
      terminoPagoId: null,
      terminoPago: null,
    });
  });

  it('sin resumen de puntos: fin de mes en hora local (corrige UTC de apipos)', async () => {
    // 01:00 UTC del 1 de diciembre = 8 p. m. del 30 de noviembre en Bogotá.
    const { servicio } = crear({ ahora: new Date('2026-12-01T01:00:00Z') });
    const [c] = await servicio.listar({});
    expect(c.fechaProximosVencer).toBe('2026-11-30 23:59:59');
  });

  it('retenciones: APLICAR_RETENCIONES en No → todas false', async () => {
    const { servicio } = crear({ constantes: {} });
    const [c] = await servicio.listar({});
    expect([c.aplicaRetefuente, c.aplicaReteica, c.aplicaReteiva]).toEqual([false, false, false]);
  });

  it('retenciones: exclusión por clasificación tributaria y regla de ciudad del ICA', async () => {
    const excluida = crear({
      exclusiones: new Map([[3, { ica: false, iva: true, fuente: true }]]),
    });
    const [c] = await excluida.servicio.listar({});
    expect([c.aplicaRetefuente, c.aplicaReteica, c.aplicaReteiva]).toEqual([false, true, false]);

    const otraCiudad = crear({
      constantes: { APLICAR_RETENCIONES: '1', MAIN_INFO_SOCIETE_TOWN_ID: '1' },
    });
    expect((await otraCiudad.servicio.listar({}))[0].aplicaReteica).toBe(false);

    const omitir = crear({
      constantes: { APLICAR_RETENCIONES: '1', INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD: '1' },
    });
    expect((await omitir.servicio.listar({}))[0].aplicaReteica).toBe(true);
  });

  it('filtros: byId excluye los demás; documento en siren o code_client', async () => {
    const { servicio, repo } = crear();
    await servicio.listar({ byId: ' 7 ', byNombre: 'x', byDocument: '1' });
    expect(repo.buscar).toHaveBeenLastCalledWith({ id: 7 });

    await servicio.listar({ byDocument: '123', byNombre: 'ana', fk_vendedor: '5' });
    expect(repo.buscar).toHaveBeenLastCalledWith({
      documento: { valor: '123', enCodigoCliente: false },
      nombre: 'ana',
      idVendedor: 5,
    });

    const conCodigo = crear({ constantes: { BUSQUEDA_CODIGO_CLIENTE_defecto_documento: '' } });
    await conCodigo.servicio.listar({ byDocument: '123' });
    expect(conCodigo.repo.buscar).toHaveBeenLastCalledWith({
      documento: { valor: '123', enCodigoCliente: true },
    });
  });

  it('orden solo por campos permitidos; limit 1 limita (corrige apipos: devolvía todos)', async () => {
    const { servicio, repo } = crear();
    await servicio.listar({ orderBy: 'nom', orderType: 'desc', limit: '1' });
    expect(repo.buscar).toHaveBeenLastCalledWith({
      orden: { campo: 'nom', descendente: true },
      limite: 1,
    });
    await servicio.listar({ orderBy: 'password', limit: 0 });
    expect(repo.buscar).toHaveBeenLastCalledWith({});
  });

  it('vence los puntos como mucho una vez por minuto', async () => {
    const { servicio, puntos, avanzar } = crear();
    await servicio.listar({});
    await servicio.listar({});
    expect(puntos.vencerTodos).toHaveBeenCalledTimes(1);
    avanzar(60_000);
    await servicio.listar({});
    expect(puntos.vencerTodos).toHaveBeenCalledTimes(2);
  });

  it('si vencer los puntos falla, la búsqueda responde igual', async () => {
    const { servicio, puntos } = crear();
    puntos.vencerTodos.mockRejectedValueOnce(new Error('sin permiso'));
    await expect(servicio.listar({})).resolves.toHaveLength(1);
  });

  it('un array en un filtro de texto es un error, como en apipos', async () => {
    const { servicio } = crear();
    await expect(servicio.listar({ byNombre: ['x'] })).rejects.toThrow('Array to string');
  });
});

describe('ClientesRepositorio (SQL)', () => {
  function dbFalsa(respuesta: unknown[][] = []) {
    const consultas: Array<{ sql: string; params: unknown }> = [];
    const responder = async (q: { sql: string }, params: unknown) => {
      consultas.push({ sql: q.sql, params });
      return [respuesta, []];
    };
    const db = drizzle({
      client: { query: responder, execute: responder } as never,
      schema,
      mode: 'default',
    }) as unknown as LegacyDb;
    return { repo: new ClientesRepositorio(db), consultas };
  }

  it('buscar: client > 0, LEFT JOIN extrafields, filtros, orden y límite', async () => {
    const { repo, consultas } = dbFalsa();
    await repo.buscar({
      documento: { valor: '79', enCodigoCliente: false },
      nombre: 'ana',
      idVendedor: 5,
      orden: { campo: 'nom', descendente: true },
      limite: 10,
    });
    const { sql, params } = consultas[0];
    expect(sql).toContain(
      'left join `llx_societe_extrafields` on `llx_societe_extrafields`.`fk_object` = `llx_societe`.`rowid`',
    );
    expect(sql).toContain('`llx_societe`.`client` > ?');
    expect(sql).toContain('`llx_societe`.`siren` = ?');
    expect(sql).toContain('`llx_societe`.`nom` like ?');
    expect(sql).toContain('exists (select 1 from `llx_societe_commerciaux`');
    expect(sql).toContain('order by `llx_societe`.`nom` desc, `llx_societe`.`rowid` asc limit ?');
    expect(params).toEqual([0, '79', '%ana%', 5, 10]);
  });

  it('puntosDe: si hay varias filas por cliente gana la de menor id (hasOne)', async () => {
    const { repo } = dbFalsa([
      [3, 50, 40, 5, '2026-12-31 23:59:59'],
      [3, 10, 10, 0, null],
    ]);
    const puntos = await repo.puntosDe([3]);
    expect(puntos.get(3)).toMatchObject({ historico: 10, redimibles: 10 });
  });
});
