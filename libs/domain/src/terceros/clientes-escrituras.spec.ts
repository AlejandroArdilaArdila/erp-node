import type { LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService, DiccionariosService } from '@erp/domain/configuracion';
import type { CarteraService, FacturaCartera } from '@erp/domain/facturacion';
import { phpJsonEncode } from '@erp/shared';
import { CarteraClientesService } from './cartera-clientes.service.js';
import type { ClienteCartera, ClientesRepositorio } from './clientes.repositorio.js';
import type { LotePuntos, PuntosRepositorio } from './puntos.repositorio.js';
import { PuntosService } from './puntos.service.js';
import { RegistroClientesService, tipoDocumentoDolibarr } from './registro-clientes.service.js';

const CAJERO: UsuarioAutenticado = { id: 5, login: 'c', nombre: 'C', admin: false, entity: 1 };
const AHORA = new Date('2026-11-29T20:05:00Z'); // 3:05 p. m. en Bogotá

const transaccionesFalsas = () => ({
  ejecutar: vi.fn(async (fn: (tx: LegacyTx) => unknown) => fn('TX' as unknown as LegacyTx)),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: LegacyTx) => unknown) =>
    fn('TX' as unknown as LegacyTx),
  ),
});

describe('tipoDocumentoDolibarr', () => {
  it.each([
    ['2', 'CC'],
    ['CC', 'CC'],
    ['nit', 'NIT'],
    ['CE', 'CE'],
    ['1', 'NIT'],
    [null, 'NIT'],
    ['', 'NIT'],
  ])('%j → %s', (entrada, esperado) => {
    expect(tipoDocumentoDolibarr(entrada)).toBe(esperado);
  });
});

describe('RegistroClientesService.guardar', () => {
  interface Opciones {
    estado?: { nom: string | null; status: number } | null;
    existe?: boolean;
    fidelizacion?: string;
  }

  function crear({
    estado = { nom: 'Juan', status: 1 },
    existe = false,
    fidelizacion = '1',
  }: Opciones = {}) {
    const repo = {
      estado: vi.fn().mockResolvedValue(estado),
      existeDocumento: vi.fn().mockResolvedValue(existe),
      consumidorFinal: vi.fn().mockResolvedValue({
        fkDepartement: 30,
        town: '169',
        zip: '11001',
        clasificacionTributaria: '3',
      }),
      insertar: vi.fn().mockResolvedValue(77),
      actualizar: vi.fn(),
      actualizarAplicaPuntos: vi.fn(),
    };
    const diccionarios = {
      ciudadPorCodigo: vi.fn(async (c: string) =>
        c === '05001'
          ? {
              id: 80,
              zip: '050001',
              depto: 'Antioquia',
              code: '05001',
              codeDepto: '05',
              ciudad: 'Medellín',
            }
          : null,
      ),
      departamentoPorCodigo: vi.fn(async () => 2),
    };
    const transacciones = transaccionesFalsas();
    const servicio = new RegistroClientesService(
      repo as unknown as ClientesRepositorio,
      {
        valores: async () => new Map([['FIDELIZACION', fidelizacion]]),
      } as unknown as ConstantesService,
      diccionarios as unknown as DiccionariosService,
      transacciones as unknown as TransaccionesLegado,
      { ahora: () => AHORA },
    );
    return { servicio, repo, transacciones };
  }

  it('sin datos → 401', async () => {
    await expect(crear().servicio.guardar({}, CAJERO)).rejects.toMatchObject({
      status: 401,
      response: { message: 'Datos enviados de manera incorrecta.' },
    });
  });

  it('crear: candado por documento, autor = DOLAPIKEY, hora local, sin datos → los del Consumidor final', async () => {
    const { servicio, repo, transacciones } = crear();
    await expect(
      servicio.guardar(
        { nombreCliente: 'Ana', documento: '900', tipoDocumento: 'CC', aplicaPuntos: 'si' },
        CAJERO,
      ),
    ).resolves.toEqual({ status: 1, msg: 'Cliente creado correctamente', idClient: 77 });
    expect(transacciones.ejecutarConBloqueo.mock.calls[0][0]).toMatch(
      /^cliente-documento:[0-9a-f]{24}$/,
    );
    expect(repo.insertar).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        nom: 'Ana',
        siren: '900',
        siret: 'CC',
        fkDepartement: 30,
        town: '169',
        zip: '11001',
        fkUserCreat: 5,
        datec: '2026-11-29 15:05:00',
      }),
      { aplicaPuntos: 1, clasificacionTributaria: '3', porActualizar: 1 },
    );
  });

  it('crear: con ciudad y clasificación propias no usa el Consumidor final', async () => {
    const { servicio, repo } = crear({ fidelizacion: '0' });
    await servicio.guardar(
      {
        documento: '901',
        codeCiudad: '05001',
        departamento: 'Antioquia',
        codeDepto: '05',
        clasificacionTributaria: '1',
      },
      CAJERO,
    );
    expect(repo.insertar.mock.calls[0][1]).toMatchObject({
      town: '80',
      zip: '05001',
      fkDepartement: 2,
    });
    expect(repo.insertar.mock.calls[0][2]).toEqual({
      aplicaPuntos: null,
      clasificacionTributaria: '1',
      porActualizar: 0,
    });
  });

  it('crear: documento repetido → 401 sin insertar', async () => {
    const { servicio, repo } = crear({ existe: true });
    await expect(servicio.guardar({ documento: '900' }, CAJERO)).rejects.toMatchObject({
      status: 401,
      response: { message: 'Ya existe un cliente con el número de documento 900' },
    });
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('actualizar: solo los campos que vienen (corrige el borrado de apipos)', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.guardar({ idCliente: '4', telefono: '310' }, CAJERO)).resolves.toEqual({
      status: 1,
      msg: 'Cliente editado correctamente',
    });
    expect(repo.actualizar).toHaveBeenCalledWith('TX', 4, { phone: '310', fkUserModif: 5 });
    expect(repo.actualizarAplicaPuntos).not.toHaveBeenCalled();
  });

  it('actualizar: un campo enviado vacío sí se borra; aplicaPuntos se respeta si viene', async () => {
    const { servicio, repo } = crear();
    await servicio.guardar(
      { idCliente: 4, correo: null, tipoDocumento: '2', aplicaPuntos: false },
      CAJERO,
    );
    expect(repo.actualizar).toHaveBeenCalledWith('TX', 4, {
      email: null,
      siret: 'CC',
      fkUserModif: 5,
    });
    expect(repo.actualizarAplicaPuntos).toHaveBeenCalledWith('TX', 4, 0);
  });

  it.each([
    [null, 'No se encontró un cliente con el idCliente enviado.'],
    [{ nom: null, status: 1 }, 'No se encontró un cliente con el idCliente enviado.'],
    [{ nom: 'X', status: 0 }, 'El cliente no está activo, no se puede actualizar.'],
  ])('actualizar: cliente %j → 401', async (estado, mensaje) => {
    const { servicio, repo } = crear({ estado });
    await expect(servicio.guardar({ idCliente: 4, telefono: '1' }, CAJERO)).rejects.toMatchObject({
      status: 401,
      response: { message: mensaje },
    });
    expect(repo.actualizar).not.toHaveBeenCalled();
  });
});

describe('CarteraClientesService.pendientes', () => {
  const CLIENTE: ClienteCartera = {
    id: 3,
    nom: 'Juan',
    address: null,
    phone: '300',
    condReglement: 2,
    cupoBase: 1000000,
  };
  const factura = (f: Partial<FacturaCartera>): FacturaCartera => ({
    id: 1,
    idCliente: 3,
    ref: 'F-1',
    total: '0',
    fecha: '2026-11-01',
    fechaLimite: null,
    idCondicionPago: 0,
    pagos: '0',
    notasCredito: '0',
    ...f,
  });

  function crear(clientes: ClienteCartera[], facturas: FacturaCartera[]) {
    const repo = { paraCartera: vi.fn().mockResolvedValue(clientes) };
    const cartera = {
      noPagadasPorCliente: vi.fn(async () => new Map([[3, facturas]])),
    };
    const diccionarios = { diasTerminosPago: vi.fn(async () => new Map([[2, 30]])) };
    const servicio = new CarteraClientesService(
      repo as unknown as ClientesRepositorio,
      cartera as unknown as CarteraService,
      diccionarios as unknown as DiccionariosService,
      { ahora: () => AHORA },
    );
    return { servicio, repo };
  }

  it('saldo exacto, vencimiento por condición de pago, días vencidos y cupo', async () => {
    const { servicio } = crear(
      [CLIENTE],
      [
        // 0.1 + 0.2 de abonos: con float daría 0.30000000000000004
        factura({
          id: 1,
          total: '100000.3',
          pagos: '0.1',
          notasCredito: '0.2',
          fechaLimite: '2026-11-20',
        }),
        factura({ id: 2, total: '50000', fecha: '2026-11-15' }), // vence 15 + 30 días
        factura({ id: 3, total: '1.5', pagos: '0.5' }), // saldo 1 → no cuenta
      ],
    );
    const res = await servicio.pendientes({ documentoId: '79889591' });
    expect(phpJsonEncode(res)).toBe(
      '{"status":200,"cliente":{"rowid":3,"nombre":"Juan","direccion":"","telefono":"300",' +
        '"cupo_autorizado":1000000,"cupo_utilizado":150000,"cupo_disponible":850000,"diasPlazoCupo":30},' +
        '"facturas_pendientes":[{"factura_id":1,"ref":"F-1","total_factura":100000.3,"abonos":0.3,' +
        '"saldo_pendiente":100000,"fecha_factura":"2026-11-01","fecha_vencimiento":"2026-11-20","dias_vencidos":9},' +
        '{"factura_id":2,"ref":"F-1","total_factura":50000,"abonos":0,"saldo_pendiente":50000,' +
        '"fecha_factura":"2026-11-15","fecha_vencimiento":"2026-12-15","dias_vencidos":0}]}',
    );
  });

  it('documento vacío o "0" → todos los clientes con cupo', async () => {
    const { servicio, repo } = crear([CLIENTE], []);
    await expect(servicio.pendientes({ documentoId: '0' })).resolves.toMatchObject({
      status: 200,
      clientes: [expect.objectContaining({ facturas_pendientes: [] })],
    });
    expect(repo.paraCartera).toHaveBeenCalledWith({ conCupo: true });
  });

  it('documento sin cliente → 404', async () => {
    const { servicio } = crear([], []);
    await expect(servicio.pendientes({ documentoId: 'x' })).rejects.toMatchObject({
      status: 404,
      response: { message: 'No se encontro un cliente con documento [x]' },
    });
  });
});

describe('PuntosService.redimir', () => {
  function crear(redimibles: number, lotes: LotePuntos[]) {
    const repo = {
      actualizar: vi.fn(),
      redimibles: vi.fn().mockResolvedValue(redimibles),
      lotesParaRedimir: vi.fn().mockResolvedValue(lotes),
      actualizarLote: vi.fn(),
      registrarRedencion: vi.fn(),
    };
    const transacciones = transaccionesFalsas();
    const servicio = new PuntosService(
      repo as unknown as PuntosRepositorio,
      transacciones as unknown as TransaccionesLegado,
      { ahora: () => AHORA },
      { ventaPosNativa: false } as never,
    );
    return { servicio, repo, transacciones };
  }

  it('toma los lotes más próximos a vencer, con candado por cliente; fecha local g:ia', async () => {
    const { servicio, repo, transacciones } = crear(100, [
      { id: 1, restante: 20, redimidos: 0 },
      { id: 2, restante: 80, redimidos: 5 },
    ]);
    await expect(
      servicio.redimir({ puntos: 50, idCliente: 3, idProducto: 9, idUser: 5 }, CAJERO),
    ).resolves.toEqual({ message: '50 puntos redimidos', status: 0, fecha: '2026-11-29 3:05pm' });
    expect(transacciones.ejecutarConBloqueo.mock.calls[0][0]).toBe('puntos-cliente:3');
    expect(repo.lotesParaRedimir).toHaveBeenCalledWith('TX', 3, '2026-11-29 00:00:00');
    expect(repo.actualizarLote.mock.calls).toEqual([
      ['TX', 1, { restante: 0, redimidos: 20, estado: 3 }],
      ['TX', 2, { restante: 50, redimidos: 35, estado: 4 }],
    ]);
    expect(repo.registrarRedencion).toHaveBeenCalledWith('TX', {
      idUsuario: 5,
      idCliente: 3,
      idProducto: 9,
      fecha: '2026-11-29 15:05:00',
      puntos: 50,
    });
    // Antes (para vencer) y después (para recalcular el resumen).
    expect(repo.actualizar).toHaveBeenCalledTimes(2);
  });

  it.each([[0], [-10]])(
    'puntos %i → status 1 sin tocar nada (apipos los registraba)',
    async (puntos) => {
      const { servicio, transacciones } = crear(100, []);
      await expect(servicio.redimir({ puntos, idCliente: 3 }, CAJERO)).resolves.toMatchObject({
        status: 1,
        message: 'La cantidad de puntos a redimir debe ser mayor a cero',
      });
      expect(transacciones.ejecutarConBloqueo).not.toHaveBeenCalled();
    },
  );

  it('más puntos que el resumen o que los lotes → status 1 sin escribir', async () => {
    const pocos = crear(10, []);
    await expect(
      pocos.servicio.redimir({ puntos: 50, idCliente: 3 }, CAJERO),
    ).resolves.toMatchObject({
      status: 1,
      message: 'No hay suficientes puntos para redimir',
    });
    const lotesCortos = crear(100, [{ id: 1, restante: 20, redimidos: 0 }]);
    await expect(
      lotesCortos.servicio.redimir({ puntos: 50, idCliente: 3 }, CAJERO),
    ).resolves.toMatchObject({
      status: 1,
      message: 'Puntos insuficientes para redimir la cantidad solicitada',
    });
    expect(lotesCortos.repo.actualizarLote).not.toHaveBeenCalled();
  });

  it('idUser de otro → 403; sin idUser se registra el de la DOLAPIKEY', async () => {
    const { servicio, repo } = crear(100, [{ id: 1, restante: 100, redimidos: 0 }]);
    await expect(
      servicio.redimir({ puntos: 1, idCliente: 3, idUser: 6 }, CAJERO),
    ).rejects.toMatchObject({
      status: 403,
    });
    await servicio.redimir({ puntos: 1, idCliente: 3 }, CAJERO);
    expect(repo.registrarRedencion.mock.calls[0][1]).toMatchObject({ idUsuario: 5 });
  });
});

describe('PuntosService.vencerTodos (lote de sp_pos_actualizar_puntos_fidelizacion(0))', () => {
  const armar = (ventaPosNativa: boolean, clientes: number[]) => {
    const repo = {
      actualizarVencidosConProcedimiento: vi.fn(),
      hoy: vi.fn().mockResolvedValue('2026-11-30'),
      clientesPorActualizar: vi.fn().mockResolvedValue(clientes),
      recalcular: vi.fn(),
    };
    const transacciones = { ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')) };
    const servicio = new PuntosService(
      repo as unknown as PuntosRepositorio,
      transacciones as unknown as TransaccionesLegado,
      { ahora: () => new Date() },
      { ventaPosNativa } as never,
    );
    return { servicio, repo, transacciones };
  };

  it('apagado: llama al procedimiento', async () => {
    const { servicio, repo } = armar(false, []);
    await servicio.vencerTodos();
    expect(repo.actualizarVencidosConProcedimiento).toHaveBeenCalledTimes(1);
    expect(repo.recalcular).not.toHaveBeenCalled();
  });

  it('con VENTA_POS_NATIVA: lista antes de vencer, misma fecha, grupos de 500 en transacciones cortas', async () => {
    const clientes = Array.from({ length: 1001 }, (_, i) => i + 1);
    const { servicio, repo, transacciones } = armar(true, clientes);
    await servicio.vencerTodos();
    expect(repo.actualizarVencidosConProcedimiento).not.toHaveBeenCalled();
    expect(repo.clientesPorActualizar).toHaveBeenCalledWith(0, '2026-11-30');
    expect(transacciones.ejecutar).toHaveBeenCalledTimes(3);
    expect(repo.recalcular.mock.calls.map((c) => (c[1] as number[]).length)).toEqual([500, 500, 1]);
    expect(repo.recalcular.mock.calls.every((c) => c[0] === 'TX' && c[2] === '2026-11-30')).toBe(
      true,
    );
  });

  it('sin clientes por vencer no abre transacciones', async () => {
    const { servicio, transacciones } = armar(true, []);
    await servicio.vencerTodos();
    expect(transacciones.ejecutar).not.toHaveBeenCalled();
  });
});
