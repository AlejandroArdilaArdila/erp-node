import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { DotacionRepositorio } from './dotacion.repositorio.js';
import { DotacionService, MENSAJE_DOTACION_SIN_TABLAS } from './dotacion.service.js';
import type { InventarioDotacion } from './inventario-dotacion.js';

const admin = { id: 1, login: 'a', admin: true, entity: 1 } as unknown as UsuarioAutenticado;
const usuario = { id: 9, login: 'u', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

function crear(instalada = true) {
  const repo = {
    ejecutorLectura: () => 'db',
    instalada: vi.fn(async () => instalada),
    activoExiste: vi.fn(async () => true),
    actasDisponibles: vi.fn(async () => []),
    contratos: vi.fn(async () => []),
    usuariosActivos: vi.fn(async () => []),
  };
  const valores = new Map([['MAIN_MODULE_STOCK', '1']]);
  const constantes = {
    valores: vi.fn(async () => valores),
    guardar: vi.fn(async () => undefined),
  };
  const inventario = {
    bodegas: vi.fn(async () => [{ id: 1, label: 'PPAL' }]),
    causas: vi.fn(async () => [{ id: 'DOT', label: 'Dotación — 510530' }]),
  };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  };
  const reloj = { ahora: () => new Date(2026, 11, 9, 10, 0, 0) };
  const servicio = new DotacionService(
    repo as unknown as DotacionRepositorio,
    constantes as unknown as ConstantesService,
    inventario as unknown as InventarioDotacion,
    transacciones as unknown as TransaccionesLegado,
    reloj,
  );
  return { servicio, constantes, transacciones };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

const CONFIG = {
  activa: 1,
  forma: 'FISICA',
  tope_smmlv: 2,
  meses_minimos: 3,
  fechas: ['12-20', '04-30'],
  inventario: { activo: 1, fk_entrepot: 1, causa: 'DOT' },
};

describe('DotacionService', () => {
  it('la configuración es solo de administradores; sin tablas, 503', async () => {
    expect(await error(crear().servicio.config(usuario))).toEqual({
      status: 403,
      error: 'Solo un administrador puede cambiar la configuración de dotación.',
    });
    expect(await error(crear(false).servicio.config(admin))).toEqual({
      status: 503,
      error: MENSAJE_DOTACION_SIN_TABLAS,
    });
  });

  it('guardar configuración: valida todo antes de escribir (corrige Dolibarr: guardaba a medias)', async () => {
    const { servicio, constantes } = crear();
    expect(
      await error(
        servicio.guardarConfig(admin, { ...CONFIG, inventario: { activo: 1, fk_entrepot: 8 } }),
      ),
    ).toEqual({ status: 400, error: 'La bodega elegida no existe o está cerrada.' });
    expect(await error(servicio.guardarConfig(admin, { ...CONFIG, fechas: ['02-30'] }))).toEqual({
      status: 400,
      error: "La fecha límite '02-30' no es válida (mes-día).",
    });
    expect(constantes.guardar).not.toHaveBeenCalled();
  });

  it('guardar configuración válida: una sola transacción con todas las constantes', async () => {
    const { servicio, constantes, transacciones } = crear();
    const r = await servicio.guardarConfig(admin, CONFIG);
    expect(transacciones.ejecutar).toHaveBeenCalledTimes(1);
    const escritas = new Map(
      constantes.guardar.mock.calls.map((c) => {
        const [, k, v] = c as unknown as [unknown, string, string];
        return [k, v];
      }),
    );
    expect(escritas.get('NOMINA_DOTACION_FECHAS')).toBe('04-30,12-20');
    expect(escritas.get('NOMINA_DOTACION_STOCK')).toBe('1');
    expect(escritas.get('NOMINA_DOTACION_CAUSA_STOCK')).toBe('DOT');
    expect(r).toMatchObject({ status: 1 });
  });
});
