import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { PeriodoDepreciacion, ValoresUnidades } from './depreciaciones.reglas.js';
import type { ActivoDepreciable, ActivoResumen } from './depreciaciones.repositorio.js';
import { DepreciacionesService } from './depreciaciones.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

const ACTIVO: ActivoDepreciable = {
  id: 3,
  ref: 'AF-003',
  label: 'Camión',
  metodo: 'linea_recta',
  unidadProduccion: '',
  capacidad: null,
  costo: '1200.00',
  salvamento: '0.00',
  cuentaGasto: '516015',
  cuentaActivo: '159205',
  idCentroCosto: 4,
};

function cuota(periodo: number, o: Partial<PeriodoDepreciacion> = {}): PeriodoDepreciacion {
  const mes = String(periodo).padStart(2, '0');
  return {
    id: 100 + periodo,
    periodo,
    fechaInicio: `2025-${mes}-01`,
    fechaFin: `2025-${mes}-28`,
    valorLibrosInicio: null,
    depreciacionPeriodo: '100.00',
    depreciacionAcumulada: null,
    valorLibrosFin: null,
    tasa: null,
    unidades: null,
    estado: 0,
    ...o,
  };
}

interface Opciones {
  activo?: Partial<ActivoDepreciable> | null;
  cuotas?: PeriodoDepreciacion[];
  rangos?: string | null;
  constantes?: Record<string, string>;
  puc?: string[];
  resumen?: ActivoResumen[];
}

function crear(o: Opciones = {}) {
  const activo = o.activo === null ? null : { ...ACTIVO, ...o.activo };
  const cuotas = o.cuotas ?? [cuota(1), cuota(2), cuota(3)];
  const asientos: Array<{ idPeriodo: number; a: Record<string, unknown> }> = [];
  const auditoria: unknown[] = [];
  const unidades: unknown[] = [];
  const repo = {
    resumenHasta: vi.fn().mockResolvedValue(o.resumen ?? []),
    resumenAnio: vi.fn().mockResolvedValue(o.resumen ?? []),
    resumenAnios: vi.fn().mockResolvedValue([]),
    activo: vi.fn(async (_e: number, id: number) => (activo && id === activo.id ? activo : null)),
    activoDePeriodo: vi.fn(async (_e: number, id: number) =>
      activo && cuotas.some((c) => c.id === id) ? activo.id : null,
    ),
    cronograma: vi.fn(async () => cuotas.map((c) => ({ ...c }))),
    asientosPorCuenta: vi.fn(async (ids: number[]) =>
      ids.length
        ? [{ cuenta: '516015', nombre: 'Gasto', debito: '100', credito: '0', lineas: ids.length }]
        : [],
    ),
    fechasAsiento: vi.fn(async (id: number) =>
      asientos.some((x) => x.idPeriodo === id) ? [cuotas.find((c) => c.id === id)?.fechaFin] : [],
    ),
    cambiarEstado: vi.fn(async (_tx: unknown, id: number, de: number, a: number) => {
      const c = cuotas.find((x) => x.id === id);
      if (!c || c.estado !== de) return false;
      c.estado = a;
      return true;
    }),
    insertarAsiento: vi.fn(
      async (_tx: unknown, a: Record<string, unknown> & { idPeriodo: number }) => {
        asientos.push({ idPeriodo: a.idPeriodo, a });
      },
    ),
    borrarAsiento: vi.fn(async (_tx: unknown, id: number) => {
      const i = asientos.findIndex((x) => x.idPeriodo === id);
      if (i >= 0) asientos.splice(i, 1);
    }),
    guardarValores: vi.fn(async (_tx: unknown, vs: ValoresUnidades[]) => {
      for (const v of vs) {
        const c = cuotas.find((x) => x.id === v.id);
        if (!c) continue;
        Object.assign(c, {
          unidades: v.unidades,
          depreciacionPeriodo: v.depreciacionPeriodo,
          depreciacionAcumulada: v.depreciacionAcumulada,
          valorLibrosInicio: v.valorLibrosInicio,
          valorLibrosFin: v.valorLibrosFin,
        });
      }
    }),
    registrarUnidades: vi.fn(async (_tx: unknown, r: unknown) => {
      unidades.push(r);
    }),
    registrarAuditoria: vi.fn(async (_tx: unknown, a: unknown) => {
      auditoria.push(a);
    }),
  };
  const puc = o.puc ?? ['516015', '159205'];
  const notasRepo = {
    cuentas: vi.fn(
      async (cs: string[]) =>
        new Map(
          cs
            .filter((c) => puc.includes(c))
            .map((c) => [c, { nombre: `CUENTA ${c}`, activa: true, conHijas: false }]),
        ),
    ),
  };
  const periodos = {
    validarFecha: vi.fn(async (_e: number, fecha: string) =>
      o.rangos && fecha.startsWith(o.rangos) ? `El periodo ${o.rangos} está cerrado.` : null,
    ),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const constantes: Record<string, string> = { MAIN_INFO_COSTCENTER: '1', ...o.constantes };
  const cons = {
    valores: vi.fn(
      async (ns: string[]) =>
        new Map(ns.filter((n) => n in constantes).map((n) => [n, constantes[n] ?? ''])),
    ),
  };
  const tx = {};
  const transacciones = { ejecutar: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)) };
  const reloj = { ahora: () => new Date(2026, 11, 7, 10, 0, 0) };
  const servicio = new DepreciacionesService(
    repo as never,
    notasRepo as never,
    periodos as never,
    cons as never,
    transacciones as never,
    reloj,
  );
  return { servicio, repo, cuotas, asientos, auditoria, unidades, periodos };
}

describe('DepreciacionesService lecturas', () => {
  const fila: ActivoResumen = {
    id: 3,
    ref: 'AF-003',
    label: 'Camión',
    metodo: 'suma_digitos',
    unidadProduccion: '',
    total: 12,
    pendientes: 4,
    contabilizados: 8,
    montoPendiente: '400.10000000',
    montoContabilizado: '800.2',
  };

  it('vista previa con estado, método y totales en decimal', async () => {
    const { servicio, repo } = crear({
      resumen: [fila, { ...fila, id: 4, pendientes: 0, montoPendiente: '0' }],
    });
    const r = await servicio.vistaPrevia(actor, '2025');
    expect(repo.resumenHasta).toHaveBeenCalledWith(1, '2025-12-31');
    expect(r.activos[0]).toMatchObject({
      metodoTexto: 'Suma dígitos',
      estado: 'parcial',
      montoPendiente: '400.10',
      montoContabilizado: '800.20',
    });
    expect(r.activos[1]?.estado).toBe('completo');
    expect(r.resumen).toEqual({
      activos: 2,
      total: '2000.50',
      contabilizado: '1600.40',
      pendiente: '400.10',
    });
  });

  it('historial: un año pasado sin contabilizar queda omitido', async () => {
    const { servicio } = crear({ resumen: [{ ...fila, contabilizados: 0 }] });
    const r = await servicio.historial(actor, 2024);
    expect(r.anioYaPaso).toBe(true);
    expect(r.activos[0]?.estado).toBe('omitido');
  });

  it('año inválido', async () => {
    const { servicio } = crear();
    await expect(servicio.vistaPrevia(actor, 'abc')).rejects.toMatchObject(error(/anio/));
  });

  it('cronograma del año con las acciones calculadas sobre todo el cronograma', async () => {
    const { servicio } = crear({
      cuotas: [
        cuota(1, { estado: 1, fechaFin: '2024-12-31' }),
        cuota(2, { fechaFin: '2025-01-31' }),
        cuota(3, { fechaFin: '2025-02-28' }),
      ],
    });
    const r = await servicio.cronograma(actor, 3, 2025);
    expect(r.periodos.map((p) => [p.id, p.puedeContabilizar, p.puedeRevertir])).toEqual([
      [102, true, false],
      [103, false, false],
    ]);
    expect(r.siguiente).toEqual({ id: 102, periodo: 2, fechaFin: '2025-01-31' });
    expect(r.ultima).toEqual({ id: 101, periodo: 1, fechaFin: '2024-12-31' });
    expect(r.sinUnidades).toBeNull();
    const r24 = await servicio.cronograma(actor, 3, 2024);
    expect(r24.periodos[0]).toMatchObject({ id: 101, puedeRevertir: true });
  });

  it('cronograma de un activo de otra entidad: 404', async () => {
    const { servicio } = crear();
    await expect(servicio.cronograma(actor, 99, 2025)).rejects.toMatchObject(
      error(/no encontrado/),
    );
  });
});

describe('DepreciacionesService.contabilizar', () => {
  it('asiento de la cuota con fecha de fin, centro de costo en el gasto y auditoría', async () => {
    const { servicio, asientos, cuotas, auditoria } = crear();
    const r = await servicio.contabilizar(actor, 101);
    expect(r.mensaje).toBe('Período 1 contabilizado correctamente.');
    expect(cuotas[0]?.estado).toBe(1);
    expect(asientos[0]?.a).toMatchObject({
      entidad: 1,
      fecha: '2025-01-28',
      ref: 'PTE-25-01-0003',
      concepto: 'Deprec. período 1 — AF-003 Camión',
      monto: '100.00',
      gasto: { cuenta: '516015', nombre: 'CUENTA 516015', idCentroCosto: 4 },
      activo: { cuenta: '159205', nombre: 'CUENTA 159205' },
    });
    expect(auditoria).toHaveLength(1);
  });

  it('sin centros de costo activos el gasto va sin centro', async () => {
    const { servicio, asientos } = crear({ constantes: { MAIN_INFO_COSTCENTER: '0' } });
    await servicio.contabilizar(actor, 101);
    expect(asientos[0]?.a).toMatchObject({ gasto: { idCentroCosto: null } });
  });

  it('en orden: no deja saltarse cuotas (corrige integros)', async () => {
    const { servicio, asientos } = crear();
    await expect(servicio.contabilizar(actor, 102)).rejects.toMatchObject(
      error(/primero el período 1/),
    );
    expect(asientos).toHaveLength(0);
  });

  it('dos veces la misma cuota: la segunda falla sin otro asiento', async () => {
    const { servicio, asientos } = crear();
    await servicio.contabilizar(actor, 101);
    await expect(servicio.contabilizar(actor, 101)).rejects.toMatchObject(
      error(/ya fue contabilizado/),
    );
    expect(asientos).toHaveLength(1);
  });

  it('cuota sin monto (por producción sin unidades)', async () => {
    const { servicio } = crear({ cuotas: [cuota(1, { depreciacionPeriodo: null })] });
    await expect(servicio.contabilizar(actor, 101)).rejects.toMatchObject(
      error(/unidades de producción/),
    );
  });

  it('periodo cerrado', async () => {
    const { servicio, asientos } = crear({ rangos: '2025-01' });
    await expect(servicio.contabilizar(actor, 101)).rejects.toMatchObject(error(/cerrado/));
    expect(asientos).toHaveLength(0);
  });

  it('cuentas del activo: sin configurar o fuera del plan de cuentas', async () => {
    const a = crear({ activo: { cuentaGasto: '' } });
    await expect(a.servicio.contabilizar(actor, 101)).rejects.toMatchObject(
      error(/cuenta de gasto/),
    );
    const b = crear({ puc: ['516015'] });
    await expect(b.servicio.contabilizar(actor, 101)).rejects.toMatchObject(
      error(/159205.*plan de cuentas/),
    );
  });

  it('cuota de otra entidad: 404', async () => {
    const { servicio } = crear({ activo: null });
    await expect(servicio.contabilizar(actor, 101)).rejects.toMatchObject(
      error(/Período no encontrado/),
    );
  });
});

describe('DepreciacionesService.revertir', () => {
  it('borra el asiento de la última contabilizada', async () => {
    const { servicio, asientos, cuotas } = crear();
    await servicio.contabilizar(actor, 101);
    await servicio.contabilizar(actor, 102);
    await expect(servicio.revertir(actor, 101)).rejects.toMatchObject(
      error(/existen 1 período\(s\) posteriores/),
    );
    await servicio.revertir(actor, 102);
    expect(cuotas[1]?.estado).toBe(0);
    expect(asientos.map((x) => x.idPeriodo)).toEqual([101]);
  });

  it('no contabilizada', async () => {
    const { servicio } = crear();
    await expect(servicio.revertir(actor, 101)).rejects.toMatchObject(
      error(/no está contabilizado/),
    );
  });

  it('periodo cerrado (integros borraba el asiento igual si no había trigger)', async () => {
    const { servicio, asientos } = crear({ cuotas: [cuota(1, { estado: 1 })], rangos: '2025-01' });
    await expect(servicio.revertir(actor, 101)).rejects.toMatchObject(error(/cerrado/));
    expect(asientos).toHaveLength(0);
  });
});

describe('DepreciacionesService.guardarUnidades', () => {
  const porProduccion = { metodo: 'por_produccion', costo: '1000.00', salvamento: '100.00' };
  const cuotasPP = () => [
    cuota(1, { tasa: '9.00000000', depreciacionPeriodo: null }),
    cuota(2, { tasa: '9.00000000', depreciacionPeriodo: null }),
  ];

  it('calcula la cuota, registra las unidades y audita', async () => {
    const { servicio, unidades, auditoria } = crear({ activo: porProduccion, cuotas: cuotasPP() });
    const r = await servicio.guardarUnidades(actor, 101, {
      unidades: '10.5',
      descripcion: ' turno ',
    });
    expect(r.periodo).toMatchObject({
      unidades: '10.5',
      depreciacionPeriodo: '94.50',
      valorLibrosInicio: '1000.00',
      valorLibrosFin: '905.50',
    });
    expect(unidades[0]).toMatchObject({
      idActivo: 3,
      idPeriodo: 101,
      fecha: '2025-01-28',
      unidades: '10.5',
      descripcion: 'turno',
    });
    expect(auditoria).toHaveLength(1);
  });

  it('activo que no es por producción (integros lo permitía y pisaba el cronograma)', async () => {
    const { servicio } = crear({ cuotas: cuotasPP() });
    await expect(servicio.guardarUnidades(actor, 101, { unidades: 3 })).rejects.toMatchObject(
      error(/no se deprecia por producción/),
    );
  });

  it('valida las unidades', async () => {
    const { servicio } = crear({ activo: porProduccion, cuotas: cuotasPP() });
    await expect(servicio.guardarUnidades(actor, 101, { unidades: 0 })).rejects.toMatchObject(
      error(/mayores que cero/),
    );
    await expect(servicio.guardarUnidades(actor, 101, { unidades: '-2' })).rejects.toMatchObject(
      error(/unidades/),
    );
    await expect(servicio.guardarUnidades(actor, 102, { unidades: 2 })).rejects.toMatchObject(
      error(/primero las unidades del período 1/),
    );
  });
});
