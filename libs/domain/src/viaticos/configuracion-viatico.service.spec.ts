import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConfiguracionViaticoService } from './configuracion-viatico.service.js';

const ADMIN: UsuarioAutenticado = { id: 1, login: 'a', nombre: 'A', admin: true, entity: 1 };
const e = (texto: string) => ({ response: { error: expect.stringContaining(texto) as string } });
const CUENTAS: Record<string, { codigo: string; nombre: string; activa: boolean; hijas: number }> =
  {
    '13301501': { codigo: '13301501', nombre: 'Anticipos', activa: true, hijas: 0 },
    '13659501': { codigo: '13659501', nombre: 'CxC', activa: true, hijas: 0 },
    '1365': { codigo: '1365', nombre: 'Padre', activa: true, hijas: 3 },
    '13300501': { codigo: '13300501', nombre: 'Anticipos proveedores', activa: true, hijas: 0 },
  };

function crear(cfg: Record<string, string> = {}) {
  const repo = {
    cuenta: vi.fn().mockImplementation((c: string) => Promise.resolve(CUENTAS[c] ?? null)),
    tiposNota: vi
      .fn()
      .mockResolvedValue([{ id: 2, etiqueta: 'Legalizaciones', mascara: 'LG{0000}' }]),
  };
  const valores = new Map(Object.entries({ INTEGROS_CUENTA_ANTICIPO_EGRESO: '13300501', ...cfg }));
  const constantes = {
    valores: vi
      .fn()
      .mockImplementation((ks: string[]) =>
        Promise.resolve(new Map(ks.filter((k) => valores.has(k)).map((k) => [k, valores.get(k)!]))),
      ),
    guardar: vi.fn(),
  };
  const transacciones = { ejecutar: (fn: (t: unknown) => unknown) => fn({}) };
  return {
    s: new ConfiguracionViaticoService(repo as never, constantes as never, transacciones as never),
    constantes,
  };
}

describe('configuración de viáticos', () => {
  it('lee las cuentas con su estado y 15 días por defecto', async () => {
    const r = await crear({
      GASTOSVIATICOS_CUENTA_ANTICIPO: '13301501',
      GASTOSVIATICOS_CUENTA_CXC: '1365',
    }).s.leer(ADMIN);
    expect(r.cuentas.map((c) => [c.codigo, c.error])).toEqual([
      ['13301501', ''],
      ['1365', expect.stringContaining('tiene subcuentas')],
      ['', expect.stringContaining('Falta configurar la cuenta de cuenta por pagar al empleado')],
    ]);
    expect(r.diasAlerta).toBe(15);
    expect(r.porTipo).toBe(false);
  });

  it('con numeración por tipo pide el tipo de nota', async () => {
    const r = await crear({ INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO: '1' }).s.leer(ADMIN);
    expect(r.porTipo).toBe(true);
    expect(r.tipos).toEqual([{ id: 2, etiqueta: 'Legalizaciones (LG{0000})' }]);
    expect(r.errorTipo).toContain('Falta elegir el tipo de nota contable');
  });

  it('guarda todo junto y quita las cuentas vacías', async () => {
    const { s, constantes } = crear();
    const r = await s.guardar(ADMIN, {
      cuentas: {
        GASTOSVIATICOS_CUENTA_ANTICIPO: ' 13301501 ',
        GASTOSVIATICOS_CUENTA_CXC: '13659501',
      },
      diasAlerta: 20,
    });
    expect(r.mensaje).toBe('Configuración guardada.');
    expect((constantes.guardar.mock.calls as unknown[][]).map((c) => [c[1], c[2], c[3]])).toEqual([
      ['GASTOSVIATICOS_CUENTA_ANTICIPO', '13301501', 1],
      ['GASTOSVIATICOS_CUENTA_CXC', '13659501', 1],
      ['GASTOSVIATICOS_CUENTA_EXCESO', '', 1],
      ['GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR', '20', 1],
    ]);
  });

  it('no guarda nada si algo falla (el PHP guardaba las cuentas aunque fallaran los días)', async () => {
    const { s, constantes } = crear();
    await expect(
      s.guardar(ADMIN, { cuentas: { GASTOSVIATICOS_CUENTA_ANTICIPO: '13301501' }, diasAlerta: 0 }),
    ).rejects.toMatchObject(e('Los días de alerta deben estar entre 1 y 365.'));
    await expect(
      s.guardar(ADMIN, { cuentas: { GASTOSVIATICOS_CUENTA_CXC: '1365' }, diasAlerta: 15 }),
    ).rejects.toMatchObject(e('tiene subcuentas'));
    await expect(
      s.guardar(ADMIN, { cuentas: { GASTOSVIATICOS_CUENTA_ANTICIPO: '99' }, diasAlerta: 15 }),
    ).rejects.toMatchObject(e('no existe en el plan de cuentas'));
    await expect(
      s.guardar(ADMIN, { cuentas: { GASTOSVIATICOS_CUENTA_ANTICIPO: '13300501' }, diasAlerta: 15 }),
    ).rejects.toMatchObject(e('anticipos de clientes o proveedores de Contabilidad'));
    expect(constantes.guardar).not.toHaveBeenCalled();
  });

  it('solo el administrador', async () => {
    const otro = { ...ADMIN, admin: false };
    await expect(crear().s.leer(otro)).rejects.toMatchObject(e('Solo el administrador'));
    expect(() => crear().s.permisos(otro, new Map())).toThrow();
  });

  it('guía de permisos con quién los tiene y grupos de ejemplo', () => {
    const r = crear().s.permisos(
      ADMIN,
      new Map([['solicitudes.aprobar_viatico', { grupos: ['Jefes'], usuarios: 2 }]]),
    );
    expect(r.permisos).toHaveLength(20);
    expect(r.permisos.find((p) => p.clave === 'aprobar_viatico')).toMatchObject({
      seccion: 'Supervisión',
      grupos: ['Jefes'],
      usuarios: 2,
    });
    expect(r.ejemplos.map((x) => x.nombre)).toEqual([
      'Viáticos – Solicitantes',
      'Viáticos – Aprobadores',
      'Viáticos – Tesorería y contabilidad',
    ]);
    expect(r.ejemplos[1]?.permisos).toContain('Aprobar viáticos');
  });
});
