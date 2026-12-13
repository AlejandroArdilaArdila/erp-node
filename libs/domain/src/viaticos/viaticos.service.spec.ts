import type { UsuarioAutenticado } from '@erp/domain/auth';
import { contarSoportes, type ViaticoBase } from './viaticos.repositorio.js';
import { pesosViatico, ViaticosService } from './viaticos.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'v', nombre: 'V', admin: false, entity: 1 };
const LISTA = 'gastosviaticos.solicitudes.show_list_viaticos';
const FICHA = 'gastosviaticos.solicitudes.view_viatico';
const TODOS = 'gastosviaticos.solicitudes.ver_todos_viaticos';
const con =
  (...p: string[]) =>
  (x: string) =>
    p.includes(x);

const VIATICO: ViaticoBase = {
  id: 5,
  ref: 'VIA-0005',
  estado: 2,
  idSolicitante: 7,
  solicitante: 'Ana',
  idAprobador: 1,
  aprobador: 'Jefe',
  descripcion: 'Viaje',
  montoSolicitado: '500000',
  montoAprobado: '450000',
  fechaSolicitud: '2026-12-01',
  fechaAprobacion: '2026-12-02',
  fechaEntrega: null,
  fechaCierre: null,
  idEgreso: null,
  idNotaLegalizacion: null,
  idReciboReintegro: null,
  idEgresoComplemento: null,
  idDeduccionNomina: null,
  cantGastos: 0,
};

function crear(viatico: ViaticoBase | null = VIATICO) {
  const repo = {
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0 }),
    resumen: vi.fn().mockResolvedValue({}),
    columnas: vi.fn().mockResolvedValue(new Set<string>()),
    viatico: vi.fn().mockResolvedValue(viatico),
    gastos: vi.fn().mockResolvedValue([]),
    totalesGastos: vi.fn().mockResolvedValue({ gastado: '0', sinSoporte: '0', cantSinSoporte: 0 }),
    historial: vi.fn().mockResolvedValue([]),
    documento: vi.fn(),
    pagoVigente: vi.fn().mockResolvedValue(null),
  };
  const constantes = { valores: vi.fn().mockResolvedValue(new Map<string, string>()) };
  // 2026-12-31 a las 21:00 en hora local: en UTC ya sería el año siguiente.
  const reloj = { ahora: () => new Date(2026, 11, 31, 21, 0, 0) };
  return {
    s: new ViaticosService(repo as never, constantes as never, reloj),
    repo,
    constantes,
  };
}

describe('pesosViatico y contarSoportes', () => {
  it('formatea como number_format de PHP, sin decimales', () => {
    expect(pesosViatico('1234567.6')).toBe('$ 1.234.568');
    expect(pesosViatico('-1500')).toBe('$ -1.500');
    expect(pesosViatico('0')).toBe('$ 0');
  });

  it('cuenta los soportes de la columna JSON, venga como texto o ya leída', () => {
    expect(contarSoportes(null)).toBe(0);
    expect(contarSoportes('')).toBe(0);
    expect(contarSoportes('["a.pdf","b.jpg"]')).toBe(2);
    expect(contarSoportes(['a.pdf'])).toBe(1);
    expect(contarSoportes({ 0: 'a.pdf', 1: 'b.pdf' })).toBe(2);
    expect(contarSoportes('no es json')).toBe(0);
  });
});

describe('ViaticosService · listado y resumen', () => {
  it('sin el permiso del listado: 403', async () => {
    const { s } = crear();
    await expect(s.consultar(USUARIO, {}, () => false)).rejects.toMatchObject({
      response: { error: 'No tienes permiso para ver los viáticos.' },
    });
    await expect(s.resumen(USUARIO, () => false)).rejects.toMatchObject({ status: 403 });
  });

  it('sin «ver todos» solo los propios; con el permiso o admin, todos (siempre su entidad)', async () => {
    const { s, repo } = crear();
    await s.consultar(USUARIO, {}, con(LISTA));
    expect(repo.consultar.mock.calls[0]?.slice(1)).toEqual([1, 7]);
    await s.consultar(USUARIO, {}, con(LISTA, TODOS));
    expect(repo.consultar.mock.calls[1]?.slice(1)).toEqual([1, null]);
    await s.consultar({ ...USUARIO, admin: true, entity: 2 }, {}, () => false);
    expect(repo.consultar.mock.calls[2]?.slice(1)).toEqual([2, null]);
  });

  it('el resumen toma el año en hora local y los días de alerta configurados (15 si no hay)', async () => {
    const { s, repo, constantes } = crear();
    const r = await s.resumen(USUARIO, con(LISTA));
    expect(r).toMatchObject({ anio: 2026, diasAlerta: 15 });
    expect(repo.resumen).toHaveBeenCalledWith(1, 7, 2026, 15, []);
    constantes.valores.mockResolvedValue(new Map([['GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR', '30']]));
    expect((await s.resumen(USUARIO, con(LISTA))).diasAlerta).toBe(30);
  });

  it('resumen con la consulta de la grilla: pasa sus filtros; columna desconocida rechazada', async () => {
    const { s, repo } = crear();
    await s.resumen(USUARIO, con(LISTA), {
      filtros: [{ campo: 'estado', operador: 'igual', valores: ['3'] }],
    });
    const filtros = repo.resumen.mock.calls[0]?.[4] as unknown[];
    expect(filtros).toHaveLength(1);
    await expect(
      s.resumen(USUARIO, con(LISTA), {
        filtros: [{ campo: 'x; DROP', operador: 'igual', valores: ['1'] }],
      }),
    ).rejects.toThrow();
  });
});

describe('ViaticosService · ficha', () => {
  it('sin el permiso de la ficha: 403', async () => {
    const { s } = crear();
    await expect(s.ficha(USUARIO, 5, con(LISTA))).rejects.toMatchObject({
      response: { error: 'No tienes permiso para ver el detalle de viáticos.' },
    });
  });

  it('busca el viático en la entidad del usuario: si no está (o es de otra), 404', async () => {
    const { s, repo } = crear(null);
    await expect(s.ficha(USUARIO, 5, con(FICHA))).rejects.toMatchObject({
      response: { error: 'El viático no existe.' },
    });
    expect(repo.viatico.mock.calls[0]?.slice(0, 2)).toEqual([5, 1]);
  });

  it('el de otro solicitante solo con «ver todos»', async () => {
    const { s } = crear({ ...VIATICO, idSolicitante: 9 });
    await expect(s.ficha(USUARIO, 5, con(FICHA))).rejects.toMatchObject({
      response: { error: 'Solo puedes ver tus propios viáticos.' },
    });
    const f = await s.ficha(USUARIO, 5, con(FICHA, TODOS));
    expect(f.viatico.ref).toBe('VIA-0005');
  });

  it('aprobado: se puede desembolsar con el permiso; los gastos aún no se registran', async () => {
    const { s } = crear();
    const sin = await s.ficha(USUARIO, 5, con(FICHA));
    expect(sin.acciones.desembolsar).toBe(false);
    const f = await s.ficha(
      USUARIO,
      5,
      con(FICHA, 'gastosviaticos.solicitudes.desembolsar_viatico'),
    );
    expect(f.acciones.desembolsar).toBe(true);
    expect(f.acciones.legalizar).toBe(false);
    expect(f.viatico.estadoTexto).toBe('Aprobado');
    expect(f.totales).toMatchObject({ aprobado: '450000', saldo: '450000' });
    expect(f.asiento).toEqual({ real: false, lineas: [] });
    expect(f.motivoGastosBloqueados).toContain('VIA-0005 no lo está');
  });

  it('legalizado con exceso: queda por pagar al empleado', async () => {
    const { s, repo } = crear({ ...VIATICO, estado: 4 });
    repo.totalesGastos.mockResolvedValue({ gastado: '500000', sinSoporte: '0', cantSinSoporte: 0 });
    const asientoReal = vi.fn().mockResolvedValue([]);
    Object.assign(repo, { asientoReal });
    const f = await s.ficha(USUARIO, 5, con(FICHA));
    expect(f.totales).toMatchObject({ saldo: '-50000', porPagar: '50000', porCobrar: '0' });
    expect(f.asiento.real).toBe(true);
    expect(asientoReal).toHaveBeenCalledWith(5, null);
  });
});
