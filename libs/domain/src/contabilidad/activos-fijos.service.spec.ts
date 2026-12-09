import { describe, expect, it, vi } from 'vitest';
import type { ActivoGuardado } from './activos-fijos.repositorio.js';
import { ActivosFijosService } from './activos-fijos.service.js';

const actor = { id: 7, entity: 1 } as never;
/** Texto { error } de la excepción HTTP. */
const error = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: { getResponse(): { error: string } }) => e.getResponse().error,
  );

const ENTRADA = {
  label: 'Portátil',
  vidaUtil: 36,
  valor: '3600000',
  fechaIngreso: '2025-03-10',
  cuentaActivo: '15280501',
  cuentaDepAcumulada: '15922001',
  cuentaGasto: '51602001',
  metodo: 'linea_recta',
  esComputo: true,
};

const guardado = (extra: Partial<ActivoGuardado> = {}): ActivoGuardado => ({
  id: 5,
  ref: 'AF0325-0000001',
  label: 'Portátil',
  descripcion: '',
  fechaIngreso: '2025-03-10',
  vidaUtil: 36,
  valor: '3600000.00',
  salvamento: '0.00',
  idResponsable: null,
  idUbicacion: 3,
  idCentroCosto: null,
  cuentaActivo: '15280501',
  cuentaDepAcumulada: '15922001',
  cuentaGasto: '51602001',
  esVehiculo: 0,
  idVehiculo: 0,
  esInmueble: 0,
  idInmueble: 0,
  aplicaPoliza: 0,
  idPoliza: 0,
  esMaquinaria: 0,
  esComputo: 1,
  metodo: 'linea_recta',
  capacidad: null,
  unidad: null,
  fechaInicioDeprec: null,
  estado: 1,
  ...extra,
});

function servicio(
  o: {
    mascara?: string;
    uso?: { periodos: number; contabilizados: number; conUnidades: number };
    cuentas?: Map<string, { nombre: string; activa: boolean; conHijas: boolean }>;
  } = {},
) {
  const repo = {
    activo: vi.fn(() => Promise.resolve(guardado())),
    foto: vi.fn(() => Promise.resolve(null)),
    usoCronograma: vi.fn(() =>
      Promise.resolve(o.uso ?? { periodos: 36, contabilizados: 0, conUnidades: 0 }),
    ),
    existe: vi.fn(() => Promise.resolve(true)),
    refs: vi.fn(() => Promise.resolve(['AF1226-0000004'])),
    insertar: vi.fn(() => Promise.resolve(5)),
    actualizar: vi.fn(),
    reemplazarCronograma: vi.fn(),
    auditoria: vi.fn(),
  };
  const dep = {
    cronograma: vi.fn(() => Promise.resolve([])),
    asientosPorCuenta: vi.fn(() => Promise.resolve([])),
  };
  const notas = {
    cuentas: vi.fn(() =>
      Promise.resolve(
        o.cuentas ??
          new Map(
            ['15280501', '15922001', '51602001'].map((c) => [
              c,
              { nombre: c, activa: true, conHijas: false },
            ]),
          ),
      ),
    ),
  };
  const constantes = {
    valores: vi.fn(() =>
      Promise.resolve(
        new Map([['INTEGROS_ACTIVOSFIJOS_MASCARA', o.mascara ?? 'AF{mm}{yy}-{0000000}']]),
      ),
    ),
  };
  const tx = {
    ejecutar: (f: (t: unknown) => unknown) => f({}),
    ejecutarConBloqueo: (_n: string, f: (t: unknown) => unknown) => f({}),
  };
  const s = new ActivosFijosService(
    repo as never,
    dep as never,
    notas as never,
    constantes as never,
    tx as never,
    { ahora: () => new Date('2026-12-07T10:00:00') },
  );
  return { s, repo };
}

describe('ActivosFijosService.crear', () => {
  it('referencia con la máscara, cronograma y auditoría en la misma transacción', async () => {
    const { s, repo } = servicio();
    const r = await s.crear(actor, ENTRADA);
    expect(repo.insertar).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ ref: 'AF1226-0000005', valor: '3600000' }),
    );
    const periodos = (
      repo.reemplazarCronograma.mock.calls[0] as unknown as [unknown, { periodos: unknown[] }]
    )[1].periodos;
    expect(periodos).toHaveLength(36);
    expect(repo.auditoria).not.toHaveBeenCalled(); // la foto falsa no cambia
    expect(r.mensaje).toMatch(/creado/);
  });

  it('sin máscara no crea nada', async () => {
    const { s, repo } = servicio({ mascara: '' });
    expect(await error(s.crear(actor, ENTRADA))).toMatch(/numeración/);
    expect(repo.insertar).not.toHaveBeenCalled();
  });

  it('Corrige integros: cuenta con subcuentas o salvamento mayor que el costo, antes de escribir', async () => {
    const { s, repo } = servicio({
      cuentas: new Map([
        ['15280501', { nombre: 'X', activa: true, conHijas: true }],
        ['15922001', { nombre: 'Y', activa: true, conHijas: false }],
        ['51602001', { nombre: 'Z', activa: true, conHijas: false }],
      ]),
    });
    expect(await error(s.crear(actor, ENTRADA))).toMatch(/subcuentas/);
    const otro = servicio();
    expect(await error(otro.s.crear(actor, { ...ENTRADA, salvamento: '4000000' }))).toMatch(
      /salvamento/,
    );
    expect(repo.insertar).not.toHaveBeenCalled();
    expect(otro.repo.insertar).not.toHaveBeenCalled();
  });
});

describe('ActivosFijosService.actualizar', () => {
  it('sin cambios en lo que define la depreciación no regenera el cronograma', async () => {
    const { s, repo } = servicio();
    const r = await s.actualizar(actor, 5, { ...ENTRADA, label: 'Portátil gerencia' });
    expect(repo.actualizar).toHaveBeenCalled();
    expect(repo.reemplazarCronograma).not.toHaveBeenCalled();
    expect(r.mensaje).toBe('Activo fijo actualizado.');
  });

  it('cambia la vida útil: regenera', async () => {
    const { s, repo } = servicio();
    await s.actualizar(actor, 5, { ...ENTRADA, vidaUtil: 48 });
    expect(repo.reemplazarCronograma).toHaveBeenCalled();
  });

  it('Corrige integros: con cuotas contabilizadas no deja cambiar la depreciación', async () => {
    const { s, repo } = servicio({ uso: { periodos: 36, contabilizados: 2, conUnidades: 0 } });
    expect(await error(s.actualizar(actor, 5, { ...ENTRADA, valor: '4000000' }))).toMatch(
      /contabilizada/,
    );
    expect(repo.actualizar).not.toHaveBeenCalled();
    // Sí deja cambiar el nombre o las cuentas.
    await s.actualizar(actor, 5, { ...ENTRADA, label: 'Otro nombre' });
    expect(repo.actualizar).toHaveBeenCalled();
    expect(repo.reemplazarCronograma).not.toHaveBeenCalled();
  });
});
