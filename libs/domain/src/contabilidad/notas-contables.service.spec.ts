import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { LineaNota } from './notas-contables.reglas.js';
import type { CabeceraNota } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
/** El cuerpo { error } de la excepción de Nest. */
const error = (r: RegExp) => ({ response: { error: expect.stringMatching(r) as unknown } });

interface Opciones {
  origen?: string | null;
  vinculos?: Partial<Record<'conciliacion' | 'pagos' | 'anticipos' | 'cruces' | 'banco', number>>;
  periodoCerrado?: boolean;
  mascara?: string;
  refs?: string[];
}

function crear(o: Opciones = {}) {
  const notas = new Map<number, CabeceraNota>();
  const lineas = new Map<number, LineaNota[]>();
  const asientos = new Map<number, Array<{ debito: string; credito: string; fecha: string }>>();
  const refs = [...(o.refs ?? [])];
  let siguiente = 1;
  const repo = {
    cabecera: vi.fn(async (id: number) => notas.get(id) ?? null),
    lineas: vi.fn(async (id: number) => lineas.get(id) ?? []),
    cuentas: vi.fn(
      async (codigos: string[]) =>
        new Map(
          codigos
            .filter((c) => c !== '99999999')
            .map((c) => [
              c,
              { nombre: `CUENTA ${c}`, activa: c !== '11111111', conHijas: c === '5110' },
            ]),
        ),
    ),
    cuentasDeBancos: vi.fn(
      async (codigos: string[]) =>
        new Map(codigos.filter((c) => c === '11100501').map((c) => [c, 'Bancolombia'])),
    ),
    terceroExiste: vi.fn(async (_t: number, id: number) => id !== 404),
    centroExiste: vi.fn().mockResolvedValue(true),
    codigosCliente: vi.fn().mockResolvedValue(new Map([[5, 'CL0005']])),
    insertarNota: vi.fn(async (_tx: unknown, a: { fecha: string; observacion: string }) => {
      const id = siguiente++;
      notas.set(id, {
        id,
        ref: `(PROV${id})`,
        estado: 0,
        fecha: a.fecha,
        origen: o.origen ?? null,
        observacion: a.observacion,
        total: '0',
        creador: null,
        fechaCreacion: null,
        modificador: null,
        fechaModificacion: null,
        idTipoNota: null,
        tipoNotaEtiqueta: null,
        periodoInicio: null,
        periodoFin: null,
      });
      return id;
    }),
    actualizarNota: vi.fn(async (_tx: unknown, id: number, a: { fecha: string }) => {
      notas.set(id, { ...notas.get(id)!, fecha: a.fecha });
    }),
    reemplazarLineas: vi.fn(async (_tx: unknown, id: number, ls: LineaNota[]) => {
      lineas.set(id, ls);
    }),
    cambiarEstado: vi.fn(async (_tx: unknown, id: number, a: { estado: number; ref?: string }) => {
      const n = notas.get(id)!;
      notas.set(id, { ...n, estado: a.estado, ref: a.ref ?? n.ref });
      if (a.ref) refs.push(a.ref);
    }),
    refsNota: vi.fn(async () => refs),
    vinculos: vi.fn(async () => ({
      conciliacion: 0,
      pagos: 0,
      anticipos: 0,
      cruces: 0,
      banco: 0,
      ...o.vinculos,
    })),
    asiento: vi.fn(
      async (_tx: unknown, a: { idNota: number; fecha: string; lineas: LineaNota[] }) => {
        asientos.set(
          a.idNota,
          a.lineas.map((l) => ({ debito: l.debito, credito: l.credito, fecha: a.fecha })),
        );
      },
    ),
    fechasAsiento: vi.fn(async (_tx: unknown, id: number) =>
      (asientos.get(id) ?? []).map((x) => x.fecha.slice(0, 10)),
    ),
    borrarAsiento: vi.fn(async (_tx: unknown, id: number) => {
      asientos.delete(id);
    }),
    asientoContrario: vi.fn(),
    liberarInventario: vi.fn(),
    asientosPorCuenta: vi.fn().mockResolvedValue([]),
    registrarAuditoria: vi.fn(),
  };
  const periodos = {
    validarFecha: vi.fn().mockResolvedValue(null),
    fechaParaContabilizar: vi.fn(async (_tx: unknown, _e: number, fecha: string) => ({
      fecha,
      original: null,
    })),
    asientoCerrado: vi.fn(async (_e: number, fechas: string[]) =>
      o.periodoCerrado && fechas.length > 0
        ? { fecha: fechas[0], idBloqueo: 3, periodo: 'noviembre de 2026' }
        : null,
    ),
    anotarReversa: vi.fn(),
    mensajeDesdeError: vi.fn().mockResolvedValue(null),
  };
  const constantes = {
    valores: vi.fn(
      async () =>
        new Map([
          ['INTEGROS_NOTACONTABLE_MASCARA', o.mascara ?? 'NC{mm}{yy}-{0000000}'],
          ['MAIN_INFO_SOCIETE_NOM', 'MERCABOY'],
        ]),
    ),
  };
  const tx = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  const s = new NotasContablesService(
    repo as never,
    periodos as never,
    constantes as never,
    { ...tx, ejecutarConBloqueo: (_c: string, fn: (t: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 6, 10, 0, 0) },
  );
  return { s, repo, periodos, notas, asientos };
}

const linea = (extra: Record<string, unknown> = {}) => ({
  cuenta: '51101001',
  tipoTercero: 2,
  idTercero: 5,
  detalle: 'Ajuste',
  descripcion: 'Ajuste de prueba',
  debito: '1500',
  credito: '',
  ...extra,
});
const nota = (lineas = [linea(), linea({ cuenta: '23359501', debito: '', credito: '1500' })]) => ({
  fecha: '2026-11-15',
  observacion: 'Prueba',
  lineas,
});

describe('NotasContablesService', () => {
  it('guarda un borrador provisional con auditoría', async () => {
    const { s, repo } = crear();
    const n = await s.guardar(actor, null, nota());
    expect(n.ref).toBe('(PROV1)');
    expect(n.estado).toBe(0);
    expect(n.lineas[0]?.debito).toBe('1500.00');
    expect(repo.registrarAuditoria).toHaveBeenCalledTimes(1);
  });

  it('valida las líneas en el servidor', async () => {
    const { s } = crear();
    const casos = [
      linea({ cuenta: '99999999' }),
      linea({ cuenta: '11111111' }),
      linea({ cuenta: '5110' }),
      linea({ cuenta: '11100501' }),
      linea({ credito: '10' }),
      linea({ debito: '' }),
      linea({ debito: '-5' }),
      linea({ idTercero: 404 }),
      linea({ descripcion: '' }),
    ];
    for (const l of casos) {
      await expect(s.guardar(actor, null, nota([l]))).rejects.toThrow(BadRequestException);
    }
  });

  it('un borrador puede guardarse descuadrado, pero no validarse', async () => {
    const { s } = crear();
    const n = await s.guardar(actor, null, nota([linea()]));
    await expect(s.validarNota(actor, n.id)).rejects.toMatchObject(error(/débito y un crédito/));
  });

  it('valida con el consecutivo del mes de la nota y genera el asiento', async () => {
    const { s, asientos } = crear({ refs: ['NC1026-0000041'] });
    const n = await s.guardar(actor, null, nota());
    const v = await s.validarNota(actor, n.id);
    expect(v.ref).toBe('NC1126-0000042');
    expect(v.estado).toBe(10);
    expect(asientos.get(n.id)).toHaveLength(2);
    await expect(s.validarNota(actor, n.id)).rejects.toMatchObject(error(/ya está validada/));
    await expect(s.guardar(actor, n.id, nota())).rejects.toThrow(ConflictException);
  });

  it('modificar vuelve a borrador y al revalidar conserva la referencia', async () => {
    const { s, asientos } = crear();
    const n = await s.guardar(actor, null, nota());
    const ref = (await s.validarNota(actor, n.id)).ref;
    const m = await s.modificar(actor, n.id);
    expect(m.estado).toBe(0);
    expect(asientos.has(n.id)).toBe(false);
    expect((await s.validarNota(actor, n.id)).ref).toBe(ref);
  });

  it('con el mes cerrado no modifica, y anula con asiento contrario', async () => {
    const { s, repo, periodos } = crear({ periodoCerrado: true });
    const n = await s.guardar(actor, null, nota());
    await s.validarNota(actor, n.id);
    await expect(s.modificar(actor, n.id)).rejects.toMatchObject(error(/periodo cerrado/));
    repo.borrarAsiento.mockClear();
    const a = await s.anular(actor, n.id);
    expect(a.estado).toBe(20);
    expect(repo.asientoContrario).toHaveBeenCalled();
    expect(repo.borrarAsiento).not.toHaveBeenCalledWith(expect.anything(), n.id);
    expect(periodos.anotarReversa).toHaveBeenCalled();
    expect(repo.liberarInventario).toHaveBeenCalled();
  });

  it('una anulada no vuelve a borrador ni se valida (integros sí lo permitía)', async () => {
    const { s } = crear();
    const n = await s.guardar(actor, null, nota());
    await s.anular(actor, n.id);
    await expect(s.modificar(actor, n.id)).rejects.toMatchObject(error(/anulada/));
    await expect(s.validarNota(actor, n.id)).rejects.toMatchObject(error(/anulada/));
    await expect(s.anular(actor, n.id)).rejects.toMatchObject(error(/ya está anulado/));
  });

  it('no gestiona notas con vínculos de integros ni de otro origen', async () => {
    const conBanco = crear({ vinculos: { banco: 1 } });
    const n = await conBanco.s.guardar(actor, null, nota());
    await expect(conBanco.s.anular(actor, n.id)).rejects.toMatchObject(
      error(/gestiónela en integros/),
    );
    const cierre = crear({ origen: 'cierre_fiscal' });
    const c = await cierre.s.guardar(actor, null, nota());
    await expect(cierre.s.validarNota(actor, c.id)).rejects.toMatchObject(error(/cierre fiscal/));
  });

  it('clona como borrador nuevo con los mismos movimientos', async () => {
    const { s } = crear();
    const n = await s.guardar(actor, null, nota());
    await s.validarNota(actor, n.id);
    const c = await s.clonar(actor, n.id);
    expect(c.id).not.toBe(n.id);
    expect(c.estado).toBe(0);
    expect(c.ref).toBe(`(PROV${c.id})`);
    expect(c.lineas).toHaveLength(2);
  });

  it('rechaza la fecha en un periodo cerrado al guardar', async () => {
    const { s, periodos } = crear();
    periodos.validarFecha.mockResolvedValueOnce('El periodo está cerrado.');
    await expect(s.guardar(actor, null, nota())).rejects.toThrow(ConflictException);
  });
});
