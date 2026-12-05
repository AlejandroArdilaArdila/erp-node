import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConfiguracionPosWebService } from './configuracion-pos-web.service.js';

const admin = {
  id: 1,
  login: 'admin',
  nombre: 'Admin',
  admin: true,
  entity: 1,
} as UsuarioAutenticado;

/** Constantes de la entidad 1 en memoria (como llx_const). */
function crear(inicial: Record<string, string>) {
  const db = new Map(Object.entries(inicial));
  const constantes = {
    valores: vi.fn(async (nombres: string[]) => {
      const m = new Map<string, string>();
      for (const n of nombres) if (db.has(n)) m.set(n, db.get(n)!);
      return m;
    }),
    deEntidad: vi.fn(async (nombres: string[]) =>
      nombres
        .filter((n) => db.has(n))
        .sort()
        .map((n) => ({ nombre: n, valor: db.get(n)! })),
    ),
    guardar: vi.fn(async (_tx: unknown, n: string, v: string) => {
      if (v === '') db.delete(n);
      else db.set(n, n === 'INTEGROSPOS_WSS_API_KEY' ? `cifrada:${v}` : v);
    }),
    descifrar: (v: string) => v.replace(/^cifrada:/, ''),
  };
  const repositorio = { registrarAuditoria: vi.fn() };
  const transacciones = {
    ejecutarConBloqueo: (_n: string, fn: (tx: unknown) => Promise<unknown>) => fn({}),
  };
  const avisos = { avisar: vi.fn(), reasignarCola: vi.fn().mockResolvedValue(2) };
  const apiKeys = {
    usuarioPorApiKey: vi.fn(async (k: string) => (k === 'buena' ? { id: 9 } : null)),
  };
  const categorias = { arbol: vi.fn().mockResolvedValue([]) };
  const clientes = {
    catalogos: vi.fn().mockResolvedValue({ condicionesPago: [{ id: 2, texto: 'Contado' }] }),
  };
  const servicio = new ConfiguracionPosWebService(
    constantes as never,
    repositorio,
    transacciones as never,
    avisos as never,
    apiKeys as never,
    categorias as never,
    clientes as never,
    {} as never,
    { ahora: () => new Date(2026, 11, 2, 10, 0, 0) },
  );
  return { servicio, db, constantes, repositorio, avisos };
}

describe('ConfiguracionPosWebService.guardar', () => {
  it('solo administradores', async () => {
    const { servicio } = crear({});
    await expect(
      servicio.guardar({ ...admin, admin: false }, { valores: {} }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('escribe solo lo que cambió, audita Sí/No y avisa a las cajas sin la API key', async () => {
    const { servicio, constantes, repositorio, avisos } = crear({
      VENTAS_SIN_STOCK: '1',
      ALTO_FILAS: '40',
      INTEGROSPOS_WSS_API_KEY: 'cifrada:buena',
    });
    const r = await servicio.guardar(admin, {
      valores: { VENTAS_SIN_STOCK: '0', ALTO_FILAS: '40', APLICAR_RETENCIONES: '1' },
    });
    expect(r.cambios).toBe(2);
    expect(constantes.guardar.mock.calls.map((c) => c[1])).toEqual([
      'VENTAS_SIN_STOCK',
      'APLICAR_RETENCIONES',
    ]);
    const cambios = repositorio.registrarAuditoria.mock.calls[0][1].cambios;
    expect(cambios).toEqual([
      {
        campo: 'const_VENTAS_SIN_STOCK',
        etiqueta: 'Ventas sin stock (VENTAS_SIN_STOCK)',
        antes: 'Sí',
        despues: 'No',
      },
      {
        campo: 'const_APLICAR_RETENCIONES',
        etiqueta: 'Aplicar Retenciones (APLICAR_RETENCIONES)',
        antes: 'No',
        despues: 'Sí',
      },
    ]);
    const aviso = avisos.avisar.mock.calls[0][0];
    expect(aviso.evento).toBe('ConfiguracionPOSCambiada');
    expect(aviso.datos.type).toBe('update');
    expect(aviso.datos.config).not.toHaveProperty('INTEGROSPOS_WSS_API_KEY');
    expect(aviso.datos.config.VENTAS_SIN_STOCK).toBe('0');
    expect(aviso.datos.config.MASK_CODIGO).toBe('T{00}');
  });

  it('la misma API key no es un cambio (aunque esté cifrada)', async () => {
    const { servicio, constantes, avisos } = crear({ INTEGROSPOS_WSS_API_KEY: 'cifrada:buena' });
    const r = await servicio.guardar(admin, { valores: { INTEGROSPOS_WSS_API_KEY: 'buena' } });
    expect(r.cambios).toBe(0);
    expect(constantes.guardar).not.toHaveBeenCalled();
    expect(avisos.avisar).not.toHaveBeenCalled();
  });

  it('una API key nueva reasigna la cola; una que no es de nadie se rechaza', async () => {
    const { servicio, avisos } = crear({});
    const r = await servicio.guardar(admin, { valores: { INTEGROSPOS_WSS_API_KEY: 'buena' } });
    expect(avisos.reasignarCola).toHaveBeenCalled();
    expect(r.avisos[0]).toContain('2 evento(s)');
    await expect(
      servicio.guardar(admin, { valores: { INTEGROSPOS_WSS_API_KEY: 'mala' } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza números inválidos y tipos de factura deshabilitados', async () => {
    const { servicio } = crear({ FACTURA_POS: '0' });
    await expect(
      servicio.guardar(admin, { valores: { ALTO_FILAS: 'abc' } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      servicio.guardar(admin, { valores: { POS_FACTURA_PREDETERMINADA: 'pos' } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sin fidelización no guarda sus parámetros; las listas vacías se guardan como pos.php', async () => {
    const { servicio, db } = crear({ FIDELIZACION: '0' });
    await servicio.guardar(admin, {
      valores: { PARIEDAD: '1000', TIPO_APLICACION_PROMOCIONES: '', POS_TERMINOS_PAGO_DEFAULT: '' },
    });
    expect(db.has('PARIEDAD')).toBe(false);
    expect(db.get('TIPO_APLICACION_PROMOCIONES')).toBe('-1');
    expect(db.get('POS_TERMINOS_PAGO_DEFAULT')).toBe('0');
  });
});
