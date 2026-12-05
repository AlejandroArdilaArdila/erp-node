import { BadRequestException, ConflictException } from '@nestjs/common';
import { dineroAuditoria, diferenciasCuenta, fotoCuenta } from './bancos-auditoria.js';
import { BancosEdicionService } from './bancos-edicion.service.js';

const actor = { id: 1, login: 'ana', nombre: 'Ana', admin: false, entity: 1 };
const datos = {
  ref: 'BANCO 1/A',
  etiqueta: 'Banco',
  tipo: 0,
  idPais: 70,
  uso: 3,
  saldoInicial: '100,5',
  fechaSaldo: '2026-12-01',
};

function crear(o: { usos?: string[]; usadaComo?: boolean; etiquetaUsada?: boolean } = {}) {
  const repo = {
    refUsada: vi.fn(async () => false),
    etiquetaUsada: vi.fn(async () => o.etiquetaUsada ?? false),
    existe: vi.fn(async () => true),
    categoriasValidas: vi.fn(async () => []),
    insertar: vi.fn(async () => 20),
    saldoInicial: vi.fn(),
    guardarExtras: vi.fn(),
    ponerCategorias: vi.fn(),
    datosFoto: vi.fn(async () => null),
    registrarAuditoria: vi.fn(),
    cuenta: vi.fn(async () => ({
      fila: { ref: 'BANCO_1_A', tipo_cuenta: '3', clos: '0' },
      categorias: [],
    })),
    usadaComo: vi.fn(async () => o.usadaComo ?? false),
    actualizar: vi.fn(),
    usos: vi.fn(async () => o.usos ?? []),
    eliminar: vi.fn(),
    estado: vi.fn(),
  };
  const s = new BancosEdicionService(
    repo as never,
    {
      ejecutar: async (fn: (t: unknown) => unknown) => fn('TX'),
      ejecutarConBloqueo: async (_n: string, fn: (t: unknown) => unknown) => fn('TX'),
    } as never,
    { valores: async () => new Map() } as never,
    { listar: async () => ({ documentos: [] }) } as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { s, repo };
}
const error = async (p: Promise<unknown>) => p.then(() => null).catch((e: unknown) => e);

describe('BancosEdicionService', () => {
  it('crear: referencia como dol_string_nospecial y saldo inicial "(Balance inicial)"', async () => {
    const { s, repo } = crear();
    expect(await s.crear(actor, datos)).toEqual({ id: 20 });
    expect(repo.insertar).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({ ref: 'BANCO_1_A', clos: 0, rappro: 1 }),
      1,
      1,
      '2026-12-02 10:00:00',
    );
    expect(repo.saldoInicial).toHaveBeenCalledWith('TX', {
      id: 20,
      monto: '100.5',
      fecha: '2026-12-01',
      etiqueta: '(Balance inicial)',
      idUsuario: 1,
      ahora: '2026-12-02 10:00:00',
    });
  });

  it('validaciones: fecha del saldo, sitio web http(s), nombre repetido', async () => {
    expect(await error(crear().s.crear(actor, { ...datos, fechaSaldo: null }))).toBeInstanceOf(
      BadRequestException,
    );
    expect(
      await error(crear().s.crear(actor, { ...datos, url: 'javascript:alert(1)' })),
    ).toBeInstanceOf(BadRequestException);
    expect(await error(crear({ etiquetaUsada: true }).s.crear(actor, datos))).toBeInstanceOf(
      ConflictException,
    );
  });

  it('editar: regla de integros del uso con documentos del otro tipo', async () => {
    const { s, repo } = crear({ usadaComo: true });
    const e = (await error(s.editar(actor, 5, { ...datos, uso: 2 }))) as ConflictException;
    expect(JSON.stringify(e.getResponse())).toContain('documentos de tipo ingreso');
    expect(repo.actualizar).not.toHaveBeenCalled();
  });

  it('eliminar: en uso → 409 con dónde; sin uso, borra', async () => {
    const usada = crear({ usos: ['1 movimiento(s) bancario(s)', 'recibos de caja'] });
    const e = (await error(usada.s.eliminar(actor, 5))) as ConflictException;
    expect(JSON.stringify(e.getResponse())).toContain('recibos de caja');
    expect(usada.repo.eliminar).not.toHaveBeenCalled();
    const libre = crear();
    await libre.s.eliminar(actor, 5);
    expect(libre.repo.eliminar).toHaveBeenCalledWith('TX', 5);
  });

  it('foto y diferencias de la auditoría (formato de integros)', () => {
    expect(dineroAuditoria('1500000')).toBe('1.500.000,00');
    expect(dineroAuditoria('0')).toBe('0,00');
    const antes = fotoCuenta(null);
    const despues = fotoCuenta({
      fila: { ref: 'X', label: 'Caja', courant: '2', clos: '-1', rappro: '1', tipo_cuenta: '1' },
      categorias: ['b', 'A'],
    });
    const cambios = diferenciasCuenta(antes, despues);
    expect(cambios.find((c) => c.campo === 'clos')?.despues).toBe('Deshabilitada');
    expect(cambios.find((c) => c.campo === 'options_tipo_cuenta')?.despues).toBe('Ingreso');
    expect(cambios.find((c) => c.campo === 'categorias')?.despues).toBe('A, b');
  });
});
