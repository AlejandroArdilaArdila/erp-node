import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { siguienteCodigo, type TerminalUsuario } from './terminal-usuario.repositorio.js';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { TerminalUsuarioService } from './terminal-usuario.service.js';

const AHORA = new Date(2026, 11, 1, 11, 0, 0);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };

const TERMINAL: TerminalUsuario = {
  id: 3,
  codigo: 'T03',
  nombre: 'Caja 3',
  idBodega: 2,
  datafonoCodigoTerminal: null,
  datafonoIdCajero: null,
  datafonoNumeroCaja: null,
  idResolucionFactura: 1,
  idResolucionPos: null,
  idResolucionBorrador: null,
  enUso: false,
  cerrada: false,
  creada: null,
  modificada: null,
};
const DATOS = { nombre: 'Caja 3', idBodega: 2, idResolucionFactura: 1 };

function crear(o: { terminal?: TerminalUsuario | null; consts?: Record<string, string> } = {}) {
  let terminal = o.terminal === undefined ? TERMINAL : o.terminal;
  const repo = {
    ejecutorLectura: vi.fn(() => 'DB'),
    deUsuario: vi.fn(async () => terminal),
    siguienteCodigo: vi.fn(async () => 'T10'),
    bodegas: vi.fn(async () => [{ id: 2, texto: 'Bodega Principal' }]),
    resoluciones: vi.fn(async (tipo: string) =>
      tipo === 'invoice' ? [{ id: 1, texto: 'MBOY' }] : [],
    ),
    bloquearFila: vi.fn(),
    actualizar: vi.fn(),
    idOcupado: vi.fn(async () => false),
    codigoEnUso: vi.fn(async () => false),
    crear: vi.fn(async (_tx: unknown, _a: unknown) => {
      terminal = { ...TERMINAL, id: 7, codigo: 'T10' };
    }),
    cambiarUso: vi.fn(),
    registrosHijos: vi.fn(async () => 0),
    eliminar: vi.fn(),
    paraPos: vi.fn(async () => ({ rowid: 7, code: 'T10' })),
    encolarEvento: vi.fn(),
  };
  const constantes = {
    valores: async (n: string[]) =>
      new Map(n.map((k) => [k, consts[k as keyof typeof consts] ?? ''])),
  };
  const reloj = { ahora: () => AHORA };
  const avisos = new AvisosPosService(
    repo as never,
    { usuarioPorApiKey: async (k: string) => (k === 'clave-wss' ? { id: 9 } : null) } as never,
    constantes as never,
    { wssUrl: 'http://wss.local' } as never,
    reloj,
  );
  const consts = { MAIN_MODULE_STOCK: '1', INTEGROSPOS_WSS_API_KEY: 'clave-wss', ...o.consts };
  const tx = { ejecutar: async (fn: (t: unknown) => unknown) => fn('TX') };
  const servicio = new TerminalUsuarioService(
    repo as never,
    {
      ...tx,
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    {
      nombresPorIds: async (ids: number[]) =>
        new Map(
          ids
            .filter((i) => i !== 404)
            .map((i) => [i, { id: i, login: `u${i}`, nombre: 'Ana', apellido: 'Gómez' }]),
        ),
    } as never,
    constantes as never,
    avisos,
    reloj,
  );
  return { servicio, repo };
}

describe('siguienteCodigo', () => {
  it.each([
    [['T01', 'T03', 'T09'], 'T10'],
    [['T09', 'T10'], 'T11'],
    [['CAJA007'], 'CAJA008'],
    [[], 'T01'],
    [['sin-numero'], 'T01'],
  ])('%j → %s', (codigos, esperado) => {
    expect(siguienteCodigo(codigos)).toBe(esperado);
  });
});

describe('TerminalUsuarioService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('consultar: nombre sugerido del usuario, bodega obligatoria con stock y modo simple', async () => {
    const { servicio } = crear({ terminal: null });
    const v = await servicio.consultar(admin, 5);
    expect(v).toMatchObject({
      modo: 'simple',
      terminal: null,
      codigoSugerido: 'T10',
      nombreSugerido: 'Ana Gómez',
      bodegaObligatoria: true,
    });
    await expect(servicio.consultar(admin, 404)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('crea con el id del usuario y el código siguiente, y avisa a los POS (encola si no lo recibió)', async () => {
    const fetchFalso = vi.fn(async () => ({
      json: async () => ({ ok: true, resultados: { enviados: [] } }),
    }));
    vi.stubGlobal('fetch', fetchFalso);
    const { servicio, repo } = crear({ terminal: null });
    await servicio.guardar(admin, 7, DATOS);
    expect(repo.crear.mock.calls[0][1]).toMatchObject({ idUsuario: 7, codigo: 'T10', idAutor: 1 });
    await vi.waitFor(() => expect(repo.encolarEvento).toHaveBeenCalled());
    const [url, opciones] = fetchFalso.mock.calls[0] as unknown as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe('http://wss.local/wss/emitir-evento');
    expect(opciones.headers['x-api-key']).toBe('clave-wss');
    const cuerpo = JSON.parse(opciones.body) as {
      usuarios: number[];
      evento: string;
      datos: { type: string; mensaje: string };
    };
    expect(cuerpo).toMatchObject({
      usuarios: [9],
      evento: 'TerminalCambiada',
      datos: { type: 'create' },
    });
    expect(cuerpo.datos.mensaje).toBe(
      'Terminal creada: <b>Caja 3</b> — <i>T10</i> — Cajero: Ana Gómez',
    );
    expect(repo.encolarEvento.mock.calls[0][0]).toMatchObject({
      idUsuario: 9,
      tipo: 'create',
      vence: '2026-12-03 11:00:00',
    });
  });

  it('si el destinatario lo recibió en tiempo real, no se encola', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({ ok: true, resultados: { enviados: ['9'] } }) })),
    );
    const { servicio, repo } = crear();
    await servicio.guardar(admin, 3, DATOS);
    await new Promise((r) => setTimeout(r, 10));
    expect(repo.actualizar).toHaveBeenCalledWith(
      'TX',
      3,
      expect.objectContaining({ nombre: 'Caja 3' }),
      1,
      '2026-12-01 11:00:00',
    );
    expect(repo.encolarEvento).not.toHaveBeenCalled();
  });

  it('sin el WSS disponible la operación igual se guarda y el evento queda en cola', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('caído'))),
    );
    const { servicio, repo } = crear();
    await expect(servicio.guardar(admin, 3, DATOS)).resolves.toBeDefined();
    await vi.waitFor(() => expect(repo.encolarEvento).toHaveBeenCalled());
  });

  it('validaciones: bodega obligatoria, opciones existentes y longitud del datáfono', async () => {
    const { servicio, repo } = crear();
    for (const malo of [
      { nombre: 'Caja', idBodega: null },
      { nombre: 'Caja', idBodega: 99 },
      { ...DATOS, idResolucionPos: 5 },
      { ...DATOS, datafonoNumeroCaja: '12345678901' },
      { ...DATOS, nombre: '' },
    ]) {
      await expect(servicio.guardar(admin, 3, malo)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(repo.actualizar).not.toHaveBeenCalled();
  });

  it('en uso: no se edita ni elimina; con registros no se elimina', async () => {
    const usada = crear({ terminal: { ...TERMINAL, enUso: true } });
    await expect(usada.servicio.guardar(admin, 3, DATOS)).rejects.toBeInstanceOf(ConflictException);
    await expect(usada.servicio.eliminar(admin, 3)).rejects.toBeInstanceOf(ConflictException);
    const conHijos = crear();
    conHijos.repo.registrosHijos.mockResolvedValueOnce(4);
    await expect(conHijos.servicio.eliminar(admin, 3)).rejects.toMatchObject({
      response: {
        error:
          'La terminal tiene 4 registros (tickets, facturas, cierres o movimientos) y no se puede eliminar.',
      },
    });
    expect(conHijos.repo.eliminar).not.toHaveBeenCalled();
  });

  it('con sucursales o selección de caja no se edita aquí', async () => {
    const { servicio } = crear({ consts: { SUCURSALES: '1' } });
    expect((await servicio.consultar(admin, 3)).modo).toBe('sucursales');
    await expect(servicio.guardar(admin, 3, DATOS)).rejects.toBeInstanceOf(ConflictException);
  });

  it('id ocupado por la terminal de otro usuario: 409', async () => {
    const { servicio, repo } = crear({ terminal: null });
    repo.idOcupado.mockResolvedValueOnce(true);
    await expect(servicio.guardar(admin, 7, DATOS)).rejects.toBeInstanceOf(ConflictException);
    expect(repo.crear).not.toHaveBeenCalled();
  });

  it('bloquear y liberar solo si cambia', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({ ok: true, resultados: { enviados: ['9'] } }) })),
    );
    const { servicio, repo } = crear();
    await servicio.cambiarUso(admin, 3, false);
    expect(repo.cambiarUso).not.toHaveBeenCalled();
    await servicio.cambiarUso(admin, 3, true);
    expect(repo.cambiarUso).toHaveBeenCalledWith('TX', 3, true, 1);
  });
});
